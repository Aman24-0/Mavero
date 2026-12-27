<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { getContinueWatching } from '$lib/client/progress/service';
  import { syncAuthenticatedState } from '$lib/client/progress/cloud';
  import { continueWatchingRecords } from '$lib/shared/progress-merge';
  import { progressToMedia } from '$lib/client/progress/presenter';
  import { page } from '$app/state';

  // FIX 3: all inline ads were removed (discover.between, discover.grid,
  // hero.slide). The ad model is now interstitial-only (pre-play + pre-
  // download), gated on the detail page. No <AdSlot> is mounted here.
  // Technical SEO remediation: the canonical host is the FIXED production
  // origin — never the request's origin (forged Host headers / deployment
  // subdomains must not self-canonicalize). `/` and `/discover` render the
  // same experience and BOTH canonicalize to the bare production origin
  // (the deliberate duplicate policy — /discover is excluded from the
  // sitemap and never redirected).
  import { PRODUCTION_ORIGIN } from '$lib/shared/seo';
  import { ArrowLeft, ArrowRight, Info, ListPlus, Play } from 'lucide-svelte';
  import { goto } from '$app/navigation';
  import { IS_WGT_BUILD } from '$lib/shared/build-mode';
  import type { MediaItem } from '$lib/data/content';
  import ContentRail from '$components/ContentRail.svelte';
  import DiscoverSection from '$components/DiscoverSection.svelte';
  import AdultDiscoverSection from '$components/AdultDiscoverSection.svelte';
  import EmptyState from '$components/EmptyState.svelte';
  import ScrollToTop from '$components/ScrollToTop.svelte';
  import AppFooter from '$components/AppFooter.svelte';
  // Discover redesign P1 — filter bar + bottom sheet + results grid.
  // The URL query is the source of truth (shareable + back button);
  // a filter swaps the rails for the grid, clearing it brings the
  // rails back byte-identically.
  // Discover redesign P2 — the discovery layer on the default view:
  // mood chips row + collection rails + Hidden gems rail (same URL
  // state).
  // Discover redesign P3 — the AI vibe box (the compact one-line card
  // ABOVE the mood chips): a phrase becomes the SAME filter state through the
  // /api/discover/vibe endpoint (OpenRouter + offline parser fallback)
  // and is applied through the SAME URL state; the session (phrase +
  // understood chips) lives with the page so the grid header can show
  // it and any manual edit ends it.
  import DiscoverFilterBar from '$components/DiscoverFilterBar.svelte';
  import DiscoverFilterSheet from '$components/DiscoverFilterSheet.svelte';
  import DiscoverResultsGrid from '$components/DiscoverResultsGrid.svelte';
  import DiscoverMoodChips from '$components/DiscoverMoodChips.svelte';
  import DiscoverCollectionRail from '$components/DiscoverCollectionRail.svelte';
  import DiscoverVibeBox from '$components/DiscoverVibeBox.svelte';
  // Discover redesign P4 — the feedback loop (Not interested / More like
  // this), the personal rails (Because you watched / Picked for you) and
  // Surprise me. All device-local: watch progress + favorites + the
  // localStorage liked/not-interested lists — nothing new is tracked,
  // nothing personal leaves the browser (the rails just fetch the SAME
  // public discover endpoints with derived genre ids).
  import DiscoverPersonalRail from '$components/DiscoverPersonalRail.svelte';
  import DiscoverCardActions from '$components/DiscoverCardActions.svelte';
  import DiscoverSurpriseButton from '$components/DiscoverSurpriseButton.svelte';
  import { discoverFeedbackVersion, getLiked } from '$lib/shared/discover-feedback.svelte';
  import { extractTmdbId } from '$lib/shared/routes';
  import type { WatchProgressRecord } from '$lib/shared/progress-records';
  import type { VibeToken } from '$lib/shared/discover-vibe';
  import {
    DISCOVER_COLLECTION_BY_ID,
    DISCOVER_COLLECTIONS,
    DISCOVER_FILTER_DEFAULT,
    DISCOVER_GENRES,
    DISCOVER_HIDDEN_GEMS,
    DISCOVER_MOOD_BY_ID,
    discoverBundleToFilterState,
    discoverFilterActiveCount,
    discoverFilterChips,
    isDiscoverFilterSort,
    parseDiscoverFilterParams,
    registerDiscoverKeywordLabels,
    removeDiscoverFilterChip,
    serializeDiscoverFilterApiQuery,
    serializeDiscoverFilterParams,
    type DiscoverFilterChip,
    type DiscoverFilterPreset,
    type DiscoverFilterState
  } from '$lib/shared/discover-taxonomy';
  import { haptic } from '$lib/client/haptics';
  import { toggleFavorite, isFavorite } from '$lib/client/progress/service';
  // MAV-20 Phase E: the batch tiers are fetched through the same
  // per-user, TTL-bounded, LRU-bounded client cache as the per-rail
  // requests (see rail-cache.ts for the safety contract) — back-nav
  // within the TTL renders instantly, concurrent mounts share in-flight
  // requests, and failures are never cached. The cache is intentionally
  // NOT cleared on batch success (back-nav must not force every rail
  // cold).
  import { fetchBatchWithCache } from '$lib/client/discover/rail-cache';
  import { appendReturnTo } from '$lib/shared/navigation';
  import { detailHref as detailPath, watchHref as watchPath } from '$lib/shared/routes';
  // Phase 9 fix: import the canonical SECTION_PRIORITY + canonicalExcludeIds
  // from the SHARED module (client-safe). The server dedup loop walks the
  // SAME SECTION_PRIORITY, so Show More exclude lists honor the same
  // canonical priority — even when the visual UI order differs (Comedy is
  // rendered before Crime/Thriller/Sci-Fi, but those are higher canonical
  // priority and must be excluded from Comedy's Show More).
  import { canonicalExcludeIds } from '$lib/shared/discover-batch';
  import type { DiscoverRailType, DiscoverSectionKey } from '$lib/server/content/types';

  let {
    featuredItem,
    heroItems = [],
    movies = [],
    series = [],
    anime = [],
    popularSeries = [],
    popularAnime = [],
    trendingHindiMovies = [],
    trendingRegionalMovies = [],
    topRatedMovies = [],
    topRatedSeries = [],
    topRatedAnime = [],
    newMovies = [],
    genreCollections = [],
    errorMessage = '',
    appConfig = null,
    tvBooting = false,
  }: {
    featuredItem: MediaItem | undefined;
    /** Server-selected Hero lineup in strict M/S/M/S/M/S order. May be empty
     *  on TMDB failure (the existing `.hero-fallback` "Featured title
     *  unavailable" section renders — no legacy fallback). May contain
     *  fewer than 6 items when candidate depth is thin (the carousel
     *  renders fewer slides — never appends stale content to fill). */
    heroItems?: MediaItem[];
    movies?: MediaItem[];
    series?: MediaItem[];
    anime?: MediaItem[];
    popularSeries?: MediaItem[];
    popularAnime?: MediaItem[];
    trendingHindiMovies?: MediaItem[];
    trendingRegionalMovies?: MediaItem[];
    topRatedMovies?: MediaItem[];
    topRatedSeries?: MediaItem[];
    topRatedAnime?: MediaItem[];
    newMovies?: MediaItem[];
    genreCollections?: { title: string; items: MediaItem[]; href: string }[];
    errorMessage?: string;
    appConfig?: { telegramUrl: string | null; discordUrl: string | null } | null;
    /** STAGE 4 (TV plan) — widget-build skeleton state. When TRUE the page
     *  shows skeleton rails instead of the "The shelves are quiet." empty
     *  state while the TV payload fetch is still in flight (the boot
     *  prefetch usually lands before mount, so this is rarely seen). Every
     *  production caller omits it → default false → byte-identical web
     *  behavior. The skeleton markup is styled ONLY from the injected
     *  tv-mode stylesheet (wgt_patch_shell §7) — no production CSS here. */
    tvBooting?: boolean;
  } = $props();

  type GalleryCategory = 'Movie' | 'Series' | 'Anime';
  type FeaturedHeroItem = { item: MediaItem; category: GalleryCategory };

  // Follow-up task 2 (§5): the Discover hero autoplay lifecycle is
  // hardened to the EXACT 4-second contract (was 7000ms). Same rules
  // as the Explorer spotlight: one deterministic timer that RE-QUEUES
  // after every automatic advance (the old code advanced once and
  // never re-queued — rotation stopped after the first tick), manual
  // navigation resets the countdown to a full 4s (the old 8s
  // "interaction release" window is removed), pointer/focus pause,
  // visibility pause, reduced motion disables automatic movement.
  const GALLERY_ROTATION_MS = 4000;
  const MAX_FEATURED_ITEMS = 6;

  // Navigation & Settings Redesign, Phase 1 — the Movies / TV Shows / Anime
  // quick chips were REMOVED: their only purpose was to enter the old
  // /discover/{movies,series,anime} child pages. Those destinations are now
  // independent first-class routes reachable directly from the primary
  // navigation, and Discover no longer owns them.

  // ============================================================
  // Discover V2 — data-driven section list (MAV-20 Phase B:
  // consolidated into chip FAMILIES).
  //
  // Each family maps to one or more `DiscoverSectionKey`s that the
  // server-side `discoverRail()` builder resolves to the right TMDB
  // endpoint + filters. The visual order below is EXACTLY the spec
  // order: theatre → new-ott → popular → top-rated → 9 genre rails.
  //
  // The Popular / Top Rated / New on OTT / genre families render one
  // rail with three compact chips (Movie / TV Shows / Anime):
  //   - popular: the chips select the EXISTING popular-{movie,series,
  //     anime} datasets (byte-identical queries — the same section
  //     keys the three separate rails used before consolidation);
  //   - top-rated: the EXISTING top-rated-{movie,series,anime} datasets;
  //   - new-ott: the SAME OTT query scoped per content type (the
  //     provider dropdown keeps working across all three chips);
  //   - genre families: the movie rail keeps its current query; the
  //     TV Shows chip queries the REAL TMDB TV genre id and the Anime
  //     chip the established merged-anime query with the per-side
  //     genre constraint (sections with no real TV/anime genre serve
  //     an honest empty state — never an invented id).
  //
  // Language-filterable variants render a language dropdown; anime
  // variants never do (the anime catalog is Japanese by construction —
  // the same reason the Anime Explorer offers no language row). The
  // OTT family renders the provider dropdown (loaded from
  // /api/discover/providers) on every chip.
  // ============================================================
  type RailVariant = {
    /** Rail section key sent to /api/discover/rail. */
    section: DiscoverSectionKey;
    /** Content-type dimension — only for the new-ott + genre families. */
    type?: DiscoverRailType;
  };

  type SectionFamily = {
    /** Stable family id — also the UI state key for the selected chip. */
    key: string;
    title: string;
    /** Render the Movie / TV Shows / Anime chips beside the title. */
    typeChips: boolean;
    /** Language dropdown for the movie/series variants (never anime). */
    languageFilter: boolean;
    providerFilter: boolean;
    variants: { movie: RailVariant; series: RailVariant; anime: RailVariant };
  };

  function genreFamily(name: 'action' | 'adventure' | 'comedy' | 'crime' | 'thriller' | 'scifi' | 'drama' | 'horror' | 'romance', title: string): SectionFamily {
    const section = `genre-${name}` as DiscoverSectionKey;
    return {
      key: section,
      title,
      typeChips: true,
      languageFilter: true,
      providerFilter: false,
      variants: {
        movie: { section },
        series: { section, type: 'series' },
        anime: { section, type: 'anime' }
      }
    };
  }

  const CORE_FAMILIES: SectionFamily[] = [
    {
      key: 'theatre',
      title: 'Running in theatre 🎥',
      typeChips: false,
      languageFilter: true,
      providerFilter: false,
      variants: { movie: { section: 'theatre' }, series: { section: 'theatre' }, anime: { section: 'theatre' } }
    },
    {
      key: 'new-ott',
      title: 'New on OTT',
      typeChips: true,
      languageFilter: false,
      providerFilter: true,
      variants: {
        movie: { section: 'new-ott', type: 'movie' },
        series: { section: 'new-ott', type: 'series' },
        anime: { section: 'new-ott', type: 'anime' }
      }
    },
    {
      key: 'popular',
      title: 'Popular',
      typeChips: true,
      languageFilter: true,
      providerFilter: false,
      variants: {
        movie: { section: 'popular-movie' },
        series: { section: 'popular-series' },
        anime: { section: 'popular-anime' }
      }
    },
    {
      key: 'top-rated',
      title: 'Top Rated',
      typeChips: true,
      languageFilter: true,
      providerFilter: false,
      variants: {
        movie: { section: 'top-rated-movie' },
        series: { section: 'top-rated-series' },
        anime: { section: 'top-rated-anime' }
      }
    }
  ];

  // FINAL POLISH D — the genre families are a SEPARATE list: the visual
  // order on the default view is core rails (theatre → new-ott →
  // popular → top-rated) → COLLECTION rails + Hidden gems → genre
  // families → Adult Shows. (The batch fetch tiers are fetch-priority
  // only — the server dedup order is unchanged.)
  const GENRE_FAMILIES: SectionFamily[] = [
    genreFamily('action', 'Action'),
    genreFamily('adventure', 'Adventure'),
    genreFamily('comedy', 'Comedy'),
    genreFamily('crime', 'Crime'),
    genreFamily('thriller', 'Thriller'),
    genreFamily('scifi', 'Sci-Fi'),
    genreFamily('drama', 'Drama'),
    genreFamily('horror', 'Horror'),
    genreFamily('romance', 'Romance')
  ];

  // The selected chip per family (parent-owned; DiscoverSection is
  // re-keyed on change so a switch is a FRESH mount with fresh state —
  // items, pagination cursor, loading state and error can never leak
  // from the previous type). Default: Movie (the first chip).
  let selectedTypes = $state<Record<string, DiscoverRailType>>({});
  function selectedTypeFor(family: SectionFamily): DiscoverRailType {
    return selectedTypes[family.key] ?? 'movie';
  }
  function selectType(familyKey: string, type: DiscoverRailType) {
    if ((selectedTypes[familyKey] ?? 'movie') === type) return;
    selectedTypes = { ...selectedTypes, [familyKey]: type };
  }

  // ============================================================
  // Discover redesign P1 — FILTER STATE (URL is the source of truth).
  //
  // parseDiscoverFilterParams returns null when NO filter param is
  // present — the default hero + rails view. Any param (including a
  // non-`all` type) activates the results grid and hides the rails;
  // clearing the filter navigates back to the bare path and the rails
  // return untouched. Updates go through goto(replaceState/noScroll/
  // keepFocus) — filter changes never pollute the history stack, while
  // BACK still restores the previous filter (popstate → page.url →
  // derived state → grid refetches).
  //
  // TV widget build: the hash router cannot carry query params, so the
  // whole filter surface stays compile-time out of the widget bundle
  // (the TV Discover page remains exactly today's experience).
  // ============================================================
  const urlFilter = $derived(parseDiscoverFilterParams(page.url.searchParams));
  const filter = $derived(urlFilter ?? DISCOVER_FILTER_DEFAULT);
  const filterActive = $derived(urlFilter !== null);

  let filterSheetOpen = $state(false);
  let gridTotalResults = $state<number | null>(null);

  function updateFilter(next: DiscoverFilterState) {
    // P2: every MANUAL edit (sheet apply / chip ✕ / type / sort / clear
    // all) leaves the preset world — the URL no longer carries
    // mood=/collection= (a stale "on" mood chip is impossible), while
    // the expanded bundle fields stay as the explicit filter.
    // P3: a manual edit also ends the vibe session — the URL no longer
    // carries what the phrase produced.
    vibeSession = null;
    const query = serializeDiscoverFilterParams({ ...next, preset: null });
    void goto(`${page.url.pathname}${query ? `?${query}` : ''}`, { replaceState: true, noScroll: true, keepFocus: true });
  }
  function applyFilterSheet(next: DiscoverFilterState) {
    filterSheetOpen = false;
    updateFilter(next);
  }
  function changeFilterType(next: string) {
    if (next !== 'all' && next !== 'movie' && next !== 'tv' && next !== 'anime') return;
    updateFilter({ ...filter, type: next });
  }
  function changeFilterSort(next: string) {
    if (!isDiscoverFilterSort(next)) return;
    updateFilter({ ...filter, sort: next });
  }

  // ============================================================
  // Discover redesign P2 — the DISCOVERY layer on the DEFAULT view:
  // mood chips + subgenre collection rails + the Hidden gems rail.
  //
  // A mood/collection is a PRESET: tapping it writes ?mood=<id> /
  // ?collection=<id> — the preset key ONLY, because the bundle fields
  // are implied by the id on both sides (client parse + server API
  // parse expand through the SAME shared merge). The preset joins the
  // P1 URL state: shareable, reload-safe, back-button-safe.
  //
  // Tapping the ACTIVE mood again (or Clear all) returns to the
  // default view. Every manual edit goes through updateFilter, which
  // strips the preset key — the mood chip can never go stale.
  // ============================================================
  const activeMoodId = $derived(filter.preset?.kind === 'mood' ? filter.preset.id : null);
  const activeMood = $derived(activeMoodId !== null ? (DISCOVER_MOOD_BY_ID.get(activeMoodId) ?? null) : null);
  const activeCollection = $derived(filter.preset?.kind === 'collection' ? (DISCOVER_COLLECTION_BY_ID.get(filter.preset.id) ?? null) : null);
  /** The grid header for a preset view ("Chilling — slow-burn …"). */
  const gridPresetTitle = $derived(activeMood?.label ?? activeCollection?.title ?? null);
  const gridPresetBlurb = $derived(activeMood?.blurb ?? activeCollection?.blurb ?? '');

  function applyDiscoverPreset(preset: DiscoverFilterPreset) {
    const bundle = preset.kind === 'mood' ? DISCOVER_MOOD_BY_ID.get(preset.id) : DISCOVER_COLLECTION_BY_ID.get(preset.id);
    if (!bundle) return;
    vibeSession = null; // a preset tap replaces whatever vibe was active
    const state = discoverBundleToFilterState(bundle.filter, preset);
    const query = serializeDiscoverFilterParams(state);
    if (!query) return;
    void goto(`${page.url.pathname}?${query}`, { replaceState: true, noScroll: true, keepFocus: true });
  }

  function handleMoodSelect(id: string) {
    // Tap the active mood again → back to the default view.
    if (activeMoodId === id) {
      updateFilter(DISCOVER_FILTER_DEFAULT);
      return;
    }
    applyDiscoverPreset({ kind: 'mood', id });
  }

  // ============================================================
  // Discover redesign P3 — the VIBE SESSION: the applied phrase +
  // understood chips. The FILTER lives in the URL (the same P1/P2
  // state); the session only carries the presentation (the grid
  // header shows the phrase + the understood summary). A pure-mood
  // vibe serialises to ?mood=<id> — the mood chip lights up as well.
  // ============================================================
  let vibeSession = $state<{ phrase: string; tokens: VibeToken[] } | null>(null);
  const gridVibePhrase = $derived(vibeSession?.phrase ?? null);
  const gridVibeSummary = $derived(vibeSession ? vibeSession.tokens.map((token) => token.label).join(' · ') : '');

  function handleVibeApply(nextFilter: DiscoverFilterState, phrase: string, tokens: VibeToken[]) {
    // OWNER FEEDBACK — register the runtime-resolved keyword labels
    // (keywordNames the server resolved through TMDB keyword search
    // but that are NOT in the static taxonomy) so the filter bar's
    // chips read their real names instead of "Tag 12345".
    registerDiscoverKeywordLabels(
      tokens
        .filter((token) => token.kind === 'tag' || token.kind === 'excludeTag')
        .map((token) => ({
          id: token.remove && (token.remove.kind === 'keyword' || token.remove.kind === 'excludeKeyword') ? token.remove.id : 0,
          label: token.kind === 'excludeTag' ? token.label.replace(/^No /, '') : token.label
        }))
        .filter((entry) => entry.id > 0)
    );
    // The SAME URL state as the filter bar — serializeDiscoverFilterParams
    // decides preset-key-only (?mood=<id>) vs the explicit fields, exactly
    // like the mood chips / manual filters.
    const query = serializeDiscoverFilterParams(nextFilter);
    if (!query) return;
    vibeSession = { phrase, tokens };
    void goto(`${page.url.pathname}?${query}`, { replaceState: true, noScroll: true, keepFocus: true });
  }

  function handleVibeRemoveToken(token: VibeToken) {
    if (!vibeSession) return;
    const remaining = vibeSession.tokens.filter((entry) => entry !== token);
    if (token.kind === 'mood' || token.kind === 'collection') {
      // A preset token has no chip dimension — removing it resets the
      // whole vibe (the same contract as tapping the mood chip again).
      vibeSession = null;
      updateFilter(DISCOVER_FILTER_DEFAULT);
      return;
    }
    if (token.remove) {
      // Remove the dimension EXACTLY like the normal filter chips —
      // removeDiscoverFilterChip reads only chip.dimension, so the
      // token's dimension rides a minimal chip shell.
      const shell: DiscoverFilterChip = { key: `vibe-${token.kind}`, label: token.label, tone: 'include', dimension: token.remove };
      updateFilter(removeDiscoverFilterChip(filter, shell));
      vibeSession = remaining.length > 0 ? { phrase: vibeSession.phrase, tokens: remaining } : null;
    }
  }

  // ============================================================
  // Discover redesign P4 — the FEEDBACK LOOP ("More like this") and
  // the PERSONAL RAILS. Every signal is device-local:
  //   - watch history: the canonical progress records the app already
  //     stores (the SAME records the Continue-watching rail reads —
  //     local-first, cloud-converged via loadContinue);
  //   - liked: the localStorage list the "More like this" action
  //     writes (genres + keywords of the liked title).
  // Nothing is tracked or sent anywhere new: the rails below fetch
  // the SAME public endpoints the rest of Discover uses, carrying
  // only derived taxonomy genre/keyword ids.
  // ============================================================

  // "More like this" — the action sheet hands over the derived filter;
  // it applies through the SAME URL state as a manual filter (the P1
  // grid shows the similar titles). A manual filter ends the vibe.
  function handleMoreLikeThis(nextFilter: DiscoverFilterState) {
    const query = serializeDiscoverFilterParams({ ...nextFilter, preset: null });
    if (!query) return;
    vibeSession = null;
    void goto(`${page.url.pathname}?${query}`, { replaceState: true, noScroll: true, keepFocus: true });
  }

  // The canonical watch records (most recent first) — set alongside
  // every localContinueItems assignment below so the personal rails
  // always read the SAME converged list Continue watching shows.
  let personalReady = $state(false);
  let personalRecords = $state<WatchProgressRecord[]>([]);

  function applyWatchRecords(records: WatchProgressRecord[]) {
    localContinueItems = records.map(progressToMedia);
    personalRecords = records;
    personalReady = true;
  }

  /** Snapshot genre NAMES → taxonomy genre ids (official TMDB genre
   *  names ARE the taxonomy names; unknown names skip honestly). */
  function genreIdsFromNames(names: readonly string[] | undefined): number[] {
    const ids: number[] = [];
    for (const name of names ?? []) {
      const id = genreIdByName.get(name.trim().toLowerCase());
      if (id !== undefined && !ids.includes(id)) ids.push(id);
    }
    return ids;
  }

  const genreIdByName = new Map(DISCOVER_GENRES.map((genre) => [genre.name.toLowerCase(), genre.id]));

  /** The device-local not-interested key of a watch record — the SAME
   *  `${type}:${tmdbId}` shape every list item uses. */
  function recordCanonicalKey(record: WatchProgressRecord): string {
    const bare = extractTmdbId(record.contentId);
    return bare ? `${record.contentType}:${bare}` : `${record.contentType}:${record.contentId}`;
  }

  // ------------------------------------------------------------
  // "Because you watched <Title>" — the most recent in-progress /
  // completed title → its similar titles via the EXISTING
  // /api/content/recommendations endpoint; falls back to a
  // discover-filter by that title's own genres when the endpoint
  // comes back empty. Hidden entirely when there is no history.
  // ------------------------------------------------------------
  const becauseSource = $derived(personalReady ? (personalRecords[0] ?? null) : null);
  const becauseGenreIds = $derived(becauseSource ? genreIdsFromNames(becauseSource.snapshot.genres) : []);
  const becauseRecUrl = $derived(becauseSource ? `/api/content/recommendations/${becauseSource.contentType}/${becauseSource.contentId}` : '');
  const becauseFallbackQuery = $derived(
    becauseSource && becauseGenreIds.length > 0 ? serializeDiscoverFilterApiQuery({ ...DISCOVER_FILTER_DEFAULT, genreIds: becauseGenreIds }, 1) : ''
  );
  const becauseViewAllQuery = $derived(
    becauseSource && becauseGenreIds.length > 0 ? serializeDiscoverFilterParams({ ...DISCOVER_FILTER_DEFAULT, genreIds: becauseGenreIds }) : ''
  );

  // ------------------------------------------------------------
  // "Picked for you" — the genres of the last ~5 watched titles
  // UNION the liked list's genres + keywords → ONE discover filter
  // (sort popularity, rail slice). Hidden when the aggregate is
  // empty. Re-derives on every liked-list write (the store version).
  // ------------------------------------------------------------
  const pickedGenreIds = $derived.by(() => {
    void discoverFeedbackVersion.version; // liked-list writes re-derive
    if (!personalReady) return [];
    const ids: number[] = [];
    for (const record of personalRecords.slice(0, 5)) {
      for (const id of genreIdsFromNames(record.snapshot.genres)) {
        if (!ids.includes(id)) ids.push(id);
      }
    }
    for (const liked of getLiked()) {
      for (const id of liked.genres) {
        if (!ids.includes(id)) ids.push(id);
      }
    }
    return ids.slice(0, 12);
  });
  const pickedKeywordIds = $derived.by(() => {
    void discoverFeedbackVersion.version;
    if (!personalReady) return [];
    const ids: number[] = [];
    for (const liked of getLiked()) {
      for (const id of liked.keywords) {
        if (!ids.includes(id)) ids.push(id);
      }
    }
    return ids.slice(0, 10);
  });
  const pickedHasSignals = $derived(pickedGenreIds.length > 0 || pickedKeywordIds.length > 0);
  const pickedState = $derived({ ...DISCOVER_FILTER_DEFAULT, genreIds: pickedGenreIds, keywordIds: pickedKeywordIds, sort: 'popularity' as const });
  const pickedRailQuery = $derived(pickedHasSignals ? serializeDiscoverFilterApiQuery(pickedState, 1) : '');
  const pickedViewAllQuery = $derived(pickedHasSignals ? serializeDiscoverFilterParams(pickedState) : '');
  /** The source title's canonical id — excluded from its own
   *  "Because you watched" rail. */
  const becauseSourceKey = $derived(becauseSource ? recordCanonicalKey(becauseSource) : '');

  // Collection rails + Hidden gems — page-1 lists served through the
  // SAME /api/discover/filter module (rail=1 caps the payload); the
  // rail fetch AND its "View all" href come from the ONE bundle →
  // state → serialiser code path (module-scope: the queries are pure
  // taxonomy serializations, only the pathname is page-reactive).
  const COLLECTION_RAILS = DISCOVER_COLLECTIONS.map((entry) => {
    const preset: DiscoverFilterPreset = { kind: 'collection', id: entry.id };
    const state = discoverBundleToFilterState(entry.filter, preset);
    return {
      collection: entry,
      viewAllQuery: serializeDiscoverFilterParams(state),
      railQuery: serializeDiscoverFilterApiQuery(state, 1)
    };
  });
  const HIDDEN_GEMS_STATE = discoverBundleToFilterState(DISCOVER_HIDDEN_GEMS.filter);
  const HIDDEN_GEMS_RAIL_QUERY = serializeDiscoverFilterApiQuery(HIDDEN_GEMS_STATE, 1);
  const HIDDEN_GEMS_VIEW_ALL_QUERY = serializeDiscoverFilterParams(HIDDEN_GEMS_STATE);

  // Adult mode state — fetched client-side from /api/settings/adult-mode.
  // The server is the authority; the client only reflects server state.
  // Phase 8: the "Indian Adult Shows" rail no longer uses the legacy
  // watch-provider dropdown endpoint — the Phase 7 Adult Discover contract
  // has NO provider parameter (the verified Adult network set is
  // server-controlled and invisible to the client). The dedicated
  // AdultDiscoverSection component fetches the authorized,
  // classifier-confirmed catalog from the dedicated adult-discover API,
  // which independently re-evaluates authorization on every request.
  let adultCanAccess = $state(false);

  // Phase 8: cross-rail dedup state. The batch endpoint fetches rails
  // in priority order with a global seen set. The results are distributed
  // to each DiscoverSection as initialItems, and the excludeIds (all
  // canonical IDs from higher-priority rails) are passed for Show More.
  // Phase 9: each rail result now also includes `page` (the ACTUAL last
  // fetched page the batch consumed) and `hasNextPage` — both passed
  // through to DiscoverSection so Show More resumes from the correct
  // continuation page and the hasNextPage flag is authoritative (not
  // inferred from item count).
  //
  // MAV-20 Phase E — the single all-or-nothing batch request is now TWO
  // PRIORITY TIERS fired in parallel:
  //   Tier 1 (the top of the page): theatre + new-ott + the Popular
  //     family. Server-side this is a priority-PREFIX scope — the
  //     request returns as soon as ITS sections are computed and never
  //     waits for the top-rated/genre continuations that dominated the
  //     old cold-batch latency. These rails render the moment tier 1
  //     arrives.
  //   Tier 2 (everything below): Top Rated + every genre rail. Fired in
  //     parallel with tier 1; the server processes the same priority
  //     prefix (tier-1 sections resolve from the shared in-flight-
  //     deduplicated server caches), so the total upstream TMDB work
  //     equals the old single batch — the tail is not slower, and the
  //     top of the page no longer waits for it.
  // Both tiers flow through the per-user TTL-bounded batch cache
  // (rail-cache.ts) — back-nav within the TTL renders instantly and
  // concurrent mounts share in-flight requests.
  type BatchRailState = { items: MediaItem[]; page: number; hasNextPage: boolean } | undefined;
  let batchRails = $state<Record<string, BatchRailState>>({});
  let tier1Status = $state<'pending' | 'success' | 'failed'>('pending');
  let tier2Status = $state<'pending' | 'success' | 'failed'>('pending');

  const TIER1_SECTIONS = 'theatre,new-ott,popular-movie,popular-series,popular-anime';
  const TIER2_SECTIONS = 'top-rated-movie,top-rated-series,top-rated-anime,genre-action,genre-adventure,genre-crime,genre-thriller,genre-scifi,genre-comedy,genre-drama,genre-horror,genre-romance';
  const TIER2_KEYS = new Set(TIER2_SECTIONS.split(','));

  function batchTierUrl(sections: string) {
    return `/api/discover/batch?language=all&sections=${encodeURIComponent(sections)}`;
  }

  async function fetchBatchTier(url: string): Promise<Record<string, { items: MediaItem[]; page: number; hasNextPage: boolean }>> {
    return fetchBatchWithCache(url, page.data.user?.id, async () => {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`Batch request failed (${response.status}).`);
      const payload = await response.json();
      if (!payload.ok || !payload.rails) throw new Error('Batch request failed.');
      return payload.rails as Record<string, { items: MediaItem[]; page: number; hasNextPage: boolean }>;
    });
  }

  function loadBatchRails() {
    // Performance fix: do NOT clear the rail/batch caches on success.
    // The caches store per-rail + per-tier results keyed by (user, URL).
    // Clearing them on every fetch defeats their purpose — back-nav
    // from a detail page would force every rail cold. They are
    // per-user keyed, TTL-bounded (2 min), and LRU-bounded — they
    // cannot serve another user's rails.
    void fetchBatchTier(batchTierUrl(TIER1_SECTIONS))
      .then((rails) => {
        batchRails = { ...batchRails, ...rails };
        tier1Status = 'success';
      })
      .catch(() => {
        // Silent fail — tier-1 sections fall back to independent fetches.
        tier1Status = 'failed';
      });
    void fetchBatchTier(batchTierUrl(TIER2_SECTIONS))
      .then((rails) => {
        batchRails = { ...batchRails, ...rails };
        tier2Status = 'success';
      })
      .catch(() => {
        // Silent fail — tier-2 sections fall back to independent fetches.
        tier2Status = 'failed';
      });
  }

  // MAV-20 Phase B/E — the batch resolution a given rail variant sees.
  //
  // Batch-backed variants (every variant whose rail comes from the
  // batch payload: popular-* / top-rated-* by section key, plus the
  // MOVIE variants of new-ott and the genre families) observe the
  // status of the tier that owns their section key.
  //
  // Chip variants that are NOT part of the batch payload (the TV
  // Shows / Anime variants of new-ott + genre families) wait until
  // BOTH tiers resolve — their independent first load must carry the
  // COMPLETE cross-rail exclude list (which spans both tiers) — and
  // are then told to fetch independently ('failed' in the section
  // state machine's vocabulary: "no batch dataset exists for this
  // variant; an independent fetch is allowed and will include the
  // full exclude list").
  function batchStatusFor(variant: RailVariant): 'pending' | 'success' | 'failed' {
    if (variant.type !== undefined) {
      return tier1Status === 'pending' || tier2Status === 'pending' ? 'pending' : 'failed';
    }
    return TIER2_KEYS.has(variant.section) ? tier2Status : tier1Status;
  }

  // ============================================================
  // Cross-rail exclude list — CANONICAL PRIORITY, NOT VISUAL ORDER.
  //
  // Phase 9 critical fix:
  //   The previous implementation walked the visual UI SECTIONS array,
  //   which has Comedy rendered BEFORE Crime/Thriller/Sci-Fi. But the
  //   server dedup loop walks SECTION_PRIORITY (canonical server order),
  //   where Crime/Thriller/Sci-Fi come BEFORE Comedy.
  //
  //   This mismatch caused Show More on genre-comedy to NOT exclude
  //   items already accepted into genre-crime / genre-thriller /
  //   genre-scifi (which appear visually below comedy) — allowing the
  //   same canonical ID to be reintroduced by Show More and breaking
  //   the cross-rail dedup invariant.
  //
  //   Fix: delegate to `canonicalExcludeIds()` from the SHARED module.
  //   It walks SECTION_PRIORITY (the SAME order the server uses), so
  //   every section that is canonically higher-priority than the
  //   current section contributes its IDs to the exclude list —
  //   REGARDLESS of where the section appears in the visual UI.
  //
  //   The visual UI SECTIONS array above is INTENTIONALLY left in its
  //   current order (Comedy before Crime/Thriller/Sci-Fi) — that order
  //   matches the spec's "spectacle-first" UX. Only the exclude-list
  //   computation is now canonical-priority-aware.
  // ============================================================
  function excludeIdsFor(sectionKey: string): string[] {
    return canonicalExcludeIds(sectionKey, batchRails);
  }

  async function loadAdultModeSettings() {
    try {
      const response = await fetch('/api/settings/adult-mode');
      if (!response.ok) return;
      const payload = await response.json();
      if (!payload.ok) return;
      adultCanAccess = Boolean(payload.canAccess);
    } catch {
      // Silent fail — adult section stays hidden.
    }
  }

  // OTT provider list — PRODUCTION-HARDENING PASS-THROUGH: the list now
  // travels IN the page payload (`page.data.ottProviders`, projected by the
  // server load with the exact /api/discover/providers shape), so the
  // normal first paint of / and /discover needs NO extra HTTP roundtrip.
  // The endpoint fetch is kept as the fallback for the cases the server
  // data cannot cover (upstream failure → empty server list, or a load
  // payload composed before this change).
  let ottProviders = $state<{ value: string; label: string; logoUrl?: string }[]>([]);

  /** Curate + sort + project the raw provider list (shared by both paths). */
  function applyOttProviders(list: { key: string; name: string; logoUrl: string }[]) {
    // Curate to ~15 recognizable India-relevant providers. We prioritize
    // well-known names; the rest are still available but lower in the list.
    const known = ['netflix', 'amazon-prime-video', 'prime-video', 'jiocinema', 'jiohotstar', 'hotstar', 'sonyliv', 'sony-liv', 'zee5', 'sunnxt', 'sun-nxt', 'mx-player', 'aha', 'hoichoi', 'mubi', 'lionsgate-play', 'discovery-plus', 'apple-tv', 'apple-tv-plus'];
    const sorted = [...list].sort((a, b) => {
      const ai = known.indexOf(a.key);
      const bi = known.indexOf(b.key);
      if (ai !== -1 && bi !== -1) return ai - bi;
      if (ai !== -1) return -1;
      if (bi !== -1) return 1;
      return a.name.localeCompare(b.name);
    });
    ottProviders = sorted.slice(0, 15).map((p) => ({ value: p.key, label: p.name, logoUrl: p.logoUrl }));
  }

  async function loadOttProviders() {
    // Server pass-through first (see above): present AND non-empty means
    // the load composed a healthy provider list — zero extra requests.
    const serverProviders = page.data.ottProviders;
    if (Array.isArray(serverProviders) && serverProviders.length > 0) {
      applyOttProviders(serverProviders);
      return;
    }
    try {
      const response = await fetch('/api/discover/providers');
      if (!response.ok) return;
      const payload = await response.json();
      if (!payload.ok || !Array.isArray(payload.providers)) return;
      applyOttProviders(payload.providers);
    } catch {
      // Silent fail — the OTT section will still load with "All OTT" only.
    }
  }

  // PHASE E fix: these MUST be $state. In Svelte 5 runes mode a plain `let`
  // is NOT reactive — the $derived below reads these values, so assignments
  // made after the async loadContinue() resolve (onMount, visibilitychange,
  // pageshow/BFCache reload) never invalidated the derived and the
  // "Continue watching" rail stayed hidden even when records existed.
  // My List avoids the same trap by declaring its records with $state.
  let localContinueLoaded = $state(false);
  let localContinueItems = $state<MediaItem[]>([]);
  let heroTrack = $state<HTMLElement>();
  let galleryPaused = false;
  let reducedMotion = false;
  let galleryRotationTimer: ReturnType<typeof setTimeout> | undefined;
  let destroyed = false;
  let motionQuery: MediaQueryList | undefined;
  let scrollTimeout: ReturnType<typeof setTimeout> | undefined;
  let heroFavoriteSet = $state(new Set<string>());

  async function toggleHeroFavorite(event: Event) {
    event.preventDefault();
    event.stopPropagation();
    if (!activeHero) return;
    const item = activeHero.item;
    const key = `${item.type}:${item.id}`;
    const snapshot = { title: item.title, poster: item.poster, backdrop: item.backdrop, year: item.year, runtime: item.runtime, rating: item.rating, genres: item.genres, description: item.description };
    try {
      const result = await toggleFavorite(item.type, item.id, snapshot);
      const next = new Set(heroFavoriteSet);
      if (result.saved) {
        next.add(key);
      } else {
        next.delete(key);
      }
      heroFavoriteSet = next;
      haptic('light');
    } catch {
      // Silent fail — don't break hero interaction
    }
  }

  async function refreshHeroFavoriteState() {
    if (!activeHero) return;
    const item = activeHero.item;
    const key = `${item.type}:${item.id}`;
    try {
      const fav = await isFavorite(item.type, item.id);
      const next = new Set(heroFavoriteSet);
      if (fav) next.add(key); else next.delete(key);
      heroFavoriteSet = next;
    } catch {
      // ignore
    }
  }

  function uniqueItems(items: MediaItem[]) {
    const seen = new Set<string>();
    return items.filter((item) => {
      const key = `${item.type}:${item.id}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  function hasHeroImage(item: MediaItem) {
    return Boolean(item.backdrop?.trim() || item.poster?.trim());
  }

  function categoryFor(item: MediaItem): GalleryCategory {
    return item.type === 'movie' ? 'Movie' : item.type === 'series' ? 'Series' : 'Anime';
  }

  function createFeaturedItems(items: MediaItem[]): FeaturedHeroItem[] {
    return uniqueItems(items)
      .filter((item) => item.id.trim() && item.title.trim() && hasHeroImage(item))
      .slice(0, MAX_FEATURED_ITEMS)
      .map((item) => ({ item, category: categoryFor(item) }));
  }

  let localContinue = $derived(localContinueLoaded ? localContinueItems : []);
  // MAV-20 Phase D — the origin URL the hero's Play / See More links
  // carry as `from`, so the detail page (and player) can return to the
  // ACTUAL page the hero was viewed on.
  let heroOrigin = $derived(`${page.url.pathname}${page.url.search}${page.url.hash}`);
  let hasCatalog = $derived(Boolean(featuredItem || localContinue.length || movies.length || series.length || anime.length));
  // ===========================================================================
  // Hero lineage contract (production bug fix — commit after 89bb711).
  //
  // The previous implementation had a legacy fallback that took the
  // server-selected `heroItems` and topped it up with items from the
  // raw trending rails (via `createFallbackItems()`). The fallback
  // had NO freshness filter and NO M/S/M/S/M/S enforcement. When the
  // server-side selector returned [] (because all trending movies
  // were >30 days old at the test date), the fallback picked
  // `featuredItem` (computed by selectFeatured — no freshness) which
  // was Reacher, then 5 movies from trending → S/M/M/M/M/M.
  //
  // The contract now is:
  //   1. The server is the SOLE canonical source of Hero slides via
  //      `heroItems` (returned by loadDiscoverData → loadHeroLineup →
  //      selectHeroLineup).
  //   2. `featuredItems` is derived DIRECTLY from `heroItems` — no
  //      legacy fallback, no createFeaturedItems, no createFallbackItems.
  //   3. When `heroItems` is shorter than 6, the carousel renders
  //      fewer slides — NEVER appends stale content to fill the UI.
  //   4. When `heroItems` is empty (TMDB failure), the existing
  //      `.hero-fallback` "Featured title unavailable" section renders
  //      below — no fake content.
  // ===========================================================================
  let featuredItems = $derived(
    heroItems
      .filter((item) => item.id.trim() && item.title.trim() && hasHeroImage(item))
      .slice(0, MAX_FEATURED_ITEMS)
      .map((item) => ({ item, category: categoryFor(item) }))
  );
  // Reset activeIndex if it's out of bounds after featuredItems changes.
  let activeIndex = $state(0);
  // FIX 3: no hero ad — the carousel is exactly featuredItems.length slides.
  let heroSlideCount = $derived(featuredItems.length);
  // Hero ad removed — the active slide is always a featured item now.
  let activeHero = $derived(featuredItems[activeIndex]);
  let activeHeroImage = $derived(activeHero?.item.backdrop?.trim() || activeHero?.item.poster?.trim() || '');
  let heroFavoriteKey = $derived(activeHero ? `${activeHero.item.type}:${activeHero.item.id}` : '');
  let isHeroFavorite = $derived(heroFavoriteSet.has(heroFavoriteKey));
  // Refresh favorite state when hero changes
  $effect(() => {
    if (heroFavoriteKey && !destroyed) void refreshHeroFavoriteState();
  });
  // Clamp activeIndex when the carousel shrinks (use heroSlideCount so the
  // sponsored slide index stays valid).
  $effect(() => {
    if (heroSlideCount > 0 && activeIndex >= heroSlideCount) activeIndex = 0;
  });

  // ============================================================
  // STAGE 4 (TV plan) — autoplay re-arm. The onMount call below armed the
  // 4s rotation ONCE — but on the widget build `featuredItems` is still
  // EMPTY at mount (the TV payload arrives asynchronously), so the guard
  // `featuredItems.length < 2 → return` left the timer permanently unset:
  // the reported "hero does NOT auto-slide on the TV". This effect re-arms
  // the rotation the moment the slide set becomes navigable. On the web the
  // onMount call already armed it — queueGalleryRotation clears before
  // setting, so this effect's single extra call just restarts the SAME 4s
  // countdown once at mount: no duplicate timers by construction, no web
  // behavior change.
  // ============================================================
  $effect(() => {
    if (heroSlideCount >= 2) queueGalleryRotation();
  });

  function clearTimers() {
    if (galleryRotationTimer) clearTimeout(galleryRotationTimer);
    if (scrollTimeout) clearTimeout(scrollTimeout);
    galleryRotationTimer = undefined;
    scrollTimeout = undefined;
  }

  // ONE rotation entry point: always clears any pending timer first —
  // duplicate timers are impossible by construction.
  function queueGalleryRotation() {
    if (heroSlideCount < 2 || galleryPaused || reducedMotion || destroyed) return;
    if (galleryRotationTimer) clearTimeout(galleryRotationTimer);
    galleryRotationTimer = setTimeout(() => {
      galleryRotationTimer = undefined;
      if (galleryPaused || reducedMotion || destroyed || document.hidden) return;
      scrollToSlide((activeIndex + 1) % heroSlideCount, true);
      // THE lifecycle fix (Follow-up task 2 §5): re-queue after every
      // automatic advance so the normal cadence is exactly 4s forever.
      queueGalleryRotation();
    }, GALLERY_ROTATION_MS);
  }

  function pauseGallery() {
    galleryPaused = true;
    if (galleryRotationTimer) clearTimeout(galleryRotationTimer);
    galleryRotationTimer = undefined;
  }

  function resumeGallery() {
    galleryPaused = false;
    queueGalleryRotation();
  }

  // Manual navigation: show the slide immediately + reset the autoplay
  // countdown to a full 4s (a no-op while the user is hovering/focused —
  // leaving the interaction area resumes with a fresh countdown). The
  // old 8-second release window is gone (never wait 8+ seconds).
  function manualHeroNav(index: number) {
    scrollToSlide(index, true);
    queueGalleryRotation();
  }

  function preloadImage(url: string) {
    return new Promise<boolean>((resolve) => {
      if (!url) { resolve(false); return; }
      const image = new Image();
      image.onload = () => { if ('decode' in image) { void image.decode().catch(() => undefined).finally(() => resolve(true)); } else { resolve(true); } };
      image.onerror = () => resolve(false);
      image.src = url;
    });
  }

  function scrollToSlide(index: number, autoRotated = false) {
    if (!heroTrack || featuredItems.length === 0) return;
    const slideWidth = heroTrack.clientWidth;
    activeIndex = index;
    heroTrack.scrollTo({ left: slideWidth * index, behavior: reducedMotion ? 'auto' : 'smooth' });
    if (autoRotated) haptic('light');
  }

  function handleHeroScroll() {
    if (!heroTrack || featuredItems.length === 0) return;
    if (scrollTimeout) clearTimeout(scrollTimeout);
    scrollTimeout = setTimeout(() => {
      if (!heroTrack) return;
      const slideWidth = heroTrack.clientWidth;
      const newIndex = Math.round(heroTrack.scrollLeft / slideWidth);
      if (newIndex !== activeIndex) {
        activeIndex = newIndex;
        haptic('light');
      }
    }, 150);
  }

  function handleHeroKeydown(event: KeyboardEvent) {
    if (!heroSlideCount) return;
    if (event.key === 'ArrowRight') { event.preventDefault(); manualHeroNav((activeIndex + 1) % heroSlideCount); }
    else if (event.key === 'ArrowLeft') { event.preventDefault(); manualHeroNav((activeIndex - 1 + heroSlideCount) % heroSlideCount); }
    else if (event.key === 'Home') { event.preventDefault(); manualHeroNav(0); }
    else if (event.key === 'End') { event.preventDefault(); manualHeroNav(heroSlideCount - 1); }
    else if (event.key === ' ') { event.preventDefault(); if (galleryPaused) resumeGallery(); else pauseGallery(); }
  }

  function handleDocumentVisibility() {
    if (document.hidden) { if (galleryRotationTimer) clearTimeout(galleryRotationTimer); galleryRotationTimer = undefined; }
    else {
      if (!galleryPaused) queueGalleryRotation();
      // Phase 9 fix: reload Continue Watching when the page becomes visible
      // again (e.g. user navigates back from the watch route). The old code
      // only handled gallery rotation on visibility change, not progress reload.
      void loadContinue().then((records) => { if (destroyed) return; applyWatchRecords(records); });
    }
  }

  function handleMotionChange(event: MediaQueryListEvent) {
    reducedMotion = event.matches;
    if (reducedMotion) { if (galleryRotationTimer) clearTimeout(galleryRotationTimer); galleryRotationTimer = undefined; }
    else if (!galleryPaused) { queueGalleryRotation(); }
  }

  // Phase 9: moved loadContinue out of onMount so handleDocumentVisibility can call it.
  //
  // MAV-20 Phase E — local-first Continue Watching (the My List pattern).
  //
  // The old implementation for authenticated users awaited the FULL
  // cloud sync (GET /api/account/sync → PUT /api/account/sync — 2
  // sequential HTTP roundtrips plus an N+M IndexedDB write-back) before
  // the rail rendered anything. My List paints immediately from local
  // IndexedDB and refreshes from the identical sync fire-and-forget;
  // Continue Watching now does the same:
  //   1. onMount paints the LOCAL canonical progress records
  //      (getContinueWatching — the same records My List reads) first;
  //   2. loadContinue then converges with the cloud-authoritative
  //      state (syncAuthenticatedState + continueWatchingRecords) and
  //      replaces the items when it lands.
  // The sync STILL uses the existing canonical progress records and
  // merge semantics — no parallel progress store, no changed records.
  // If the sync fails, the local records are kept (the old code wiped
  // the rail to empty on a transient sync failure — strictly worse).
  async function loadContinue() {
    try {
      if (page.data.user) { const cloud = await syncAuthenticatedState(); return continueWatchingRecords(cloud.progress, cloud.favorites); }
      return getContinueWatching();
    } catch {
      // Degrade to the local canonical records — a transient sync
      // failure must not hide Continue Watching (same resilience as
      // My List's local-first paint).
      try { return await getContinueWatching(); } catch { return []; }
    }
  }

  onMount(() => {
    destroyed = false;
    motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    reducedMotion = motionQuery.matches;
    motionQuery.addEventListener?.('change', handleMotionChange);
    document.addEventListener('visibilitychange', handleDocumentVisibility);
    // Phase 9: handle BFCache restoration — when the browser serves the page
    // from the Back/Forward Cache, visibilitychange does NOT fire. The pageshow
    // event with event.persisted === true is the only reliable signal.
    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        void loadContinue().then((records) => { if (destroyed) return; applyWatchRecords(records); });
      }
    };
    window.addEventListener('pageshow', handlePageShow);

    let cancelled = false;
    // MAV-20 Phase E — local-first paint: render the LOCAL canonical
    // progress records immediately (IndexedDB — the same source My
    // List reads, same merge semantics via continueWatchingRecords).
    // For guests this IS the definitive load; for authenticated users
    // the cloud-authoritative refresh (loadContinue below) replaces
    // the items once the sync lands. No stale-data risk beyond the
    // SAME accepted policy My List ships with: local-first,
    // cloud-authoritative after sync.
    void getContinueWatching().then((records) => {
      if (cancelled) return;
      applyWatchRecords(records);
      localContinueLoaded = true;
    }).catch(() => {
      // Keep the old failure shape: loadContinue's result decides the
      // final state; a local read failure alone must not hide the rail
      // if the sync path can still produce records.
    });
    void loadContinue().then((records) => { if (cancelled) return; applyWatchRecords(records); localContinueLoaded = true; });
    void loadOttProviders();
    void loadAdultModeSettings();
    void loadBatchRails(); // Phase 8: server-authoritative cross-rail dedup (Phase E: two parallel priority tiers)
    queueGalleryRotation();

    return () => {
      cancelled = true; destroyed = true; clearTimers();
      motionQuery?.removeEventListener?.('change', handleMotionChange);
      document.removeEventListener('visibilitychange', handleDocumentVisibility);
      window.removeEventListener('pageshow', handlePageShow);
    };
  });
</script>

<svelte:head>
  <title>Mavero — Movies, TV shows &amp; anime, all in one place</title>
  <meta name="description" content="Stream movies, TV shows, and anime on MAVERO." />
  <link rel="canonical" href={PRODUCTION_ORIGIN} />
  <meta property="og:title" content="Mavero — Movies, TV shows & anime, all in one place" />
  <meta property="og:description" content="A fast, modern home for your next watch." />
  <meta property="og:url" content={PRODUCTION_ORIGIN} />
  <meta property="og:type" content="website" />
  <meta name="twitter:card" content="summary" />
</svelte:head>

<div class="discover-page">
  {#if featuredItems.length > 0}
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <section
      class="hero"
      aria-roledescription="carousel"
      aria-label="Featured titles"
      tabindex="0"
      onpointerenter={pauseGallery}
      onpointerleave={resumeGallery}
      onfocusin={pauseGallery}
      onfocusout={resumeGallery}
      onkeydown={handleHeroKeydown}
    >
      <div class="hero-track" bind:this={heroTrack} onscroll={handleHeroScroll}>
        {#each featuredItems as slide, index}
          <div class="hero-slide" class:active={index === activeIndex}>
            <div class="hero-media" aria-hidden="true">
              {#if (slide.item.backdrop?.trim() || slide.item.poster?.trim())}
                <picture>
                  <!-- Responsive hero artwork:
                       - mobile (≤640px), standard DPI: w780 (bandwidth-friendly)
                       - mobile (≤640px), high DPI (≥2x): w1280 (sharp on retina)
                       - tablet/desktop (>640px): original (sharpest, larger bandwidth
                         is acceptable on a bigger pipe and a bigger display)
                       Fallback <img src> uses w1280 for non-<picture> browsers. -->
                  <source media="(max-width: 640px) and (-webkit-min-device-pixel-ratio: 2), (max-width: 640px) and (min-resolution: 192dpi)" srcset={slide.item.backdrop || slide.item.backdropSmall || slide.item.poster} />
                  <source media="(max-width: 640px)" srcset={slide.item.backdropSmall || slide.item.backdrop || slide.item.poster} />
                  <source media="(min-width: 641px)" srcset={slide.item.backdropHero || slide.item.backdrop || slide.item.backdropSmall || slide.item.poster} />
                  <img class="hero-image" src={slide.item.backdrop || slide.item.poster} alt={`${slide.item.title} backdrop`} width="1280" height="720" sizes="100vw" loading={index === 0 ? 'eager' : 'lazy'} fetchpriority={index === 0 ? 'high' : 'auto'} decoding="async" />
                </picture>
              {:else}
                <div class="hero-image-fallback" style={`--hero-accent: ${slide.item.accent}`}><span>{slide.item.title}</span></div>
              {/if}
            </div>
            <div class="hero-scrim" aria-hidden="true"></div>
            <div class="hero-content">
              <div class="hero-copy" aria-live={index === activeIndex ? 'polite' : 'off'}>
                <div class="hero-kicker">{slide.category}</div>
                <h1>{slide.item.title}</h1>
                <div class="hero-meta">
                  {#if slide.item.rating > 0}<span class="rating">★ {slide.item.rating.toFixed(1)}</span>{/if}
                  {#if slide.item.year > 0}<span>{slide.item.year}</span>{/if}
                  {#if slide.item.maturity}<span class="dot"></span><span>{slide.item.maturity}</span>{/if}
                  {#if slide.item.genres?.length}<span class="dot"></span><span>{slide.item.genres.slice(0,2).join(' · ')}</span>{/if}
                </div>
                {#if slide.item.description?.trim()}
                  <p>{slide.item.description.trim()}</p>
                {:else}
                  <p>No description available.</p>
                {/if}
                <div class="hero-actions">
                  <!-- MAV-20 Phase D: hero links carry the `from` origin so the
                       detail page's back control returns to the ACTUAL page the
                       hero was viewed on (Discover here; the Explorer heroes pass
                       their own origin). Without it, DetailPage's goBack fell to
                       the hardcoded /discover fallback and replaced the history
                       entry — losing the origin page entirely. -->
                  <a class="hero-play" href={appendReturnTo(watchPath(slide.item.id, slide.item.type, slide.item.isAnime, slide.item.animeFormat), heroOrigin)}><Play size={15} fill="currentColor" strokeWidth={0} /> Play</a>
                  <a class="hero-btn" href={appendReturnTo(detailPath(slide.item.id, slide.item.type, slide.item.isAnime, slide.item.animeFormat), heroOrigin)} aria-label={`See More: ${slide.item.title}`}><Info size={14} /> See More</a>
                  <button class="hero-btn icon-only" type="button" aria-label={isHeroFavorite ? `Remove ${slide.item.title} from Library` : `Add ${slide.item.title} to Library`} onclick={toggleHeroFavorite}>
                    <ListPlus size={14} />
                  </button>
                </div>
              </div>
            </div>
          </div>
        {/each}
      </div>

      {#if heroSlideCount > 1}
        <div class="hero-nav">
          <button class="hero-nav-btn" type="button" aria-label="Previous title" onclick={() => manualHeroNav((activeIndex - 1 + heroSlideCount) % heroSlideCount)}><ArrowLeft size={13} /></button>
          <div class="hero-dots" role="tablist" aria-label="Choose featured title">
            {#each featuredItems as slide, index}
              <button class:active={index === activeIndex} class="hero-dot" type="button" role="tab" aria-selected={index === activeIndex} aria-label={`Show ${slide.item.title}`} onclick={() => manualHeroNav(index)}></button>
            {/each}
          </div>
          <button class="hero-nav-btn" type="button" aria-label="Next title" onclick={() => manualHeroNav((activeIndex + 1) % heroSlideCount)}><ArrowRight size={13} /></button>
        </div>
      {/if}
    </section>
  {:else if hasCatalog}
    <section class="hero hero-fallback" aria-label="Featured title unavailable">
      <div class="hero-content"><div class="hero-copy">
        <div class="hero-kicker">MAVERO</div>
        <h1>Featured title unavailable.</h1>
        <p>The catalog is available below.</p>
      </div></div>
    </section>
  {/if}

  <div class="discover-body">
    {#if errorMessage}<div class="catalog-warning" role="alert">{errorMessage}</div>{/if}

    <!-- ============================================================
         Discover redesign P1 — FILTER BAR (always visible, collapsed
         by default). Sits ABOVE the rails (the default view) and above
         the results grid (active filter). The TV widget build keeps
         today's experience exactly — the hash router cannot carry
         query params, so the whole filter surface stays out of that
         bundle (compile-time, no runtime branch).
         ============================================================ -->
    {#if !IS_WGT_BUILD}
      <!-- ============================================================
           Discover redesign P3 — AI VIBE BOX (the compact one-line
           card at the top of the body, ABOVE the mood chips). A phrase
           becomes the SAME filter state (OpenRouter LLM → offline
           parser fallback, both server-side; the client re-parses
           offline only as the last resort) and is applied through the
           SAME URL state — the results grid shows with the phrase as
           its header. The "I understood" chips edit the filter like
           the normal chips.
           ============================================================ -->
      <DiscoverVibeBox
        session={vibeSession}
        onApply={handleVibeApply}
        onRemoveToken={handleVibeRemoveToken}
        onOpenFilters={() => (filterSheetOpen = true)}
      />
      <!-- ============================================================
           Discover redesign P2 — MOOD CHIPS ROW (the discovery layer).
           Sits ABOVE the filter bar, always rendered (default view AND
           grid view — the active chip stays tappable so tapping it
           again returns to the default view). Tap writes ?mood=<id>
           through the SAME URL state as the filter.
           ============================================================ -->
      <DiscoverMoodChips activeId={activeMoodId} onSelect={handleMoodSelect} />
      <DiscoverFilterBar
        activeCount={discoverFilterActiveCount(filter)}
        type={filter.type}
        chips={discoverFilterChips(filter)}
        onOpen={() => (filterSheetOpen = true)}
        onTypeChange={changeFilterType}
        onRemoveChip={(chip) => updateFilter(removeDiscoverFilterChip(filter, chip))}
        onClearAll={() => updateFilter(DISCOVER_FILTER_DEFAULT)}
      />
    {/if}

    {#if filterActive && !IS_WGT_BUILD}
      <!-- ACTIVE FILTER — the results grid REPLACES the rails below the
           filter bar (Continue watching + every family + Adult Shows).
           Clearing the filter navigates back to the bare path and the
           rails return untouched. -->
      <DiscoverResultsGrid
        {filter}
        presetTitle={gridPresetTitle}
        presetBlurb={gridPresetBlurb}
        vibePhrase={gridVibePhrase}
        vibeSummary={gridVibeSummary}
        onSortChange={changeFilterSort}
        onClearAll={() => updateFilter(DISCOVER_FILTER_DEFAULT)}
        onTotalResults={(total) => (gridTotalResults = total)}
      />
    {:else if hasCatalog}
      {#if localContinue.length}<ContentRail title="Continue watching" items={localContinue} href="/library?status=watching" compact />{/if}
      <!-- ============================================================
           Discover redesign P4 — PERSONAL RAILS (right after Continue
           watching, before the generic rails; each skips SILENTLY when
           its signals are empty — no history → no rail, no layout
           shift thanks to the ContentRail-geometry skeleton that only
           ever renders while a fetch is actually in flight).
             "Because you watched <Title>" — the most recent watched
             title → its similar titles (the existing recommendations
             endpoint), falling back to a discover-filter by that
             title's own genres. Hidden without history.
             "Picked for you" — the genres/keywords of the last ~5
             watched titles + the liked list → ONE discover filter
             (popularity, rail slice). Hidden when the aggregate is
             empty. Both respect the device not-interested list.
           ============================================================ -->
      {#if !IS_WGT_BUILD && becauseSource}
        <DiscoverPersonalRail
          title={`Because you watched ${becauseSource.snapshot.title || 'a title'}`}
          blurb="More like what you just watched"
          viewAllHref={becauseViewAllQuery ? `${page.url.pathname}?${becauseViewAllQuery}` : ''}
          primaryUrl={becauseRecUrl}
          fallbackUrl={becauseFallbackQuery ? `/api/discover/filter?${becauseFallbackQuery}` : ''}
          hideIds={becauseSourceKey ? [becauseSourceKey] : []}
        />
      {/if}
      {#if !IS_WGT_BUILD && pickedRailQuery}
        <DiscoverPersonalRail
          title="Picked for you"
          blurb="From your watch history and likes"
          viewAllHref={`${page.url.pathname}?${pickedViewAllQuery}`}
          fallbackUrl={`/api/discover/filter?${pickedRailQuery}`}
        />
      {/if}

      <!-- ============================================================
           Discover V2 — data-driven section list (MAV-20 Phase B:
           consolidated chip FAMILIES). FINAL POLISH D — the visual
           order is: CORE rails (theatre → new-ott → popular →
           top-rated) → COLLECTION rails + Hidden gems → GENRE families
           → Adult Shows. ONE snippet renders a family so both loops
           share the exact same markup.
           Each family renders ONE DiscoverSection with Movie / TV Shows /
           Anime chips; the component is RE-KEYED on chip switch so the
           new variant mounts with fresh state (no items/pagination/
           loading/error leakage). Each section owns its own independent
           filter state (language, provider, page, items, loading,
           error). Pagination is the E3 sentinel auto-append; language
           switch replaces; sections never interfere with each other.
           No fixtures are used as successful results — a failed
           upstream query renders the section as empty/unavailable.
           ============================================================ -->
      {#snippet railFamily(fam: SectionFamily)}
        {#key `${fam.key}:${selectedTypeFor(fam)}`}
          {@const variantType = selectedTypeFor(fam)}
          {@const variant = fam.variants[variantType]}
          {@const batchEntry = variant.type === undefined ? batchRails[variant.section] : undefined}
          <DiscoverSection
            section={variant.section}
            requestType={variant.type}
            title={fam.title}
            typeFilter={fam.typeChips}
            activeType={variantType}
            onTypeChange={(type) => selectType(fam.key, type)}
            languageFilter={fam.languageFilter && variantType !== 'anime'}
            providerFilter={fam.providerFilter}
            providers={fam.providerFilter ? ottProviders : []}
            viewAllHref={(fam.key === 'popular' || fam.key === 'top-rated') && variantType === 'anime' ? '/discover?type=anime' : ''}
            initialItems={batchEntry?.items ?? []}
            initialHasNextPage={batchEntry?.hasNextPage ?? false}
            initialPage={batchEntry?.page ?? 1}
            excludeIds={excludeIdsFor(variant.section)}
            batchStatus={batchStatusFor(variant)}
          />
        {/key}
      {/snippet}
      {#each CORE_FAMILIES as fam (fam.key)}
        {@render railFamily(fam)}
      {/each}
      <!-- ============================================================
           Discover redesign P2 + FINAL POLISH D — COLLECTION RAILS +
           HIDDEN GEMS moved UP: they sit between the Top Rated rail
           and the genre families (the owner-audited order: the
           discovery layer is reachable, the page is not 27 rails of
           unrelated stuff). Each is a normal horizontal rail (title +
           "View all →") whose items are the collection filter's page 1
           from the SAME /api/discover/filter module (rail=1); "View
           all" applies the collection to the grid through the SAME URL
           state (?collection=<id>). Rails load lazily (fetch near the
           viewport), render a skeleton while loading and skip
           silently when empty. None duplicates an existing rail —
           every collection is keyword-narrowed beyond its genre.
           ============================================================ -->
      {#if !IS_WGT_BUILD}
        {#each COLLECTION_RAILS as rail (rail.collection.id)}
          <DiscoverCollectionRail
            title={rail.collection.title}
            blurb={rail.collection.blurb}
            viewAllHref={`${page.url.pathname}?${rail.viewAllQuery}`}
            query={rail.railQuery}
          />
        {/each}
        <DiscoverCollectionRail
          title={DISCOVER_HIDDEN_GEMS.title}
          blurb={DISCOVER_HIDDEN_GEMS.blurb}
          viewAllHref={`${page.url.pathname}?${HIDDEN_GEMS_VIEW_ALL_QUERY}`}
          query={HIDDEN_GEMS_RAIL_QUERY}
        />
      {/if}
      <!-- FINAL POLISH D — the 9 genre families render AFTER the
           collection rails (the audited order). -->
      {#each GENRE_FAMILIES as fam (fam.key)}
        {@render railFamily(fam)}
      {/each}
      <!-- Phase 8: Indian Adult Shows — the LAST content rail before the
           footer, now backed by the Phase 7 dedicated Adult Discover API.
           Only rendered when the server says adult access is allowed (the
           /api/settings/adult-mode state fetched above). The server enforces
           this independently — the /api/content/adult-discover endpoint
           re-evaluates the Phase 5 policy on EVERY request and answers
           unauthorized calls with the non-disclosing 404, so this
           client-side check is purely for rendering convenience. -->
      {#if adultCanAccess}
        <AdultDiscoverSection title="Indian Adult Shows" />
      {/if}
    {:else if tvBooting}
      <!-- ============================================================
           STAGE 4 (TV plan) — boot skeleton (widget build only).
           While the TV payload fetch is in flight, the page shows skeleton
           rails instead of the "The shelves are quiet." empty state — the
           TV user sees that loading is happening, never a bare/quiet
           screen. When the fetch FAILS entirely, tvBooting drops and the
           honest empty state below still renders (the empty state remains
           the fallback, exactly per the Stage-2 contract).
           The markup is deliberately plain divs styled ONLY from the
           injected tv-mode stylesheet (wgt_patch_shell §7) — no shared
           component/CSS import that would alter the production bundle.
           aria-hidden: decorative; the real rails replace it on arrival.
           ============================================================ -->
      <div class="tv-boot-skeleton" aria-hidden="true">
        {#each [0, 1, 2] as _rail}
          <div class="tv-boot-skel-rail">
            <div class="tv-boot-skel-head">
              <span class="tv-boot-skel-title"></span>
              <span class="tv-boot-skel-link"></span>
            </div>
            <div class="tv-boot-skel-row">
              {#each [0, 1, 2, 3, 4, 5, 6, 7] as _card}
                <span class="tv-boot-skel-card"></span>
              {/each}
            </div>
          </div>
        {/each}
      </div>
    {:else}
      <EmptyState eyebrow="MAVERO / Catalog unavailable" title="The shelves are quiet." message="The live catalog is temporarily unavailable. Please try again in a moment." actionLabel="Retry Discover" actionHref="/discover" />
    {/if}
    <AppFooter telegramUrl={appConfig?.telegramUrl ?? null} discordUrl={appConfig?.discordUrl ?? null} />
  </div>
</div>

<!-- Discover redesign P1 — the FILTER SHEET (bottom sheet). Mounted
     outside .discover-body (fixed overlay); the draft state is cloned
     from the applied URL filter on open, [Show N titles] applies the
     draft back to the URL. gridTotalResults is the count the results
     grid already loaded with — re-opening the sheet with an unchanged
     draft reuses it instead of re-fetching the count. -->
<DiscoverFilterSheet
  open={filterSheetOpen}
  applied={filter}
  totalResultsHint={gridTotalResults}
  onApply={applyFilterSheet}
  onClose={() => (filterSheetOpen = false)}
/>

<!-- Discover redesign P4 — the CARD ACTION SHEET ("Not interested" /
     "More like this"). Mounted ONCE; the MediaCard feedback gesture
     (long-press ~450ms + haptic / right-click / the visible "⋯" pill)
     opens it through the client store with the tapped item. -->
<DiscoverCardActions onApplyMoreLikeThis={handleMoreLikeThis} />

<!-- Discover redesign P4 — SURPRISE ME (the floating pill above the
     bottom nav; bottom-left so the ScrollToTop FAB keeps its
     bottom-right spot; the Discover body carries matching bottom
     clearance so the last rail never sits under either). Resolves ONE
     random title from the ACTIVE filter / the Picked-for-you pool / a
     popular page — never a not-interested item — and opens the E4
     compact bottom sheet (never navigates automatically). -->
{#if !IS_WGT_BUILD}
  <DiscoverSurpriseButton {filter} {filterActive} pickedForYouQuery={pickedRailQuery} />
{/if}

<ScrollToTop />

<style>
  .discover-page {
    /* Phase B Part 3: legacy --d-* tokens replaced with the global
       Phase B design tokens (defined in app.css). The previous local
       palette used pure black #000000 which mismatched the cinematic
       Phase B background #050708; consolidating here removes the
       mismatch without introducing a second color system. */
    --d-gutter: clamp(16px, 5vw, 48px);
  }

  /* === HERO === */
  .hero { position: relative; overflow: hidden; background: var(--color-bg); }
  .hero-track {
    display: flex; overflow-x: auto; scroll-snap-type: x mandatory; scrollbar-width: none;
    -webkit-overflow-scrolling: touch; scroll-behavior: smooth;
  }
  .hero-track::-webkit-scrollbar { display: none; }

  .hero-slide {
    position: relative; flex: 0 0 100%; scroll-snap-align: start; scroll-snap-stop: always;
    /* CLS #8: use dvh instead of vh so the hero height doesn't reflow when
       the mobile URL bar shows/hides. The min() cap stays for large screens. */
    min-height: min(78dvh, 680px); overflow: hidden;
  }
  .hero-media { position: absolute; inset: 0; overflow: hidden; }
  .hero-image { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; object-position: center 18%; }
  .hero-image-fallback { position: absolute; inset: 0; display: grid; place-items: center; background: radial-gradient(circle at 70% 28%, color-mix(in srgb, var(--hero-accent) 30%, transparent), transparent 42%), var(--color-surface-elevated); }
  .hero-image-fallback span { color: rgba(242,255,248,.06); font-size: clamp(2rem, 8vw, 5rem); font-weight: 800; }

  .hero-scrim {
    position: absolute; inset: 0; pointer-events: none;
    background: linear-gradient(to bottom, transparent 35%, rgba(5,7,8,.35) 60%, var(--color-bg) 100%);
  }

  .hero-content { position: relative; z-index: 2; display: flex; align-items: flex-end; min-height: min(78vh, 680px); padding: 90px clamp(16px, 5vw, 56px) 76px; }
  .hero-copy { max-width: 560px; }
  /* Phase D.A — text transition synchronized with image: when a slide
     becomes active, the hero-copy fades up subtly. When inactive, it
     fades down. The CSS transition is on opacity+transform so the
     text movement syncs with the slide scroll. Reduced-motion: the
     prefers-reduced-motion block below disables the transition. */
  .hero-slide .hero-copy { opacity: .4; transform: translateY(8px); transition: opacity var(--motion-slow, 600ms) var(--ease-out, ease-out), transform var(--motion-slow, 600ms) var(--ease-out, ease-out); }
  .hero-slide.active .hero-copy { opacity: 1; transform: translateY(0); }
  /* Subtle image scale on the active slide (Ken Burns). Stays within
     object-fit: cover so no letterboxing appears. */
  .hero-slide .hero-image { transform: scale(1); transition: transform var(--motion-slow, 600ms) var(--ease-out, ease-out); }
  .hero-slide.active .hero-image { transform: scale(1.03); }
  .hero-kicker { color: var(--color-primary); font-size: .62rem; font-weight: 800; letter-spacing: .12em; text-transform: uppercase; text-shadow: 0 0 12px rgba(255, 255, 255,.3); }
  .hero-copy h1 {
    margin: 8px 0 0; color: var(--color-text); font-size: clamp(2rem, 5.5vw, 3.8rem); font-weight: 900;
    letter-spacing: -.03em; line-height: .95; text-wrap: balance;
    text-shadow: 0 2px 16px rgba(0,0,0,.5);
  }
  .hero-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 7px; margin-top: 10px; color: var(--color-text-muted); font-size: .74rem; font-weight: 500; }
  .hero-meta .rating { color: #ffc94d; font-weight: 700; }
  .dot { width: 2px; height: 2px; border-radius: 50%; background: currentColor; opacity: .5; }
  .hero-copy p {
    max-width: 460px; margin: 8px 0 0; color: var(--color-text-muted); font-size: .8rem; line-height: 1.5;
    display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden;
  }

  .hero-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 16px; }
  .hero-play {
    display: inline-flex; align-items: center; gap: 7px; padding: 10px 24px; border-radius: 999px;
    color: #050708; font-size: .82rem; font-weight: 800; text-decoration: none;
    background: var(--color-primary); box-shadow: 0 4px 20px rgba(255, 255, 255,.22), var(--glow-primary);
    transition: transform var(--motion-fast) var(--ease-out), filter var(--motion-fast) var(--ease-out), box-shadow var(--motion-fast) var(--ease-out);
  }
  .hero-play:hover { transform: translateY(-1px); filter: brightness(1.06); box-shadow: 0 6px 24px rgba(255, 255, 255,.32), var(--glow-primary); }
  .hero-play:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 3px; }
  .hero-btn {
    display: inline-flex; align-items: center; gap: 5px; padding: 10px 16px; border-radius: 999px;
    color: var(--color-text); font-size: .76rem; font-weight: 700; text-decoration: none;
    background: var(--color-primary-soft); border: 1px solid var(--color-border-strong);
    backdrop-filter: blur(6px);
    transition: background var(--motion-fast) var(--ease-out), border-color var(--motion-fast) var(--ease-out);
  }
  .hero-btn:hover { background: var(--color-primary-soft); border-color: var(--color-primary-border); box-shadow: var(--glow-primary); }
  .hero-btn:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }
  .hero-btn.icon-only { padding: 10px 12px; }

  .hero-nav { position: absolute; right: clamp(16px, 4vw, 48px); bottom: 14px; z-index: 3; display: flex; align-items: center; gap: 6px; }
  .hero-nav-btn {
    display: grid; place-items: center; width: 32px; height: 32px; border: 1px solid var(--color-border-strong);
    border-radius: 50%; color: var(--color-text-muted); background: rgba(5,7,8,.55);
    backdrop-filter: blur(8px);
    transition: background var(--motion-fast) var(--ease-out), border-color var(--motion-fast) var(--ease-out), color var(--motion-fast) var(--ease-out); cursor: pointer;
  }
  .hero-nav-btn:hover { border-color: var(--color-primary-border); color: var(--color-text); background: rgba(5,7,8,.75); }
  .hero-nav-btn:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }
  .hero-dots { display: flex; align-items: center; gap: 2px; }
  /* A11y #3 (Lighthouse target-size): the dot hit area was 18×18px — below
     the 44×44px minimum for touch targets. The visible pip (::after) stays
     5px/16px; only the button hit area grows to 44×44 with the pip centred. */
  .hero-dot { width: 44px; height: 44px; padding: 0; border: 0; background: transparent; cursor: pointer; display: grid; place-items: center; }
  .hero-dot::after { content: ''; display: block; width: 5px; height: 5px; border-radius: 50%; background: rgba(242,255,248,.25); transition: all var(--motion-fast) var(--ease-out); }
  .hero-dot:hover::after { background: rgba(242,255,248,.5); }
  .hero-dot:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 1px; border-radius: 50%; }
  .hero-dot.active::after { width: 16px; border-radius: 3px; background: var(--color-primary); box-shadow: var(--glow-primary); }
  .hero-fallback { min-height: 50vh; background: var(--color-bg); }

  /* === BODY === */
  /* FINAL POLISH C — the Discover body carries ENOUGH BOTTOM CLEARANCE
     that the last rail's cards never sit under the floating Surprise
     pill (bottom-left) or the ScrollToTop FAB (bottom-right): both sit
     ~96px above the viewport floor on mobile, so the body reserves
     ~160px; desktop (pill at ~28px) reserves ~104px. */
  .discover-body { padding: 0 0 168px; }

  /* FINAL POLISH A2 — the top-stack blocks own their own compact
     rhythm (the vibe box, mood chips and filter bar carry their own
     10–12px bottom margins); no extra page-level spacing. */
  .discover-body > :global(.dgrid) { margin-top: 2px; }

  /* FINAL POLISH B — the catalog warning is neutral (the amber warning
     color is gone from Discover). */
  .catalog-warning { margin: 14px var(--d-gutter) 0; padding: 10px 12px; border: 1px solid var(--color-border-strong); border-radius: var(--radius-sm); color: var(--color-text-muted); font-size: .7rem; }

  /* Desktop clearance — the floating pill sits at the corner height. */
  @media (min-width: 641px) {
    .discover-body { padding-bottom: 104px; }
  }

  /* Tablet hero — slightly shorter than desktop, more compact copy. */
  @media (max-width: 900px) {
    .hero-slide { min-height: min(68dvh, 540px); }
    .hero-content { min-height: min(68dvh, 540px); padding-top: 70px; padding-bottom: 56px; }
  }

  /* Mobile hero — shorter height, larger gradient to keep title readable
     over the artwork, Play becomes full-width. */
  @media (max-width: 640px) {
    .hero-slide { min-height: 66dvh; }
    .hero-image { object-position: center 12%; }
    .hero-scrim { background: linear-gradient(to bottom, transparent 25%, rgba(5,7,8,.4) 55%, var(--color-bg) 100%); }
    .hero-content { align-items: flex-end; min-height: 66dvh; padding: 56px var(--d-gutter) 50px; }
    .hero-copy { max-width: none; }
    .hero-copy h1 { font-size: clamp(1.6rem, 7vw, 2.4rem); font-weight: 880; }
    .hero-copy p { font-size: .76rem; -webkit-line-clamp: 2; line-clamp: 2; }
    .hero-actions { gap: 6px; }
    .hero-play { flex: 1; justify-content: center; }
    .hero-nav-btn { display: none; }
    .hero-nav { right: 50%; transform: translateX(50%); bottom: 10px; }
  }

  /* Landscape mobile (max-height: 480px) — keep the hero compact so the
     title + Play stay above the fold. Don't push the rails below the
     visible viewport. */
  @media (max-width: 900px) and (orientation: landscape) and (max-height: 500px) {
    .hero-slide { min-height: auto; }
    .hero-content { min-height: auto; padding-top: 48px; padding-bottom: 22px; align-items: flex-end; }
    .hero-copy h1 { font-size: clamp(1.3rem, 3.4vw, 1.8rem); }
    .hero-copy p { -webkit-line-clamp: 1; line-clamp: 1; }
    .hero-actions { gap: 6px; margin-top: 10px; }
    .hero-play { flex: 1; justify-content: center; padding: 8px 18px; }
    .hero-nav { bottom: 6px; }
  }

  /* Large desktop / TV — wider container, larger hero typography,
     larger hero actions. The hero stays bounded so 4K doesn't look
     like an enlarged 1080p layout. */
  @media (min-width: 1900px) {
    .hero-slide { min-height: min(82dvh, 760px); }
    .hero-content { min-height: min(82dvh, 760px); padding: 120px clamp(48px, 6vw, 96px) 90px; }
    .hero-copy { max-width: 680px; }
    .hero-copy h1 { font-size: clamp(3rem, 4.4vw, 4.4rem); }
    .hero-copy p { max-width: 540px; font-size: .88rem; }
    .hero-play { padding: 12px 30px; font-size: .9rem; }
    .hero-btn { padding: 12px 20px; font-size: .8rem; }
    .hero-nav { right: clamp(40px, 4vw, 80px); bottom: 24px; }
    .hero-nav-btn { width: 38px; height: 38px; }
  }

  @media (prefers-reduced-motion: reduce) {
    .hero-track { scroll-behavior: auto; }
    .hero-nav-btn, .hero-dot::after, .hero-play, .hero-btn { transition: none; }
    /* Phase D.E: disable the active-slide text fade-up and image Ken
       Burns scale when the user prefers reduced motion. The slides
       still change, but with no animation. */
    .hero-slide .hero-copy, .hero-slide.active .hero-copy { opacity: 1; transform: none; transition: none; }
    .hero-slide .hero-image, .hero-slide.active .hero-image { transform: none; transition: none; }
  }
</style>
