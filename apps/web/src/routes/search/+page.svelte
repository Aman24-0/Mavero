<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { replaceState } from '$app/navigation';
  import { page } from '$app/state';
  import {
    Search,
    LoaderCircle,
    X,
    Compass,
    History,
    XCircle,
    SlidersHorizontal,
    AlertCircle,
    TrendingUp
  } from 'lucide-svelte';
  import ScrollToTop from '$components/ScrollToTop.svelte';
  import AppFooter from '$components/AppFooter.svelte';
  import SearchFilterSheet from '$components/SearchFilterSheet.svelte';
  import SkeletonCard from '$components/SkeletonCard.svelte';
  import { getRecentSearches, recordRecentSearch, removeRecentSearch, clearRecentSearches } from '$lib/client/recent-searches';
  import { track } from '$lib/client/analytics/track';
  import type { PageData } from './$types';
  import { PRODUCTION_ORIGIN } from '$lib/shared/seo';
  import { IS_WGT_BUILD } from '$lib/shared/build-mode';
  import { DISCOVER_GENRES } from '$lib/shared/discover-taxonomy';
  import { ottProviders } from '$lib/shared/ott';
  import type { MediaItem } from '$data/content';

  // BUG 3 FIX: MediaCard is lazily imported only when results exist.
  // The initial empty Search state (no query, no results) does NOT need
  // MediaCard's dependency tree (lucide icons, IntersectionObserver,
  // navigation helpers). By deferring the import, the Search route chunk
  // is smaller and the empty Search page becomes interactive faster.
  // The import fires on first render where visibleResults.length > 0 —
  // or where the popular-suggestions row first renders.
  let MediaCardComponent = $state<any>(null);
  async function loadMediaCard() {
    if (MediaCardComponent) return;
    const mod = await import('$components/MediaCard.svelte');
    MediaCardComponent = mod.default;
  }

  let { data }: { data: PageData } = $props();

  // The Search page exposes only three content filters: All / Movie / TV Show.
  // Anime is no longer a separate filter — TMDB-tagged anime movies flow
  // through the Movie filter (item.type === 'movie') and TMDB-tagged anime
  // series flow through the TV Show filter (item.type === 'series'). Legacy
  // ?type=anime URLs gracefully fall back to 'All' so old bookmarks don't
  // mis-route.
  type TypeFilter = 'All' | 'Movie' | 'TV Show';

  // Filter-sheet state — three closed-set filters the API already
  // supports, living in the URL next to q / type (shareable, back-safe):
  //   genre — a TMDB numeric id from the ONE shared taxonomy
  //   ott   — a provider key from the shared ottProviders list
  //   sort  — 'release-desc' | 'release-asc' ('' = relevance default)
  // '' is always the "no filter" state; every change re-runs page 1.
  type FilterState = { genre: string; ott: string; sort: string };

  // svelte-ignore state_referenced_locally -- intentional initial-value capture; the search effect re-syncs on every navigation
  // `typeof` guards: on the static-SPA build (BUILD_TARGET=wgt) the server
  // load is absent and data is {} — production SSR always provides these.
  let query = $state(typeof data.query === 'string' ? data.query : '');
  // svelte-ignore state_referenced_locally -- intentional initial-value capture; the search effect re-syncs on every navigation
  let type = $state<TypeFilter>(
    data.type === 'movie' ? 'Movie' : data.type === 'series' ? 'TV Show' : 'All'
  );
  // svelte-ignore state_referenced_locally -- intentional initial-value capture; the search effect re-syncs on every navigation
  let results = $state<MediaItem[]>(Array.isArray(data.items) ? data.items : []);
  // svelte-ignore state_referenced_locally -- intentional initial-value capture; the search effect re-syncs on every navigation
  let appliedFilters = $state<FilterState>({
    genre: typeof data.filters?.genre === 'string' ? data.filters.genre : '',
    ott: typeof data.filters?.ott === 'string' ? data.filters.ott : '',
    sort: typeof data.filters?.sort === 'string' ? data.filters.sort : ''
  });
  // Pagination state (page 1 comes from SSR; pages 2+ append via the
  // sentinel below — the same discipline as the Discover grid / Upcoming).
  // svelte-ignore state_referenced_locally -- intentional initial-value capture; the search effect re-syncs on every navigation
  let currentPage = $state(1);
  // svelte-ignore state_referenced_locally -- intentional initial-value capture; the search effect re-syncs on every navigation
  let hasNextPage = $state(data.hasNextPage === true);
  // svelte-ignore state_referenced_locally -- intentional initial-value capture; the search effect re-syncs on every navigation
  let totalResults = $state<number | undefined>(typeof data.totalResults === 'number' ? data.totalResults : undefined);
  let loading = $state(false);
  let loadingMore = $state(false);
  // Pagination failure state — NEVER silently swallowed; the sentinel area
  // offers an explicit, keyboard-accessible retry.
  let loadMoreError = $state('');
  // svelte-ignore state_referenced_locally -- intentional initial-value capture; the search effect re-syncs on every navigation
  let errorMessage = $state(data.errorMessage ?? '');
  let timer: ReturnType<typeof setTimeout> | undefined;
  let requestController: AbortController | undefined;
  let requestSequence = 0;
  let routeActive = true;
  let searchInputEl: HTMLInputElement | undefined;
  // Screen-reader pagination status (the aria-live region below).
  let liveMessage = $state('');

  // Page snapshot — preserves the user's in-progress search across
  // back/forward navigation. When the user opens a result card and then
  // presses Back (browser Back OR DetailPage back-arrow icon, which now
  // uses `history.back()`), SvelteKit captures this snapshot before
  // navigating away and restores it when the user returns — so the
  // search query, selected type, filters, complete (multi-page) result
  // list, pagination position, and any error message are all preserved
  // without re-typing.
  //
  // Only JSON-serializable, user-visible state is snapshotted. The
  // request/race-protection primitives (requestController, requestSequence,
  // routeActive, timer) are intentionally NOT snapshotted — they are
  // runtime-only and would either fail to serialize or recreate stale
  // fetch handles. `loading`/`loadingMore` are also intentionally
  // omitted: a snapshot restore never happens mid-flight, and forcing
  // loading=true on restore would leave the UI stuck on the skeletons.
  //
  // The X clear button (clearQuery) resets query/results/errorMessage
  // and updates the URL — after a clear, a fresh search starts cleanly
  // because the next navigation captures an empty snapshot.
  type SearchSnapshot = {
    query: string;
    type: TypeFilter;
    filters: FilterState;
    results: MediaItem[];
    currentPage: number;
    hasNextPage: boolean;
    totalResults: number | undefined;
    errorMessage: string;
  };
  export const snapshot = {
    capture: (): SearchSnapshot => ({
      query,
      type,
      filters: { ...appliedFilters },
      results,
      currentPage,
      hasNextPage,
      totalResults,
      errorMessage
    }),
    restore: (value: SearchSnapshot) => {
      if (!value || typeof value !== 'object') return;
      query = typeof value.query === 'string' ? value.query : '';
      type = value.type === 'Movie' || value.type === 'TV Show' ? value.type : 'All';
      appliedFilters = {
        genre: typeof value.filters?.genre === 'string' ? value.filters.genre : '',
        ott: typeof value.filters?.ott === 'string' ? value.filters.ott : '',
        sort: typeof value.filters?.sort === 'string' ? value.filters.sort : ''
      };
      results = Array.isArray(value.results) ? value.results : [];
      currentPage = typeof value.currentPage === 'number' && value.currentPage >= 1 ? value.currentPage : 1;
      hasNextPage = value.hasNextPage === true;
      totalResults = typeof value.totalResults === 'number' ? value.totalResults : undefined;
      errorMessage = typeof value.errorMessage === 'string' ? value.errorMessage : '';
      loadMoreError = '';
    }
  };

  const typeOptions: { value: TypeFilter; label: string }[] = [
    { value: 'All', label: 'All' },
    { value: 'Movie', label: 'Movie' },
    { value: 'TV Show', label: 'TV Show' }
  ];

  function typeParam(value: TypeFilter): 'movie' | 'series' | undefined {
    return value === 'Movie' ? 'movie' : value === 'TV Show' ? 'series' : undefined;
  }

  // A genre id is only valid while the ACTIVE type can actually carry it:
  // TMDB's movie and TV genre taxonomies only overlap on the shared ids
  // (`kind: 'both'`), so sending a movie-only id (e.g. Horror) under a TV
  // Show / All filter would silently empty the half that lacks it. The
  // type switch re-validates the applied genre and clears it when it
  // stops matching (the sheet's list narrows the same way).
  function genreValidForType(id: string, value: TypeFilter): boolean {
    if (!id) return true;
    const genre = DISCOVER_GENRES.find((entry) => String(entry.id) === id);
    if (!genre) return false;
    if (value === 'Movie') return genre.kind !== 'tv';
    if (value === 'TV Show') return genre.kind !== 'movie';
    return genre.kind === 'both';
  }

  function isSearchRouteActive() {
    // STAGE 2 (TV plan): in hash-routing mode (the .wgt build) the route lives
    // in location.hash — page.url.pathname stays the widget file path, so the
    // pathname comparison alone would deactivate every search run. On the web
    // (pathname router) the behaviour is byte-identical: the hash branch can
    // only match in hash-routing mode.
    return routeActive && (page.url.pathname === '/search' || (IS_WGT_BUILD && typeof location !== 'undefined' && location.hash.startsWith('#/search')));
  }

  function syncUrl() {
    // STAGE 2 (TV plan): the in-URL snapshot does not apply inside the widget
    // (no address bar; replaceState across file:// paths is hostile) — the
    // route-active guard above already covers the web build unchanged.
    if (IS_WGT_BUILD) return;
    if (!isSearchRouteActive()) return;
    const urlParams = new URLSearchParams(page.url.searchParams);
    const normalized = query.trim();
    if (normalized) urlParams.set('q', normalized); else urlParams.delete('q');
    const selectedType = typeParam(type);
    if (selectedType) urlParams.set('type', selectedType); else urlParams.delete('type');
    // Filter upgrade: genre / ott / sort live in the URL next to q / type —
    // shareable, back-safe, and the SSR loader parses the same params.
    if (appliedFilters.genre) urlParams.set('genre', appliedFilters.genre); else urlParams.delete('genre');
    if (appliedFilters.ott) urlParams.set('ott', appliedFilters.ott); else urlParams.delete('ott');
    if (appliedFilters.sort) urlParams.set('sort', appliedFilters.sort); else urlParams.delete('sort');
    replaceState(`${page.url.pathname}${urlParams.toString() ? `?${urlParams.toString()}` : ''}`, {});
  }

  function scheduleSearch() {
    if (timer) clearTimeout(timer);
    timer = setTimeout(runSearch, 340);
  }

  // Build the search endpoint's query string — the ONE place that knows
  // the full param set (page 1 and pages 2+ use the same filters, so an
  // appended page always matches the SSR/deep-link page 1).
  function searchParamsFor(normalized: string, targetPage: number): string {
    const params = new URLSearchParams({ q: normalized, page: String(targetPage) });
    const selectedType = typeParam(type);
    if (selectedType) params.set('type', selectedType);
    if (appliedFilters.genre) params.set('genre', appliedFilters.genre);
    if (appliedFilters.ott) params.set('ott', appliedFilters.ott);
    if (appliedFilters.sort) params.set('sort', appliedFilters.sort);
    return params.toString();
  }

  async function runSearch() {
    if (!isSearchRouteActive()) return;
    const normalized = query.trim();
    syncUrl();
    if (!normalized || !isSearchRouteActive()) {
      if (!isSearchRouteActive()) return;
      results = [];
      errorMessage = '';
      currentPage = 1;
      hasNextPage = false;
      totalResults = undefined;
      loadMoreError = '';
      return;
    }

    // A NEW query / type / filter combination always restarts at page 1
    // and REPLACES the list — the in-flight request is aborted as before.
    const requestId = ++requestSequence;
    requestController?.abort();
    const controller = new AbortController();
    requestController = controller;
    loading = true;
    errorMessage = '';
    loadMoreError = '';
    loadingMore = false;
    currentPage = 1;
    try {
      // The old server-authoritative emission on /api/content/search was
      // removed; the event now fires here, immediately BEFORE the search
      // request, with the same 120-char query bound the server enforced.
      track('search', { query: normalized.slice(0, 120) });
      const response = await fetch(`/api/content/search?${searchParamsFor(normalized, 1)}`, { signal: controller.signal });
      if (requestId !== requestSequence || controller.signal.aborted || !isSearchRouteActive()) return;
      const payload = await response.json();
      if (!response.ok || !payload.ok) throw new Error(payload.error?.message || 'Search is temporarily unavailable.');
      if (requestId !== requestSequence || !isSearchRouteActive()) return;
      results = payload.items as MediaItem[];
      currentPage = 1;
      hasNextPage = payload.hasNextPage === true;
      totalResults = typeof payload.totalResults === 'number' ? payload.totalResults : undefined;
      // Recent searches (Change 4): record the query once the search
      // executes successfully — the row is the ONLY addition to this
      // page; the search behavior itself is unchanged.
      recentSearches = recordRecentSearch(normalized);
    } catch (error) {
      if (controller.signal.aborted || requestId !== requestSequence || !isSearchRouteActive()) return;
      errorMessage = error instanceof Error ? error.message : 'Search is temporarily unavailable.';
      results = [];
      currentPage = 1;
      hasNextPage = false;
      totalResults = undefined;
    } finally {
      if (requestId === requestSequence) {
        loading = false;
        requestController = undefined;
      }
    }
  }

  // ============================================================
  // PAGINATION (the biggest gap — the page fetched ONLY page 1).
  // LOAD MORE appends the next page via the SAME endpoint
  // (?q=&type=&page=N&genre=&ott=&sort=), deduped by the canonical
  // type:id identity, guarded by the SAME requestSequence race guard
  // as runSearch (a new query aborts an in-flight append, an append
  // never mutates state after a newer request started).
  // ============================================================
  async function loadMore() {
    if (!isSearchRouteActive()) return;
    if (!query.trim() || loading || loadingMore || loadMoreError || !hasNextPage) return;
    const nextPage = currentPage + 1;
    const requestId = ++requestSequence;
    requestController?.abort();
    const controller = new AbortController();
    requestController = controller;
    loadingMore = true;
    try {
      const response = await fetch(`/api/content/search?${searchParamsFor(query.trim(), nextPage)}`, { signal: controller.signal });
      if (requestId !== requestSequence || controller.signal.aborted || !isSearchRouteActive()) return;
      const payload = await response.json();
      if (!response.ok || !payload.ok) throw new Error(payload.error?.message || 'Could not load more results.');
      if (requestId !== requestSequence || !isSearchRouteActive()) return;
      // Dedupe appended items by canonical type:id — the merged All path
      // (movie + TV halves) and TMDB pagination can overlap across pages,
      // and an append must never duplicate a row the user already sees.
      const seen = new Set(results.map((item) => `${item.type}:${item.id}`));
      const fresh = ((payload.items as MediaItem[]) ?? []).filter((item) => {
        const key = `${item.type}:${item.id}`;
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      results = [...results, ...fresh];
      currentPage = nextPage;
      hasNextPage = payload.hasNextPage === true;
      if (typeof payload.totalResults === 'number') totalResults = payload.totalResults;
      liveMessage = `${results.length} ${results.length === 1 ? 'title' : 'titles'} loaded.`;
    } catch (error) {
      if (controller.signal.aborted || requestId !== requestSequence || !isSearchRouteActive()) return;
      loadMoreError = error instanceof Error ? error.message : 'Could not load more results.';
    } finally {
      if (requestId === requestSequence) {
        loadingMore = false;
        requestController = undefined;
      }
    }
  }

  function retryLoadMore() {
    loadMoreError = '';
    void loadMore();
  }

  // The sentinel is a STABLE element: bound via $state so the observer
  // effect re-attaches whenever the element (re-)enters the DOM (the
  // upcoming / Discover pagination contract). loadMore itself guards
  // every precondition, so an observer firing while a page-1 search is
  // in flight is a no-op.
  let sentinelEl = $state<HTMLElement | undefined>();
  $effect(() => {
    const el = sentinelEl;
    if (!el || !('IntersectionObserver' in window)) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void loadMore();
      },
      { rootMargin: '600px 0px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  });

  onDestroy(() => {
    routeActive = false;
    requestSequence += 1;
    if (timer) clearTimeout(timer);
    timer = undefined;
    requestController?.abort();
    requestController = undefined;
  });

  function selectType(value: TypeFilter) {
    type = value;
    // The applied genre must survive the type switch only if the new
    // type can carry it (see genreValidForType) — otherwise the chip
    // would filter with an id the other half of the catalog never has.
    if (!genreValidForType(appliedFilters.genre, type)) appliedFilters = { ...appliedFilters, genre: '' };
    syncUrl();
    if (query.trim()) void runSearch(); else results = [];
  }

  // ============================================================
  // FILTER SHEET — draft-in / applied-out (the Upcoming sheet
  // contract). Apply hands the draft over; every change re-runs
  // page 1 through the SAME abort/race guard, and every value is
  // written to the URL (shareable + back-safe).
  // ============================================================
  let sheetOpen = $state(false);

  const activeFilterCount = $derived(
    (appliedFilters.genre ? 1 : 0) + (appliedFilters.ott ? 1 : 0) + (appliedFilters.sort ? 1 : 0)
  );

  // Chip labels resolve from the SAME closed lists the sheet offers —
  // an unknown id/key degrades to its raw value instead of inventing one.
  const activeChips = $derived.by(() => {
    const chips: { key: 'genre' | 'ott' | 'sort'; label: string; clear: () => void }[] = [];
    if (appliedFilters.genre) {
      const genre = DISCOVER_GENRES.find((entry) => String(entry.id) === appliedFilters.genre);
      chips.push({
        key: 'genre',
        label: `Genre: ${genre?.name ?? appliedFilters.genre}`,
        clear: () => applyFilters({ ...appliedFilters, genre: '' })
      });
    }
    if (appliedFilters.ott) {
      const provider = ottProviders.find((entry) => entry.key === appliedFilters.ott);
      chips.push({
        key: 'ott',
        label: provider?.label ?? appliedFilters.ott,
        clear: () => applyFilters({ ...appliedFilters, ott: '' })
      });
    }
    if (appliedFilters.sort) {
      chips.push({
        key: 'sort',
        label: appliedFilters.sort === 'release-desc' ? 'Newest first' : 'Oldest first',
        clear: () => applyFilters({ ...appliedFilters, sort: '' })
      });
    }
    return chips;
  });

  function applyFilters(next: FilterState) {
    // The sheet's Apply hands the draft over and closes (the Upcoming
    // contract) — the chips call this same entry point while it is
    // already closed, so closing here is always safe.
    sheetOpen = false;
    const changed = next.genre !== appliedFilters.genre || next.ott !== appliedFilters.ott || next.sort !== appliedFilters.sort;
    appliedFilters = { ...next };
    syncUrl();
    // A filter change re-runs page 1 (the abort/race guard inside covers
    // an in-flight append or search). No query → nothing to re-run; the
    // filters simply wait in the URL for the next search.
    if (changed && query.trim()) void runSearch();
  }

  function clearAllFilters() {
    applyFilters({ genre: '', ott: '', sort: '' });
  }

  // X button inside the search input — clears the query and the results
  // (the filters stay: they describe the NEXT search too, and each chip
  // above the list still removes them individually).
  function clearQuery() {
    query = '';
    results = [];
    errorMessage = '';
    currentPage = 1;
    hasNextPage = false;
    totalResults = undefined;
    loadMoreError = '';
    syncUrl();
    searchInputEl?.focus();
    void ensureSuggestions();
  }

  // ============================================================
  // Recent searches (Explorer redesign, Change 4). A compact horizontal
  // row between the search controls and the results/empty state, shown
  // only while no query is active (so it never pushes results down
  // mid-search). Empty list → the row is hidden entirely. Each entry
  // re-runs the search; each entry has its own remove control; the row
  // ends with a Clear all control.
  // ============================================================
  let recentSearches = $state<string[]>([]);

  onMount(() => {
    recentSearches = getRecentSearches();
    void ensureSuggestions();
  });

  let showRecentSearches = $derived(!query.trim() && !loading && recentSearches.length > 0);

  function runRecentSearch(entry: string) {
    query = entry;
    searchInputEl?.focus();
    void runSearch();
  }

  function dropRecentSearch(entry: string) {
    recentSearches = removeRecentSearch(entry);
  }

  function clearAllRecentSearches() {
    recentSearches = clearRecentSearches();
  }

  // ============================================================
  // No-query suggestions — a single cheap row of popular titles from
  // the EXISTING public /api/content/discover endpoint (popularity-
  // sorted TMDB discover; publicly cacheable). No new TMDB pipeline:
  // one client-side fetch, lazily triggered on first need, silently
  // hidden when it fails (the empty state never depends on it).
  // ============================================================
  let suggestions = $state<MediaItem[]>([]);
  let suggestionsRequested = false;

  async function ensureSuggestions() {
    if (suggestionsRequested || query.trim()) return;
    suggestionsRequested = true;
    try {
      const response = await fetch('/api/content/discover/movie');
      const payload = await response.json();
      if (!response.ok || !payload.ok) return;
      suggestions = ((payload.items as MediaItem[]) ?? []).slice(0, 12);
      if (suggestions.length > 0) void loadMediaCard();
    } catch {
      // Optional extra — the row simply never renders.
    }
  }

  // Enter in the input runs the search immediately — the 340 ms debounce
  // is skipped (its pending timer is cancelled so it cannot double-run).
  function onSearchKeydown(event: KeyboardEvent) {
    if (event.key === 'Enter') {
      event.preventDefault();
      if (timer) clearTimeout(timer);
      void runSearch();
    }
  }

  // TMDB-tagged anime content carries isAnime === true but its `type` is
  // 'movie' or 'series', so it naturally falls under the Movie / TV Show
  // filter. Legacy fixture items with type === 'anime' surface only under
  // 'All' — fixtures are a last-resort fallback and rarely visible.
  let visibleResults = $derived(
    results.filter((item) =>
      type === 'All' ? true : item.type === (type === 'Movie' ? 'movie' : 'series')
    )
  );

  // ============================================================
  // The honest result count (the pagination contract):
  //   * list complete (hasNextPage = false) → the exact "N titles"
  //   * more pages + a trustworthy upstream total (TMDB total_results,
  //     surfaced as an optional totalResults) → "N of M titles"
  //   * more pages without a total (fixture fallbacks) → "N+ titles"
  // The old line claimed "20 titles" for every first page — never again.
  // ============================================================
  const countLine = $derived.by(() => {
    const count = visibleResults.length;
    const noun = count === 1 ? 'title' : 'titles';
    if (!hasNextPage) return `${count} ${noun}`;
    if (typeof totalResults === 'number' && totalResults > count) return `${count} of ${totalResults} ${noun}`;
    return `${count}+ ${noun}`;
  });

  // Trigger lazy MediaCard import when results first appear.
  $effect(() => {
    if (visibleResults.length > 0) void loadMediaCard();
  });
</script>

<svelte:head>
  <title>Search — Mavero</title>
  <meta name="description" content="Search movies and series across the Mavero catalog." />
  <link rel="canonical" href={`${PRODUCTION_ORIGIN}${page.url.pathname}`} /><!-- SEO: fixed production host; the request can never self-canonicalize -->
  <meta property="og:title" content="Search — Mavero" />
  <meta property="og:description" content="Search movies and series across the Mavero catalog." />
  <meta property="og:url" content={`${PRODUCTION_ORIGIN}${page.url.pathname}`} /><!-- SEO follow-up: fixed production host — the request can never self-reference -->
  <meta name="robots" content="noindex,follow" />
</svelte:head>

<div class="search-page">
  <!-- Search hero — the compact header scale (the redesigned Discover /
       Upcoming pages): eyebrow + one-line title, the search field as the
       primary element, then the filter row and recent searches. -->
  <section class="search-hero" aria-label="Search MAVERO">
    <div class="search-hero-inner">
      <div class="header-eyebrow"><Search size={13} aria-hidden="true" /> MAVERO / Search</div>
      <h1 class="search-heading">Search</h1>

      <div class="search-field" role="search">
        <span class="search-leading" aria-hidden="true"><Search size={18} /></span>
        <label class="sr-only" for="catalog-search">Search titles</label>
        <input
          id="catalog-search"
          bind:this={searchInputEl}
          bind:value={query}
          oninput={scheduleSearch}
          onkeydown={onSearchKeydown}
          aria-label="Search titles"
          placeholder="Search movies, shows, or anime"
          autocomplete="off"
          spellcheck="false"
        />
        {#if query}
          <button class="clear-btn" type="button" aria-label="Clear search" onclick={() => { clearQuery(); }}>
            <X size={16} />
          </button>
        {/if}
      </div>

      <!-- The compact filter row (the Discover / Upcoming pattern): ONE
           row — [Filters (N)] + the type segmented. Anime is intentionally
           NOT a separate filter — anime movies appear under Movie, anime
           series under TV Show. -->
      <div class="filter-row">
        <button class="filters-open" type="button" onclick={() => (sheetOpen = true)} aria-haspopup="dialog">
          <SlidersHorizontal size={14} aria-hidden="true" />
          <span>Filters</span>
          {#if activeFilterCount > 0}<span class="filters-count">{activeFilterCount}</span>{/if}
        </button>
        <div class="type-segmented" role="tablist" aria-label="Filter search by type">
          {#each typeOptions as option}
            <button
              type="button"
              class="type-seg"
              class:active={type === option.value}
              role="tab"
              aria-selected={type === option.value}
              onclick={() => selectType(option.value)}
            >{option.label}</button>
          {/each}
        </div>
      </div>

      <!-- Active filter chips + Clear all (the Discover bar contract):
           each chip removes ONE filter; Clear all returns to the plain
           query search. -->
      {#if activeChips.length > 0}
        <div class="active-chips" aria-label="Active filters">
          {#each activeChips as chip (chip.key)}
            <button class="active-chip" type="button" aria-label={`Remove filter ${chip.label}`} onclick={chip.clear}>
              <span>{chip.label}</span>
              <X size={11} aria-hidden="true" />
            </button>
          {/each}
          <button class="clear-all" type="button" onclick={clearAllFilters}>Clear all</button>
        </div>
      {/if}

      <!-- Recent searches: horizontal row below the search controls;
           hidden entirely when empty; each entry re-runs the search,
           has its own remove control, and the row ends with Clear all. -->
      {#if showRecentSearches}
        <div class="recent-searches" aria-label="Recent searches">
          <span class="recent-label"><History size={13} aria-hidden="true" /> Recent</span>
          <div class="recent-scroll">
            {#each recentSearches as entry (entry)}
              <span class="recent-chip">
                <button
                  class="recent-run"
                  type="button"
                  aria-label={`Search again for ${entry}`}
                  title={entry}
                  onclick={() => runRecentSearch(entry)}
                >{entry}</button>
                <button
                  class="recent-remove"
                  type="button"
                  aria-label={`Remove recent search ${entry}`}
                  onclick={() => dropRecentSearch(entry)}
                ><XCircle size={13} /></button>
              </span>
            {/each}
            <button
              class="recent-clear"
              type="button"
              aria-label="Clear all recent searches"
              onclick={clearAllRecentSearches}
            >Clear all</button>
          </div>
        </div>
      {/if}
    </div>
  </section>

  <SearchFilterSheet
    open={sheetOpen}
    applied={appliedFilters}
    typeFilter={type}
    onApply={applyFilters}
    onClose={() => (sheetOpen = false)}
  />

  <!-- Status / messages -->
  {#if errorMessage}
    <div class="search-message error" role="alert">{errorMessage}</div>
  {/if}

  <!-- Result / discovery body -->
  <div class="search-body">
    {#if loading}
      <!-- Loading: skeleton cards replace the lone "Searching…" line —
           the aria-live status below stays for screen readers. -->
      <div class="sr-only" role="status" aria-live="polite">Searching…</div>
      <section class="results-section" aria-hidden="true">
        <div class="results-grid">
          {#each Array(12) as _, index (index)}
            <SkeletonCard compact />
          {/each}
        </div>
      </section>
    {:else if visibleResults.length}
      <section class="results-section" aria-live="polite">
        <div class="result-summary">
          <span class="result-count">{countLine}</span>
          {#if query}<strong class="result-query">Results for “{query}”</strong>{/if}
        </div>
        <div class="results-grid">
          {#each visibleResults as item (item.type + ':' + item.id)}
            {#if MediaCardComponent}
              <MediaCardComponent {item} compact />
            {/if}
          {/each}
        </div>

        <!-- STABLE pagination sentinel: always present while results are
             shown. Its CONTENT reflects the pagination state: spinner row
             while appending, inline retry on failure (never a dead end),
             the keyboard-accessible "Load more" fallback, and a quiet end
             when the list is complete. -->
        <div class="load-more-sentinel" bind:this={sentinelEl}>
          {#if loadingMore}
            <div class="loading-more" role="status">
              <LoaderCircle size={15} /> Loading more…
            </div>
          {:else if loadMoreError}
            <div class="load-error" role="alert">
              <AlertCircle size={14} />
              <span class="load-error-text">{loadMoreError}</span>
              <button class="retry-btn retry-inline" type="button" onclick={retryLoadMore}>Retry</button>
            </div>
          {:else if hasNextPage}
            <button class="load-more-btn" type="button" onclick={() => void loadMore()}>Load more</button>
          {:else}
            <div class="end-of-results" role="status">You're all caught up.</div>
          {/if}
        </div>
      </section>
    {:else if query.trim()}
      <section class="empty-search" aria-live="polite">
        <div class="empty-mark" aria-hidden="true"><Search size={22} /></div>
        <h2>No matching stories.</h2>
        <p>Try another title, switch the type filter, or loosen the active filters.</p>
        <div class="empty-actions">
          <button class="empty-action" type="button" onclick={clearQuery}>Clear search</button>
          <a class="empty-action empty-action-ghost" href="/discover">Browse Discover</a>
          <a class="empty-action empty-action-ghost" href="/discover">Try the AI vibe search</a>
        </div>
      </section>
    {:else}
      <!-- No query: Search has one purpose — find something. Discovery
           lives on /discover. Show a focused empty-search state plus one
           cheap row of popular suggestions (from the existing public
           discover endpoint — no new TMDB pipeline). -->
      <section class="empty-search primary-empty" aria-live="polite">
        <div class="empty-mark" aria-hidden="true"><Compass size={24} /></div>
        <h2>Find your next story.</h2>
        <p>Search by title above.</p>
        <a class="empty-action" href="/discover">Browse Discover</a>
      </section>
      {#if suggestions.length > 0 && MediaCardComponent}
        <section class="suggestions" aria-label="Popular right now">
          <div class="suggestions-head"><TrendingUp size={13} aria-hidden="true" /> Popular right now</div>
          <div class="suggestions-rail">
            {#each suggestions as item (item.type + ':' + item.id)}
              <div class="suggestion-card">
                <MediaCardComponent {item} compact />
              </div>
            {/each}
          </div>
        </section>
      {/if}
    {/if}
  </div>

  <!-- Pagination status for assistive technology. -->
  <div class="sr-only" aria-live="polite">{liveMessage}</div>

  <!-- The footer lives INSIDE the page wrapper so the wrapper's
       bottom clearance sits BELOW it — the floating bottom nav can no
       longer cover the disclaimer / copyright (the same structure
       Upcoming and Settings use). appConfig comes from the root layout
       load (the same source every other page reads). -->
  <AppFooter telegramUrl={data.appConfig?.telegramUrl ?? null} discordUrl={data.appConfig?.discordUrl ?? null} />
</div>

<ScrollToTop />

<style>
  .search-page {
    --s-gutter: clamp(16px, 5vw, 48px);
    min-height: calc(100dvh - 76px);
    /* Clearance for the floating bottom nav AND the ScrollToTop FAB —
       it now sits BELOW the footer (the footer is inside this wrapper),
       so the disclaimer and the copyright stay fully visible. Same
       value as the Upcoming / Settings pages. */
    padding-bottom: calc(110px + env(safe-area-inset-bottom, 0px));
  }
  @media (min-width: 1025px) {
    .search-page { padding-bottom: 104px; }
  }

  /* === Compact header (the redesigned Discover / Upcoming scale) === */
  .search-hero {
    position: relative;
    /* The shell already adds the topbar offset (the in-flow sticky
       topbar — LT-19). We only add a deliberate per-page breathing
       room here. */
    padding: 18px var(--s-gutter) 16px;
    border-bottom: 1px solid var(--color-border);
    background:
      radial-gradient(circle at 80% -30%, var(--color-primary-soft), transparent 50%),
      var(--color-bg);
  }
  .search-hero-inner {
    width: min(920px, 100%);
    margin-inline: auto;
  }
  .header-eyebrow {
    display: inline-flex; align-items: center; gap: 6px;
    color: var(--color-primary);
    font-size: .6rem; font-weight: 800;
    letter-spacing: .14em; text-transform: uppercase;
    text-shadow: 0 0 10px rgba(255, 255, 255, .3);
  }
  .search-heading {
    margin: 5px 0 14px;
    color: var(--color-text);
    font-size: clamp(1.4rem, 3.2vw, 1.9rem);
    font-weight: 900;
    letter-spacing: -.025em;
    line-height: 1.05;
  }

  /* Search field — the primary element of the page. */
  .search-field {
    display: flex; align-items: center; gap: 12px;
    height: 54px;
    padding: 0 12px 0 16px;
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-md);
    background: var(--color-surface);
    transition: border-color var(--motion-fast) var(--ease-out), background var(--motion-fast) var(--ease-out), box-shadow var(--motion-fast) var(--ease-out);
  }
  .search-field:focus-within {
    border-color: var(--color-primary);
    background: var(--color-surface-elevated);
    box-shadow: var(--glow-primary);
  }
  .search-leading {
    display: grid; place-items: center;
    width: 28px; height: 28px;
    color: var(--color-text-muted);
    flex: 0 0 auto;
  }
  .search-field input {
    flex: 1; min-width: 0;
    border: 0; outline: 0;
    color: var(--color-text);
    background: transparent;
    font: inherit;
    font-size: .95rem;
    font-weight: 500;
    letter-spacing: -.005em;
  }
  .search-field input::placeholder { color: var(--color-text-deep); font-weight: 400; }
  .clear-btn {
    display: grid; place-items: center;
    width: 32px; height: 32px;
    border: 0; border-radius: 50%;
    color: var(--color-text-muted);
    background: rgba(242,255,248,.04);
    cursor: pointer;
    flex: 0 0 auto;
    transition: background var(--motion-fast) var(--ease-out), color var(--motion-fast) var(--ease-out);
  }
  .clear-btn:hover { background: var(--color-primary-soft); color: var(--color-primary); }
  .clear-btn:active { transform: scale(.94); }
  .clear-btn:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }

  /* === Compact filter row: [Filters (N)] + the type segmented === */
  .filter-row {
    display: flex; align-items: center; gap: 8px;
    margin-top: 14px;
    min-width: 0;
  }
  .filters-open {
    flex: none;
    display: inline-flex; align-items: center; gap: 7px;
    height: 36px; padding: 0 13px; border-radius: var(--radius-sm);
    border: 1px solid var(--color-border-strong);
    background: var(--color-surface-raised);
    color: var(--color-text);
    font: inherit;
    font-size: .74rem; font-weight: 700;
    cursor: pointer;
  }
  .filters-open :global(svg) { color: var(--color-text-muted); }
  .filters-count {
    min-width: 18px; text-align: center;
    font-size: .6rem; font-weight: 800;
    background: var(--color-primary); color: #050708;
    border-radius: 999px; padding: 2px 6px;
  }
  .filters-open:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }

  .type-segmented {
    display: inline-flex; gap: 4px;
    padding: 4px;
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-sm);
    background: var(--color-surface);
    overflow-x: auto;
    scrollbar-width: none;
    max-width: 100%;
    min-width: 0;
  }
  .type-segmented::-webkit-scrollbar { display: none; }
  .type-seg {
    min-height: 30px;
    padding: 0 14px;
    border: 0; border-radius: 4px;
    color: var(--color-text-muted);
    background: transparent;
    font: inherit;
    font-size: .74rem; font-weight: 700;
    cursor: pointer;
    white-space: nowrap;
    transition: color var(--motion-fast) var(--ease-out), background var(--motion-fast) var(--ease-out);
  }
  .type-seg:hover { color: var(--color-text); }
  .type-seg:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 1px; }
  .type-seg.active { color: #050708; background: var(--color-primary); box-shadow: var(--glow-primary); }

  /* Active-filter chips + Clear all (the Discover bar contract). */
  .active-chips {
    display: flex; flex-wrap: wrap; align-items: center; gap: 6px;
    margin-top: 10px;
    min-width: 0;
    padding-bottom: 2px;
  }
  .active-chip {
    display: inline-flex; align-items: center; gap: 5px;
    height: 28px;
    padding: 0 10px;
    border-radius: 999px;
    border: 1px solid var(--color-primary-border);
    background: var(--color-primary-soft);
    color: var(--color-text);
    font: inherit;
    font-size: .62rem;
    cursor: pointer;
    min-width: 0;
    max-width: 100%;
  }
  .active-chip span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .clear-all {
    flex: 0 0 auto;
    height: 28px;
    padding: 0 10px;
    border: 0;
    border-radius: 999px;
    background: transparent;
    color: var(--color-text-muted);
    font: inherit;
    font-size: .62rem; font-weight: 800;
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: pointer;
    white-space: nowrap;
  }
  .clear-all:hover { color: var(--color-text); }
  .active-chip:focus-visible, .clear-all:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }

  /* Recent searches — compact horizontal row, contained scroll (never
     page-level horizontal overflow), hidden entirely when empty, with
     a Clear all control at the end of the row. */
  .recent-searches {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-top: 14px;
    min-width: 0;
  }
  .recent-label {
    display: inline-flex; align-items: center; gap: 5px;
    flex-shrink: 0;
    color: var(--color-text-deep);
    font-size: .6rem; font-weight: 800;
    letter-spacing: .12em; text-transform: uppercase;
  }
  .recent-scroll {
    display: flex;
    flex-wrap: nowrap;
    align-items: center;
    gap: 8px;
    overflow-x: auto;
    scrollbar-width: none;
    -webkit-overflow-scrolling: touch;
    padding: 2px 2px 4px;
    min-width: 0;
  }
  .recent-scroll::-webkit-scrollbar { display: none; }
  .recent-chip {
    display: inline-flex; align-items: center;
    flex-shrink: 0;
    border: 1px solid var(--color-border);
    border-radius: 999px;
    background: var(--color-surface);
    overflow: hidden;
  }
  .recent-run {
    display: inline-flex; align-items: center;
    min-height: 34px;
    max-width: 220px;
    padding: 0 6px 0 13px;
    border: none;
    background: transparent;
    color: var(--color-text-muted);
    font: inherit;
    font-size: .74rem; font-weight: 700;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    cursor: pointer;
    transition: color var(--motion-fast);
  }
  .recent-run:hover { color: var(--color-primary); }
  .recent-remove {
    display: grid; place-items: center;
    width: 30px; height: 30px;
    margin-right: 4px;
    border: none; border-radius: 999px;
    background: transparent;
    color: var(--color-text-deep);
    cursor: pointer;
    transition: color var(--motion-fast), background var(--motion-fast);
  }
  .recent-remove:hover { color: #ff9c9c; background: rgba(255, 120, 120, .12); }
  .recent-clear {
    flex: 0 0 auto;
    min-height: 34px;
    padding: 0 6px;
    border: none;
    background: transparent;
    color: var(--color-text-deep);
    font: inherit;
    font-size: .62rem; font-weight: 800;
    text-decoration: underline;
    text-underline-offset: 2px;
    white-space: nowrap;
    cursor: pointer;
  }
  .recent-clear:hover { color: var(--color-text); }
  .recent-run:focus-visible, .recent-remove:focus-visible, .recent-clear:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 1px; }

  /* Messages */
  .search-message {
    display: flex; align-items: center; justify-content: center; gap: 8px;
    margin: 18px var(--s-gutter) 0;
    color: var(--color-text-muted);
    font-size: .72rem;
  }
  .search-message.error { color: var(--color-warning); }

  /* Body */
  .search-body { padding: 0 var(--s-gutter); }

  /* Results */
  .results-section { margin-top: 26px; }
  .result-summary {
    display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap;
    margin-bottom: 14px;
  }
  .result-count {
    color: var(--color-text-muted);
    font-size: .62rem; font-weight: 700;
    letter-spacing: .08em; text-transform: uppercase;
  }
  .result-query {
    color: var(--color-text);
    font-size: .92rem; font-weight: 700;
    letter-spacing: -.01em;
  }
  .results-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(150px, 182px));
    justify-content: start;
    gap: 26px 14px;
  }

  /* === Pagination (the sentinel row) === */
  .load-more-sentinel {
    min-height: 56px;
    display: grid; place-items: center;
    padding: 18px 0 8px;
  }
  .loading-more {
    display: inline-flex; align-items: center; gap: 8px;
    color: var(--color-text-muted);
    font-size: .72rem;
  }
  .loading-more :global(svg) { animation: spin 0.8s linear infinite; }
  .load-more-btn {
    padding: 9px 22px;
    border: 1px solid var(--color-border-strong);
    border-radius: 999px;
    color: var(--color-text);
    background: var(--color-surface-raised);
    font: inherit;
    font-size: .74rem; font-weight: 700;
    cursor: pointer;
    transition: border-color var(--motion-fast) var(--ease-out), transform var(--motion-fast) var(--ease-out);
  }
  .load-more-btn:hover { border-color: var(--color-primary-border); transform: translateY(-1px); }
  .load-more-btn:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }
  /* Pagination failure state — a visible, keyboard-accessible retry.
     Danger red (errors only — the consistency pass contract). */
  .load-error {
    display: inline-flex; align-items: center; flex-wrap: wrap;
    justify-content: center; gap: 10px;
    padding: 10px 16px;
    border: 1px solid rgba(255, 77, 109, .3);
    border-radius: var(--radius-sm);
    background: rgba(255, 77, 109, .05);
    color: var(--color-danger);
    font-size: .72rem; font-weight: 600;
  }
  .load-error :global(svg) { flex: 0 0 auto; }
  .retry-btn {
    margin-top: 10px;
    padding: 10px 22px;
    border: 1px solid var(--color-primary-border);
    border-radius: 999px;
    color: #050708;
    background: var(--color-primary);
    font: inherit;
    font-size: .76rem; font-weight: 700;
    cursor: pointer;
    transition: transform var(--motion-fast) var(--ease-out), filter var(--motion-fast) var(--ease-out);
  }
  .retry-btn:hover { transform: translateY(-1px); filter: brightness(1.06); }
  .retry-btn:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }
  .retry-inline { margin-top: 0; padding: 6px 16px; font-size: .68rem; }
  /* Clean end-of-results state. */
  .end-of-results {
    color: var(--color-text-deep);
    font-size: .68rem; font-weight: 700;
    letter-spacing: .1em; text-transform: uppercase;
  }

  /* Empty state */
  .empty-search {
    display: grid; place-items: center; gap: 8px;
    min-height: 240px;
    margin-top: 28px;
    padding: 40px 20px;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-md);
    background: rgba(255, 255, 255,.015);
    text-align: center;
  }
  .empty-mark {
    display: grid; place-items: center;
    width: 56px; height: 56px;
    margin-bottom: 4px;
    border: 1px solid var(--color-border-strong);
    border-radius: 50%;
    color: var(--color-primary);
    background: var(--color-primary-soft);
    box-shadow: var(--glow-primary);
  }
  .empty-search h2 {
    margin: 0;
    color: var(--color-text);
    font-size: 1.15rem; font-weight: 800;
    letter-spacing: -.015em;
  }
  .empty-search p {
    margin: 0; max-width: 320px;
    color: var(--color-text-muted);
    font-size: .8rem; line-height: 1.55;
  }
  .empty-actions {
    display: flex; flex-wrap: wrap; justify-content: center;
    gap: 8px;
    margin-top: 10px;
  }
  .empty-actions .empty-action { margin-top: 0; }
  .empty-action {
    margin-top: 10px;
    padding: 9px 18px;
    border: 1px solid var(--color-primary-border);
    border-radius: 999px;
    color: #050708;
    background: var(--color-primary);
    font: inherit;
    font-size: .76rem; font-weight: 700;
    cursor: pointer;
    text-decoration: none;
    box-shadow: 0 4px 18px rgba(255, 255, 255,.22);
    transition: transform var(--motion-fast) var(--ease-out), filter var(--motion-fast) var(--ease-out);
  }
  .empty-action:hover { transform: translateY(-1px); filter: brightness(1.06); }
  .empty-action:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }
  /* Secondary actions (Browse Discover / AI vibe search) — the outline
     variant, so the primary "Clear search" stays the loudest action. */
  .empty-action-ghost {
    color: var(--color-text);
    background: transparent;
    border-color: var(--color-border-strong);
    box-shadow: none;
  }
  .empty-action-ghost:hover { border-color: var(--color-primary-border); }

  /* === No-query suggestions (the cheap popular row) === */
  .suggestions { margin-top: 24px; min-width: 0; }
  .suggestions-head {
    display: inline-flex; align-items: center; gap: 6px;
    margin-bottom: 12px;
    color: var(--color-text-muted);
    font-size: .62rem; font-weight: 800;
    letter-spacing: .1em; text-transform: uppercase;
  }
  .suggestions-head :global(svg) { color: var(--color-primary); }
  .suggestions-rail {
    display: flex; gap: 12px;
    overflow-x: auto;
    scrollbar-width: none;
    -webkit-overflow-scrolling: touch;
    padding: 2px 2px 6px;
    min-width: 0;
  }
  .suggestions-rail::-webkit-scrollbar { display: none; }
  .suggestion-card {
    flex: 0 0 auto;
    width: clamp(140px, 38vw, 170px);
    min-width: 0;
  }

  .sr-only {
    position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px;
    overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0;
  }
  @keyframes spin { to { transform: rotate(360deg); } }

  /* Mobile — full-width search input, 2-column results, the filter row
     keeps [Filters] + segmented on one line (the segmented shrinks). */
  @media (max-width: 640px) {
    .search-hero { padding-top: 16px; padding-bottom: 14px; }
    .search-heading { margin-bottom: 12px; font-size: clamp(1.25rem, 5.4vw, 1.6rem); }
    .search-field { height: 52px; }
    .search-field input { font-size: .88rem; }
    .filter-row { flex-wrap: nowrap; }
    .filters-open { padding: 0 11px; }
    .filters-open span:not(.filters-count) { display: none; }
    .type-segmented { display: flex; flex: 1 1 auto; width: auto; }
    .type-seg { flex: 1 1 0; min-width: 0; padding: 0 8px; justify-content: center; }
    .results-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 22px 11px; }
    .empty-search { padding: 32px 16px; }
  }

  /* Tablet — 3 to 4 cards per row depending on width. */
  @media (min-width: 641px) and (max-width: 1024px) {
    .results-grid { grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); gap: 24px 14px; }
  }

  /* Desktop — wider adaptive grid: 5-7 cards per row. */
  @media (min-width: 1025px) {
    .search-hero { padding-top: 26px; padding-bottom: 22px; }
    .search-field { height: 58px; }
    .search-field input { font-size: 1rem; }
    .results-grid { grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: 28px 16px; }
  }

  /* Large desktop / TV — wider grid, larger cards. */
  @media (min-width: 1900px) {
    .search-hero-inner { width: min(1280px, 100%); }
    .search-body { width: min(1280px, calc(100% - 2 * var(--s-gutter))); margin-inline: auto; }
    .results-grid { grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 32px 18px; }
  }

  @media (prefers-reduced-motion: reduce) {
    .search-field, .type-seg, .clear-btn, .empty-action, .recent-run, .recent-remove, .load-more-btn, .retry-btn { transition: none; }
    .loading-more :global(svg) { animation: none; }
  }
</style>
