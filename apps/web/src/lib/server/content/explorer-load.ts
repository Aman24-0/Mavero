import { collection, popular } from './service';
import { toMediaItem } from './presenter';
import { getTmdbAnimeMerged, type AnimeGenreConstraint } from './adapters/tmdb';
import { type CollectionFilters, type ContentType, type ContentList, type DiscoverLanguage, type LatestEpisodeInfo } from './types';
import { explorerGenreId, EXPLORER_GENRES, type ExplorerSort } from '$lib/shared/explorer-taxonomy';
import type { MediaItem } from '$data/content';

// ============================================================
// MAVERO — Explorer filtered-feed service (post Discover-redesign P5).
//
// Discover redesign P5 removed the three standalone Explorer LISTING
// routes (redirect-only to /discover?type=… now) together with their
// page loader (loadExplorerData) and the unfiltered
// spotlight/sections machinery — Discover (filter sheet + grid, mood
// chips, collections, vibe box, personal rails) owns all listing UI.
//
// What REMAINS here serves two live consumers:
//   * routes/api/explorer/feed/+server.ts — the progressive/infinite
//     filtered results feed, still used by the TV widget build
//     ($lib/tv/explorer.ts: the TV Discover page fetches
//     /api/explorer/feed?type=…&sort=top-rated) and by the Upcoming
//     page's ExplorerPage chrome (client-side Show-more continuation).
//   * routes/api/tv/home/+server.ts — formatLatestEpisodeBadge (the
//     `S2 E5 · Today` Current Airing badge copy).
//
// explorerFeed composes ONLY the existing cached TMDB paths (collection
// / popular / merged anime) — zero new backend fetching, existing
// TTL/LRU caching reused.
//
// Filter contract (the same typed contract /api/explorer/feed validates):
//   genre    — validated against the per-type Explorer genre taxonomy
//              (closed list) by the endpoint before this runs.
//   language — validated against the per-type Explorer language list.
//   sort     — closed two-value union (popular | top-rated).
//   page     — clamped to the 1..20 serving window.
// ============================================================

export type ExplorerFilters = { genre?: string; language?: DiscoverLanguage; sort?: ExplorerSort };

export type ExplorerFeedResult = {
  items: MediaItem[];
  page: number;
  hasNextPage: boolean;
  totalPages: number | undefined;
  /** Set when the upstream catalog failed (vs. genuinely empty results). */
  error?: string;
};

// The feed serves pages 1..20 — the same serving window as the old
// collection contract (MAX_COLLECTION_PAGE). One source of truth.
const MAX_EXPLORER_FEED_PAGE = 20;

export function hasExplorerFilters(filters: ExplorerFilters): boolean {
  return Boolean(filters.genre || (filters.language && filters.language !== 'all') || filters.sort);
}

function explorerErrorMessage(type: ContentType): string {
  const label = type === 'anime' ? 'Anime' : type === 'movie' ? 'Movie' : 'Series';
  return `${label} catalog is temporarily unavailable.`;
}

// ============================================================
// Filtered feed — the Explorer's progressive result pages.
//
//   movie/series → the existing collection() path with the genre id
//                  resolved per-type and the language filter passed
//                  through (getTmdbCollection's language walk).
//                  sort=top-rated routes to the EXISTING 'Top rated'
//                  collection ordering; sort=popular with no genre/
//                  language uses the EXISTING popular() service (the
//                  exact service that fed the Popular rail — the
//                  Show-more continuation is the same data).
//   anime        → the existing merged anime path with the per-side
//                  genre constraint. Language: the merged path is
//                  'ja' by construction; 'all'/'ja' are equivalent
//                  and other codes cannot reach here (closed union).
//                  sort=top-rated maps to the merged 'top-rated' mode
//                  (the same mode the Top Rated anime rail uses).
// ============================================================

export async function explorerFeed(type: ContentType, filters: ExplorerFilters, page: number): Promise<ExplorerFeedResult> {
  const safePage = Math.max(1, Math.min(page, MAX_EXPLORER_FEED_PAGE));
  try {
    if (type === 'anime') {
      const genreDef = filters.genre ? EXPLORER_GENRES.anime.find((genre) => genre.name === filters.genre) : undefined;
      const constraint: AnimeGenreConstraint | undefined = genreDef
        ? { movieGenreId: genreDef.movieId, tvGenreId: genreDef.seriesId }
        : undefined;
      const result: ContentList = await getTmdbAnimeMerged(filters.sort === 'top-rated' ? 'top-rated' : 'popularity', safePage, constraint);
      if (result.source.provider === 'fixtures') {
        return { items: [], page: safePage, hasNextPage: false, totalPages: undefined, error: explorerErrorMessage(type) };
      }
      return {
        items: result.items.map(toMediaItem),
        page: result.page ?? safePage,
        hasNextPage: result.hasNextPage,
        totalPages: undefined
      };
    }
    // Popular Show-more continuation (no genre/language narrowing):
    // the exact popular() service that fed the Popular rail — the
    // full collection state the "Show more →" CTA promises.
    if (filters.sort === 'popular' && !filters.genre && !(filters.language && filters.language !== 'all')) {
      const result = await popular(type, safePage);
      if (result.source.provider === 'fixtures') {
        return { items: [], page: safePage, hasNextPage: false, totalPages: undefined, error: explorerErrorMessage(type) };
      }
      return {
        items: result.items.map(toMediaItem),
        page: result.page ?? safePage,
        hasNextPage: result.hasNextPage,
        totalPages: undefined
      };
    }
    const genreId = filters.genre ? explorerGenreId(type, filters.genre) : undefined;
    const collectionFilters: CollectionFilters = {
      ...(genreId !== undefined ? { genre: String(genreId) } : {}),
      sort: filters.sort === 'top-rated' ? 'Top rated' : 'For you',
      ...(filters.language && filters.language !== 'all' ? { language: filters.language } : {})
    };
    const result = await collection(type, safePage, collectionFilters);
    if (result.source.provider === 'fixtures') {
      return { items: [], page: safePage, hasNextPage: false, totalPages: undefined, error: explorerErrorMessage(type) };
    }
    return {
      items: result.items.map(toMediaItem),
      page: result.page ?? safePage,
      hasNextPage: result.hasNextPage,
      totalPages: typeof result.totalPages === 'number' ? Math.min(Math.max(result.totalPages, safePage), MAX_EXPLORER_FEED_PAGE) : undefined
    };
  } catch {
    return { items: [], page: safePage, hasNextPage: false, totalPages: undefined, error: explorerErrorMessage(type) };
  }
}

/**
 * Latest-episode badge text for a Current Airing card: `S2 E5`, made a
 * touch friendlier with an HONEST air-date suffix (`· Today`,
 * `· Yesterday`, `· Nov 6`). Date-only labels are air-date FACTS — unlike
 * relative times ("2h ago") they cannot drift into a lie while the SSR
 * result sits in the rail's 30-min TTL / stale-while-revalidate cache.
 * Anything unexpected (future dates, malformed dates) degrades to the
 * plain `S2 E5` form — the badge never blocks on this helper.
 *
 * Consumer: /api/tv/home (the TV widget's home payload).
 */
export function formatLatestEpisodeBadge(info: LatestEpisodeInfo): string {
  const base = `S${info.seasonNumber} E${info.episodeNumber}`;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(info.airDate)) return base;
  const airDate = new Date(`${info.airDate}T00:00:00`);
  if (Number.isNaN(airDate.getTime())) return base;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const dayDiff = Math.round((today.getTime() - airDate.getTime()) / (1000 * 60 * 60 * 24));
  if (dayDiff === 0) return `${base} · Today`;
  if (dayDiff === 1) return `${base} · Yesterday`;
  if (dayDiff > 1 && dayDiff <= 30) {
    return `${base} · ${new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(airDate)}`;
  }
  return base;
}
