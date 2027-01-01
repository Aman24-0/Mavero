// ============================================================
// MAVERO — Discover redesign P1: the server-side filter query.
//
// discoverFilter() answers the Discover results grid: a normalized,
// closed-list-validated filter (type / genres include-exclude /
// keywords / year / rating / votes / runtime / language / sort)
// mapped onto the TMDB /discover/{movie,tv} legs + the ESTABLISHED
// anime definition (genre 16 + 'ja' — the animation+ja rule the rest
// of the app already uses; never a new definition).
//
// CLOSED LISTS — the browser never sends raw TMDB values:
//   - genres: ids validated against the shared taxonomy
//     ($lib/shared/discover-taxonomy DISCOVER_GENRE_IDS);
//   - keywords: ids validated as DIGITS (the UI sends ids from the
//     shipped taxonomy; the keyword space itself is large, so digit
//     validation is the honest server-side gate);
//   - language: the closed DISCOVER_FILTER_LANGUAGES union;
//   - sort: popularity | rating | newest;
//   - type: all | movie | tv | anime.
// No arbitrary string ever reaches a TMDB query parameter.
//
// TMDB MAPPING TABLE (query param → TMDB param):
//   type=movie     → /discover/movie  sort_by popularity.desc |
//                    vote_average.desc (vote_count.gte floor ≥250) |
//                    primary_release_date.desc (+ release_date.lte=today)
//   type=tv        → /discover/tv     first_air_date.desc for newest
//   type=anime     → the established anime definition: BOTH legs with
//                    with_genres=16 + with_original_language=ja
//                    (user genres intersected per row, PLUS — ITEM 4 —
//                    one EXTRA leg per user genre with
//                    with_genres="16,<genre>" + ja, bounded to 3, so the
//                    user's genre is IN the query instead of a page-1
//                    per-row intersection that emptied anime + genre). The language
//                    dimension is HONEST: the anime catalog is Japanese
//                    by construction, so a non-ja language filter returns
//                    an empty result (type=anime) / skips the anime legs
//                    (type=all) — a language filter can never leak
//                    Japanese-origin anime.
//   genres         → with_genres (pipe-joined = OR)
//   excludeGenres  → without_genres (pipe-joined)
//   keywords       → with_keywords (pipe-joined = OR)
//   yearFrom/To    → movie: primary_release_date.gte/lte
//                    tv:    first_air_date.gte/lte
//                    (YYYY-01-01 / YYYY-12-31)
//   minRating      → vote_average.gte
//   minVotes       → vote_count.gte
//   maxVotes       → vote_count.lte (the Hidden gems ceiling)
//   runtimeMax     → with_runtime.lte — MOVIES ONLY (TMDB tv discover
//                    has no runtime filter; ignored for tv/anime)
//   language       → with_original_language
//   provider       → with_watch_providers + watch_region IN + flatrate
//                    (ITEM 7 — the SAME provider mechanism the rail
//                    endpoint uses; a provider KEY from the India list,
//                    resolved to the TMDB id, applied on EVERY leg)
//   sort           → see sort_by above; 'rating' raises the vote floor
//   page           → TMDB page (capped at 500, TMDB's own limit)
//
// type=all runs the movie + tv + anime legs of the SAME page N and
// INTERLEAVES them (popularity order, deduped by canonical id) —
// a stable merged list, sliced to FILTER_PAGE_SIZE per page. Legs are
// disjoint by construction (anime rows are excluded from the movie/tv
// legs and re-added by the anime legs), so the sum of leg totals is
// the merged total estimate and the max of leg totalPages bounds the
// merged pagination.
//
// ADULT: the filter surface is a NORMAL catalog surface — every leg
// carries the established Phase 3/6 exclusion + classification
// (getTmdbDiscoverLeg), and Adult Mode never injects adult titles
// into normal rails. `canAccessAdult` is accepted for contract parity
// with discoverRail exactly like the rail endpoint accepts it; it
// does not (and must never) widen this surface.
//
// CACHE: the merged result is cached in the shared content cache with
// the same short listPolicy as the other discover helpers; the route
// additionally exposes a public CDN cache header (the response is
// user-state-free — adult-free unconditionally, never per-user).
// FINAL POLISH F2 — a shared L2 sits IN FRONT of the in-memory cache:
// Upstash Redis `mavero:discover:filter:v1:<cacheKey>`, TTL ~15 min,
// fail-soft (Redis missing/down → behave exactly as today). ONLY the
// shared TMDB merge is cached there — it never carries the `exclude` /
// personalisation-dependent payloads (those are per-device post-filters
// applied AFTER this cache and stay in-memory only).
//
// KEYWORD RESOLVER: resolveKeywordIdByName() is the tiny name→id
// helper (in-memory cache + TMDB /search/keyword) used by the mood
// bundles in a later phase; P1 ships verified ids as constants.
//
// P2 — PRESETS: parseDiscoverFilter also accepts `mood=<id>` and
// `collection=<id>`. The id is validated against the SHARED taxonomy
// maps (unknown id → 400 — the server never silently rewrites a
// filter) and the bundle expands onto the explicit params through the
// SAME mergeDiscoverBundleFilter() implementation the client URL parse
// uses: list params (genres / keywords …) UNION with the bundle's,
// explicitly-provided scalars WIN the bundle's, sort explicit-non-
// default > bundle > popularity. The `applied` echo carries the
// preset id. The cache key stays the MERGED filter fields — two
// presets that merge identically share one cache entry (correct: same
// query, same result); applied (with the ids) is built per request.
//
// P2 — RAILS: discoverFilterRail() is the small cached helper for the
// default-view collection rails + Hidden gems: page 1 forced, items
// capped to a rail-sized list, served through the SAME pipeline (no
// second TMDB pipeline) and the same short in-memory TTL; the route's
// public cache header covers it (user-state-free payload).
// ============================================================

import { getOrSet } from './cache';
import { getTmdbDiscoverLeg, resolveProviderIdByKey, tmdbRequest } from './adapters/tmdb';
import { isDiscoverSectionBase, type DiscoverSectionBase } from './discover-section-base';
import type { NormalizedMediaItem } from './types';
import { ANIME_EXCLUSION_POLICY_KEY } from '$lib/shared/anime-classification';
import { canonicalKey } from './discover-dedup';
// FINAL POLISH F2 — the shared Upstash Redis L2 in front of the
// in-memory filter cache (the in-memory getOrSet is per lambda
// instance). Fail-soft: Redis missing/down behaves exactly as today.
import { getJson, redisConfigured, setJson } from '$lib/server/redis';
import {
  isDiscoverFilterLanguage,
  isDiscoverFilterSort,
  DISCOVER_COLLECTION_BY_ID,
  DISCOVER_GENRE_IDS,
  DISCOVER_GENRES,
  DISCOVER_MOOD_BY_ID,
  mergeDiscoverBundleFilter,
  type DiscoverFilterPreset,
  type DiscoverFilterSort,
  type DiscoverFilterType
} from '$lib/shared/discover-taxonomy';

/** Visible page size of the results grid (the TMDB natural page). */
export const FILTER_PAGE_SIZE = 20;
/** TMDB's own hard cap on discover pagination. */
export const FILTER_MAX_PAGE = 500;
/** Max ids accepted per id list (bounded abuse surface). */
const MAX_GENRE_IDS = 12;
const MAX_KEYWORD_IDS = 10;
/** P4 — the `exclude` param: max canonical ids accepted (the client's
 *  not-interested list is capped at 200 device-side; 300 keeps headroom). */
const MAX_EXCLUDE_IDS = 300;
/** P4 — canonical id shape: "movie:550", "series:1399", "anime:…"
 *  (the SAME shape /api/discover/rail's exclude param accepts; 'tv' is
 *  tolerated as an alias of 'series'). */
const EXCLUDE_ID_PATTERN = /^(movie|series|anime|tv):\d{1,7}$/;
/** The anime base genre (Animation) — the established anime definition. */
const ANIME_GENRE_ID = 16;
/** ITEM 4 — max user genres put INTO the per-genre anime legs (bounded
 *  fan-out: 3 genres → up to 6 extra TMDB legs). */
const MAX_ANIME_GENRE_LEGS = 3;
/** ITEM 7 — the provider param shape (the SAME rule the rail endpoint
 *  applies to its provider param: non-empty, trimmed, ≤ 80 chars). */
const MAX_PROVIDER_KEY_LENGTH = 80;

/** The genre-kind map the per-genre anime legs use to decide which TMDB
 *  side carries each id (movie-only ids are never sent to /discover/tv
 *  and vice versa — an unknown genre id would silently empty the leg). */
const DISCOVER_GENRE_KIND_BY_ID: ReadonlyMap<number, 'movie' | 'tv' | 'both'> = new Map(
  DISCOVER_GENRES.map((genre) => [genre.id, genre.kind])
);

export type ParsedDiscoverFilter = {
  type: DiscoverFilterType;
  /** Include genres (OR) — real TMDB genre ids from the closed taxonomy. */
  genreIds: number[];
  /** Excluded genres (without_genres). */
  excludeGenreIds: number[];
  /** Include keywords (OR) — digit-validated TMDB keyword ids. */
  keywordIds: number[];
  /** Excluded keywords (without_keywords) — the tags row shares the
   *  genre row's 3-state include/exclude contract. */
  excludeKeywordIds: number[];
  yearFrom: number | null;
  yearTo: number | null;
  minRating: number | null;
  minVotes: number | null;
  /** Vote ceiling (vote_count.lte) — the Hidden gems window. */
  maxVotes: number | null;
  /** Movies-only runtime ceiling in minutes. */
  runtimeMax: number | null;
  language: string | null;
  sort: DiscoverFilterSort;
  page: number;
  /** P2 — the expanded preset id (echoed in `applied`; null on a
   *  manual filter). Mood wins when both keys are provided. */
  mood: string | null;
  collection: string | null;
  /** P4 — canonical ids ("movie:550") dropped from the result pages
   *  AFTER the merge (device-local not-interested list). NEVER part of
   *  the cache key (the TMDB fetch is user-state-free; the exclusion
   *  is a per-request post-filter with bounded continuation). */
  excludeIds: string[];
  /** ITEM 7 — the India OTT provider filter: a provider KEY from
   *  /api/discover/providers (the SAME vocabulary the rail endpoint's
   *  provider param accepts). Resolved to the TMDB provider id in
   *  discoverFilter() and applied as with_watch_providers on EVERY
   *  requested leg (watch_region IN + flatrate, exactly like the rail). */
  providerKey: string | null;
  /** A3 (owner audit round 5) — the SECTION dimension: a batch section's
   *  TMDB base constraint applied on top of the user's filters (the explore
   *  page's sheet dims the rail endpoint cannot express). Closed union =
   *  the SAME two sections the rail endpoint serves as batch rails
   *  (theatre / new-ott); null = the plain grid. Echoed in `applied`. */
  section: DiscoverSectionBase | null;
};

export type DiscoverFilterParseError = { code: string; message: string };

export type DiscoverFilterParseResult =
  | { ok: true; value: ParsedDiscoverFilter }
  | { ok: false; error: DiscoverFilterParseError };

export type DiscoverFilterQueryResult = {
  items: NormalizedMediaItem[];
  page: number;
  totalPages: number;
  totalResults: number;
  hasNextPage: boolean;
  /** The normalized filter actually applied (echoed to the UI summary). */
  applied: ParsedDiscoverFilter;
  /** True when EVERY requested leg failed upstream — the route surfaces
   *  it as the established "section unavailable" convention (ok:true +
   *  error marker; never fixtures, never a partial lie). */
  upstreamError: boolean;
};

type ParseFailure = { ok: false; error: DiscoverFilterParseError };

function isParseFailure(value: number[] | number | null | ParseFailure | undefined): value is ParseFailure {
  return typeof value === 'object' && value !== null && 'ok' in value && (value as ParseFailure).ok === false;
}

function fail(code: string, message: string): ParseFailure {
  return { ok: false, error: { code, message } };
}

function parseIdList(value: string | null, cap: number): number[] | ParseFailure {
  if (!value) return [];
  const ids: number[] = [];
  for (const raw of value.split(',')) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (!/^\d{1,7}$/.test(trimmed)) return fail('INVALID_ID', 'Filter id lists accept numeric ids only.');
    const id = Number(trimmed);
    if (ids.includes(id)) continue;
    ids.push(id);
    if (ids.length >= cap) break;
  }
  return ids;
}

function parseYear(value: string | null): number | null | ParseFailure {
  if (!value) return null;
  if (!/^\d{4}$/.test(value)) return fail('INVALID_YEAR', 'Years are 4-digit numbers.');
  const year = Number(value);
  const cap = new Date().getFullYear() + 1;
  if (year < 1900 || year > cap) return fail('INVALID_YEAR', `Years must be between 1900 and ${cap}.`);
  return year;
}

function parseBounded(value: string | null, min: number, max: number, code: string, message: string): number | null | ParseFailure {
  if (!value) return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) return fail(code, message);
  return parsed;
}

/** Strict server-side parse of the filter query params. ANY invalid
 *  value is a 400 — the server never silently rewrites a filter. */
export function parseDiscoverFilter(url: URL): DiscoverFilterParseResult {
  const params = url.searchParams;
  const typeRaw = params.get('type') ?? 'all';
  if (typeRaw !== 'all' && typeRaw !== 'movie' && typeRaw !== 'tv' && typeRaw !== 'anime') {
    return fail('INVALID_TYPE', 'Unknown Discover filter type.');
  }
  const type: DiscoverFilterType = typeRaw;

  const genres = parseIdList(params.get('genres'), MAX_GENRE_IDS);
  if (isParseFailure(genres)) return genres;
  for (const id of genres) {
    if (!DISCOVER_GENRE_IDS.includes(id)) return fail('INVALID_GENRE', 'Unknown genre id.');
  }
  const excludeGenres = parseIdList(params.get('excludeGenres'), MAX_GENRE_IDS);
  if (isParseFailure(excludeGenres)) return excludeGenres;
  for (const id of excludeGenres) {
    if (!DISCOVER_GENRE_IDS.includes(id)) return fail('INVALID_GENRE', 'Unknown excluded genre id.');
  }
  const keywords = parseIdList(params.get('keywords'), MAX_KEYWORD_IDS);
  if (isParseFailure(keywords)) return keywords;
  const excludeKeywords = parseIdList(params.get('excludeKeywords'), MAX_KEYWORD_IDS);
  if (isParseFailure(excludeKeywords)) return excludeKeywords;

  const yearFrom = parseYear(params.get('yearFrom'));
  if (isParseFailure(yearFrom)) return yearFrom;
  const yearTo = parseYear(params.get('yearTo'));
  if (isParseFailure(yearTo)) return yearTo;
  if (yearFrom !== null && yearTo !== null && yearFrom > yearTo) {
    return fail('INVALID_YEAR', 'yearFrom must not exceed yearTo.');
  }

  const minRating = parseBounded(params.get('minRating'), 0, 10, 'INVALID_RATING', 'minRating must be between 0 and 10.');
  if (isParseFailure(minRating)) return minRating;
  const minVotes = parseBounded(params.get('minVotes'), 0, 500000, 'INVALID_VOTES', 'minVotes is out of range.');
  if (isParseFailure(minVotes)) return minVotes;
  const maxVotes = parseBounded(params.get('maxVotes'), 0, 500000, 'INVALID_VOTES', 'maxVotes is out of range.');
  if (isParseFailure(maxVotes)) return maxVotes;
  const runtimeMax = parseBounded(params.get('runtimeMax'), 30, 300, 'INVALID_RUNTIME', 'runtimeMax must be between 30 and 300 minutes.');
  if (isParseFailure(runtimeMax)) return runtimeMax;

  const languageRaw = params.get('language');
  if (languageRaw !== null && languageRaw !== '' && !isDiscoverFilterLanguage(languageRaw)) {
    return fail('INVALID_LANGUAGE', 'Unknown language filter.');
  }
  const sortRaw = params.get('sort') ?? 'popularity';
  if (!isDiscoverFilterSort(sortRaw)) return fail('INVALID_SORT', 'Unknown sort value.');
  const pageRaw = Number(params.get('page') ?? 1);
  if (!Number.isFinite(pageRaw) || pageRaw < 1 || pageRaw > FILTER_MAX_PAGE) {
    return fail('INVALID_PAGE', `page must be between 1 and ${FILTER_MAX_PAGE}.`);
  }

  // P4 — the device-local not-interested list rides the SAME exclude
  // shape /api/discover/rail accepts (comma canonical ids). Invalid
  // entries are a 400 (the server never silently rewrites a filter).
  const excludeIds: string[] = [];
  const excludeRaw = params.get('exclude') ?? '';
  if (excludeRaw) {
    for (const raw of excludeRaw.split(',')) {
      const trimmed = raw.trim();
      if (!trimmed) continue;
      if (trimmed.length > 40 || !EXCLUDE_ID_PATTERN.test(trimmed)) {
        return fail('INVALID_EXCLUDE', 'exclude accepts canonical ids like movie:550,series:1399.');
      }
      if (excludeIds.includes(trimmed)) continue;
      excludeIds.push(trimmed);
      if (excludeIds.length >= MAX_EXCLUDE_IDS) break;
    }
  }

  // ITEM 7 — the provider filter (a provider key from the closed
  // /api/discover/providers vocabulary — the SAME rule the rail endpoint
  // applies: non-empty, trimmed, length-capped; the KEY is resolved to
  // the TMDB provider id later, in discoverFilter()).
  const providerRaw = params.get('provider') ?? '';
  const providerKey = providerRaw.trim().length > 0 && providerRaw.trim().length <= MAX_PROVIDER_KEY_LENGTH
    ? providerRaw.trim()
    : null;

  // A3 — the SECTION dimension: the two batch sections only (the SAME
  // closed union the rail endpoint's batch rails use — anything else is
  // the usual 400; the server never silently rewrites a filter). The
  // union + the leg params live in ./discover-section-base (ONE shared
  // source with the TMDB leg).
  const sectionRaw = params.get('section') ?? '';
  let section: DiscoverSectionBase | null = null;
  if (sectionRaw) {
    if (!isDiscoverSectionBase(sectionRaw)) {
      return fail('INVALID_SECTION', 'Unknown Discover section.');
    }
    section = sectionRaw;
  }

  // P2 presets — BOTH keys may be present on a hand-crafted URL; the
  // mood wins (the same precedence the client URL parse applies).
  // Unknown ids are a hard 400: the server never silently rewrites a
  // filter, and a valid id guarantees the bundle is taxonomy-only.
  const moodRaw = params.get('mood');
  const collectionRaw = params.get('collection');
  let preset: DiscoverFilterPreset | null = null;
  if (moodRaw) {
    if (!DISCOVER_MOOD_BY_ID.has(moodRaw)) return fail('UNKNOWN_MOOD', 'Unknown mood id.');
    preset = { kind: 'mood', id: moodRaw };
  } else if (collectionRaw) {
    if (!DISCOVER_COLLECTION_BY_ID.has(collectionRaw)) return fail('UNKNOWN_COLLECTION', 'Unknown collection id.');
    preset = { kind: 'collection', id: collectionRaw };
  }

  const parsed: ParsedDiscoverFilter = {
    type,
    genreIds: genres,
    excludeGenreIds: excludeGenres,
    keywordIds: keywords,
    excludeKeywordIds: excludeKeywords,
    yearFrom,
    yearTo,
    minRating,
    minVotes,
    maxVotes,
    runtimeMax,
    language: languageRaw && languageRaw !== '' ? languageRaw : null,
    sort: sortRaw,
    page: Math.floor(pageRaw),
    mood: null,
    collection: null,
    excludeIds,
    providerKey,
    section
  };
  if (!preset) return { ok: true, value: parsed };
  // Expand the bundle onto the explicit params — the SAME shared merge
  // implementation the client URL parse uses (lists union, explicit
  // scalars win, sort explicit-non-default > bundle > popularity).
  const bundle = preset.kind === 'mood' ? DISCOVER_MOOD_BY_ID.get(preset.id) : DISCOVER_COLLECTION_BY_ID.get(preset.id);
  if (!bundle) return { ok: true, value: parsed };
  return {
    ok: true,
    value: {
      ...parsed,
      ...mergeDiscoverBundleFilter(bundle.filter, parsed),
      mood: preset.kind === 'mood' ? preset.id : null,
      collection: preset.kind === 'collection' ? preset.id : null
    }
  };
}

// ------------------------------------------------------------
// Keyword NAME → ID resolver (tiny, in-memory cached).
// The UI sends keyword IDs from the shipped taxonomy; this helper
// exists for the mood bundles (later phases) and for verifying new
// tag candidates before they enter the taxonomy.
// ------------------------------------------------------------
type TmdbKeywordSearch = { results?: Array<{ id?: number; name?: string }> };

const keywordIdCache = new Map<string, number | null>();

export async function resolveKeywordIdByName(name: string): Promise<number | null> {
  const trimmed = name.trim().toLowerCase();
  if (!trimmed) return null;
  const cached = keywordIdCache.get(trimmed);
  if (cached !== undefined) return cached;
  try {
    const { value: resolved } = await getOrSet(`tmdb:keyword-id:${trimmed}`, { ttlMs: 1000 * 60 * 60 * 24 }, async () => {
      const search = await tmdbRequest<TmdbKeywordSearch>('/search/keyword', { query: trimmed });
      const hit = (search.results ?? []).find(
        (row) => typeof row.id === 'number' && row.id > 0 && typeof row.name === 'string' && row.name.trim().toLowerCase() === trimmed
      );
      return hit ? hit.id : null;
    });
    const result = resolved ?? null;
    keywordIdCache.set(trimmed, result);
    return result;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------
// Leg composition.
// ------------------------------------------------------------

function pipeJoin(ids: number[]): string | undefined {
  return ids.length > 0 ? ids.join('|') : undefined;
}

type DiscoverLeg = Awaited<ReturnType<typeof getTmdbDiscoverLeg>>;

const emptyLeg = (page: number): DiscoverLeg => ({ items: [], page, totalPages: page, totalResults: 0 });

/** Fail-soft leg outcome: a failed leg contributes an EMPTY leg so the
 *  merge always has a leg object to read, and `failed` lets the caller
 *  report upstreamError when EVERY requested leg failed. */
type LegOutcome = { failed: false; leg: DiscoverLeg } | { failed: true; leg: DiscoverLeg };

async function runLeg(
  filters: ParsedDiscoverFilter,
  overrides: { mediaType: 'movie' | 'series'; anime?: boolean; skipRuntime?: boolean; animeWithGenres?: string; sectionBase?: DiscoverSectionBase },
  providerId: string | undefined
): Promise<LegOutcome> {
  try {
    const leg = await getTmdbDiscoverLeg({
      mediaType: overrides.mediaType,
      withGenres: pipeJoin(filters.genreIds),
      withoutGenres: pipeJoin(filters.excludeGenreIds),
      withKeywords: pipeJoin(filters.keywordIds),
      withoutKeywords: pipeJoin(filters.excludeKeywordIds),
      withOriginalLanguage: filters.language ?? undefined,
      yearFrom: filters.yearFrom ?? undefined,
      yearTo: filters.yearTo ?? undefined,
      minRating: filters.minRating ?? undefined,
      minVotes: filters.minVotes ?? undefined,
      maxVotes: filters.maxVotes ?? undefined,
      runtimeMax: overrides.skipRuntime ? undefined : (filters.runtimeMax ?? undefined),
      sort: filters.sort,
      page: filters.page,
      anime: overrides.anime,
      animeWithGenres: overrides.animeWithGenres,
      sectionBase: overrides.sectionBase,
      withWatchProviders: providerId
    });
    return { failed: false, leg };
  } catch {
    // Fail-soft per leg: one unavailable upstream half never blanks the
    // whole merged page. upstreamError is reported only when EVERY
    // requested leg failed (the "section unavailable" convention).
    return { failed: true, leg: emptyLeg(filters.page) };
  }
}

/** User genre intersection post-filter for the anime legs: TMDB cannot
 *  express genre16 AND (user genres OR-list) in one with_genres value,
 *  so the anime definition queries 16 (+ ja) and the intersection is
 *  applied per row. Rows without genre ids cannot be verified to match
 *  and are dropped (conservative; list rows always carry genre_ids). */
function intersectsUserGenres(item: NormalizedMediaItem, genreIds: number[]): boolean {
  return (item.tmdbGenreIds ?? []).some((id) => genreIds.includes(id));
}

// -----------------------------------------------------------
// FINAL POLISH F2 — the SHARED L2 (Upstash Redis) in front of the
// in-memory filter cache.
//
// The in-memory getOrSet cache is per lambda instance; on Netlify a
// cold instance re-runs the full TMDB merge even though a warm one
// just computed it. The L2 gives EVERY instance (and the CDN-miss
// tail) the same warm payload:
//   key   — `mavero:discover:filter:v1:<the SAME cacheKey the
//           in-memory layer uses>` (the key carries NO device state);
//   TTL   — 15 minutes (matches the route's s-maxage window);
//   scope — ONLY the shared TMDB merge result. The `exclude` /
//           personalisation-dependent payloads are per-device
//           post-filters applied AFTER this cache and are NEVER
//           written to Redis.
//   fail-soft — Redis missing/down → behave exactly as today (the
//           in-memory path); every helper already returns null on
//           failure, and the write is fire-and-forget.
// ------------------------------------------------------------
const REDIS_FILTER_PREFIX = 'mavero:discover:filter:v1';
const REDIS_FILTER_TTL_SECONDS = 15 * 60;

/** The payload shape stored in BOTH cache layers (the `applied` echo is
 *  built per request and never cached). */
type CachedDiscoverPayload = {
  items: NormalizedMediaItem[];
  page: number;
  totalPages: number;
  totalResults: number;
  hasNextPage: boolean;
  upstreamError: boolean;
};

function isCachedDiscoverPayload(value: unknown): value is CachedDiscoverPayload {
  return Boolean(
    value &&
      typeof value === 'object' &&
      Array.isArray((value as CachedDiscoverPayload).items) &&
      typeof (value as CachedDiscoverPayload).page === 'number'
  );
}

async function withRedisL2(key: string, compute: () => Promise<CachedDiscoverPayload>): Promise<CachedDiscoverPayload> {
  // Dark by default: no Redis configured → exactly today's behaviour.
  if (!redisConfigured()) return compute();
  const redisKey = `${REDIS_FILTER_PREFIX}:${key}`;
  try {
    const hit = await getJson<CachedDiscoverPayload>(redisKey);
    if (isCachedDiscoverPayload(hit)) return hit;
  } catch {
    // Fail-soft: a Redis read problem never blocks the compute path.
  }
  const value = await compute();
  // Fire-and-forget write-behind: a Redis write problem can never
  // affect the response (setJson already swallows failures).
  void setJson(redisKey, value, REDIS_FILTER_TTL_SECONDS);
  return value;
}

export async function discoverFilter(filters: ParsedDiscoverFilter, canAccessAdult = false): Promise<DiscoverFilterQueryResult> {
  // Contract parity with discoverRail: the per-request adult decision is
  // accepted exactly like the rail endpoint accepts it. This is a NORMAL
  // surface — Adult Mode never injects adult titles into normal rails
  // (the Phase 6 invariant); the always-on leg-level exclusion is the
  // gate and the flag deliberately does not widen this surface.
  void canAccessAdult;

  const key = `tmdb:discover-filter:${filters.type}:${filters.page}:${filters.genreIds.join('.')}:${filters.excludeGenreIds.join('.')}:${filters.keywordIds.join('.')}:${filters.excludeKeywordIds.join('.')}:${filters.yearFrom ?? ''}:${filters.yearTo ?? ''}:${filters.minRating ?? ''}:${filters.minVotes ?? ''}:${filters.maxVotes ?? ''}:${filters.runtimeMax ?? ''}:${filters.language ?? 'all'}:${filters.sort}:${filters.providerKey ?? 'all'}:${filters.section ?? 'none'}:${ANIME_EXCLUSION_POLICY_KEY}`;
  // FINAL POLISH F2 — Redis L2 in front of the in-memory cache: the
  // in-memory getOrSet remains the compute path (its TTL/SWR semantics
  // are unchanged); the shared layer only warms OTHER instances.
  const value = await withRedisL2(key, async () => {
    const entry = await getOrSet(key, { ttlMs: 1000 * 60 * 4, staleWhileRevalidateMs: 1000 * 60 * 10 }, async () => {
    // ITEM 7 — resolve the provider KEY to the TMDB provider id ONCE (the
    // cached India list). An unresolvable key degrades to "no provider
    // filter" — the exact rule the rail endpoint's provider dimension uses.
    const providerId = filters.providerKey ? (await resolveProviderIdByKey(filters.providerKey))?.toString() : undefined;

    // Anime + "exclude Animation" is honestly empty (the anime
    // definition IS genre 16 — nothing can match).
    const animeExcludesItsOwnGenre = filters.excludeGenreIds.includes(ANIME_GENRE_ID);
    const wantMovieLeg = filters.type === 'all' || filters.type === 'movie';
    const wantTvLeg = filters.type === 'all' || filters.type === 'tv';
    // LANGUAGE × ANIME (final-polish behaviour fix): the anime legs force
    // the established 16+ja definition inside the leg, so the user's
    // language filter used to be a no-op for them — filtering `Hindi`
    // still returned Japanese-origin anime. Language = ORIGINAL language,
    // always: when the filter is set and it is NOT `ja`, the anime legs
    // are SKIPPED (type=all) or the result is honestly EMPTY (type=anime).
    // language=ja (or no language) keeps the anime legs unchanged.
    const animeLanguageBlocked = filters.language !== null && filters.language !== 'ja';
    if (filters.type === 'anime' && animeLanguageBlocked) {
      return {
        items: [] as NormalizedMediaItem[],
        page: filters.page,
        totalPages: 0,
        totalResults: 0,
        hasNextPage: false,
        upstreamError: false
      };
    }
    // A3 — a section explore page composes the section's TMDB base onto
    // every leg. theatre is MOVIES ONLY (a series cannot be "in theatre"):
    // the tv legs never run there, so type=tv is honestly empty and
    // type=all merges the movie legs only. Every leg carries sectionBase
    // (the rail's TMDB base — new-ott flatrate universe / theatre window).
    const isTheatre = filters.section === 'theatre';
    const wantAnimeLegs = !animeLanguageBlocked && (filters.type === 'all' || (filters.type === 'anime' && !animeExcludesItsOwnGenre));

    // ITEM 4 (owner audit) — per-genre anime legs. The anime legs force the
    // bare 16+ja definition, and the user's genres were only intersected
    // PER ROW afterwards — a genre not already on page 1 of ALL anime
    // emptied the result (anime + Crime returned nothing). TMDB CAN express
    // Animation AND Crime in one with_genres value (comma = AND), so one
    // EXTRA leg per user genre (bounded) puts the genre INTO the query.
    // Movie-only / TV-only taxonomy ids are sent only to the side that
    // carries them (an unknown genre id would silently empty the leg).
    const animeGenreSpecs =
      filters.type === 'anime' && wantAnimeLegs && filters.genreIds.length > 0
        ? filters.genreIds.slice(0, MAX_ANIME_GENRE_LEGS)
        : [];
    const animeGenreLegSpecs = animeGenreSpecs.map((genreId) => {
      const kind = DISCOVER_GENRE_KIND_BY_ID.get(genreId) ?? 'both';
      return {
        genreId,
        movieSide: kind === 'movie' || kind === 'both',
        tvSide: kind === 'tv' || kind === 'both'
      };
    });

    // Both batches START together (one parallel fan-out) and are awaited
    // separately — a single mixed Promise.all would lose its tuple types.
    // A3 — every leg carries the section base (null on the plain grid);
    // the theatre section drops the tv half (movies only).
    const sectionBase = filters.section ?? undefined;
    const baseLegsPromise = Promise.all([
      wantMovieLeg ? runLeg(filters, { mediaType: 'movie', sectionBase }, providerId) : Promise.resolve({ failed: false, leg: emptyLeg(filters.page) } as LegOutcome),
      !isTheatre && wantTvLeg ? runLeg(filters, { mediaType: 'series', skipRuntime: true, sectionBase }, providerId) : Promise.resolve({ failed: false, leg: emptyLeg(filters.page) } as LegOutcome),
      wantAnimeLegs ? runLeg(filters, { mediaType: 'movie', anime: true, skipRuntime: true, sectionBase }, providerId) : Promise.resolve({ failed: false, leg: emptyLeg(filters.page) } as LegOutcome),
      !isTheatre && wantAnimeLegs ? runLeg(filters, { mediaType: 'series', anime: true, skipRuntime: true, sectionBase }, providerId) : Promise.resolve({ failed: false, leg: emptyLeg(filters.page) } as LegOutcome)
    ]);
    // The per-genre anime legs: with_genres "16,<genre>" + ja, one movie
    // and/or one series leg per user genre (side-split by taxonomy kind).
    const genreLegsPromise = Promise.all(
      animeGenreLegSpecs.map((spec) =>
        Promise.all([
          spec.movieSide
            ? runLeg(filters, { mediaType: 'movie', anime: true, skipRuntime: true, animeWithGenres: `16,${spec.genreId}`, sectionBase }, providerId)
            : Promise.resolve({ failed: false, leg: emptyLeg(filters.page) } as LegOutcome),
          !isTheatre && spec.tvSide
            ? runLeg(filters, { mediaType: 'series', anime: true, skipRuntime: true, animeWithGenres: `16,${spec.genreId}`, sectionBase }, providerId)
            : Promise.resolve({ failed: false, leg: emptyLeg(filters.page) } as LegOutcome)
        ])
      )
    );
    const [movieLeg, tvLeg, animeMovieLeg, animeSeriesLeg] = await baseLegsPromise;
    const animeGenreLegs = await genreLegsPromise;

    const movie = movieLeg.leg;
    const tv = tvLeg.leg;
    const animeMovie = animeMovieLeg.leg;
    const animeSeries = animeSeriesLeg.leg;

    const requestedLegCount = (wantMovieLeg ? 1 : 0) + (wantTvLeg ? 1 : 0) + (wantAnimeLegs ? 2 : 0) +
      animeGenreLegSpecs.filter((spec) => spec.movieSide || spec.tvSide).length;
    const failedCount = [movieLeg, tvLeg, animeMovieLeg, animeSeriesLeg, ...animeGenreLegs.flat()].filter((outcome) => outcome.failed).length;
    const allFailed = requestedLegCount > 0 && failedCount === requestedLegCount;

    if (allFailed) {
      return {
        items: [] as NormalizedMediaItem[],
        page: filters.page,
        totalPages: 0,
        totalResults: 0,
        hasNextPage: false,
        upstreamError: true
      };
    }

    let items: NormalizedMediaItem[];
    let totalPages: number;
    let totalResults: number;

    if (filters.type === 'anime') {
      // The per-genre legs matched the user's genre AT QUERY LEVEL — their
      // rows lead the merge (deduped by canonical id). The bare-16 base
      // legs keep the conservative per-row intersect (a row without genre
      // ids cannot be verified to match and is dropped). Same page/total
      // math as the other legs — every leg's totals fold into the sums.
      const seen = new Set<string>();
      const merged: NormalizedMediaItem[] = [];
      for (const pair of animeGenreLegs) {
        for (const outcome of pair) {
          for (const item of outcome.leg.items) {
            if (!seen.has(item.id)) {
              seen.add(item.id);
              merged.push(item);
            }
          }
        }
      }
      const pool = [...animeMovie.items, ...animeSeries.items];
      for (const item of pool) {
        if (seen.has(item.id)) continue;
        if (filters.genreIds.length > 0 && !intersectsUserGenres(item, filters.genreIds)) continue;
        seen.add(item.id);
        merged.push(item);
      }
      items = merged;
      const genreLegs = animeGenreLegs.flat();
      totalPages = Math.max(animeMovie.totalPages, animeSeries.totalPages, ...genreLegs.map((outcome) => outcome.leg.totalPages));
      totalResults =
        animeMovie.totalResults + animeSeries.totalResults +
        genreLegs.reduce((sum, outcome) => sum + outcome.leg.totalResults, 0);
    } else if (filters.type === 'all') {
      // INTERLEAVE: merge every leg's page N, dedupe by canonical id
      // (movie-123 and series-123 are distinct titles), popularity
      // order with a deterministic tie-break, slice to the visible
      // page size. Pages stay aligned (every leg advances with N) and
      // disjoint (each leg is page N of its own query), so pagination
      // is stable — the same contract the merged anime rails use.
      const pool = [...movie.items, ...tv.items, ...animeMovie.items, ...animeSeries.items];
      const seen = new Set<string>();
      const deduped = pool.filter((item) => {
        if (seen.has(item.id)) return false;
        seen.add(item.id);
        return true;
      });
      deduped.sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0) || a.id.localeCompare(b.id));
      const start = (filters.page - 1) * FILTER_PAGE_SIZE;
      items = deduped.slice(start, start + FILTER_PAGE_SIZE);
      totalPages = Math.max(movie.totalPages, tv.totalPages, animeMovie.totalPages, animeSeries.totalPages);
      totalResults = movie.totalResults + tv.totalResults + animeMovie.totalResults + animeSeries.totalResults;
    } else if (filters.type === 'movie') {
      items = movie.items;
      totalPages = movie.totalPages;
      totalResults = movie.totalResults;
    } else {
      items = tv.items;
      totalPages = tv.totalPages;
      totalResults = tv.totalResults;
    }

    return {
      items,
      page: filters.page,
      totalPages,
      totalResults,
      hasNextPage: items.length > 0 && filters.page < totalPages,
      upstreamError: false
    };
    });
    return entry.value;
  });

  return {
    items: value.items,
    page: value.page,
    totalPages: value.totalPages,
    totalResults: value.totalResults,
    hasNextPage: value.hasNextPage,
    applied: { ...filters },
    upstreamError: value.upstreamError
  };
}

// ------------------------------------------------------------
// P2 — the RAIL helper: the default-view collection rails + Hidden
// gems need only page 1 (a short list) served through the SAME
// discover-filter pipeline (no second TMDB pipeline), the SAME short
// in-memory TTL (discoverFilter's cache) and the route's public
// cache header (the payload is user-state-free). Rails are terminal
// lists: the page param is forced to 1 and the merged page is capped
// to a rail-sized slice.
// ------------------------------------------------------------
export const DISCOVER_RAIL_ITEM_CAP = 14;

export async function discoverFilterRail(filters: ParsedDiscoverFilter, canAccessAdult = false): Promise<DiscoverFilterQueryResult> {
  const result = await discoverFilter({ ...filters, page: 1 }, canAccessAdult);
  return {
    ...result,
    items: result.items.slice(0, DISCOVER_RAIL_ITEM_CAP),
    hasNextPage: false
  };
}

// ------------------------------------------------------------
// P4 — the EXCLUSION wrapper: the device-local not-interested list is
// dropped from the result pages. The exclusion is a POST-filter (the
// cached TMDB fetch stays user-state-free — the exclude list is never
// part of the cache key), with BOUNDED continuation like the rail
// endpoint's dedup path: keep fetching the NEXT upstream page until
// the visible page is full again or the upstream pagination ends
// (max EXCLUDE_MAX_PAGES total fetches — never an unbounded loop).
// ------------------------------------------------------------
const EXCLUDE_MAX_PAGES = 4;

async function collectWithoutExcluded(
  filters: ParsedDiscoverFilter,
  exclude: Set<string>,
  canAccessAdult: boolean,
  itemCap: number
): Promise<{ items: NormalizedMediaItem[]; last: DiscoverFilterQueryResult; fetchedPages: number }> {
  const collected: NormalizedMediaItem[] = [];
  let page = filters.page;
  let last: DiscoverFilterQueryResult | null = null;
  for (let fetched = 0; fetched < EXCLUDE_MAX_PAGES; fetched += 1) {
    last = await discoverFilter({ ...filters, page }, canAccessAdult);
    for (const item of last.items) {
      if (exclude.has(canonicalKey(item))) continue;
      collected.push(item);
      if (collected.length >= itemCap) break;
    }
    // Full enough, or the upstream pagination ended — stop.
    if (collected.length >= itemCap || !last.hasNextPage || page >= last.totalPages) break;
    page += 1;
  }
  return { items: collected, last: last ?? { ...({ items: [], page: filters.page, totalPages: 0, totalResults: 0, hasNextPage: false, upstreamError: true, applied: filters } as DiscoverFilterQueryResult) }, fetchedPages: page - filters.page + 1 };
}

/** The grid path WITH exclusions — same shape as discoverFilter's
 *  result; the visible page is refilled from the next upstream page(s)
 *  when hidden items leave holes. */
export async function discoverFilterExcluding(filters: ParsedDiscoverFilter, excludeIds: string[], canAccessAdult = false): Promise<DiscoverFilterQueryResult> {
  const exclude = new Set(excludeIds);
  if (exclude.size === 0) return discoverFilter(filters, canAccessAdult);
  const { items, last } = await collectWithoutExcluded(filters, exclude, canAccessAdult, FILTER_PAGE_SIZE);
  return {
    items: items.slice(0, FILTER_PAGE_SIZE),
    page: filters.page,
    totalPages: last.totalPages,
    totalResults: last.totalResults,
    // Honest continuation: there IS a next page only when the last
    // fetched upstream page said so (and we did not hit TMDB's cap).
    hasNextPage: last.hasNextPage && filters.page < last.totalPages,
    applied: { ...filters },
    upstreamError: last.upstreamError
  };
}

/** The rail path WITH exclusions — page-1 rail slice refilled the same
 *  bounded way, then capped to the rail size. */
export async function discoverFilterRailExcluding(filters: ParsedDiscoverFilter, excludeIds: string[], canAccessAdult = false): Promise<DiscoverFilterQueryResult> {
  const exclude = new Set(excludeIds);
  if (exclude.size === 0) return discoverFilterRail(filters, canAccessAdult);
  const { items, last } = await collectWithoutExcluded({ ...filters, page: 1 }, exclude, canAccessAdult, DISCOVER_RAIL_ITEM_CAP);
  return {
    items: items.slice(0, DISCOVER_RAIL_ITEM_CAP),
    page: 1,
    totalPages: last.totalPages,
    totalResults: last.totalResults,
    hasNextPage: false,
    applied: { ...filters, page: 1 },
    upstreamError: last.upstreamError
  };
}
