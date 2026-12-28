export type ContentType = 'movie' | 'series' | 'anime';
export type ContentProvider = 'tmdb' | 'fixtures';

export type ContentSource = {
  provider: ContentProvider;
  externalId?: string;
  fetchedAt: string;
  stale?: boolean;
};

export type Episode = {
  id: string;
  number: number;
  season: number;
  title: string;
  overview?: string;
  airDate?: string;
  runtime?: string;
  still?: string;
};

export type CastMember = {
  id: string;
  name: string;
  character?: string;
  photo?: string;
};

export type Season = {
  number: number;
  title: string;
  episodeCount: number;
  airDate?: string;
  poster?: string;
  episodes?: Episode[];
};

/**
 * Current Airing rail (TV Shows + Anime Explorers) — the latest-aired
 * episode of a series, extracted from the TMDB TV detail response's
 * `last_episode_to_air` object (list endpoints never carry it).
 * Optional everywhere: a show announced but yet to air keeps it
 * undefined and the UI badge hides honestly.
 */
export type LatestEpisodeInfo = {
  seasonNumber: number;
  episodeNumber: number;
  /** ISO date (YYYY-MM-DD) the episode aired, from TMDB air_date. */
  airDate: string;
};

/** P3: Streaming/OTT provider for the "Streaming on" section on DetailPage. */
export type StreamingProvider = {
  id: number;
  name: string;
  logo: string;
};

export type NormalizedMediaItem = {
  id: string;
  title: string;
  year: number;
  /** P2: Full ISO date (YYYY-MM-DD) from TMDB release_date (movie) or first_air_date (TV). */
  releaseDate?: string;
  type: ContentType;
  /**
   * True when this title is anime. TMDB marks Demon Slayer: Infinity
   * Castle as `type: 'movie'` and Attack on Titan as `type: 'series'`,
   * but both are anime — detected via genre 16 'Animation' + original
   * language 'ja'. The card UI uses `isAnime` to render an ANIME badge
   * alongside the canonical Movie/Series badge. Anime content is resolved
   * via the normal movie/series provider pipeline (no anime-specific
   * routing) — `isAnime` is purely a UI/categorization hint.
   */
  isAnime?: boolean;
  /**
   * The anime-specific format ('movie' or 'series'). Set when
   * `isAnime === true`. The card UI renders both ANIME (top-left) and
   * MOVIE/SERIES (top-right) badges using `isAnime` + `animeFormat`
   * (or `type` if animeFormat is absent).
   */
  animeFormat?: 'movie' | 'series';
  /**
   * Content certification (e.g. 'UA', 'U/A 13+', 'TV-14'). MAV-21:
   * populated ONLY from authoritative TMDB certification endpoints
   * (movie release_dates / TV content_ratings, India first) on the
   * DETAIL path — never invented. List rows carry no certification
   * (TMDB list responses have none), so list items leave it undefined
   * and UI badges hide honestly.
   */
  maturity?: string;
  /** MAV-21: movie director (TMDB credits.crew job === 'Director'), detail path only. */
  director?: string;
  /** MAV-21: TV/anime-series creators (TMDB created_by), detail path only. */
  creators?: string[];
  runtime: string;
  rating: number;
  popularity?: number;
  voteCount?: number;
  genres: string[];
  description: string;
  poster: string;
  posterSmall?: string;
  posterTiny?: string;
  backdrop: string;
  backdropSmall?: string;
  backdropHero?: string;
  accent: string;
  progress?: number;
  progressLabel?: string;
  status?: string;
  episodes?: number;
  seasons?: number;
  tags?: string[];
  source: ContentSource;
  externalIds?: {
    tmdb?: string;
    imdb?: string;
    anilist?: string;
    mal?: string;
  };
  seasonsData?: Season[];
  nativeTitle?: string;
  /**
   * TMDB original_language code (e.g. 'hi', 'en', 'ja'). Populated from
   * `raw.original_language` in mapTmdb(). Used by the Discover Hero
   * selector for the controlled Indian-content boost (recognized Indian
   * language codes get a small score bump — never forced). Pure content
   * metadata — never authorization state.
   */
  originalLanguage?: string;
  /**
   * TMDB TV networks for this title (Adult Mode rebuild, Phase 2 — additive).
   * Populated from the TV detail response (`/tv/{id}` returns `networks[]`);
   * list-shaped endpoints (discover/trending/search) do not include networks,
   * so the field stays undefined there. Movies never carry networks.
   * Consumed by the central adult classifier: a title whose network is a
   * VERIFIED adult network (adult-networks.ts) is classified adult even when
   * TMDB's generic `adult` flag is false. Pure content metadata — never
   * carries authorization state.
   */
  networks?: Array<{ id: number; name: string }>;
  trailerKey?: string;
  cast?: CastMember[];
  /**
   * Raw TMDB genre IDs (e.g. [28, 35] for Action+Comedy).
   * Populated from raw.genre_ids or raw.genres[].id in mapTmdb().
   * Used by the Discover cross-rail dedup system to assign each title
   * to exactly ONE canonical genre rail (first-priority match).
   * Optional — some content sources may not provide genre IDs.
   */
  tmdbGenreIds?: number[];
  /** P3: India streaming/OTT providers (flatrate only) from TMDB watch/providers. */
  streamingProviders?: StreamingProvider[];
  /**
   * Current Airing rail — the latest-aired episode from the TMDB TV
   * detail response (`last_episode_to_air`: season + episode + air_date).
   * Populated ONLY on the cached TV detail path (list-shaped endpoints do
   * not carry the object); stays undefined when a show has not aired an
   * episode yet, and the UI badge hides honestly. Pure display metadata.
   */
  lastEpisodeToAir?: LatestEpisodeInfo;
};

export type ContentDetail = NormalizedMediaItem & {
  recommendations?: NormalizedMediaItem[];
};

export type ContentList = {
  items: NormalizedMediaItem[];
  page: number;
  hasNextPage: boolean;
  /**
   * Total pages reported by the upstream source, when it can be
   * determined safely. Optional: the anime merged path (movie + TV
   * slice/merge) cannot produce a reliable total, so it stays unset
   * there and consumers must fall back to showing the page number alone.
   */
  totalPages?: number;
  /**
   * Total results reported by the upstream source, when it can be
   * determined cheaply (TMDB `total_results` — every /search response
   * carries it, zero extra roundtrips). Optional: fixture fallbacks and
   * merged paths without a reliable upstream total stay unset, and the
   * UI falls back to the honest "N+ titles" form while more pages exist.
   * It is the UPSTREAM total — server-side adult filtering may remove
   * rows from it, so the UI never claims exact completeness from it
   * (the count line prefers "N of M" while more pages exist and shows
   * the exact "N titles" only once the loaded list is complete).
   */
  totalResults?: number;
  source: ContentSource;
};

export type SearchSort = 'release-asc' | 'release-desc';
export type CollectionSort = 'For you' | 'Top rated' | 'Newest';

export type CollectionFilters = {
  genre?: string;
  year?: string;
  sort?: CollectionSort;
  /**
   * Explorer language filter (original-language), validated against the
   * existing DiscoverLanguage union. Undefined = no language constraint
   * (the pre-Explorer behavior — every existing caller passes nothing).
   */
  language?: DiscoverLanguage;
};

export type SearchFilters = {
  ott?: string;
  genre?: string;
  sort?: SearchSort;
};

// ============================================================
// Discover V2 — India-first catalog dimensions.
//
// The Discover page is now data-driven: each section has a stable
// `DiscoverSectionKey` and (for language-filterable sections) a
// `DiscoverLanguage` filter. The server's `discoverRail()` builder
// is the single source of truth for which TMDB endpoint + filters
// correspond to each section key — the browser never sends raw TMDB
// paths or arbitrary filter values.
//
// "All" is genuinely mixed: it issues ONE unfiltered catalog query
// (no language-bucket concatenation). India-first prioritization
// comes from `region=IN` / `watch_region=IN` / theatre availability,
// NOT from artificially reordering the All result.
// ============================================================

export type DiscoverLanguage =
  | 'all'
  | 'hi'    // Hindi
  | 'en'    // English
  | 'ta'    // Tamil
  | 'te'    // Telugu
  | 'ml'    // Malayalam
  | 'kn'    // Kannada
  | 'ja'    // Japanese (Explorer redesign: the anime catalog is genre 16 + 'ja' by the central classifier — a real TMDB code the Explorer anime language row offers honestly)
  | 'other'; // every TMDB original_language NOT in the above 7

// Single source of truth for the language union guard (Phase 7): both the
// normal Discover rail surface (service.isDiscoverLanguage) and the Adult
// Discover contract (adult-discover.ts) validate against THIS list, so the
// two surfaces can never drift apart. The Discover language dropdown keeps
// its own hardcoded option list (no Japanese option is offered there).
export const DISCOVER_LANGUAGES: readonly DiscoverLanguage[] = ['all', 'hi', 'en', 'ta', 'te', 'ml', 'kn', 'ja', 'other'];

export function isDiscoverLanguageValue(value: string | null | undefined): value is DiscoverLanguage {
  return typeof value === 'string' && (DISCOVER_LANGUAGES as readonly string[]).includes(value);
}

// ============================================================
// Phase 8 — Popular TV generic-category cleanup.
//
// Normal Popular TV (the `popular-series` Discover rail, backed by
// /discover/tv) additionally excludes the generic TV categories that
// dominate India popularity rankings and are the channel through which
// general-entertainment/linear-TV programming leaks into the rail:
//
//   10764 = Soap
//   10766 = News
//   10767 = Talk
//
// IMPORTANT — what this filter is NOT:
//   - It is NOT an Adult classifier. Soap/News/Talk titles are NOT
//     classified as Adult by this; a title is Adult only according to the
//     ONE central classifier (adult-providers.isAdultContent over
//     networks/providers/adult flag/isAnime). This is a curation filter
//     that runs ALONGSIDE the unconditional adult exclusion
//     (`without_networks` for TV, the transitional provider exclusion for
//     movies) and never replaces or weakens it.
//   - It is NOT conditional on Adult Mode. Normal Popular TV is
//     Adult-excluded regardless of Adult Mode state (the Phase 6
//     invariant); this genre exclusion is equally unconditional.
//
// The IDs are TMDB's public TV genre IDs (pure data, no env) so both the
// adapter query and the behavioral tests assert the exact same value.
// /discover/movie has no such genre dimension in this phase's scope
// (10764/10766/10767 are TV genres) — the movie half of Popular TV is
// unchanged.
// ============================================================
export const POPULAR_TV_WITHOUT_GENRES = '10764|10766|10767';

export type DiscoverSectionKey =
  | 'theatre'
  | 'new-ott'
  | 'popular-movie'
  | 'popular-series'
  | 'popular-anime'
  | 'top-rated-movie'
  | 'top-rated-series'
  | 'top-rated-anime'
  | 'genre-action'
  | 'genre-adventure'
  | 'genre-comedy'
  | 'genre-crime'
  | 'genre-thriller'
  | 'genre-scifi'
  | 'genre-drama'
  | 'genre-horror'
  | 'genre-romance'
  | 'adult-shows';

// ============================================================
// MAV-20 Phase B — Discover rail content-type chips.
//
// The Discover page renders one rail family per title (Popular, Top
// Rated, New on OTT, and every genre rail) with Movie / TV Shows /
// Anime chips. Popular-* and top-rated-* sections are ALREADY typed by
// their section key (popular-movie / popular-series / popular-anime …),
// so the chip there simply selects a different section key. The
// new-ott and genre-* sections carry ONE canonical section key and use
// this `type` dimension to scope their query to a content type.
//
// The union is CLOSED (validated server-side by isDiscoverRailType) —
// the browser can never send an arbitrary TMDB path or type value.
// ============================================================
export type DiscoverRailType = 'movie' | 'series' | 'anime';

export const DISCOVER_RAIL_TYPES: readonly DiscoverRailType[] = ['movie', 'series', 'anime'];

export function isDiscoverRailType(value: string | null | undefined): value is DiscoverRailType {
  return typeof value === 'string' && (DISCOVER_RAIL_TYPES as readonly string[]).includes(value);
}

export type DiscoverRailFilters = {
  section: DiscoverSectionKey;
  language: DiscoverLanguage;
  // OTT provider id (TMDB provider_id) — only meaningful for section='new-ott'.
  // Empty string means "All OTT" (mixed across all India providers).
  provider?: string;
  page?: number;
  // Content-type chip dimension (MAV-20 Phase B). Only meaningful for
  // section='new-ott' and the genre-* sections; popular-* and
  // top-rated-* sections are typed by their section key instead and
  // theatre/adult-shows ignore it. Undefined = the section's default
  // (untyped) dataset.
  type?: DiscoverRailType;
};

export type DiscoverProvider = {
  providerId: number;
  name: string;
  logoPath: string | null;
  // Stable URL-safe key derived from the provider name, used as the
  // `provider` query param so the client never sends raw ids.
  key: string;
};

export type ContentSearchResult = ContentList & {
  query: string;
  filters?: SearchFilters;
};

export type ContentErrorCode = 'CONFIG_MISSING' | 'UPSTREAM_ERROR' | 'RATE_LIMITED' | 'INVALID_RESPONSE' | 'NOT_FOUND';

export class ContentServiceError extends Error {
  code: ContentErrorCode;
  status: number;
  retryAfter?: number;

  constructor(message: string, options: { code: ContentErrorCode; status?: number; retryAfter?: number }) {
    super(message);
    this.name = 'ContentServiceError';
    this.code = options.code;
    this.status = options.status ?? 502;
    this.retryAfter = options.retryAfter;
  }
}

export function isContentType(value: string | null | undefined): value is ContentType {
  return value === 'movie' || value === 'series' || value === 'anime';
}

export function isValidContentId(value: string | null | undefined) {
  return Boolean(value && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(value));
}
