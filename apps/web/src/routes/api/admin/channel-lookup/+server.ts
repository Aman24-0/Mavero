// ============================================================================
// Admin-only lookup API for the Channel manual post.
//
// POST /api/admin/channel-lookup   (requireAdmin)
//
//   { mode: 'search', query }  → TMDB search (movie + tv rows, top 8) for the
//                                manual-post picker. A pure-number query is
//                                treated as a direct TMDB id (both types probed).
//   { mode: 'list-episodes', tmdbId, season } → the season's episode list
//                                (number, name, air date) for the EPISODE
//                                MULTI-SELECT checkboxes (owner rule,
//                                2026-12-25: one manual post can list several
//                                episodes that drop together).
//   { mode: 'preview', tmdbId, kind, season?, episodes? | episode?, source? }
//                                → the FULL enriched post (caption HTML,
//                                backdrop, watch URL, trailer) for the sheet
//                                preview + Send Post. `episodes` (array) is
//                                the multi-episode form; the legacy scalar
//                                `episode` keeps working. `source` (code —
//                                ts/pt/ds/mt/vb/ne/cp/cb) appends the
//                                forced-source segment to the built watch
//                                URL; unknown codes are ignored.
//
// The preview is built by the SAME builder the scanner uses, so what the
// admin sees is byte-identical to what the channel will render. Requires
// season ≥ 1 for season_new and season + episode ≥ 1 for the episode kinds.
// All TMDB traffic goes through the shared content-layer client
// (tmdbRequest — one credential path, timeout + error mapping).
// ============================================================================

import { json } from '@sveltejs/kit';
import { requireAdmin } from '$lib/server/streaming/admin-auth';
import { tmdbRequest } from '$lib/server/content/adapters/tmdb';
import type { RequestHandler } from './$types';
import { buildEnrichedPost } from '$lib/server/channel/scanner';
import { isManualPostKind } from '$lib/server/channel/caption';
import { SOURCE_CODES } from '$lib/shared/source-codes';

type SearchResult = {
  tmdbId: number;
  mediaType: 'movie' | 'tv';
  title: string;
  year: string | null;
  backdropPath: string | null;
};

type TmdbSearchRow = {
  id: number;
  media_type?: string;
  title?: string;
  name?: string;
  release_date?: string;
  first_air_date?: string;
  backdrop_path?: string | null;
};

type TmdbSearchPage = { results?: TmdbSearchRow[] };

type TmdbMinimal = {
  id: number;
  title?: string;
  name?: string;
  release_date?: string;
  first_air_date?: string;
  backdrop_path?: string | null;
};

async function searchMoviesAndShows(query: string): Promise<SearchResult[]> {
  const body = await tmdbRequest<TmdbSearchPage>('/search/multi', { query, include_adult: false, page: 1 });
  return (body.results ?? [])
    .filter((row) => row.media_type === 'movie' || row.media_type === 'tv')
    .slice(0, 8)
    .map((row) => ({
      tmdbId: row.id,
      mediaType: row.media_type === 'tv' ? ('tv' as const) : ('movie' as const),
      title: row.title ?? row.name ?? `TMDB ${row.id}`,
      year: (row.release_date ?? row.first_air_date ?? '').slice(0, 4) || null,
      backdropPath: row.backdrop_path ?? null,
    }));
}

async function searchById(id: number): Promise<SearchResult[]> {
  const results: SearchResult[] = [];
  const movie = await tmdbRequest<TmdbMinimal>(`/movie/${id}`).catch(() => null);
  if (movie?.id) {
    results.push({
      tmdbId: movie.id,
      mediaType: 'movie',
      title: movie.title ?? `TMDB ${id}`,
      year: (movie.release_date ?? '').slice(0, 4) || null,
      backdropPath: movie.backdrop_path ?? null,
    });
  }
  const show = await tmdbRequest<TmdbMinimal>(`/tv/${id}`).catch(() => null);
  if (show?.id) {
    results.push({
      tmdbId: show.id,
      mediaType: 'tv',
      title: show.name ?? `TMDB ${id}`,
      year: (show.first_air_date ?? '').slice(0, 4) || null,
      backdropPath: show.backdrop_path ?? null,
    });
  }
  return results;
}

function validateSeasonEpisode(
  kind: string,
  season: number | null,
  episodes: number[],
): string | null {
  if (kind === 'season_new' && (!season || season < 1)) return 'season_new needs a season number.';
  if (kind === 'episode' || kind === 'anime_episode') {
    if (!season || season < 1 || episodes.length === 0) return 'episode posts need a season and at least one episode.';
    if (episodes.some((n) => !Number.isInteger(n) || n < 1 || n > 9999)) return 'Episode numbers must be integers between 1 and 9999.';
    if (episodes.length > 30) return 'A post can list at most 30 episodes.';
  }
  return null;
}

/** Normalizes the request's episode selection: scalar (legacy) + array → deduped ascending list. */
function parseEpisodeSelection(body: Record<string, unknown>): number[] {
  const out: number[] = [];
  if (Array.isArray(body.episodes)) {
    for (const value of body.episodes) {
      const n = Number(value);
      if (Number.isInteger(n) && n >= 1) out.push(n);
    }
  }
  const scalar = body.episode === undefined || body.episode === null || body.episode === '' ? null : Number(body.episode);
  if (scalar !== null && Number.isInteger(scalar) && scalar >= 1) out.push(scalar);
  return [...new Set(out)].sort((a, b) => a - b);
}

export const POST: RequestHandler = async ({ request, locals }) => {
  await requireAdmin(locals, { redirectTo: '/admin/channel' });

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return json({ ok: false, error: 'Invalid JSON body.' }, { status: 400 });
  }

  const mode = typeof body.mode === 'string' ? body.mode : '';

  if (mode === 'search') {
    const query = typeof body.query === 'string' ? body.query.trim() : '';
    if (!query) return json({ ok: false, error: 'Type a title or a TMDB id.' }, { status: 400 });
    try {
      const results = /^\d{1,20}$/.test(query) ? await searchById(Number(query)) : await searchMoviesAndShows(query);
      return json({ ok: true, results });
    } catch (error) {
      return json({ ok: false, error: error instanceof Error ? error.message : 'Search failed.' }, { status: 502 });
    }
  }

  if (mode === 'list-episodes') {
    const tmdbId = Number(body.tmdbId);
    const season = Number(body.season);
    if (!Number.isInteger(tmdbId) || tmdbId < 1 || tmdbId > 999999999999) {
      return json({ ok: false, error: 'Invalid TMDB id.' }, { status: 400 });
    }
    if (!Number.isInteger(season) || season < 0 || season > 999) {
      return json({ ok: false, error: 'Invalid season number.' }, { status: 400 });
    }
    try {
      const payload = await tmdbRequest<{ episodes?: Array<{ episode_number: number; name?: string | null; air_date?: string | null }> }>(`/tv/${tmdbId}/season/${season}`);
      const episodes = (payload.episodes ?? []).map((e) => ({
        episode: e.episode_number,
        name: e.name ?? null,
        airDate: (e.air_date ?? '').slice(0, 10) || null,
      }));
      return json({ ok: true, episodes });
    } catch (error) {
      return json({ ok: false, error: error instanceof Error ? error.message : 'Could not load the episode list.' }, { status: 502 });
    }
  }

  if (mode === 'preview') {
    const tmdbId = Number(body.tmdbId);
    const kind = body.kind;
    const season = body.season === undefined || body.season === null || body.season === '' ? null : Number(body.season);
    // MULTI-EPISODE (owner rule, 2026-12-25): `episodes` (array) is the
    // multi-select form; the legacy scalar `episode` keeps working and both
    // may arrive — merged, deduped, ascending.
    const episodes = parseEpisodeSelection(body);
    // Forced-source code (owner spec, 2026-12-25): 'auto'/absent → no code;
    // an unknown code is ignored (code-less URL) — never an error.
    const sourceRaw = typeof body.source === 'string' ? body.source : '';
    const source = sourceRaw && sourceRaw !== 'auto' ? sourceRaw : null;
    if (!Number.isInteger(tmdbId) || tmdbId < 1 || tmdbId > 999999999999) {
      return json({ ok: false, error: 'Invalid TMDB id.' }, { status: 400 });
    }
    if (!isManualPostKind(kind)) return json({ ok: false, error: 'Unsupported post kind.' }, { status: 400 });
    const invalid = validateSeasonEpisode(kind, season, episodes);
    if (invalid) return json({ ok: false, error: invalid }, { status: 400 });
    try {
      const [firstEpisode, ...moreEpisodes] = episodes;
      const post = await buildEnrichedPost(kind, tmdbId, season, firstEpisode ?? null, { moreEpisodes, sourceCode: source });
      return json({
        ok: true,
        preview: {
          kind: post.kind,
          tmdbId: post.tmdbId,
          mediaType: post.mediaType,
          season: post.season,
          episode: post.episode,
          episodeList: post.episodeList,
          title: post.title,
          caption: post.caption,
          backdropUrl: post.backdropUrl,
          trailerUrl: post.trailerUrl,
          watchUrl: post.watchUrl,
          releaseDate: post.releaseDate,
        },
        sourceCodes: SOURCE_CODES,
      });
    } catch (error) {
      return json({ ok: false, error: error instanceof Error ? error.message : 'Preview failed.' }, { status: 502 });
    }
  }

  return json({ ok: false, error: 'Unknown mode.' }, { status: 400 });
};
