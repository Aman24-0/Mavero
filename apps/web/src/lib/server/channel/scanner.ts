/**
 * Telegram Channel auto-post — the TMDB scanner.
 *
 * Runs on every tick (4×/day from GitHub Actions, IST-midnight aligned).
 * All dates are compared in IST (Asia/Kolkata) via `istToday()`.
 *
 * Candidate kinds (one row each, deduped by the table's unique index):
 *   movie_theatre     /movie/now_playing?region=IN — release_date == today
 *                     (theatre copy → "CAM print" tag in the caption)
 *   movie_ott         /movie/{id}/release_dates — ANY region's type 4
 *                     (Digital) date == today. Theatre and OTT are TWO
 *                     separate posts.
 *   series_new        /tv/on_the_air + /tv/airing_today — first_air_date == today
 *   season_new        the show's current season where EVERY episode aired
 *                     today (full drop) → ONE row, link = series detail page
 *   episode           an episode airing today on a non-full-drop season
 *                     (weekly) → link = the exact episode watch URL
 *   anime_episode     same, for anime (genre 16 AND original_language 'ja',
 *                     the repo's canonical isAnimeTitle predicate)
 *   anime_top_airing  occasional digest (top-3 currently-airing popular
 *                     anime); proposed at most once per 72h and only
 *                     considered by the tick when regular rows leave slots
 *
 * Two-phase cost control: the scan builds LIGHT candidates first, drops the
 * keys that already exist in channel_posts (any status), and only fetches
 * detail/videos/captions for genuinely NEW candidates. A no-op tick pays ~35
 * TMDB reads; a busy one stays inside the serverless budget.
 *
 * Enrichment failures are per-candidate: one broken title never aborts the
 * scan (it is skipped; the next tick re-proposes it — the dedup index only
 * contains rows that were actually inserted).
 */

import { tmdbRequest } from '$lib/server/content/adapters/tmdb';
import { isAnimeTitle } from '$lib/shared/anime-classification';
import { buildCaption, type ChannelPostKind } from './caption';
import {
  candidateKey,
  existingCandidateKeys,
  hasRecentTopAiring,
  insertCandidates,
  pickPendingForApproval,
  type CandidateInsert,
  type ChannelPostRow,
} from './store';

// ── IST clock ─────────────────────────────────────────────────────────────────

/** Today's date (YYYY-MM-DD) in Asia/Kolkata — the single clock for every comparison. */
export function istToday(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

// ── Daily-soap filter ───────────────────────────────────────────────────────
// The owner: daily-soap TV serials (any country) must NEVER be proposed —
// only theatre-release movies, OTT TV shows and anime. Two signals:
//   1. TMDB genre Soap (10766) / News (10763) / Talk (10767).
//   2. Cadence: a soap airs 4+ episodes within a week; a weekly show airs 1.
//      (Genre alone misses shows TMDB has not tagged as Soap; cadence catches
//      them. Long-running anime — One Piece etc. — air weekly, so they pass.)
const SOAP_GENRE_IDS = new Set([10766, 10763, 10767]);

function daysAgoIso(today: string, days: number): string {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

function isDailySoap(
  genreIds: number[] | undefined,
  eps: Array<{ air_date?: string | null }>,
  today: string,
): boolean {
  if (genreIds?.some((id) => SOAP_GENRE_IDS.has(id))) return true;
  const from = daysAgoIso(today, 7);
  let recent = 0;
  for (const e of eps) {
    const d = (e.air_date ?? '').slice(0, 10);
    if (d && d >= from && d <= today) recent += 1;
  }
  return recent >= 4;
}

// ── TMDB payload shapes (minimal, local) ─────────────────────────────────────

type TmdbListRow = {
  id: number;
  title?: string;
  name?: string;
  release_date?: string;
  first_air_date?: string;
  backdrop_path?: string | null;
  vote_average?: number;
  popularity?: number;
  genre_ids?: number[];
  original_language?: string;
  overview?: string;
  media_type?: string;
};

type TmdbListPage = { results?: TmdbListRow[] };

type TmdbGenre = { id: number; name?: string };

type TmdbMovieDetails = {
  id: number;
  title?: string;
  release_date?: string;
  runtime?: number | null;
  vote_average?: number;
  overview?: string | null;
  backdrop_path?: string | null;
  genres?: TmdbGenre[];
  original_language?: string;
  popularity?: number;
};

type TmdbTvDetails = TmdbMovieDetails & {
  first_air_date?: string;
  name?: string;
  last_episode_to_air?: { season_number?: number; air_date?: string | null; episode_number?: number; name?: string } | null;
  genres?: TmdbGenre[];
};

type TmdbSeason = {
  episodes?: Array<{ episode_number: number; name?: string; overview?: string | null; air_date?: string | null }>;
};

type TmdbReleaseDates = {
  results?: Array<{ iso_3166_1: string; release_dates?: Array<{ release_date?: string; type?: number }> }>;
};

type TmdbVideos = {
  results?: Array<{ key?: string; site?: string; type?: string; official?: boolean }>;
};

const TMDB_IMAGE_BASE = 'https://image.tmdb.org/t/p/w1280';

function backdropUrl(path: string | null | undefined): string | null {
  return path ? `${TMDB_IMAGE_BASE}${path}` : null;
}

function trailerFromVideos(payload: TmdbVideos | null): string | null {
  const videos = payload?.results ?? [];
  const pick =
    videos.find((v) => v.site === 'YouTube' && v.type === 'Trailer' && v.official) ??
    videos.find((v) => v.site === 'YouTube' && v.type === 'Trailer') ??
    videos.find((v) => v.site === 'YouTube' && v.type === 'Teaser');
  return pick?.key ? `https://www.youtube.com/watch?v=${pick.key}` : null;
}

function isDigitalToday(payload: TmdbReleaseDates | null, today: string): boolean {
  for (const region of payload?.results ?? []) {
    for (const rd of region.release_dates ?? []) {
      if (rd.type === 4 && (rd.release_date ?? '').slice(0, 10) === today) return true;
    }
  }
  return false;
}

/** Bounded-concurrency map with per-item error swallowing (null result). */
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<Array<R | null>> {
  const out: Array<R | null> = new Array(items.length).fill(null);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      out[index] = await fn(items[index]).catch(() => null);
    }
  });
  await Promise.all(workers);
  return out;
}

function genreNames(genres: TmdbGenre[] | undefined, max = 3): string {
  return (genres ?? [])
    .map((g) => g.name)
    .filter((n): n is string => Boolean(n))
    .slice(0, max)
    .join(', ');
}

// ── Enrichment (details → caption/backdrop/trailer/watch URL) ────────────────

export type EnrichedPost = {
  kind: ChannelPostKind;
  tmdbId: number;
  mediaType: 'movie' | 'tv';
  season: number | null;
  episode: number | null;
  title: string;
  releaseDate: string;
  caption: string;
  backdropUrl: string | null;
  trailerUrl: string | null;
  watchUrl: string;
};

function publicRouteTypeFor(isAnime: boolean, episodic: boolean): 'movie' | 'anime-movie' | 'tv-show' | 'anime-series' {
  if (episodic) return isAnime ? 'anime-series' : 'tv-show';
  return isAnime ? 'anime-movie' : 'movie';
}

function detailPageUrl(routeType: string, tmdbId: number): string {
  return `/${routeType}/${tmdbId}`;
}

function watchUrlFor(
  tmdbId: number,
  isAnime: boolean,
  episodic: boolean,
  season: number | null,
  episode: number | null,
): string {
  const routeType = publicRouteTypeFor(isAnime, episodic);
  const base = `/watch/${routeType}/${tmdbId}`;
  if (episodic) return `${base}/${season ?? 1}/${episode ?? 1}`;
  return base;
}

/**
 * Fetches everything one post needs (details, videos, season episodes) and
 * builds the stored caption. Used by the scan (per NEW candidate) and by the
 * admin manual post (preview + send).
 */
export async function buildEnrichedPost(
  kind: ChannelPostKind,
  tmdbId: number,
  season: number | null = null,
  episode: number | null = null,
): Promise<EnrichedPost> {
  const today = istToday();

  if (kind === 'movie_theatre' || kind === 'movie_ott') {
    const details = await tmdbRequest<TmdbMovieDetails>(`/movie/${tmdbId}`);
    const videos = await tmdbRequest<TmdbVideos>(`/movie/${tmdbId}/videos`).catch(() => null);
    const isAnime = isAnimeTitle(details.genres?.map((g) => g.id), details.original_language);
    const title = details.title ?? `TMDB ${tmdbId}`;
    const caption = buildCaption({
      kind,
      title,
      year: (details.release_date ?? today).slice(0, 4),
      voteAverage: details.vote_average,
      runtimeMins: details.runtime ?? null,
      genres: genreNames(details.genres),
      dateIso: today,
      overview: details.overview,
    });
    return {
      kind,
      tmdbId,
      mediaType: 'movie',
      season: null,
      episode: null,
      title,
      releaseDate: today,
      caption,
      backdropUrl: backdropUrl(details.backdrop_path),
      trailerUrl: trailerFromVideos(videos),
      watchUrl: watchUrlFor(tmdbId, isAnime, false, null, null),
    };
  }

  if (kind === 'series_new' || kind === 'season_new') {
    const details = await tmdbRequest<TmdbTvDetails>(`/tv/${tmdbId}`);
    const videos = await tmdbRequest<TmdbVideos>(`/tv/${tmdbId}/videos`).catch(() => null);
    const isAnime = isAnimeTitle(details.genres?.map((g) => g.id), details.original_language);
    const title = details.name ?? details.title ?? `TMDB ${tmdbId}`;
    let episodeCount: number | null = null;
    let overview = details.overview;
    let dateIso = kind === 'series_new' ? (details.first_air_date ?? today) : today;
    if (kind === 'season_new') {
      const seasonNumber = season ?? details.last_episode_to_air?.season_number ?? 1;
      const seasonDetails = await tmdbRequest<TmdbSeason>(`/tv/${tmdbId}/season/${seasonNumber}`);
      const eps = seasonDetails.episodes ?? [];
      episodeCount = eps.length;
      overview = eps.find((e) => (e.overview ?? '').trim())?.overview ?? overview;
      dateIso = today;
      const caption = buildCaption({
        kind,
        title,
        year: (details.first_air_date ?? today).slice(0, 4),
        voteAverage: details.vote_average,
        genres: genreNames(details.genres),
        dateIso,
        overview,
        season: seasonNumber,
        episodeCount,
      });
      return {
        kind,
        tmdbId,
        mediaType: 'tv',
        season: seasonNumber,
        episode: null,
        title,
        releaseDate: today,
        caption,
        backdropUrl: backdropUrl(details.backdrop_path),
        trailerUrl: trailerFromVideos(videos),
        watchUrl: detailPageUrl(publicRouteTypeFor(isAnime, true), tmdbId),
      };
    }
    const caption = buildCaption({
      kind,
      title,
      year: (details.first_air_date ?? today).slice(0, 4),
      voteAverage: details.vote_average,
      genres: genreNames(details.genres),
      dateIso,
      overview,
    });
    return {
      kind,
      tmdbId,
      mediaType: 'tv',
      season: null,
      episode: null,
      title,
      releaseDate: today,
      caption,
      backdropUrl: backdropUrl(details.backdrop_path),
      trailerUrl: trailerFromVideos(videos),
      watchUrl: detailPageUrl(publicRouteTypeFor(isAnime, true), tmdbId),
    };
  }

  if (kind === 'episode' || kind === 'anime_episode') {
    if (!season || !episode) throw new Error('episode posts require season + episode');
    const details = await tmdbRequest<TmdbTvDetails>(`/tv/${tmdbId}`);
    const videos = await tmdbRequest<TmdbVideos>(`/tv/${tmdbId}/videos`).catch(() => null);
    const isAnime = isAnimeTitle(details.genres?.map((g) => g.id), details.original_language) || kind === 'anime_episode';
    const seasonDetails = await tmdbRequest<TmdbSeason>(`/tv/${tmdbId}/season/${season}`);
    const ep = (seasonDetails.episodes ?? []).find((e) => e.episode_number === episode);
    const title = details.name ?? details.title ?? `TMDB ${tmdbId}`;
    const caption = buildCaption({
      kind,
      title,
      dateIso: ep?.air_date ?? today,
      overview: ep?.overview || details.overview,
      season,
      episode,
      episodeTitle: ep?.name ?? null,
    });
    return {
      kind,
      tmdbId,
      mediaType: 'tv',
      season,
      episode,
      title,
      releaseDate: today,
      caption,
      backdropUrl: backdropUrl(details.backdrop_path),
      trailerUrl: null,
      watchUrl: watchUrlFor(tmdbId, isAnime, true, season, episode),
    };
  }

  // anime_top_airing — top-3 digest; tmdbId = the featured (#1) show.
  const top = await topAiringAnime();
  if (top.length === 0) throw new Error('no currently-airing anime found');
  const featured = top[0];
  const details = await tmdbRequest<TmdbTvDetails>(`/tv/${featured.id}`);
  const videos = await tmdbRequest<TmdbVideos>(`/tv/${featured.id}/videos`).catch(() => null);
  const listLines = top.map((entry, i) =>
    `${i + 1}. <b>${entry.title.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</b> — ⭐ ${entry.voteAverage.toFixed(1)}`,
  );
  const caption = buildCaption({
    kind,
    title: featured.title,
    dateIso: today,
    overview: details.overview,
    listLines,
  });
  return {
    kind,
    tmdbId: featured.id,
    mediaType: 'tv',
    season: null,
    episode: null,
    title: featured.title,
    releaseDate: today,
    caption,
    backdropUrl: backdropUrl(details.backdrop_path ?? featured.backdropPath),
    trailerUrl: trailerFromVideos(videos),
    watchUrl: detailPageUrl(publicRouteTypeFor(true, true), featured.id),
  };
}

function toCandidateInsert(post: EnrichedPost): CandidateInsert {
  return {
    kind: post.kind,
    tmdb_id: post.tmdbId,
    media_type: post.mediaType,
    season: post.season,
    episode: post.episode,
    title: post.title,
    release_date: post.releaseDate,
    caption: post.caption,
    backdrop_url: post.backdropUrl,
    trailer_url: post.trailerUrl,
    watch_url: post.watchUrl,
  };
}

// ── Light candidate assembly ─────────────────────────────────────────────────

type LightCandidate = {
  kind: ChannelPostKind;
  tmdbId: number;
  season: number | null;
  episode: number | null;
};

function keyOf(light: LightCandidate): string {
  return candidateKey(light.kind, light.tmdbId, light.season, light.episode);
}

async function topAiringAnime(): Promise<Array<{ id: number; title: string; voteAverage: number; backdropPath: string | null }>> {
  const payload = await tmdbRequest<TmdbListPage>('/discover/tv', {
    with_genres: 16,
    with_original_language: 'ja',
    sort_by: 'popularity.desc',
    with_status: 0,
    include_adult: false,
    page: 1,
  });
  return (payload.results ?? [])
    .filter((row) => isAnimeTitle(row.genre_ids, row.original_language))
    .slice(0, 3)
    .map((row) => ({
      id: row.id,
      title: row.name ?? `TMDB ${row.id}`,
      voteAverage: typeof row.vote_average === 'number' ? row.vote_average : 0,
      backdropPath: row.backdrop_path ?? null,
    }));
}

export type ScanSummary = {
  proposed: number;
  inserted: number;
  skippedExisting: number;
  errors: string[];
};

/**
 * One full scan: TMDB lists → light candidates → dedup pre-check →
 * enrichment → insert (ON CONFLICT DO NOTHING as the final guard).
 */
export async function runChannelScan(): Promise<ScanSummary> {
  const today = istToday();
  const errors: string[] = [];
  const lights: LightCandidate[] = [];

  // ── Movies: theatre (region IN) ─────────────────────────────────────────
  const listPages = await Promise.all([
    tmdbRequest<TmdbListPage>('/movie/now_playing', { region: 'IN', page: 1 }).catch(() => null),
    tmdbRequest<TmdbListPage>('/movie/now_playing', { region: 'IN', page: 2 }).catch(() => null),
    tmdbRequest<TmdbListPage>('/trending/movie/week', { page: 1 }).catch(() => null),
  ]);
  if (!listPages[0] && !listPages[1]) errors.push('movie/now_playing unavailable');
  const nowPlaying = new Map<number, TmdbListRow>();
  for (const row of [...(listPages[0]?.results ?? []), ...(listPages[1]?.results ?? [])]) {
    if (!nowPlaying.has(row.id)) nowPlaying.set(row.id, row);
  }
  for (const row of nowPlaying.values()) {
    if ((row.release_date ?? '').slice(0, 10) === today) {
      lights.push({ kind: 'movie_theatre', tmdbId: row.id, season: null, episode: null });
    }
  }

  // ── Movies: OTT (digital type 4 today) — the same IN pool + weekly trend ──
  const ottPool = [...nowPlaying.values(), ...(listPages[2]?.results ?? [])]
    .filter((row, i, all) => all.findIndex((r) => r.id === row.id) === i)
    .slice(0, 40);
  const ottResults = await mapLimit(ottPool, 8, async (row) => {
    const releaseDates = await tmdbRequest<TmdbReleaseDates>(`/movie/${row.id}/release_dates`);
    return isDigitalToday(releaseDates, today) ? row.id : null;
  });
  for (const id of ottResults) {
    if (id !== null) lights.push({ kind: 'movie_ott', tmdbId: id, season: null, episode: null });
  }

  // ── Shows: airing today + on the air ────────────────────────────────────
  const tvPages = await Promise.all([
    tmdbRequest<TmdbListPage>('/tv/airing_today', { page: 1 }).catch(() => null),
    tmdbRequest<TmdbListPage>('/tv/on_the_air', { page: 1 }).catch(() => null),
  ]);
  if (!tvPages[0] && !tvPages[1]) errors.push('tv airing lists unavailable');
  const showIds: number[] = [];
  for (const row of [...(tvPages[0]?.results ?? []), ...(tvPages[1]?.results ?? [])]) {
    if (!showIds.includes(row.id) && showIds.length < 30) showIds.push(row.id);
  }
  const showDetails = await mapLimit(showIds, 8, (id) => tmdbRequest<TmdbTvDetails>(`/tv/${id}`));

  for (const details of showDetails) {
    if (!details) continue;
    const genreIds = details.genres?.map((g) => g.id);
    // Daily-soap / news / talk — never proposed (owner rule).
    if (genreIds?.some((id) => SOAP_GENRE_IDS.has(id))) continue;
    const isAnime = isAnimeTitle(genreIds, details.original_language);
    // Series premiere today → ONE series_new row; suppress the episode rows
    // (the premiere IS the episode — two posts for one event would spam).
    if ((details.first_air_date ?? '').slice(0, 10) === today) {
      lights.push({ kind: 'series_new', tmdbId: details.id, season: null, episode: null });
      continue;
    }
    const lastEp = details.last_episode_to_air;
    const seasonNumber = lastEp?.season_number ?? 0;
    if (!seasonNumber || seasonNumber < 1) continue;
    const season = await tmdbRequest<TmdbSeason>(`/tv/${details.id}/season/${seasonNumber}`).catch(() => null);
    const eps = season?.episodes ?? [];
    if (eps.length === 0) continue;
    // Daily cadence (4+ episodes in the last 7 days) → soap, skip.
    if (isDailySoap(genreIds, eps, today)) continue;
    const todayEps = eps.filter((e) => (e.air_date ?? '').slice(0, 10) === today);
    if (todayEps.length === 0) continue;
    // Full drop: EVERY episode of the season aired today → ONE season_new row.
    if (todayEps.length === eps.length) {
      lights.push({ kind: 'season_new', tmdbId: details.id, season: seasonNumber, episode: null });
      continue;
    }
    for (const ep of todayEps) {
      lights.push({
        kind: isAnime ? 'anime_episode' : 'episode',
        tmdbId: details.id,
        season: seasonNumber,
        episode: ep.episode_number,
      });
    }
  }

  // ── Occasional anime digest (at most one proposal per 72h) ──────────────
  try {
    if (!(await hasRecentTopAiring(72))) {
      lights.push({ kind: 'anime_top_airing', tmdbId: 0, season: null, episode: null });
    }
  } catch {
    /* store unavailable — skip the digest this tick */
  }

  // ── Dedup pre-check (top_airing is throttled by hasRecentTopAiring — its
  //    featured id rotates, so the unique index must not pin it) ──────────
  const kinds = [...new Set(lights.map((l) => l.kind))];
  const keys = lights.filter((l) => l.kind !== 'anime_top_airing').map(keyOf);
  let existing = new Set<string>();
  try {
    existing = await existingCandidateKeys(keys, kinds);
  } catch (error) {
    errors.push(`dedup pre-check failed: ${error instanceof Error ? error.message : String(error)}`);
    return { proposed: 0, inserted: 0, skippedExisting: 0, errors };
  }

  const fresh = lights.filter((l) => l.kind !== 'anime_top_airing' && !existing.has(keyOf(l)));
  const digestPending = lights.some((l) => l.kind === 'anime_top_airing');

  // ── Enrichment + insert (only NEW candidates pay TMDB detail calls) ─────
  const inserts: CandidateInsert[] = [];
  const enrichResults = await mapLimit(
    fresh.filter((l) => l.kind !== 'anime_top_airing'),
    6,
    async (light) => {
      const post = await buildEnrichedPost(light.kind, light.tmdbId, light.season, light.episode);
      return toCandidateInsert(post);
    },
  );
  for (const insert of enrichResults) if (insert) inserts.push(insert);

  if (digestPending) {
    const digest = await buildEnrichedPost('anime_top_airing', 0).catch((error) => {
      errors.push(`anime_top_airing: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    });
    if (digest) inserts.push(toCandidateInsert(digest));
  }

  let inserted = 0;
  if (inserts.length > 0) {
    try {
      inserted = await insertCandidates(inserts);
    } catch (error) {
      errors.push(`insert failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  return {
    proposed: fresh.length + (digestPending ? 1 : 0),
    inserted,
    skippedExisting: lights.length - fresh.length,
    errors,
  };
}

// ── The tick's pick (release desc, popularity tie-break, top-airing last) ────

async function fetchPopularity(row: ChannelPostRow): Promise<number> {
  const path = row.media_type === 'movie' ? `/movie/${row.tmdb_id}` : `/tv/${row.tmdb_id}`;
  const details = (await tmdbRequest<{ popularity?: number }>(path)) as { popularity?: number };
  return typeof details.popularity === 'number' ? details.popularity : 0;
}

/**
 * Up to `limit` pending rows for approval this tick. Ordering: release_date
 * DESC, then TMDB popularity DESC (budgeted — popularity is fetched for at
 * most 12 rows per tick, only when one release date ties for more slots than
 * remain). anime_top_airing rows only fill slots regular rows leave free.
 */
export async function pickForApproval(limit: number): Promise<ChannelPostRow[]> {
  return pickPendingForApproval(limit, fetchPopularity, 12);
}
