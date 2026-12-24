// ============================================================================
// Admin-only lookup API for the Channel manual post.
//
// POST /api/admin/channel-lookup   (requireAdmin)
//
//   { mode: 'search', query }  → TMDB search (movie + tv rows, top 8) for the
//                                manual-post picker. A pure-number query is
//                                treated as a direct TMDB id (both types probed).
//   { mode: 'preview', tmdbId, kind, season?, episode? } → the FULL enriched
//                                post (caption HTML, backdrop, watch URL,
//                                trailer) for the sheet preview + Send Post.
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
  episode: number | null,
): string | null {
  if (kind === 'season_new' && (!season || season < 1)) return 'season_new needs a season number.';
  if (kind === 'episode' || kind === 'anime_episode') {
    if (!season || season < 1 || !episode || episode < 1) return 'episode posts need season + episode numbers.';
  }
  return null;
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

  if (mode === 'preview') {
    const tmdbId = Number(body.tmdbId);
    const kind = body.kind;
    const season = body.season === undefined || body.season === null || body.season === '' ? null : Number(body.season);
    const episode = body.episode === undefined || body.episode === null || body.episode === '' ? null : Number(body.episode);
    if (!Number.isInteger(tmdbId) || tmdbId < 1 || tmdbId > 999999999999) {
      return json({ ok: false, error: 'Invalid TMDB id.' }, { status: 400 });
    }
    if (!isManualPostKind(kind)) return json({ ok: false, error: 'Unsupported post kind.' }, { status: 400 });
    const invalid = validateSeasonEpisode(kind, season, episode);
    if (invalid) return json({ ok: false, error: invalid }, { status: 400 });
    try {
      const post = await buildEnrichedPost(kind, tmdbId, season, episode);
      return json({
        ok: true,
        preview: {
          kind: post.kind,
          tmdbId: post.tmdbId,
          mediaType: post.mediaType,
          season: post.season,
          episode: post.episode,
          title: post.title,
          caption: post.caption,
          backdropUrl: post.backdropUrl,
          trailerUrl: post.trailerUrl,
          watchUrl: post.watchUrl,
          releaseDate: post.releaseDate,
        },
      });
    } catch (error) {
      return json({ ok: false, error: error instanceof Error ? error.message : 'Preview failed.' }, { status: 502 });
    }
  }

  return json({ ok: false, error: 'Unknown mode.' }, { status: 400 });
};
