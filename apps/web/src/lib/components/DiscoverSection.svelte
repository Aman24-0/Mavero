<script lang="ts">
  // Reusable Discover section — owns its own independent state.
  //
  // Each DiscoverSection instance holds:
  //   - language / provider filter (reset to page 1 on change)
  //   - loaded items (appended across pages on Show more)
  //   - page counter
  //   - hasNextPage flag
  //   - loading / error flags
  //
  // Changing Action's language must NOT reset Popular Movie — each
  // section's state is local to this component instance.
  //
  // MAV-20 Phase B — content-type chips. The consolidated Discover page
  // renders ONE rail family per title (Popular, Top Rated, New on OTT,
  // every genre rail) with Movie / TV Shows / Anime chips. The PARENT
  // owns the selected type and re-keys this component on chip switch,
  // so a switch is a fresh mount with fresh state — the previous type's
  // items, pagination cursor, loading state and error CANNOT leak by
  // construction. The active variant is identified by the `section` +
  // `requestType` props (the rail request parameters), while the chips
  // themselves are rendered here (beside the title) from the
  // `typeFilter` / `activeType` / `onTypeChange` props.
  //
  // MAV-20 Phase C — Show More was an INLINE terminal card at the end of
  // the horizontal rail. FINAL POLISH E3 removed the card: the next batch
  // now appends automatically (IntersectionObserver on the last card /
  // rail-end sentinel), loading appends skeleton cards, a failed load
  // surfaces a slim inline retry ROW below the rail (never a full card),
  // and desktop gets a right-arrow load-next button on the rail edge.
  // The fetch, dedupe and exclude contract are the SAME loadMore() path.
  //
  // The fetch goes through the cached /api/discover/rail endpoint.
  //
  // For anime sections (popular-anime / top-rated-anime variants, and
  // the anime chips of new-ott + genre families) no language dropdown
  // is rendered — the parent passes languageFilter=false for them (the
  // anime catalog is Japanese by construction; the same reason the
  // Anime Explorer offers no language row).

  import { onMount } from 'svelte';
  import { ArrowRight, ChevronLeft, ChevronRight, RotateCw } from 'lucide-svelte';
  import type { MediaItem } from '$data/content';
  import MediaCard from '$components/MediaCard.svelte';
  // P4 — the feedback loop: not-interested ids ride the rail endpoint's
  // EXISTING exclude param (the same list the cross-rail dedup uses),
  // and the mounted items are filtered again client-side (the batch
  // initialItems arrive pre-fetched and cannot carry the exclude list).
  import { openCardActions } from '$lib/client/discover-card-actions.svelte';
  import { canonicalDiscoverId, discoverFeedbackVersion, getNotInterestedIds } from '$lib/shared/discover-feedback.svelte';
  // TV-UX pass 3 (widget build only): the Discover rail's Show More hands TV
  // focus to the first newly-added card after the append — the same contract
  // ContentRail's tvLoadMore owns for the Explorer rails (focus must never
  // vanish into the loading endcap). Compile-time no-op on production.
  import { IS_WGT_BUILD } from '$lib/shared/build-mode';
  import { focusTvElement } from '$lib/tv/focus';
  import DiscoverDropdown from '$components/DiscoverDropdown.svelte';
  import SkeletonCard from '$components/SkeletonCard.svelte';
  import { getCachedRail, setCachedRail } from '$lib/client/discover/rail-cache';
  import { page } from '$app/state';
  // MAV-25 WS1 — the ESTABLISHED carousel navigation behaviour (the same
  // edge-state + stepped-scroll contract ContentRail ships) as ONE shared
  // helper — no conflicting duplicate abstraction.
  import { railEdgeStateFromCached, scrollRailByCards } from '$lib/shared/rail-navigation';
  // MAV-25 WS2 — the pure visible-row fill math (card-pitch → slot target)
  // and its bounded-fetch budgets.
  import { rowFillTarget, ROW_FILL_ITEM_CAP, ROW_FILL_FETCH_BUDGET } from '$lib/shared/rail-row-fill';
  import type { DiscoverLanguage, DiscoverRailType, DiscoverSectionKey } from '$lib/server/content/types';
  // Phase 9 fix: import the pure decision function from the SHARED module
  // (not from $lib/server/* which is server-only and rejected by the
  // SvelteKit browser-bundle guard).
  import { decideSectionLoad } from '$lib/shared/discover-batch';

  // Phase 9 fix: the batch lifecycle is now an explicit state machine.
  //
  //   pending → success | failed
  //
  // - pending:  DiscoverSection shows a loading skeleton and waits. It
  //             MUST NOT independently fetch /api/discover/rail — that
  //             would bypass the global cross-rail dedup contract.
  // - success:  DiscoverSection consumes the batch result for its section,
  //             EVEN IF initialItems is empty. An empty successful rail
  //             is the authoritative initial dataset, not a signal to
  //             fall back to independent fetching.
  // - failed:   Only then may DiscoverSection fall back to an independent
  //             /api/discover/rail fetch.
  //
  // The decision tree is centralized in `decideSectionLoad()` (pure
  // function — see discover-dedup.ts) so it is unit-testable without
  // rendering the component.
  //
  // Phase 9 fix: `initialHasNextPage` and `initialPage` are passed
  // explicitly from the batch result. We no longer infer hasNextPage
  // from `initialItems.length >= 10` — the batch result is authoritative.
  // `initialPage` reflects the ACTUAL last page the batch consumed for
  // this section, so Show More computes `nextPage = currentPage + 1`
  // from the correct continuation point (never re-fetching already-
  // consumed pages).
  //
  // MAV-20 Phase B: the parent passes 'failed' for chip variants that
  // are NOT part of the batch payload (the TV Shows / Anime variants of
  // the new-ott + genre families) — meaning "no batch dataset exists
  // for this variant; an independent fetch is allowed". The parent only
  // does that once the batch has RESOLVED (passing 'pending' until
  // then), so the independent fetch can carry the full cross-rail
  // exclude list and never races the dedup foundation.
  type BatchStatus = 'pending' | 'success' | 'failed';

  type LanguageOption = { value: DiscoverLanguage; label: string };
  type ProviderOption = { value: string; label: string; logoUrl?: string };

  let {
    section,
    requestType = undefined,
    title,
    typeFilter = false,
    activeType = 'movie',
    onTypeChange = undefined,
    languageFilter = true,
    providerFilter = false,
    providers = [],
    viewAllHref = '',
    initialLanguage = 'all' as DiscoverLanguage,
    initialProvider = '',
    initialItems = [] as MediaItem[],
    initialHasNextPage = false,
    initialPage = 1,
    excludeIds = [] as string[],
    batchStatus = 'pending' as BatchStatus,
  }: {
    /** The ACTIVE variant's rail section key (e.g. 'popular-series', 'genre-action', 'new-ott'). */
    section: DiscoverSectionKey;
    /** The ACTIVE variant's content-type dimension — only for new-ott / genre-* variants. */
    requestType?: DiscoverRailType;
    title: string;
    /** Render the Movie / TV Shows / Anime chips beside the title. */
    typeFilter?: boolean;
    /** The currently selected chip (parent-owned). */
    activeType?: DiscoverRailType;
    /** Chip switch handler (parent re-keys this component on change). */
    onTypeChange?: (type: DiscoverRailType) => void;
    languageFilter?: boolean;
    providerFilter?: boolean;
    providers?: ProviderOption[];
    viewAllHref?: string;
    initialLanguage?: DiscoverLanguage;
    initialProvider?: string;
    initialItems?: MediaItem[];
    initialHasNextPage?: boolean;
    initialPage?: number;
    excludeIds?: string[];
    batchStatus?: BatchStatus;
  } = $props();

  const LANGUAGE_OPTIONS: LanguageOption[] = [
    { value: 'all', label: 'All' },
    { value: 'hi', label: 'Hindi' },
    { value: 'en', label: 'English' },
    { value: 'ta', label: 'Tamil' },
    { value: 'te', label: 'Telugu' },
    { value: 'ml', label: 'Malayalam' },
    { value: 'kn', label: 'Kannada' },
    { value: 'other', label: 'Other language' },
  ];

  // MAV-20 Phase B — the three compact content-type chips shown beside
  // the section title. Labels follow the task spec exactly: Movie /
  // TV Shows / Anime.
  const TYPE_CHIP_OPTIONS: { value: DiscoverRailType; label: string }[] = [
    { value: 'movie', label: 'Movie' },
    { value: 'series', label: 'TV Shows' },
    { value: 'anime', label: 'Anime' },
  ];

  // Per-section independent state.
  let items = $state<MediaItem[]>([]);
  let loading = $state(false);
  let loadingMore = $state(false);
  let errorMessage = $state('');
  // Phase 2-L: separate error state for Show-more failures. The first-load
  // error replaces the empty state with an error message; the Show-more
  // error preserves the existing items and surfaces a retry action INSIDE
  // the inline endcap (never replaces the rail).
  let showMoreError = $state('');
  let currentPage = $state(1);
  let hasNextPage = $state(false);
  // Phase 8: tracks whether initialItems from the batch dedup were used.
  // When true, loadFirst() uses the provided initialItems instead of
  // fetching independently. On language/provider change, the flag is
  // cleared and a normal fetch is performed.
  let usedInitialItems = $state(false);
  // Phase 8 fix: tracks whether the user has changed language/provider.
  // Once true, the original batch initialItems are NEVER reused — even
  // if usedInitialItems is reset to false. This prevents stale "all"
  // language items from appearing after a filter change.
  let filterChanged = $state(false);
  // svelte-ignore state_referenced_locally -- intentional initial-value capture; initialLanguage is a prop snapshot
  let language = $state<DiscoverLanguage>(initialLanguage);
  // svelte-ignore state_referenced_locally -- intentional initial-value capture; initialProvider is a prop snapshot
  let provider = $state<string>(initialProvider);
  let requestSequence = 0;
  let requestController: AbortController | undefined;
  let mounted = false;

  // ============================================================
  // P4 — not-interested (device-local): client filter + exclude send.
  // ============================================================
  let feedbackReady = $state(false);
  onMount(() => {
    feedbackReady = true;
  });
  const hiddenSet = $derived.by(() => {
    void discoverFeedbackVersion.version; // subscribe to feedback writes
    return feedbackReady ? new Set(getNotInterestedIds()) : new Set<string>();
  });
  const visibleItems = $derived(items.filter((item) => !hiddenSet.has(canonicalDiscoverId(item))));
  function notInterestedExclude(): string[] {
    return [...hiddenSet];
  }

  // ============================================================
  // MAV-25 WS1 — rail navigation arrows (the ContentRail §11 contract).
  // Edge state derives from the rail's own scrollLeft/scrollWidth on
  // every scroll event + after the item set, container or viewport
  // changes (ResizeObserver on the rail). Arrows scroll ONLY this
  // section's rail — never the page, never another rail.
  //
  // LAYOUT-READ FIX (perf pass): scrollWidth + clientWidth are
  // layout-triggering. The old `updateRailState` ran on every scroll
  // event and re-read both. The fix caches max-scroll (refreshed on
  // mount, ResizeObserver entry, items-length effect) and the scroll
  // handler reads ONLY scrollLeft. rAF-throttled and skipped on mobile
  // (≤640px) where the rail-nav arrows are display:none.
  // ============================================================
  let railEl: HTMLElement | undefined = $state();
  let atStart = $state(true);
  let atEnd = $state(false);
  let cachedMaxScroll = 0;
  let scrollRafId: number | undefined;

  function refreshMaxScroll(): void {
    if (!railEl) { cachedMaxScroll = 0; return; }
    cachedMaxScroll = railEl.scrollWidth - railEl.clientWidth;
  }

  function updateRailState(): void {
    if (!railEl) return;
    refreshMaxScroll();
    const edge = railEdgeStateFromCached(railEl, cachedMaxScroll);
    atStart = edge.atStart;
    atEnd = edge.atEnd;
  }

  // Cheap scroll handler: reads only scrollLeft (NOT layout-triggering)
  // against a cached max-scroll value. rAF-throttled. Skipped on mobile
  // (≤640px) where the rail-nav arrows are display:none.
  function onRailScroll(): void {
    if (scrollRafId !== undefined) return;
    if (typeof window !== 'undefined' && window.matchMedia('(max-width: 640px)').matches) return;
    scrollRafId = requestAnimationFrame(() => {
      scrollRafId = undefined;
      if (!railEl) return;
      const edge = railEdgeStateFromCached(railEl, cachedMaxScroll);
      atStart = edge.atStart;
      atEnd = edge.atEnd;
    });
  }

  function scrollByCard(direction: 1 | -1): void {
    if (!railEl) return;
    scrollRailByCards(railEl, direction);
  }

  // ============================================================
  // MAV-25 WS2 — visible-row fill. The batch targets 10 items/rail;
  // dedup-starved rails (the genre tail, language-filtered variants)
  // can land with fewer items than a desktop row holds. When the rail's
  // ACTUAL container (clientWidth — sidebar/gutters already excluded)
  // fits more cards than are loaded AND more pages exist, additional
  // pages are fetched through the EXISTING Show More pipeline (same
  // endpoint, exclude contract, dedupe and loading guards) — bounded by
  // ROW_FILL_FETCH_BUDGET + ROW_FILL_ITEM_CAP, re-evaluated on
  // target-changing resizes, and never manufacturing placeholders.
  // Mobile is unaffected: at the 40vw card pitch the target is 2-3, so
  // the initially loaded items always satisfy it and NO extra fetch
  // ever fires — the mobile initial count and swipe behaviour are
  // preserved by construction.
  // ============================================================
  let fillFetchesUsed = 0;
  let lastFillTarget = 0;
  let fillToken = 0;
  let fillScheduled = false;

  function currentFillTarget(): number {
    if (!railEl) return 1;
    const firstCard = railEl.querySelector<HTMLElement>(':scope > *');
    if (!firstCard) return 1;
    const cardWidth = firstCard.getBoundingClientRect().width;
    const gap = parseFloat(getComputedStyle(railEl).columnGap || getComputedStyle(railEl).gap || '0') || 0;
    return rowFillTarget({
      containerWidth: railEl.clientWidth,
      cardWidth,
      gap,
      hasMore: hasNextPage,
    });
  }

  function scheduleRowFill(): void {
    if (fillScheduled || !mounted) return;
    fillScheduled = true;
    requestAnimationFrame(() => {
      fillScheduled = false;
      void runRowFill();
    });
  }

  async function runRowFill(): Promise<void> {
    if (!mounted || loading || loadingMore || showMoreError) return;
    if (!hasNextPage || items.length === 0) return;
    if (items.length >= ROW_FILL_ITEM_CAP) return;
    const target = currentFillTarget();
    if (items.length >= target) {
      lastFillTarget = target;
      return;
    }
    if (fillFetchesUsed >= ROW_FILL_FETCH_BUDGET) return;
    lastFillTarget = target;
    const token = ++fillToken;
    // One bounded fetch per iteration; the trigger effect re-runs the
    // driver after each append until the row is filled, the rail is
    // exhausted, the budget is spent or a Show More error surfaces.
    fillFetchesUsed += 1;
    await loadMore();
    if (token !== fillToken) return; // superseded by a filter change/retry
    scheduleRowFill();
  }

  function onRailResize(): void {
    updateRailState();
    // Only re-evaluate the fill when the DERIVED target changed — a
    // scroll-width-only mutation (appended columns) must never trigger
    // more requests (no layout loops, no duplicate pagination).
    const target = currentFillTarget();
    if (target !== lastFillTarget) scheduleRowFill();
  }

  // Phase 8 fix: railUrl now accepts an explicit exclude list instead of
  // relying on a boolean flag that only serialized the prop excludeIds.
  // This fixes the bug where current-rail items were NOT sent to the server.
  // MAV-20 Phase B: the content-type dimension is part of the rail URL —
  // and therefore of the client rail-cache key — so each chip variant
  // has its own cache entries (no cross-type cache leakage).
  function railUrl(targetPage: number, excludeList: string[] = []) {
    const params = new URLSearchParams({
      section,
      language,
      page: String(targetPage),
    });
    if (requestType) params.set('type', requestType);
    if (providerFilter && provider) params.set('provider', provider);
    // Phase 8: send the exclude list for Show More so the server can
    // filter out items already displayed in higher-priority rails AND
    // in this rail's current items.
    // MAV-20: the FIRST load of a non-batch chip variant (and any
    // language/provider change) sends the cross-rail exclude list too —
    // an independent fetch must honor the same cross-rail dedup contract
    // the batch enforces server-side.
    if (excludeList.length > 0) {
      params.set('exclude', excludeList.slice(0, 500).join(','));
    }
    return `/api/discover/rail?${params.toString()}`;
  }

  async function loadFirst() {
    // Phase 9 fix: use the pure decision function so the batch lifecycle
    // is unambiguous and unit-testable. The decision tree:
    //   - filterChanged        → fetch independently (stale batch unusable)
    //   - batch pending        → wait, do NOT fetch independently
    //   - batch failed         → fall back to independent fetch
    //   - batch success + not-yet-consumed → consume batch result,
    //     EVEN IF EMPTY. This is the critical correctness invariant:
    //     an empty successful rail is authoritative, not a signal to
    //     bypass dedup with an independent fetch.
    //   - batch success + already consumed → independent fetch (retry)
    const decision = decideSectionLoad({
      batchStatus,
      filterChanged,
      usedInitialItems,
      initialHasNextPage,
      initialPage,
    });

    if (decision.kind === 'wait') {
      // Batch pending — show skeleton, do NOT fetch.
      loading = true;
      return;
    }

    if (decision.kind === 'use-batch') {
      // Batch success — consume the result even if empty.
      // Phase 9 fix: use the authoritative hasNextPage from the batch,
      // NOT the heuristic `initialItems.length >= 10`.
      // Phase 9 fix: use the actual last-fetched page from the batch,
      // so Show More resumes from the correct continuation page.
      items = [...initialItems];
      currentPage = decision.page;
      hasNextPage = decision.hasNextPage;
      loading = false;
      usedInitialItems = true;
      return;
    }

    // decision.kind === 'fetch' — independent fetch path.
    requestSequence += 1;
    const requestId = requestSequence;
    requestController?.abort();
    const controller = new AbortController();
    requestController = controller;
    loading = true;
    loadingMore = false;
    errorMessage = '';
    // MAV-20: the independent first load carries the cross-rail exclude
    // list (higher-priority rails' canonical IDs) so it cannot
    // re-introduce items already displayed above — the same invariant
    // the server-side batch dedup enforces.
    // P4: the device-local not-interested list rides the SAME exclude
    // param (bounded to the endpoint's 500-entry cap together).
    const url = railUrl(1, [...excludeIds, ...notInterestedExclude()]);
    // Phase 2-G: check the in-memory rail cache first. A hit avoids the
    // network roundtrip on back-navigation (component remount). The cache
    // is per-user + TTL-bound (see rail-cache.ts for the safety contract).
    const cached = getCachedRail<MediaItem>(url, page.data.user?.id);
    if (cached) {
      items = cached.items;
      currentPage = 1;
      hasNextPage = cached.hasNextPage;
      loading = false;
      requestController = undefined;
      return;
    }
    try {
      const response = await fetch(url, { signal: controller.signal });
      if (requestId !== requestSequence || controller.signal.aborted) return;
      const payload = await response.json();
      if (!response.ok || !payload.ok) throw new Error(payload?.error?.message || 'Section is temporarily unavailable.');
      if (requestId !== requestSequence) return;
      items = payload.items as MediaItem[];
      currentPage = 1;
      hasNextPage = Boolean(payload.hasNextPage);
      // Phase 2-G: store in the cache for the next back-nav.
      setCachedRail(url, page.data.user?.id, items, hasNextPage);
    } catch (error) {
      if (controller.signal.aborted || requestId !== requestSequence) return;
      errorMessage = error instanceof Error ? error.message : 'Section is temporarily unavailable.';
      items = [];
      hasNextPage = false;
    } finally {
      if (requestId === requestSequence) {
        loading = false;
        requestController = undefined;
      }
    }
  }

  async function loadMore() {
    if (loading || loadingMore || !hasNextPage) return;
    requestSequence += 1;
    const requestId = requestSequence;
    // Don't abort — let the in-flight first-load finish if any. But we
    // do track requestId so a stale Show-more response can't overwrite
    // a newer language-switch first-load.
    loadingMore = true;
    showMoreError = ''; // Phase 2-L: clear any previous Show-more error.
    // TV-UX pass 3 (bug 8c, widget build only): the append must hand TV
    // focus to the first NEWLY-ADDED card when the user navigated to the
    // END of the rail (the focused element IS the last card — the final
    // polish removed the old Show-more endcap, so the end-of-rail signal
    // is the last card itself). The handoff is USER-INITIATED ONLY: the
    // sentinel + row-fill drivers also call loadMore() in the background
    // and must never steal focus from wherever the user is.
    const cardsNow = railEl?.querySelectorAll<HTMLElement>('.mc-wrap .mc-card-link');
    const lastCardNow = cardsNow && cardsNow.length > 0 ? cardsNow[cardsNow.length - 1] : undefined;
    const tvFocusHandoff = IS_WGT_BUILD && Boolean(lastCardNow && document.activeElement === lastCardNow);
    const tvFocusBoundary = items.length;
    try {
      const nextPage = currentPage + 1;
      // Phase 8 fix: build the COMBINED exclude list (higher-priority
      // rail IDs + current rail items) and pass it explicitly to railUrl().
      // The previous code called railUrl(nextPage, true) which only
      // serialized the prop excludeIds — current-rail items were NOT sent.
      // P4: the not-interested list rides along (the endpoint caps the
      // combined list at 500 entries).
      const allExclude = [...excludeIds, ...notInterestedExclude(), ...items.map(i => `${i.type}:${i.externalIds?.tmdb ?? i.id}`)];
      const response = await fetch(railUrl(nextPage, allExclude));
      if (requestId !== requestSequence) return;
      const payload = await response.json();
      if (!response.ok || !payload.ok) throw new Error(payload?.error?.message || 'Could not load more titles.');
      if (requestId !== requestSequence) return;
      // Append to existing — do NOT replace.
      const incoming = payload.items as MediaItem[];
      // Dedupe by canonical type+id (defensive against upstream dupes).
      const seen = new Set(allExclude);
      for (const item of incoming) {
        const key = `${item.type}:${item.id}`;
        if (!seen.has(key)) {
          items = [...items, item];
          seen.add(key);
        }
      }
      currentPage = nextPage;
      hasNextPage = Boolean(payload.hasNextPage);
      // TV-UX pass 3 (bug 8c, widget build only): focus CONTINUES into the
      // new cards — two frames past the Svelte flush, then the card at the
      // pre-fetch boundary. TV-UX pass 4 (bug 1): EXHAUSTED pagination
      // unmounts the endcap while it holds focus — hand focus to the LAST
      // card so the row end stays a walkable hard stop (focus never falls
      // to body). Production never evaluates this branch.
      if (tvFocusHandoff) {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            try {
              if (!hasNextPage) {
                const cards = railEl?.querySelectorAll<HTMLElement>('.mc-wrap .mc-card-link');
                if (cards && cards.length) focusTvElement(cards[cards.length - 1]);
              } else if (items.length > tvFocusBoundary) {
                const cards = railEl?.querySelectorAll<HTMLElement>('.mc-wrap .mc-card-link');
                if (cards && cards.length > tvFocusBoundary) focusTvElement(cards[tvFocusBoundary]);
              }
            } catch {
              /* focus handoff is best-effort */
            }
          });
        });
      }
    } catch (error) {
      if (requestId !== requestSequence) return;
      // Phase 2-L: keep existing items visible AND surface a transient
      // error WITH a retry action INSIDE the inline endcap. The rail is
      // NOT replaced with an error page — only the endcap reflects the
      // failure (it becomes the Retry card in place).
      showMoreError = error instanceof Error ? error.message : 'Could not load more titles.';
    } finally {
      if (requestId === requestSequence) loadingMore = false;
    }
  }

  function changeLanguage(next: string) {
    const nextLang = next as DiscoverLanguage;
    if (nextLang === language) return;
    language = nextLang;
    // Phase 8 fix: set filterChanged so stale "all" language initialItems
    // are NEVER reused. A fresh filtered rail request will be performed.
    usedInitialItems = false;
    filterChanged = true;
    // MAV-25 WS2: a filter change is a NEW logical load — the row-fill
    // budget resets with it and any in-flight fill is invalidated.
    fillFetchesUsed = 0;
    lastFillTarget = 0;
    fillToken += 1;
    // Clear items to show loading skeleton for the new language.
    items = [];
    loading = true;
    // Reset to page 1, replace results (do NOT append old-language items).
    void loadFirst();
  }

  function changeProvider(next: string) {
    if (next === provider) return;
    provider = next;
    // Phase 8 fix: same as language change — stale initialItems must not be reused.
    usedInitialItems = false;
    filterChanged = true;
    // MAV-25 WS2: same new-logical-load budget reset as language change.
    fillFetchesUsed = 0;
    lastFillTarget = 0;
    fillToken += 1;
    items = [];
    loading = true;
    void loadFirst();
  }

  function changeType(next: DiscoverRailType) {
    if (next === activeType) return;
    // The parent owns the type selection and re-keys this component on
    // change — a fresh instance mounts with the new variant's props
    // (section/requestType/initialItems). This handler only forwards
    // the selection; no local state to migrate (nothing can leak).
    onTypeChange?.(next);
  }

  // ============================================================
  // FINAL POLISH E3 — PAGINATION replaces the "Show more" card.
  //
  // The inline endcap card is GONE. The next batch appends through the
  // SAME loadMore() pipeline (same endpoint, same exclude/dedupe
  // contract) triggered two ways:
  //   1. ALL PLATFORMS — when the rail is scrolled to its end: an
  //      IntersectionObserver on the LAST CARD (the sentinel-after-the-
  //      last-card sentinel: observing the card avoids an extra grid
  //      column in the fixed-pitch rail) fires loadMore() when the end
  //      of the loaded list approaches the scrollport edge. Re-armed on
  //      every item-set change (the observed card moves as batches
  //      append); a concurrent loadMore() call is guarded by the
  //      loadingMore flag; failure surfaces the inline retry row.
  //   2. DESKTOP — a right-arrow button on the rail edge (only while
  //      more pages exist) that loads the next batch AND scrolls to
  //      reveal it.
  // loading → skeleton cards appended in the rail; error → a slim
  // inline retry ROW below the rail (never a full card); the loaded
  // items are never discarded.
  // ============================================================
  async function loadNextBatch(): Promise<void> {
    await loadMore();
    if (!railEl) return;
    const reduced = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    railEl.scrollTo({ left: railEl.scrollWidth, behavior: reduced ? 'auto' : 'smooth' });
  }

  let sentinelObserver: IntersectionObserver | undefined;
  $effect(() => {
    sentinelObserver?.disconnect();
    void items.length; // re-arm on every append (the observed card moves)
    if (!railEl || !hasNextPage || showMoreError || items.length === 0) {
      sentinelObserver = undefined;
      return;
    }
    const cards = railEl.querySelectorAll<HTMLElement>(':scope > .mc-wrap');
    const lastCard = cards.length > 0 ? cards[cards.length - 1] : undefined;
    if (!lastCard) {
      sentinelObserver = undefined;
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void loadMore();
      },
      { root: railEl, rootMargin: '0px 240px' }
    );
    observer.observe(lastCard);
    sentinelObserver = observer;
    return () => observer.disconnect();
  });

  onMount(() => {
    mounted = true;
    void loadFirst();
    return () => {
      mounted = false;
      requestSequence += 1;
      requestController?.abort();
      fillToken += 1;
      if (scrollRafId !== undefined) cancelAnimationFrame(scrollRafId);
    };
  });

  // MAV-25 WS1 — edge-state + fill re-evaluation on container/viewport
  // changes. The rail element only exists once data lands (the loading
  // state renders the skeleton instead), so the observer attaches
  // REACTIVELY to `railEl` — this effect re-runs when the populated rail
  // mounts and cleans up the observer when it unmounts (no stale
  // observers, no leaks on chip-variant remounts). The responsive card
  // pitch (178px base / 40vw mobile / 210px TV) flows through here as a
  // measured clientWidth change, never a viewport guess.
  $effect(() => {
    const rail = railEl;
    if (!rail) return;
    updateRailState();
    const resizeObserver =
      typeof ResizeObserver === 'function' ? new ResizeObserver(() => onRailResize()) : undefined;
    resizeObserver?.observe(rail);
    return () => resizeObserver?.disconnect();
  });

  // Re-sync the arrow edge state whenever the item set changes (a rail
  // whose items grow may no longer be at the end), and (re-)evaluate the
  // MAV-25 WS2 visible-row fill once a load settles. The fill driver is
  // scheduled via rAF so this effect only ESTABLISHES tracking of the
  // settle signals — the async work (and its state writes) runs outside
  // the effect, preventing effect loops.
  $effect(() => {
    void items.length;
    void hasNextPage;
    void loading;
    void loadingMore;
    updateRailState();
    if (!loading && !loadingMore && items.length > 0) scheduleRowFill();
  });

  // Phase 9 fix: reactive $effect that re-calls loadFirst() when
  // batchStatus transitions out of 'pending'. This is the critical
  // missing piece — without this, DiscoverSection shows a skeleton
  // forever after the batch resolves because loadFirst() was only
  // called once (during onMount) and returned early due to pending.
  //
  // When batchStatus leaves 'pending':
  //   - If batch succeeded: decideSectionLoad() returns 'use-batch' →
  //     loadFirst() consumes initialItems (even if empty) directly,
  //     preserving initialHasNextPage and initialPage.
  //   - If batch failed: decideSectionLoad() returns 'fetch' →
  //     loadFirst() falls through to the independent fetch path.
  //
  // The guard `!filterChanged` ensures we don't re-trigger after the
  // user has changed language/provider (those paths already call
  // loadFirst() directly).
  // svelte-ignore state_referenced_locally -- intentional initial-value capture for transition detection
  let lastBatchStatus: BatchStatus = batchStatus;
  $effect(() => {
    const nowStatus: BatchStatus = batchStatus;
    if (lastBatchStatus === 'pending' && nowStatus !== 'pending' && !filterChanged && mounted) {
      void loadFirst();
    }
    lastBatchStatus = nowStatus;
  });

  // Build the dropdown options. For language-filterable sections we
  // render the language dropdown. For the OTT section we render the
  // provider dropdown (with logos). Both are mutually exclusive in the
  // current spec (OTT has no language dropdown; other sections
  // have no provider dropdown) but the component supports both.
  let showLanguageDropdown = $derived(languageFilter);
  let showProviderDropdown = $derived(providerFilter && providers.length > 0);
  let showAnyControl = $derived(showLanguageDropdown || showProviderDropdown || Boolean(viewAllHref));
</script>

<section class="discover-section" aria-labelledby={`section-${section}${requestType ? `-${requestType}` : ''}-title`}>
  <div class="section-head">
    <div class="section-head-left">
      <h2 id={`section-${section}${requestType ? `-${requestType}` : ''}-title`} class="section-title">{title}</h2>
      {#if typeFilter}
        <!-- MAV-20 Phase B — the three compact content-type chips beside
             the title. aria-pressed communicates the selection; the
             buttons are real buttons (keyboard + touch accessible). -->
        <div class="type-chips" role="group" aria-label={`Filter ${title} by content type`}>
          {#each TYPE_CHIP_OPTIONS as chip (chip.value)}
            <button
              class="type-chip"
              class:active={activeType === chip.value}
              type="button"
              aria-pressed={activeType === chip.value}
              onclick={() => changeType(chip.value)}
            >{chip.label}</button>
          {/each}
        </div>
      {/if}
    </div>
    <div class="section-head-right">
      {#if showProviderDropdown}
        <DiscoverDropdown
          label="All OTT"
          ariaLabel={`Filter ${title} by streaming provider`}
          options={[{ value: '', label: 'All OTT' }, ...providers]}
          value={provider}
          onChange={changeProvider}
        />
      {/if}
      {#if showLanguageDropdown}
        <DiscoverDropdown
          label="All"
          ariaLabel={`Filter ${title} by language`}
          options={LANGUAGE_OPTIONS}
          value={language}
          onChange={changeLanguage}
        />
      {/if}
      {#if viewAllHref}
        <a class="section-link" href={viewAllHref} aria-label={`${title}: View all`}>View all <ArrowRight size={14} /></a>
      {/if}
    </div>
  </div>

  <div class="section-body">
    {#if loading}
      <!-- Phase 2-H: skeleton rail (stable layout) instead of an empty spinner.
           The skeleton uses the SAME grid as the populated rail so the
           section height is stable from first paint — no jump from
           empty -> spinner -> rail. -->
      <div class="rail skeleton-rail" aria-busy="true" aria-live="polite">
        {#each Array(6) as _, i (i)}<SkeletonCard />{/each}
      </div>
    {:else if errorMessage && visibleItems.length === 0 && items.length === 0}
      <div class="section-error" role="alert">
        <span>{errorMessage}</span>
        <!-- Phase 2-L: retry button for first-load failure. -->
        <button class="retry-btn" type="button" onclick={() => loadFirst()} aria-label={`Retry loading ${title}`}>
          <RotateCw size={14} />
          <span>Retry</span>
        </button>
      </div>
    {:else if visibleItems.length === 0}
      <!-- P4: empty OR every loaded row hidden on this device — the
           honest "nothing here" rail state (Undo lives on the grid). -->
      <div class="section-empty" aria-live="polite">
        <span>No titles available right now.</span>
      </div>
    {:else}
      <!-- MAV-20 Phase C — the rail itself, with the Show More control as
           an INLINE terminal item at the end of the horizontal list (not
           a separate row underneath). Appending new grid columns to the
           right keeps the user's horizontal scroll position stable. -->
      <!-- MAV-25 WS1 — the rail-wrap hosts the ESTABLISHED edge-aligned
           navigation arrows (the ContentRail §11 pattern): VISIBLE on
           ≥641px pointer surfaces, DISABLED (not clickable dead) at the
           actual scroll ends, hidden on ≤640px phones where native swipe
           stays the primary interaction. The arrows sit OUTSIDE the rail
           scrollport and scroll ONLY this rail — never the page, never
           another section's rail. -->
      <div class="rail-wrap">
        <button
          type="button"
          class="rail-nav rail-nav-prev"
          aria-label={`Scroll ${title} left`}
          disabled={atStart}
          onclick={() => scrollByCard(-1)}
        >
          <ChevronLeft size={18} />
        </button>
        <button
          type="button"
          class="rail-nav rail-nav-next"
          aria-label={`Scroll ${title} right`}
          disabled={atEnd}
          onclick={() => scrollByCard(1)}
        >
          <ChevronRight size={18} />
        </button>
        {#if hasNextPage && !loadingMore && !showMoreError}
          <!-- FINAL POLISH E3 — desktop load-next arrow on the rail edge
               (hidden on ≤640px phones where swipe + the auto-append own
               pagination). Loads the next batch and scrolls to it. -->
          <button
            type="button"
            class="rail-nav rail-load-next"
            aria-label={`Load more ${title}`}
            onclick={loadNextBatch}
          >
            <ArrowRight size={18} />
          </button>
        {/if}
        <div
          class="rail"
          bind:this={railEl}
          onscroll={onRailScroll}
        >
          {#each visibleItems as item (item.type + ':' + item.id)}
            <MediaCard {item} feedback onFeedback={(entry) => openCardActions(entry)} />
          {/each}
          {#if loadingMore}
            <!-- E3: loading appends skeleton cards in place (same card
                 geometry — never a full interactive card). -->
            {#each Array(4) as _, i (i)}<SkeletonCard />{/each}
          {/if}
        </div>
        {#if showMoreError}
          <!-- E3 + Phase 2-L: the failure surfaces as a slim inline retry
               ROW below the rail (never a full card). The loaded items
               are preserved — retry resumes the same pagination. -->
          <div class="rail-retry-row" role="alert">
            <span class="rail-retry-msg">{showMoreError}</span>
            <button class="rail-retry-btn" type="button" onclick={loadMore} aria-label={`Retry loading more ${title}`}>
              <RotateCw size={13} aria-hidden="true" />
              <span>Retry</span>
            </button>
          </div>
        {/if}
      </div>
    {/if}
  </div>
</section>

<style>
  .discover-section {
    /* FINAL POLISH C — the SAME vertical rhythm as every ContentRail
       section on the page (one scale across all Discover blocks). */
    margin-top: clamp(28px, 4vw, 46px);
    padding: 0 var(--d-gutter, clamp(16px, 5vw, 48px));
  }
  .section-head {
    display: flex; align-items: end; justify-content: space-between; gap: 12px;
    margin-bottom: 14px;
  }
  .section-head-left {
    min-width: 0;
    display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
  }
  .section-head-right {
    display: inline-flex; align-items: center; gap: 10px;
    flex-shrink: 0;
  }
  .section-title {
    margin: 0;
    color: var(--ink, #f5f5f5);
    font-family: 'Inter', sans-serif;
    font-size: clamp(1.05rem, 1.8vw, 1.35rem);
    font-weight: 800;
    letter-spacing: -.02em;
    line-height: 1.1;
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }

  /* MAV-20 Phase B — compact content-type chips beside the title.
     FINAL POLISH A3 — these per-family chips are clearly SECONDARY to
     the global All/Movies/Shows/Anime tabs: smaller, muted, and the
     active chip is a SOFT highlight (no filled white pill — the global
     tabs stay the primary control). Real buttons — keyboard focusable,
     visible focus ring, aria-pressed state. */
  .type-chips {
    display: inline-flex; align-items: center; gap: 4px;
    flex-shrink: 0;
  }
  .type-chip {
    display: inline-flex; align-items: center;
    min-height: 24px;
    padding: 0 9px;
    border: 1px solid rgba(255, 255, 255, .1);
    border-radius: 999px;
    color: var(--muted, #969696);
    background: transparent;
    font: inherit;
    font-size: .6rem; font-weight: 600;
    letter-spacing: .02em;
    cursor: pointer;
    transition: background 160ms ease, border-color 160ms ease, color 160ms ease;
  }
  .type-chip:hover { color: var(--ink, #f5f5f5); background: rgba(255, 255, 255, .05); border-color: rgba(255, 255, 255, .2); }
  .type-chip:focus-visible { outline: 2px solid var(--color-focus, #f5f5f5); outline-offset: 1px; }
  .type-chip.active {
    color: var(--color-text, #f5f5f5);
    background: var(--color-primary-soft, rgba(255, 255, 255, .08));
    border-color: var(--color-primary-border, rgba(255, 255, 255, .2));
    font-weight: 700;
  }

  .section-link {
    display: inline-flex; align-items: center; gap: 6px;
    color: var(--muted, #969696);
    font-size: .72rem; font-weight: 700; text-decoration: none;
    transition: color 150ms ease, transform 150ms ease;
  }
  .section-link:hover { color: var(--ink, #f5f5f5); transform: translateX(3px); }

  .section-body { min-height: 60px; }
  /* MAV-25 WS1 — the rail-wrap clips overflow and hosts the edge-aligned
     navigation arrows OUTSIDE the rail scrollport (the ContentRail §11
     composition: a true edge overlay that never covers mid-scroll card
     content with layout-shifting appear/disappear behaviour — the slot
     stays, the disabled state communicates the end). */
  .rail-wrap { position: relative; overflow: hidden; border-radius: 14px; }
  .rail {
    display: grid; grid-auto-flow: column; grid-auto-columns: 178px; gap: 14px;
    overflow-x: auto; overflow-y: visible; scroll-snap-type: x proximity;
    scrollbar-width: none; padding: 6px 2px 12px;
  }
  .rail::-webkit-scrollbar { display: none; }

  /* MAV-25 WS1 — the shared carousel navigation arrows. Same visual
     language as ContentRail's .rail-nav (glass panel, focus ring, hover
     glow, disabled-at-the-ends). Hidden on ≤640px phones — native
     horizontal scroll remains the mobile interaction. */
  .rail-nav {
    position: absolute; top: 50%; transform: translateY(-50%);
    z-index: 6;
    display: grid; place-items: center;
    width: 38px; height: 56px;
    border: 1px solid var(--color-border-strong, rgba(255, 255, 255, .18)); border-radius: var(--radius-md, 12px);
    background: rgba(8, 11, 13, .82); backdrop-filter: blur(12px);
    color: var(--ink, #f5f5f5);
    cursor: pointer;
    transition: opacity var(--motion-fast, 150ms) var(--ease-out, ease-out), background var(--motion-fast, 150ms) var(--ease-out, ease-out), border-color var(--motion-fast, 150ms) var(--ease-out, ease-out), box-shadow var(--motion-fast, 150ms) var(--ease-out, ease-out);
  }
  .rail-nav:focus-visible {
    outline: 2px solid var(--color-focus, #f5f5f5); outline-offset: 2px;
  }
  .rail-nav:hover:not(:disabled) {
    background: rgba(255, 255, 255, .12);
    border-color: var(--color-primary-border, rgba(255, 255, 255, .4));
    box-shadow: var(--glow-primary, 0 0 18px rgba(255, 255, 255, .18));
  }
  /* Edge state: visibly and functionally off at the scroll ends (the
     layout slot stays — no arrow appear/disappear jumpiness). */
  .rail-nav:disabled {
    opacity: .22;
    pointer-events: none;
    box-shadow: none;
  }
  .rail-nav-prev { left: 6px; }
  .rail-nav-next { right: 6px; }

  /* FINAL POLISH E3 — the desktop load-next arrow sits ADJACENT to the
     scroll arrow (never overlapping it) and only renders while more
     pages exist. Hidden on ≤640px phones with the other arrows. */
  .rail-load-next { right: 52px; }

  /* FINAL POLISH E3 — the inline retry ROW below the rail (the old
     Show-more endcap card is gone). Slim, non-card, preserves the
     loaded items. */
  .rail-retry-row {
    display: flex; align-items: center; justify-content: center; gap: 10px;
    margin-top: 4px;
    color: var(--color-text-muted, #9da3a8);
    font-size: .66rem;
  }
  .rail-retry-msg { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .rail-retry-btn {
    flex: none;
    display: inline-flex; align-items: center; gap: 5px;
    padding: 6px 12px;
    border: 1px solid var(--color-border-strong, rgba(255, 255, 255, .18));
    border-radius: 999px;
    background: var(--color-primary-soft, rgba(255, 255, 255, .08));
    color: var(--color-text, #f5f5f5);
    font: inherit;
    font-size: .66rem; font-weight: 700;
    cursor: pointer;
    transition: background 180ms ease, border-color 180ms ease;
  }
  .rail-retry-btn:hover:not(:disabled) { background: rgba(255, 255, 255, .14); border-color: rgba(255, 255, 255, .3); }
  .rail-retry-btn:focus-visible { outline: 2px solid var(--color-focus, #f5f5f5); outline-offset: 2px; }
  .rail-retry-btn :global(svg) { animation: spin 1s linear infinite; }

  .section-error, .section-empty {
    display: grid; place-items: center; gap: 8px;
    min-height: 120px;
    color: var(--muted, #777);
    font-size: .74rem;
  }
  .section-error { color: var(--color-text-muted, #777); flex-direction: column; gap: 12px; }
  /* Phase 2-L: retry button — FINAL POLISH B: neutral accent styling
     (amber is gone from Discover; danger stays only on exclude). */
  .retry-btn {
    display: inline-flex; align-items: center; gap: 6px;
    min-height: 34px;
    padding: 0 16px;
    border: 1px solid var(--color-border-strong, rgba(255, 255, 255, .18));
    border-radius: 999px;
    color: var(--color-text, #f5f5f5);
    background: var(--color-primary-soft, rgba(255, 255, 255, .08));
    font: inherit;
    font-size: .7rem; font-weight: 700;
    cursor: pointer;
    transition: background 180ms ease, border-color 180ms ease;
  }
  .retry-btn:hover:not(:disabled) { background: rgba(255, 255, 255, .14); border-color: rgba(255, 255, 255, .3); }
  .retry-btn:focus-visible { outline: 2px solid var(--color-focus, #f5f5f5); outline-offset: 1px; }
  .retry-btn:disabled { opacity: .5; cursor: not-allowed; }
  .retry-btn :global(svg) { animation: spin 1s linear infinite; }
  /* Phase 2-H: skeleton rail uses the same grid as the populated rail so
     the section height is stable from first paint. The skeleton cards
     are aria-hidden — the aria-busy + aria-live on the parent communicates
     the loading state to screen readers. */
  .skeleton-rail { min-height: 0; }
  @keyframes spin { to { transform: rotate(360deg); } }

  @media (max-width: 640px) {
    .discover-section { margin-top: 24px; }
    .section-head { gap: 8px; }
    .section-title { font-size: 1.05rem; }
    .rail { grid-auto-columns: 40vw; gap: 10px; }
    .section-head-right { gap: 6px; }
    /* MAV-25 WS1 — hide the navigation arrows on phones: native
       horizontal swipe is the primary interaction and the existing
       mobile design is preserved unchanged. The E3 load-next arrow
       hides with them (the sentinel auto-append owns pagination). */
    .rail-nav { display: none; }
    /* Compact chips on mobile — the header stays tight. */
    .section-head-left { gap: 8px; }
    .type-chips { gap: 4px; }
    .type-chip { min-height: 24px; padding: 0 9px; font-size: .6rem; }
  }
  @media (min-width: 1900px) {
    .rail { grid-auto-columns: 210px; gap: 18px; }
    /* MAV-25 WS1 — TV-scale arrows for the TV-scale card pitch. */
    .rail-nav { width: 44px; height: 64px; }
  }
  @media (prefers-reduced-motion: reduce) {
    .rail-retry-btn :global(svg) { animation: none; }
    .type-chip, .rail-retry-btn { transition: none; }
    /* MAV-25 WS1 — reduced motion: the arrows never animate. */
    .rail-nav { transition: none; }
  }
</style>
