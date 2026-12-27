// ============================================================
// MAVERO — Discover redesign P1: filter taxonomy (shared, client-safe).
//
// ONE shared source of truth for the Discover filter sheet:
//   - GENRES: the FULL official TMDB movie + TV genre lists (deduped by
//     id, with a `kind` flag for genres that exist on only one side).
//   - TAGS: curated sub-genre / trope keywords ("slasher", "time loop",
//     "isekai", ...) as REAL TMDB keyword ids — every id below was
//     verified against TMDB's own keyword search (exact slug match) on
//     2026-12-27; keywords with no verifiable id are NOT shipped.
//   - LANGUAGES: the closed original-language chip list.
//   - MOODS: filter bundles for a later phase (NOT wired in P1).
//
// The browser renders chips from these lists and sends ids; the server
// validates the SAME closed genre/language sets (discover-filter.ts)
// so no invented value can reach TMDB. Keyword ids are validated as
// digits server-side (the keyword space is large; the ids themselves
// come from THIS file).
//
// Client-safe: pure data + pure helpers, no server imports.
// ============================================================

export type DiscoverFilterType = 'all' | 'movie' | 'tv' | 'anime';
export type DiscoverFilterSort = 'popularity' | 'rating' | 'newest';
/** Which TMDB taxonomy sides carry this genre. */
export type DiscoverGenreKind = 'movie' | 'tv' | 'both';

export type DiscoverGenreOption = {
  /** Real TMDB genre id. */
  id: number;
  /** Official TMDB genre name. */
  name: string;
  kind: DiscoverGenreKind;
};

export type DiscoverTagOption = {
  /** Real, verified TMDB keyword id. */
  id: number;
  /** TMDB's own keyword name (slug source of truth). */
  name: string;
  /** Chip label (may differ in romanization from `name`, e.g. Shojo). */
  label: string;
};

export type DiscoverLanguageOption = { code: string; label: string };

// ------------------------------------------------------------
// GENRES — the FULL TMDB movie (19) + TV (16) genre lists, deduped by
// id. A genre present in BOTH official lists is `kind: 'both'`; the
// movie-only and tv-only ids are flagged so a `movie` / `tv` filter
// never shows (or sends) a genre the target /discover endpoint does
// not carry. Source: TMDB /genre/movie/list + /genre/tv/list (stable
// public taxonomy; the same 16 tv ids + 19 movie ids the repo already
// cross-references in explorer-taxonomy.ts and the tmdb adapter).
// Alphabetical for predictable chip order.
// ------------------------------------------------------------
export const DISCOVER_GENRES: readonly DiscoverGenreOption[] = [
  { id: 28, name: 'Action', kind: 'movie' },
  { id: 10759, name: 'Action & Adventure', kind: 'tv' },
  { id: 12, name: 'Adventure', kind: 'movie' },
  { id: 16, name: 'Animation', kind: 'both' },
  { id: 35, name: 'Comedy', kind: 'both' },
  { id: 80, name: 'Crime', kind: 'both' },
  { id: 99, name: 'Documentary', kind: 'both' },
  { id: 18, name: 'Drama', kind: 'both' },
  { id: 10751, name: 'Family', kind: 'both' },
  { id: 14, name: 'Fantasy', kind: 'movie' },
  { id: 36, name: 'History', kind: 'movie' },
  { id: 27, name: 'Horror', kind: 'movie' },
  { id: 10762, name: 'Kids', kind: 'tv' },
  { id: 10402, name: 'Music', kind: 'movie' },
  { id: 9648, name: 'Mystery', kind: 'both' },
  { id: 10763, name: 'News', kind: 'tv' },
  { id: 10764, name: 'Reality', kind: 'tv' },
  { id: 10749, name: 'Romance', kind: 'movie' },
  { id: 878, name: 'Science Fiction', kind: 'movie' },
  { id: 10765, name: 'Sci-Fi & Fantasy', kind: 'tv' },
  { id: 10766, name: 'Soap', kind: 'tv' },
  { id: 10767, name: 'Talk', kind: 'tv' },
  { id: 10770, name: 'TV Movie', kind: 'movie' },
  { id: 53, name: 'Thriller', kind: 'movie' },
  { id: 10768, name: 'War & Politics', kind: 'tv' },
  { id: 10752, name: 'War', kind: 'movie' },
  { id: 37, name: 'Western', kind: 'both' }
];

/** Closed genre-id validation set (server + client). */
export const DISCOVER_GENRE_IDS: readonly number[] = DISCOVER_GENRES.map((genre) => genre.id);

export function isDiscoverGenreId(id: number): boolean {
  return DISCOVER_GENRE_IDS.includes(id);
}

/** Genres shown for a filter type — a `movie` / `tv` filter only offers
 *  genres the corresponding TMDB /discover endpoint actually carries. */
export function discoverGenresForType(type: DiscoverFilterType): readonly DiscoverGenreOption[] {
  if (type === 'movie') return DISCOVER_GENRES.filter((genre) => genre.kind !== 'tv');
  if (type === 'tv') return DISCOVER_GENRES.filter((genre) => genre.kind !== 'movie');
  return DISCOVER_GENRES;
}

// ------------------------------------------------------------
// TAGS (sub-genres / tropes) — REAL TMDB keyword ids, each verified
// against TMDB's own keyword search with an EXACT slug match
// (verified 2026-12-27; see the slug in each entry). One requested
// tag was dropped because TMDB has no such keyword:
//   - "villain protagonist" — TMDB's keyword search returns no
//     exact match (only "villain", "female protagonist", …) — never
//     ship a wrong id, so it is absent here.
// "Shojo" ships the TMDB keyword officially named "shoujo" (206437)
// — the alternate romanization of the same word, exact id verified.
// ------------------------------------------------------------
export const DISCOVER_TAGS: readonly DiscoverTagOption[] = [
  { id: 12339, name: 'slasher', label: 'Slasher' },
  { id: 10714, name: 'serial killer', label: 'Serial killer' },
  { id: 163053, name: 'found footage', label: 'Found footage' },
  { id: 12565, name: 'psychological thriller', label: 'Psychological thriller' },
  { id: 6152, name: 'supernatural', label: 'Supernatural' },
  { id: 207268, name: 'neo-noir', label: 'Neo-noir' },
  { id: 10051, name: 'heist', label: 'Heist' },
  { id: 10854, name: 'time loop', label: 'Time loop' },
  { id: 9748, name: 'revenge', label: 'Revenge' },
  { id: 10683, name: 'coming of age', label: 'Coming of age' },
  { id: 10349, name: 'survival', label: 'Survival' },
  { id: 161176, name: 'space opera', label: 'Space opera' },
  { id: 12190, name: 'cyberpunk', label: 'Cyberpunk' },
  { id: 359337, name: 'post-apocalyptic', label: 'Post-apocalyptic' },
  { id: 12377, name: 'zombie', label: 'Zombie' },
  { id: 3133, name: 'vampire', label: 'Vampire' },
  { id: 779, name: 'martial arts', label: 'Martial arts' },
  { id: 33519, name: 'courtroom', label: 'Courtroom' },
  { id: 13116, name: 'one-man army', label: 'One-man army' },
  { id: 378, name: 'prison', label: 'Prison' },
  { id: 7312, name: 'road trip', label: 'Road trip' },
  { id: 240, name: 'underdog', label: 'Underdog' },
  { id: 4379, name: 'time travel', label: 'Time travel' },
  { id: 4565, name: 'dystopia', label: 'Dystopia' },
  { id: 470, name: 'spy', label: 'Spy' },
  { id: 381354, name: 'whodunit', label: 'Whodunit' },
  { id: 158126, name: 'creature feature', label: 'Creature feature' },
  { id: 283085, name: 'body horror', label: 'Body horror' },
  { id: 11800, name: 'mockumentary', label: 'Mockumentary' },
  { id: 9706, name: 'anthology', label: 'Anthology' },
  { id: 237451, name: 'isekai', label: 'Isekai' },
  { id: 388864, name: 'shonen', label: 'Shonen' },
  { id: 206437, name: 'shoujo', label: 'Shojo' },
  { id: 195668, name: 'seinen', label: 'Seinen' },
  { id: 384065, name: 'mecha', label: 'Mecha' },
  { id: 9914, name: 'slice of life', label: 'Slice of life' },
  { id: 6075, name: 'sports', label: 'Sports' },
  { id: 287664, name: 'idol', label: 'Idol' },
  { id: 10873, name: 'school', label: 'School' },
  { id: 292887, name: 'magical girl', label: 'Magical girl' },
  { id: 12380, name: 'tournament', label: 'Tournament' }
];

/** Tag id lookup (include/exclude chip state + server keyword sanity). */
export const DISCOVER_TAG_BY_ID: ReadonlyMap<number, DiscoverTagOption> = new Map(DISCOVER_TAGS.map((tag) => [tag.id, tag]));
/** Keyword-name lookup — used by the mood bundles and the server's
 *  name→id keyword resolver for later phases. */
export const DISCOVER_TAG_BY_NAME: ReadonlyMap<string, DiscoverTagOption> = new Map(DISCOVER_TAGS.map((tag) => [tag.name, tag]));

// ------------------------------------------------------------
// LANGUAGES — closed original-language chip list (single-select;
// maps to TMDB with_original_language). India-first: the existing
// DiscoverLanguage Indian codes the app already offers, plus the
// mockup's global industries (Korean, Japanese, Spanish, Turkish).
// ------------------------------------------------------------
export const DISCOVER_FILTER_LANGUAGES: readonly DiscoverLanguageOption[] = [
  { code: 'en', label: 'English' },
  { code: 'hi', label: 'Hindi' },
  { code: 'ko', label: 'Korean' },
  { code: 'ja', label: 'Japanese' },
  { code: 'es', label: 'Spanish' },
  { code: 'tr', label: 'Turkish' },
  { code: 'ta', label: 'Tamil' },
  { code: 'te', label: 'Telugu' }
];

export function isDiscoverFilterLanguage(code: string): boolean {
  return DISCOVER_FILTER_LANGUAGES.some((option) => option.code === code);
}

// ------------------------------------------------------------
// SORT — closed sort union (P1): Popularity · Rating · Newest.
// (The mockup's "A–Z" is a later-phase option; the P1 server maps
// exactly these three.)
// ------------------------------------------------------------
export const DISCOVER_FILTER_SORTS: readonly { value: DiscoverFilterSort; label: string }[] = [
  { value: 'popularity', label: 'Popularity' },
  { value: 'rating', label: 'Rating' },
  { value: 'newest', label: 'Newest' }
];

export function isDiscoverFilterSort(value: string): value is DiscoverFilterSort {
  return value === 'popularity' || value === 'rating' || value === 'newest';
}

// ------------------------------------------------------------
// Filter state + URL contract.
//
// URL param names (the shareable Discover filter state):
//   type        all|movie|tv|anime        (default all)
//   genres      comma TMDB genre ids      (include — OR)
//   exclude     comma TMDB genre ids      (without_genres)
//   keywords    comma TMDB keyword ids    (with_keywords — OR)
//   yearFrom    4-digit year
//   yearTo      4-digit year
//   minRating   0-10
//   minVotes    integer
//   runtime     minutes (movies only)
//   language    2-letter original-language code
//   sort        popularity|rating|newest  (default popularity)
//
// A filter is ACTIVE when at least one param is present (including a
// non-`all` type) — the Discover page swaps the rails for the results
// grid exactly then. Invalid values are dropped leniently client-side
// (validate-then-drop, the Explorer contract) — the server rejects
// them with 400s instead.
// ------------------------------------------------------------

export type DiscoverFilterState = {
  type: DiscoverFilterType;
  /** Include genres (OR). */
  genreIds: number[];
  /** Excluded genres (without_genres). */
  excludeGenreIds: number[];
  /** Include keywords (OR). */
  keywordIds: number[];
  /** Excluded keywords (without_keywords — the tags row shares the
   *  genre row's 3-state include/exclude contract). */
  excludeKeywordIds: number[];
  yearFrom: number | null;
  yearTo: number | null;
  minRating: number | null;
  minVotes: number | null;
  /** Runtime ceiling in minutes — movies only (movies-only semantics
   *  are enforced server-side; TMDB tv discover has no runtime filter). */
  runtimeMax: number | null;
  /** Original-language code (closed list) or null. */
  language: string | null;
  sort: DiscoverFilterSort;
};

export const DISCOVER_FILTER_DEFAULT: DiscoverFilterState = {
  type: 'all',
  genreIds: [],
  excludeGenreIds: [],
  keywordIds: [],
  excludeKeywordIds: [],
  yearFrom: null,
  yearTo: null,
  minRating: null,
  minVotes: null,
  runtimeMax: null,
  language: null,
  sort: 'popularity'
};

const CURRENT_YEAR_CAP = new Date().getFullYear() + 1;
const RUNTIME_CHOICES = [90, 120, 150] as const;

function parseIdList(value: string | null, validate: (id: number) => boolean, cap: number): number[] {
  if (!value) return [];
  const ids: number[] = [];
  for (const raw of value.split(',')) {
    const trimmed = raw.trim();
    if (!/^\d{1,7}$/.test(trimmed)) continue;
    const id = Number(trimmed);
    if (!validate(id) || ids.includes(id)) continue;
    ids.push(id);
    if (ids.length >= cap) break;
  }
  return ids;
}

function parseYear(value: string | null): number | null {
  if (!value || !/^\d{4}$/.test(value)) return null;
  const year = Number(value);
  return year >= 1900 && year <= CURRENT_YEAR_CAP ? year : null;
}

function parseBoundedNumber(value: string | null, min: number, max: number): number | null {
  if (!value) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= min && parsed <= max ? parsed : null;
}

function parseType(value: string | null): DiscoverFilterType {
  return value === 'movie' || value === 'tv' || value === 'anime' ? value : 'all';
}

function parseSort(value: string | null): DiscoverFilterSort {
  return isDiscoverFilterSort(value ?? '') ? (value as DiscoverFilterSort) : 'popularity';
}

/** Lenient client-side parse of the URL filter state. Returns null when
 *  NO filter param is present at all (the default rails view). */
export function parseDiscoverFilterParams(params: URLSearchParams): DiscoverFilterState | null {
  const has = (key: string) => params.get(key) !== null && params.get(key) !== '';
  const state: DiscoverFilterState = {
    type: parseType(params.get('type')),
    genreIds: parseIdList(params.get('genres'), isDiscoverGenreId, 12),
    excludeGenreIds: parseIdList(params.get('exclude'), isDiscoverGenreId, 12),
    keywordIds: parseIdList(params.get('keywords'), (id) => DISCOVER_TAG_BY_ID.has(id), 10),
    excludeKeywordIds: parseIdList(params.get('excludeKeywords'), (id) => DISCOVER_TAG_BY_ID.has(id), 10),
    yearFrom: parseYear(params.get('yearFrom')),
    yearTo: parseYear(params.get('yearTo')),
    minRating: parseBoundedNumber(params.get('minRating'), 0, 10),
    minVotes: parseBoundedNumber(params.get('minVotes'), 0, 500000),
    runtimeMax: parseBoundedNumber(params.get('runtime'), 30, 300),
    language: (() => {
      const code = params.get('language');
      return code && isDiscoverFilterLanguage(code) ? code : null;
    })(),
    sort: parseSort(params.get('sort'))
  };
  const anyParam = has('type') || has('genres') || has('exclude') || has('keywords') || has('excludeKeywords') || has('yearFrom') || has('yearTo') || has('minRating') || has('minVotes') || has('runtime') || has('language') || has('sort');
  if (!anyParam) return null;
  // Normalize cross-field bounds: an inverted year range is dropped.
  if (state.yearFrom !== null && state.yearTo !== null && state.yearFrom > state.yearTo) {
    state.yearFrom = null;
    state.yearTo = null;
  }
  return state;
}

/** Serialize the filter state to a URL query (empty string = default
 *  view). Omits defaults so shareable URLs stay minimal. */
export function serializeDiscoverFilterParams(state: DiscoverFilterState): string {
  const params = new URLSearchParams();
  if (state.type !== 'all') params.set('type', state.type);
  if (state.genreIds.length) params.set('genres', state.genreIds.join(','));
  if (state.excludeGenreIds.length) params.set('exclude', state.excludeGenreIds.join(','));
  if (state.keywordIds.length) params.set('keywords', state.keywordIds.join(','));
  if (state.excludeKeywordIds.length) params.set('excludeKeywords', state.excludeKeywordIds.join(','));
  if (state.yearFrom !== null) params.set('yearFrom', String(state.yearFrom));
  if (state.yearTo !== null) params.set('yearTo', String(state.yearTo));
  if (state.minRating !== null) params.set('minRating', String(state.minRating));
  if (state.minVotes !== null) params.set('minVotes', String(state.minVotes));
  if (state.runtimeMax !== null) params.set('runtime', String(state.runtimeMax));
  if (state.language) params.set('language', state.language);
  if (state.sort !== 'popularity') params.set('sort', state.sort);
  return params.toString();
}

/** Serialize the state to the /api/discover/filter query (page always
 *  included). The page-URL key `exclude` maps to the API's
 *  `excludeGenres` (the server's closed-list param name). */
export function serializeDiscoverFilterApiQuery(state: DiscoverFilterState, page: number): string {
  const params = new URLSearchParams();
  if (state.type !== 'all') params.set('type', state.type);
  if (state.genreIds.length) params.set('genres', state.genreIds.join(','));
  if (state.excludeGenreIds.length) params.set('excludeGenres', state.excludeGenreIds.join(','));
  if (state.keywordIds.length) params.set('keywords', state.keywordIds.join(','));
  if (state.excludeKeywordIds.length) params.set('excludeKeywords', state.excludeKeywordIds.join(','));
  if (state.yearFrom !== null) params.set('yearFrom', String(state.yearFrom));
  if (state.yearTo !== null) params.set('yearTo', String(state.yearTo));
  if (state.minRating !== null) params.set('minRating', String(state.minRating));
  if (state.minVotes !== null) params.set('minVotes', String(state.minVotes));
  if (state.runtimeMax !== null) params.set('runtimeMax', String(state.runtimeMax));
  if (state.language) params.set('language', state.language);
  if (state.sort !== 'popularity') params.set('sort', state.sort);
  params.set('page', String(page));
  return params.toString();
}

/** True when the state differs from the default in at least one
 *  dimension (the grid-vs-rails switch). */
export function isDiscoverFilterActive(state: DiscoverFilterState): boolean {
  return serializeDiscoverFilterParams(state) !== '';
}

/** Number of active dimensions (the Filters badge). */
export function discoverFilterActiveCount(state: DiscoverFilterState): number {
  let count = 0;
  if (state.type !== 'all') count += 1;
  count += state.genreIds.length ? 1 : 0;
  count += state.excludeGenreIds.length ? 1 : 0;
  count += state.keywordIds.length ? 1 : 0;
  count += state.yearFrom !== null || state.yearTo !== null ? 1 : 0;
  count += state.minRating !== null ? 1 : 0;
  count += state.minVotes !== null ? 1 : 0;
  count += state.runtimeMax !== null ? 1 : 0;
  count += state.language ? 1 : 0;
  count += state.sort !== 'popularity' ? 1 : 0;
  return count;
}

/** The runtime chip choices (minutes) — "Any" is represented by null. */
export const DISCOVER_RUNTIME_CHOICES: readonly number[] = RUNTIME_CHOICES;

// ------------------------------------------------------------
// ACTIVE FILTER CHIPS — the summary row under the filter bar. Built
// from the state (pure) so the bar stays dumb; each chip names the
// dimension it came from so removing it is a state edit, never a
// string parse.
// ------------------------------------------------------------
export type DiscoverFilterChipDimension =
  | { kind: 'genre'; id: number }
  | { kind: 'excludeGenre'; id: number }
  | { kind: 'keyword'; id: number }
  | { kind: 'excludeKeyword'; id: number }
  | { kind: 'year' }
  | { kind: 'rating' }
  | { kind: 'votes' }
  | { kind: 'runtime' }
  | { kind: 'language' }
  | { kind: 'sort' };

export type DiscoverFilterChip = {
  /** Stable key for the each-block. */
  key: string;
  label: string;
  /** Include chips render amber; exclude chips render red strikethrough. */
  tone: 'include' | 'exclude';
  dimension: DiscoverFilterChipDimension;
};

export function discoverFilterChips(state: DiscoverFilterState): DiscoverFilterChip[] {
  const chips: DiscoverFilterChip[] = [];
  const genreName = (id: number) => DISCOVER_GENRES.find((genre) => genre.id === id)?.name ?? `Genre ${id}`;
  for (const id of state.genreIds) {
    chips.push({ key: `genre-${id}`, label: genreName(id), tone: 'include', dimension: { kind: 'genre', id } });
  }
  for (const id of state.excludeGenreIds) {
    chips.push({ key: `exclude-${id}`, label: `No ${genreName(id)}`, tone: 'exclude', dimension: { kind: 'excludeGenre', id } });
  }
  for (const id of state.keywordIds) {
    const tag = DISCOVER_TAG_BY_ID.get(id);
    chips.push({ key: `keyword-${id}`, label: tag?.label ?? `Tag ${id}`, tone: 'include', dimension: { kind: 'keyword', id } });
  }
  for (const id of state.excludeKeywordIds) {
    const tag = DISCOVER_TAG_BY_ID.get(id);
    chips.push({ key: `no-keyword-${id}`, label: `No ${tag?.label ?? `Tag ${id}`}`, tone: 'exclude', dimension: { kind: 'excludeKeyword', id } });
  }
  if (state.yearFrom !== null || state.yearTo !== null) {
    const from = state.yearFrom !== null ? String(state.yearFrom) : '…';
    const to = state.yearTo !== null ? String(state.yearTo) : '…';
    chips.push({ key: 'year', label: from === to ? from : `${from}–${to}`, tone: 'include', dimension: { kind: 'year' } });
  }
  if (state.minRating !== null) {
    chips.push({ key: 'rating', label: `★ ${state.minRating}+`, tone: 'include', dimension: { kind: 'rating' } });
  }
  if (state.minVotes !== null) {
    chips.push({ key: 'votes', label: `${state.minVotes}+ votes`, tone: 'include', dimension: { kind: 'votes' } });
  }
  if (state.runtimeMax !== null) {
    chips.push({ key: 'runtime', label: `≤ ${state.runtimeMax} min`, tone: 'include', dimension: { kind: 'runtime' } });
  }
  if (state.language) {
    const label = DISCOVER_FILTER_LANGUAGES.find((option) => option.code === state.language)?.label ?? state.language;
    chips.push({ key: 'language', label, tone: 'include', dimension: { kind: 'language' } });
  }
  if (state.sort !== 'popularity') {
    const label = DISCOVER_FILTER_SORTS.find((option) => option.value === state.sort)?.label ?? state.sort;
    chips.push({ key: 'sort', label, tone: 'include', dimension: { kind: 'sort' } });
  }
  return chips;
}

/** Remove ONE chip dimension from the state (the chip ✕ buttons). */
export function removeDiscoverFilterChip(state: DiscoverFilterState, chip: DiscoverFilterChip): DiscoverFilterState {
  const next: DiscoverFilterState = { ...state };
  const dimension = chip.dimension;
  switch (dimension.kind) {
    case 'genre':
      next.genreIds = state.genreIds.filter((id) => id !== dimension.id);
      break;
    case 'excludeGenre':
      next.excludeGenreIds = state.excludeGenreIds.filter((id) => id !== dimension.id);
      break;
    case 'keyword':
      next.keywordIds = state.keywordIds.filter((id) => id !== dimension.id);
      break;
    case 'excludeKeyword':
      next.excludeKeywordIds = state.excludeKeywordIds.filter((id) => id !== dimension.id);
      break;
    case 'year':
      next.yearFrom = null;
      next.yearTo = null;
      break;
    case 'rating':
      next.minRating = null;
      break;
    case 'votes':
      next.minVotes = null;
      break;
    case 'runtime':
      next.runtimeMax = null;
      break;
    case 'language':
      next.language = null;
      break;
    case 'sort':
      next.sort = 'popularity';
      break;
  }
  return next;
}

// ------------------------------------------------------------
// MOODS — filter bundles for a later phase (NOT wired in P1). Each
// mood names its genres by id (validated against DISCOVER_GENRES)
// and its tags by keyword name (compile-time-checked against the
// shipped tag list — a typo here is a type error, never a bad URL).
// ------------------------------------------------------------
export type DiscoverMoodBundle = {
  key: string;
  label: string;
  genreIds: readonly number[];
  /** Tag keyword NAMES (resolved to ids via DISCOVER_TAG_BY_NAME). */
  tagNames: readonly DiscoverTagOption['name'][];
};

const mood = (key: string, label: string, genreIds: readonly number[], tagNames: readonly DiscoverTagOption['name'][]): DiscoverMoodBundle => ({
  key,
  label,
  genreIds,
  tagNames
});

export const DISCOVER_MOODS: readonly DiscoverMoodBundle[] = [
  mood('edge-of-seat', 'Edge of your seat', [53, 80], ['serial killer', 'revenge', 'survival', 'whodunit', 'one-man army']),
  mood('feel-good', 'Feel-good', [35, 10751], ['coming of age', 'road trip', 'slice of life']),
  mood('mind-bending', 'Mind-bending', [9648, 878], ['time loop', 'time travel', 'neo-noir', 'whodunit']),
  mood('chilling', 'Chilling', [27], ['slasher', 'serial killer', 'body horror', 'supernatural', 'zombie']),
  mood('laugh-out-loud', 'Laugh out loud', [35], ['mockumentary', 'road trip', 'underdog']),
  mood('epic', 'Epic', [28, 14], ['space opera', 'martial arts', 'one-man army', 'tournament']),
  mood('cozy', 'Cozy', [10751, 18], ['slice of life', 'school', 'coming of age'])
];
