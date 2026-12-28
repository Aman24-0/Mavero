<script lang="ts">
  import { page } from '$app/state';
  import { afterNavigate, goto, replaceState } from '$app/navigation';
  import { onMount, tick } from 'svelte';
  import { ArrowRight, Bookmark, CheckCircle2, Clock3, Eye, ListVideo, LoaderCircle, CheckSquare, Square, Trash2, X, Search } from 'lucide-svelte';
  import type { PageData } from './$types';
  import type { MediaItem } from '$data/content';
  import ScrollToTop from '$components/ScrollToTop.svelte';
  import AppFooter from '$components/AppFooter.svelte';
  import DiscoverDropdown from '$components/DiscoverDropdown.svelte';
  import ConfirmDialog from '$components/ConfirmDialog.svelte';
  import SelectionSheet from '$components/SelectionSheet.svelte';
  import { batchRemoveFromMyList, batchSetFavoriteStatus, getLocalFavorites, getLocalPersistenceState, getLocalProgressRecords, type FavoriteIdentity } from '$lib/client/progress/service';
  import { listFavoriteDeletions } from '$lib/client/progress/database';
  import { favoriteToMedia } from '$lib/client/progress/presenter';
  import { batchDeleteCloudFavorites, syncAuthenticatedState, type SyncStatus } from '$lib/client/progress/cloud';
  import { normalizeWatchlistStatus, type FavoriteRecord, type WatchlistStatus, type LocalContentType } from '$lib/client/progress/types';
  import { mergeFavoritesWithProgress } from '$lib/shared/progress-merge';
  import { haptic } from '$lib/client/haptics';
  import { showSuccessToast, showErrorToast } from '$lib/client/toast.svelte';

  let { data }: { data: PageData } = $props();

  // MediaCard is lazy-imported (the Search page pattern): the first paint
  // only needs the lightweight page chrome — the card's dependency tree
  // loads once the list actually has items.
  let MediaCardComponent = $state<any>(null);
  async function loadMediaCard() {
    if (MediaCardComponent) return;
    const mod = await import('$components/MediaCard.svelte');
    MediaCardComponent = mod.default;
  }

  let records = $state<FavoriteRecord[]>([]);
  let progressRecords = $state<import('$lib/client/progress/types').WatchProgressRecord[]>([]);
  let loaded = $state(false);
  let errorMessage = $state('');
  let storageMessage = $state('Preparing your library…');
  let syncStatus = $state<SyncStatus>('pending');

  // ============================================================
  // Selection state — keyed by the stable favorite identity
  // (contentType + contentId), NEVER by array index. This survives
  // re-ordering, re-sorting, and partial list refreshes.
  // ============================================================
  let selectionMode = $state(false);
  let selectedKeys = $state<Set<string>>(new Set());
  let busy = $state(false);
  let confirmOpen = $state(false);
  let statusSheetOpen = $state(false);

  const statusOptions: Array<{ value: WatchlistStatus; label: string; description: string; icon: typeof Eye }> = [
    { value: 'watching', label: 'Watching', description: 'Stories in progress', icon: Eye },
    { value: 'planned', label: 'Planned', description: 'Saved for later', icon: Clock3 },
    { value: 'completed', label: 'Completed', description: 'Finished favourites', icon: CheckCircle2 },
  ];
  function statusFromUrl(): WatchlistStatus | null { const value = page.url.searchParams.get('status'); return value === 'watching' || value === 'planned' || value === 'completed' ? value : null; }
  let selectedStatus = $derived(statusFromUrl());

  // ============================================================
  // Search / type / sort — CLIENT-side over the local records and
  // URL-backed (?q=&type=&sort=) next to ?status=, so the state is
  // shareable and Back restores it. The status chips copy the current
  // search params (chipHref), so switching a tab keeps them.
  // ============================================================
  type LibraryTypeFilter = 'all' | 'movie' | 'series' | 'anime';
  type LibrarySort = 'recent' | 'added' | 'az' | 'rating';
  const typeFilterOptions: { value: LibraryTypeFilter; label: string }[] = [
    { value: 'all', label: 'All' },
    { value: 'movie', label: 'Movies' },
    { value: 'series', label: 'Shows' },
    { value: 'anime', label: 'Anime' }
  ];
  const sortOptions: { value: LibrarySort; label: string }[] = [
    { value: 'recent', label: 'Recently watched' },
    { value: 'added', label: 'Recently added' },
    { value: 'az', label: 'A–Z' },
    { value: 'rating', label: 'Rating' }
  ];
  function typeFromUrl(): LibraryTypeFilter {
    const value = page.url.searchParams.get('type');
    return value === 'movie' || value === 'series' || value === 'anime' ? value : 'all';
  }
  function sortFromUrl(): LibrarySort {
    const value = page.url.searchParams.get('sort');
    return value === 'added' || value === 'az' || value === 'rating' ? value : 'recent';
  }
  function queryFromUrl(): string { return (page.url.searchParams.get('q') ?? '').trim(); }

  // LOCAL state is the source of truth for the three client-side filters.
  // `replaceState()` (shallow routing) updates the browser URL but NOT
  // `page.url` — deriving these from page.url meant they never re-ran (the
  // type chips and the sort did nothing). afterNavigate re-syncs them from
  // the URL on real navigations (Back/Forward, the status-chip goto).
  let activeType = $state<LibraryTypeFilter>(typeFromUrl());
  let activeSort = $state<LibrarySort>(sortFromUrl());
  let activeQuery = $state(queryFromUrl());
  let searchInput = $state(queryFromUrl());
  let searchOpen = $state(false);
  let searchInputEl = $state<HTMLInputElement | undefined>(undefined);
  let searchTimer: ReturnType<typeof setTimeout> | undefined;

  afterNavigate(() => {
    activeType = typeFromUrl();
    activeSort = sortFromUrl();
    activeQuery = queryFromUrl();
    searchInput = queryFromUrl();
  });

  // The URL is always rebuilt from the LOCAL state (page.url is stale after
  // a shallow replaceState). `status` still comes from page.url — the status
  // chips navigate with goto, which does update page.url.
  function libraryParams(overrides: { status?: WatchlistStatus | null; type?: LibraryTypeFilter; sort?: LibrarySort; q?: string } = {}): URLSearchParams {
    const params = new URLSearchParams();
    const status = overrides.status !== undefined ? overrides.status : selectedStatus;
    const type = overrides.type !== undefined ? overrides.type : activeType;
    const sort = overrides.sort !== undefined ? overrides.sort : activeSort;
    const q = overrides.q !== undefined ? overrides.q : activeQuery;
    if (status) params.set('status', status);
    if (type !== 'all') params.set('type', type);
    if (sort !== 'recent') params.set('sort', sort);
    if (q) params.set('q', q);
    return params;
  }
  function libraryHref(overrides: { status?: WatchlistStatus | null; type?: LibraryTypeFilter; sort?: LibrarySort; q?: string } = {}): string {
    const query = libraryParams(overrides).toString();
    return query ? `/library?${query}` : '/library';
  }
  function syncLibraryUrl() {
    replaceState(libraryHref(), {});
  }
  function setTypeFilter(value: string) {
    const next = value as LibraryTypeFilter;
    if (next === activeType) return;
    activeType = next;
    renderedCount = LIBRARY_BATCH_SIZE;
    syncLibraryUrl();
    haptic('light');
  }
  function setSort(value: string) {
    const next = value as LibrarySort;
    if (next === activeSort) return;
    activeSort = next;
    renderedCount = LIBRARY_BATCH_SIZE;
    syncLibraryUrl();
  }
  function onSearchInput() {
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      const next = searchInput.trim();
      if (next === activeQuery) return;
      activeQuery = next;
      renderedCount = LIBRARY_BATCH_SIZE;
      syncLibraryUrl();
    }, 200);
  }
  function openSearch() {
    searchOpen = true;
    void tick().then(() => searchInputEl?.focus());
  }
  // Collapsing the bar ends the search: the query clears and the list
  // returns to normal (a hidden active filter would be confusing).
  function closeSearch() {
    if (searchTimer) clearTimeout(searchTimer);
    searchOpen = false;
    searchInput = '';
    if (activeQuery) {
      activeQuery = '';
      renderedCount = LIBRARY_BATCH_SIZE;
      syncLibraryUrl();
    }
  }
  function clearSearchText() {
    if (searchTimer) clearTimeout(searchTimer);
    searchInput = '';
    if (activeQuery) {
      activeQuery = '';
      renderedCount = LIBRARY_BATCH_SIZE;
      syncLibraryUrl();
    }
    searchInputEl?.focus();
  }
  function clearLibraryFilters() {
    if (searchTimer) clearTimeout(searchTimer);
    searchInput = '';
    activeQuery = '';
    activeType = 'all';
    activeSort = 'recent';
    renderedCount = LIBRARY_BATCH_SIZE;
    syncLibraryUrl();
  }
  let hasActiveLibraryFilters = $derived(Boolean(activeQuery) || activeType !== 'all');

  // Anime is the snapshot flag (isAnime) or the legacy 'anime' contentType —
  // the same classification the card badge uses.
  function recordMatchesType(record: FavoriteRecord, type: LibraryTypeFilter): boolean {
    if (type === 'all') return true;
    const isAnime = record.snapshot?.isAnime === true || record.contentType === 'anime';
    if (type === 'anime') return isAnime;
    if (type === 'movie') return !isAnime && record.contentType === 'movie';
    return !isAnime && record.contentType === 'series';
  }
  function recordMatchesQuery(record: FavoriteRecord, query: string): boolean {
    if (!query) return true;
    return (record.snapshot?.title ?? '').toLowerCase().includes(query);
  }
  function sortRecords(list: FavoriteRecord[], sort: LibrarySort): FavoriteRecord[] {
    const copy = [...list];
    if (sort === 'added') return copy.sort((a, b) => b.createdAt - a.createdAt);
    if (sort === 'az') return copy.sort((a, b) => (a.snapshot?.title ?? '').localeCompare(b.snapshot?.title ?? '', undefined, { sensitivity: 'base' }));
    if (sort === 'rating') return copy.sort((a, b) => (b.snapshot?.rating ?? 0) - (a.snapshot?.rating ?? 0));
    return copy.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  // The FULL filtered + sorted record list — selection, counts and
  // "Select all" operate on this list, not on the rendered batch.
  let visibleRecords = $derived.by(() => {
    const query = activeQuery.toLowerCase();
    const list = records.filter((record) =>
      (!selectedStatus || normalizeWatchlistStatus(record.status) === selectedStatus) &&
      recordMatchesType(record, activeType) &&
      recordMatchesQuery(record, query)
    );
    return sortRecords(list, activeSort);
  });
  let visibleItems = $derived(visibleRecords.map((record) => favoriteToMedia({ ...record, status: normalizeWatchlistStatus(record.status) }, progressRecords)));
  let totalCount = $derived(records.length);
  let watchingCount = $derived(records.filter((r) => normalizeWatchlistStatus(r.status) === 'watching').length);
  let plannedCount = $derived(records.filter((r) => normalizeWatchlistStatus(r.status) === 'planned').length);
  let completedCount = $derived(records.filter((r) => normalizeWatchlistStatus(r.status) === 'completed').length);
  let visibleLabel = $derived(selectedStatus ? statusOptions.find((option) => option.value === selectedStatus)?.label ?? 'Library' : 'Everything saved');
  let selectedCount = $derived(selectedKeys.size);
  let allVisibleSelected = $derived(visibleRecords.length > 0 && visibleRecords.every((record) => selectedKeys.has(record.key)));

  // ============================================================
  // BATCH PAGINATION — big libraries stay smooth: the grid renders
  // LIBRARY_BATCH_SIZE items, an IntersectionObserver sentinel + a
  // visible "Load more" button append the next batch. Resets whenever
  // the filter / search / sort / status changes.
  // ============================================================
  const LIBRARY_BATCH_SIZE = 24;
  let renderedCount = $state(LIBRARY_BATCH_SIZE);
  let renderedItems = $derived(visibleItems.slice(0, renderedCount));
  let hasMoreItems = $derived(renderedItems.length < visibleItems.length);
  function loadMoreItems() {
    renderedCount = Math.min(visibleItems.length, renderedCount + LIBRARY_BATCH_SIZE);
  }
  let sentinelEl = $state<HTMLDivElement | undefined>(undefined);
  $effect(() => {
    const el = sentinelEl;
    const more = hasMoreItems;
    // Re-arm after every batch: the sentinel can still be inside the
    // observer's rootMargin, so a fresh observer is what keeps the
    // loading going while the user stays at the bottom.
    void renderedItems.length;
    if (!el || !more || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) loadMoreItems();
    }, { rootMargin: '600px 0px' });
    observer.observe(el);
    return () => observer.disconnect();
  });

  // Lazy MediaCard import fires as soon as there is something to render.
  $effect(() => {
    if (visibleItems.length > 0) void loadMediaCard();
  });

  // ============================================================
  // CONTINUE WATCHING — the default view only (All titles, no type
  // filter, no search): in-progress records with real playback data,
  // newest first, max 10. Hidden when nothing is in progress.
  // ============================================================
  let continueWatching = $derived.by(() => {
    if (selectedStatus || activeType !== 'all' || activeQuery) return [] as MediaItem[];
    return records
      .filter((record) => normalizeWatchlistStatus(record.status) === 'watching')
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((record) => favoriteToMedia({ ...record, status: normalizeWatchlistStatus(record.status) }, progressRecords))
      .filter((item) => typeof item.progress === 'number' && item.progress > 0)
      .slice(0, 10);
  });

  // The status chip links COPY the current search params (q / type / sort),
  // so switching tabs keeps the search + type filter; status=null is the
  // "All titles" chip.
  function chipHref(status: WatchlistStatus | null) { return libraryHref({ status: status === selectedStatus ? null : status }); }
  async function selectStatus(status: WatchlistStatus | null) { renderedCount = LIBRARY_BATCH_SIZE; await goto(chipHref(status), { replaceState: true, keepFocus: true, noScroll: true }); }
  function syncStatusLabel(status: SyncStatus) { return ({ synced: 'Synced across devices', syncing: 'Syncing your library…', pending: 'Local-first library', offline: 'Offline · Local cache active', error: 'Cloud sync will retry later' } satisfies Record<SyncStatus, string>)[status]; }

  // ============================================================
  // Selection operations. The identity is always FavoriteRecord.key
  // which equals `${contentType}:${contentId}`. We never use array
  // index as identity — array indexes can shift on sort / re-fetch.
  // ============================================================
  function identityOf(item: MediaItem): FavoriteIdentity {
    return { contentType: item.type as LocalContentType, contentId: item.id };
  }
  function keyOf(item: MediaItem): string { return `${item.type}:${item.id}`; }

  function toggleSelectionMode() {
    if (busy) return;
    selectionMode = !selectionMode;
    if (!selectionMode) clearSelection();
    haptic('light');
  }
  function clearSelection() {
    if (selectedKeys.size > 0) selectedKeys = new Set();
  }
  function toggleSelect(item: MediaItem) {
    if (busy) return;
    const key = keyOf(item);
    const next = new Set(selectedKeys);
    if (next.has(key)) next.delete(key); else next.add(key);
    selectedKeys = next;
  }
  function toggleSelectAllVisible() {
    if (busy) return;
    if (allVisibleSelected) {
      // Deselect only the visible ones (keep selections for other status
      // filters intact, though My List only shows one filter at a time
      // — this is still defensive).
      const next = new Set(selectedKeys);
      for (const record of visibleRecords) next.delete(record.key);
      selectedKeys = next;
    } else {
      const next = new Set(selectedKeys);
      for (const record of visibleRecords) next.add(record.key);
      selectedKeys = next;
    }
    haptic('light');
  }
  function toggleSelectItem(item: MediaItem) {
    toggleSelect(item);
  }

  // ============================================================
  // Batch status change.
  //
  // Single source of truth: whether 1 title or N titles are selected,
  // the same code path runs `batchSetFavoriteStatus` (which reuses
  // `saveFavorite` semantics so createdAt/snapshot are preserved).
  // After the local update completes we fire ONE cloud sync (not
  // one per item). Selection clears automatically on success.
  // ============================================================
  function openStatusSheet() {
    if (busy || selectedCount === 0) return;
    statusSheetOpen = true;
  }
  async function applyStatusChange(status: WatchlistStatus) {
    statusSheetOpen = false;
    if (busy || selectedCount === 0) return;
    const items: FavoriteIdentity[] = [...selectedKeys].map((key) => {
      const [contentType, ...rest] = key.split(':');
      return { contentType: contentType as LocalContentType, contentId: rest.join(':') };
    });
    busy = true;
    try {
      const result = await batchSetFavoriteStatus(items, status);
      await refreshLocalState();
      if (data.user) void syncAuthenticatedState();
      haptic('success');
      const label = statusOptions.find((opt) => opt.value === status)?.label ?? 'Library';
      const count = result.succeeded.length;
      if (count > 0) {
        showSuccessToast(`${count} ${count === 1 ? 'title' : 'titles'} moved to ${label}`);
        clearSelection();
        selectionMode = false;
      }
      if (result.failed.length > 0) {
        showErrorToast(`${result.failed.length} ${result.failed.length === 1 ? 'title' : 'titles'} could not be updated. Please try again.`);
      }
    } catch {
      showErrorToast('Could not update the selected titles. Please try again.');
    } finally {
      busy = false;
    }
  }

  // ============================================================
  // Batch delete.
  //
  // Single source of truth: 1 title or N titles go through the same
  // path. Local-first deletion (reusing `removeFavoriteFromMyList`
  // for each identity, which preserves writer-invalidation race
  // safety), then ONE atomic cloud RPC for all identities at once.
  // The RPC writes a tombstone per identity, so deleted titles
  // cannot resurrect during the next sync.
  // ============================================================
  function openDeleteConfirm() {
    if (busy || selectedCount === 0) return;
    confirmOpen = true;
  }
  function closeDeleteConfirm() {
    if (busy) return;
    confirmOpen = false;
  }
  async function applyDelete() {
    if (busy || selectedCount === 0) return;
    confirmOpen = false;
    const items: FavoriteIdentity[] = [...selectedKeys].map((key) => {
      const [contentType, ...rest] = key.split(':');
      return { contentType: contentType as LocalContentType, contentId: rest.join(':') };
    });
    const expectedCount = items.length;
    busy = true;
    try {
      // 1. Local-first: invalidate writers, drain in-flight flushes,
      //    delete ALL watch_progress for each title, delete favorite,
      //    persist tombstone. Reuses the existing race-safe primitive.
      const localResult = await batchRemoveFromMyList(items);
      // 2. Cloud: one atomic RPC for all identities (favorites +
      //    progress + tombstones). For unauthenticated users this is
      //    a no-op (the local tombstone is enough for cross-tab sync).
      let cloudFailed = false;
      if (data.user) {
        const cloud = await batchDeleteCloudFavorites(localResult.succeeded.map((it) => ({ contentType: it.contentType, contentId: it.contentId })));
        if (!cloud.ok || cloud.failed.length > 0) cloudFailed = true;
      }

      // FIX (8-12s delete): the local removal + cloud RPC is everything the
      // UI needs — update the local UI state IMMEDIATELY from the local
      // result. The tombstones already prevent resurrection, so the heavy
      // GET /api/account/sync below runs in the BACKGROUND (fire-and-forget)
      // instead of blocking the toast for p90 ≈ 4.6s / p99 ≈ 5.8s (plus the
      // local refresh chain — observed 8–12s end to end).
      await refreshLocalState();

      const removedCount = localResult.succeeded.length;
      if (cloudFailed && data.user) {
        // Cloud failed but local succeeded. The local tombstone ensures
        // the title cannot resurrect on next sync, and a retry will
        // happen automatically. Be honest about the partial result.
        showErrorToast(removedCount > 0
          ? `${removedCount} ${removedCount === 1 ? 'title' : 'titles'} removed locally. Cloud sync will retry.`
          : 'Could not remove the selected titles. Please try again.');
        // Even on cloud failure, the local removal is committed and the
        // title is gone from the UI. Clear selection + close mode so the
        // user can see the result.
        clearSelection();
        selectionMode = false;
        haptic('destructive');
        scheduleBackgroundSync();
        return;
      }
      if (removedCount > 0) {
        showSuccessToast(`${removedCount} ${removedCount === 1 ? 'title' : 'titles'} removed from Library`);
        clearSelection();
        selectionMode = false;
        haptic('destructive');
      }
      if (localResult.failed.length > 0 && removedCount === 0) {
        showErrorToast('Could not remove the selected titles. Please try again.');
      }
      // Sanity check: if nothing was removed and nothing failed, the
      // selection was empty (shouldn't happen — we checked above).
      if (removedCount === 0 && localResult.failed.length === 0 && expectedCount > 0) {
        showErrorToast('Could not remove the selected titles. Please try again.');
      }
      scheduleBackgroundSync();
    } catch {
      showErrorToast('Could not remove the selected titles. Please try again.');
    } finally {
      busy = false;
    }
  }

  // FIX (8-12s delete) — the full cloud reconciliation runs OFF the delete
  // path. The tombstone (written both locally and by the cloud RPC) makes
  // the deletion authoritative, so this sync can never resurrect a removed
  // title — it only reconciles the REST of the library (other-device rows,
  // progress, stale favorites). Same state updates the old awaited sync did;
  // the only difference is the user stops waiting for it.
  function scheduleBackgroundSync() {
    if (!data.user) return;
    void syncAuthenticatedState().then((synced) => {
      if (synced.authenticated) {
        progressRecords = synced.progress;
        records = mergeFavoritesWithProgress(synced.favorites, synced.progress, synced.favoriteDeletions);
        syncStatus = synced.status;
      }
    }).catch(() => { /* sync errors are surfaced via syncStatus */ });
  }

  async function refreshLocalState() {
    const [favorites, progress, deletions] = await Promise.all([getLocalFavorites(), getLocalProgressRecords(), listFavoriteDeletions()]);
    progressRecords = progress;
    records = mergeFavoritesWithProgress(favorites, progress, deletions);
  }

  async function loadList() {
    errorMessage = '';
    try {
      const statePromise = getLocalPersistenceState();
      const [favorites, progress, deletions, state] = await Promise.all([getLocalFavorites(), getLocalProgressRecords(), listFavoriteDeletions(), statePromise]);
      progressRecords = progress;
      records = mergeFavoritesWithProgress(favorites, progress, deletions);
      loaded = true;
      syncStatus = data.user ? 'syncing' : 'pending';
      storageMessage = data.user
        ? (state.status === 'indexeddb' ? 'IndexedDB cache · Syncing in background' : 'Memory fallback · Cloud sync will retry')
        : (state.status === 'indexeddb' ? 'IndexedDB · Local & private' : 'Memory fallback · This session only');

      if (!data.user) return;
      void syncAuthenticatedState().then((cloud) => {
        progressRecords = cloud.progress;
        records = mergeFavoritesWithProgress(cloud.favorites, cloud.progress, cloud.favoriteDeletions);
        syncStatus = cloud.status;
        storageMessage = state.status === 'indexeddb' ? 'IndexedDB cache · Cloud-authoritative after sync' : 'Memory fallback · Cloud sync will retry';
      });
    } catch {
      errorMessage = 'Your saved library is temporarily unavailable. Please try again.';
      loaded = true;
    }
  }
  onMount(() => {
    void loadList();
    // LIVE sync status — the cloud module dispatches a 'mavero:sync-status'
    // CustomEvent on every status change (setSyncStatus in cloud.ts). The
    // page sets syncStatus from its own sync promise; this listener ALSO
    // picks up background syncs it did not start (e.g. after a delete) so
    // the dot updates without a reload. Guests stay idle grey.
    const handleSyncStatus = (event: Event) => {
      const next = (event as CustomEvent<SyncStatus>).detail;
      if (next) syncStatus = next;
    };
    window.addEventListener('mavero:sync-status', handleSyncStatus);
    return () => window.removeEventListener('mavero:sync-status', handleSyncStatus);
  });
</script>

<svelte:head>
  <title>Library — Mavero</title>
  <meta name="description" content="Your MAVERO watchlist, organized by what you are watching, planning, and have completed." />
</svelte:head>

<div class="my-list-page">
  <header class="list-header">
    <div class="header-inner">
      <!-- MAV-21 Workstream C — the page-specific Back control is
           removed: global navigation already covers every breakpoint
           (mobile bottom pill + topbar ≤1024px, desktop sidebar
           ≥1025px), so a page-local back affordance is redundant. The
           header keeps the eyebrow + sync status + Select toggle. -->
      <!-- Simplified header: only the eyebrow (promoted to the page
           heading) and the sync status line. The previous H1 "Library"
           and the marketing subtitle have been removed. -->
      <div class="header-eyebrow" aria-label="MAVERO / Library">
        <Bookmark size={13} /> MAVERO / Library
      </div>
      <div class="header-status-row">
        <div class="list-status" aria-live="polite">
          <!-- Shared state → colour mapping (app.css --sync-* tokens), the
               SAME mapping the Account sheet dot and the Settings identity
               header use. Guests stay idle grey. -->
          <span
            class:ok={data.user && syncStatus === 'synced'}
            class:syncing={data.user && syncStatus === 'syncing'}
            class:pending={data.user && syncStatus === 'pending'}
            class:error={data.user && syncStatus === 'error'}
            class:offline={data.user && syncStatus === 'offline'}
          ></span>
          {syncStatusLabel(syncStatus)}
        </div>
        <button
          class="select-toggle"
          type="button"
          aria-pressed={selectionMode}
          aria-label={selectionMode ? 'Exit selection mode' : 'Select titles to manage'}
          onclick={toggleSelectionMode}
          disabled={busy}
        >
          {#if selectionMode}<X size={14} />{:else}<CheckSquare size={14} />{/if}
          <span>{selectionMode ? 'Done' : 'Select'}</span>
        </button>
      </div>
    </div>
  </header>

  <!-- Guest conversion (2026-12-02): a slim, non-blocking prompt for signed-out
       visitors, sitting just above the filter chips. -->
  {#if !data.user}
    <div class="guest-sync-banner">
      <span class="guest-sync-copy">
        <strong>Log in to save and sync</strong>
        <span>Watch progress follows you across devices</span>
      </span>
      <a class="guest-sync-cta" href="/auth/sign-in?next=%2Flibrary">Log in</a>
    </div>
  {/if}

  <nav class="status-nav" aria-label="Filter Library by status">
    <a
      class:active={!selectedStatus}
      class="status-chip all-chip"
      href={chipHref(null)}
      aria-current={!selectedStatus ? 'page' : undefined}
      onclick={(event) => { event.preventDefault(); void selectStatus(null); }}
    >
      <ListVideo size={15} /><span>All titles</span><b>{totalCount}</b>
    </a>
    {#each statusOptions as option}
      <a
        class:active={selectedStatus === option.value}
        class="status-chip"
        href={chipHref(option.value)}
        aria-current={selectedStatus === option.value ? 'page' : undefined}
        onclick={(event) => { event.preventDefault(); void selectStatus(option.value); }}
      >
        <option.icon class="status-icon" size={15} />
        <span>{option.label}</span>
        <b>{option.value === 'watching' ? watchingCount : option.value === 'planned' ? plannedCount : completedCount}</b>
      </a>
    {/each}
  </nav>

  <!-- Search + type + sort — CLIENT-side over the local records, every
       control URL-backed (?q=&type=&sort=) next to ?status= so the view is
       shareable and Back restores it. The status chips copy these params. -->
  <div class="library-controls" class:search-open={searchOpen}>
    <!-- ONE row: type chips · sort (icon) · search (icon). The search icon
         unfolds the search bar left → right over the row; the bar's own
         search icon collapses it again. -->
    <div class="lib-row">
      <div class="lib-type-chips" role="group" aria-label="Filter library by type">
        {#each typeFilterOptions as option (option.value)}
          <button
            type="button"
            class="lib-type-chip"
            class:active={activeType === option.value}
            aria-pressed={activeType === option.value}
            onclick={() => setTypeFilter(option.value)}
          >{option.label}</button>
        {/each}
      </div>
      <div class="lib-row-actions">
        <DiscoverDropdown
          label="Sort"
          ariaLabel="Sort your library"
          value={activeSort}
          options={sortOptions}
          onChange={setSort}
          compact
        />
        <button
          class="lib-icon-btn"
          type="button"
          aria-label="Search your library"
          aria-expanded={searchOpen}
          onclick={openSearch}
        >
          <Search size={16} aria-hidden="true" />
        </button>
      </div>
    </div>

    {#if searchOpen}
      <div class="lib-search" role="search">
        <input
          bind:this={searchInputEl}
          type="search"
          placeholder="Search your library"
          autocomplete="off"
          spellcheck="false"
          aria-label="Search your library"
          bind:value={searchInput}
          oninput={onSearchInput}
        />
        {#if searchInput}
          <button class="lib-search-clear" type="button" aria-label="Clear search text" onclick={clearSearchText}>
            <X size={14} aria-hidden="true" />
          </button>
        {/if}
        <button class="lib-search-toggle" type="button" aria-label="Close search" onclick={closeSearch}>
          <Search size={16} aria-hidden="true" />
        </button>
      </div>
    {/if}
  </div>

  <div class="list-body">
    {#if !loaded}
      <section class="loading-state" aria-live="polite">
        <LoaderCircle size={22} />
        <span>Gathering your library…</span>
      </section>
    {:else if errorMessage}
      <section class="error-state" role="alert">
        <div class="error-mark">!</div>
        <h2>Your library is taking a pause.</h2>
        <p>{errorMessage}</p>
        <button class="retry-btn" type="button" onclick={loadList}>Try again</button>
      </section>
    {:else if visibleItems.length}
      {#if continueWatching.length && !selectionMode}
        <section class="continue-rail" aria-labelledby="continue-rail-title">
          <div class="section-heading">
            <h2 id="continue-rail-title">
              <span class="section-eyebrow">Pick up where you left off</span>
              <span class="section-count">Continue watching</span>
            </h2>
          </div>
          <div class="cw-rail">
            {#each continueWatching as item (item.type + ':' + item.id)}
              {#if MediaCardComponent}<MediaCardComponent {item} compact />{/if}
            {/each}
          </div>
        </section>
      {/if}
      <section class="list-section" aria-labelledby="list-section-title">
        <div class="section-heading">
          <h2 id="list-section-title">
            <span class="section-eyebrow">{visibleLabel}</span>
            <span class="section-count">{visibleItems.length} {visibleItems.length === 1 ? 'title' : 'titles'}</span>
          </h2>
          <div class="section-actions">
            {#if selectionMode}
              <button
                class="quiet-btn"
                type="button"
                onclick={toggleSelectAllVisible}
                disabled={busy}
                aria-pressed={allVisibleSelected}
              >
                {#if allVisibleSelected}<Square size={13} />{:else}<CheckSquare size={13} />{/if}
                <span>{allVisibleSelected ? 'Deselect all' : 'Select all'}</span>
              </button>
            {/if}
            {#if selectedStatus && !selectionMode}
              <a class="quiet-link" href={chipHref(null)}>Show all <ArrowRight size={14} /></a>
            {/if}
          </div>
        </div>
        <div class="media-grid">
          {#each renderedItems as item (item.type + ':' + item.id)}
            {#if MediaCardComponent}
              <MediaCardComponent
                {item}
                editorial
                selectable={selectionMode}
                selected={selectedKeys.has(`${item.type}:${item.id}`)}
                onSelect={toggleSelectItem}
              />
            {/if}
          {/each}
        </div>
        {#if hasMoreItems}
          <div class="list-more" bind:this={sentinelEl}>
            <button class="load-more-btn" type="button" onclick={loadMoreItems}>
              Load more · {visibleItems.length - renderedItems.length} left
            </button>
          </div>
        {/if}
      </section>
    {:else if hasActiveLibraryFilters}
      <section class="empty-state" aria-live="polite">
        <div class="empty-mark" aria-hidden="true"><Search size={22} /></div>
        <div class="empty-eyebrow">MAVERO / Library</div>
        <h2>No titles match.</h2>
        <p>Try a different title, or clear the search and type filters.</p>
        <button class="empty-action" type="button" onclick={clearLibraryFilters}>Clear filters</button>
      </section>
    {:else if selectedStatus}
      {@const current = statusOptions.find((option) => option.value === selectedStatus)}
      <section class="empty-state" aria-live="polite">
        <div class="empty-mark" aria-hidden="true">{#if selectedStatus === 'watching'}<Eye size={22} />{:else if selectedStatus === 'planned'}<Clock3 size={22} />{:else}<CheckCircle2 size={22} />{/if}</div>
        <div class="empty-eyebrow">MAVERO / {current?.label ?? 'Library'}</div>
        <h2>This shelf is ready.</h2>
        <p>{current?.description ?? 'Choose a title to begin building this part of your library.'}</p>
        <a class="empty-action" href="/discover">Browse Discover <ArrowRight size={14} /></a>
      </section>
    {:else}
      <section class="empty-state" aria-live="polite">
        <div class="empty-mark" aria-hidden="true"><Bookmark size={22} /></div>
        <div class="empty-eyebrow">MAVERO / Your library</div>
        <h2>Start your next story.</h2>
        <p>Save a movie, series, or anime from its detail page and it will appear here — your library follows you across devices when you're signed in.</p>
        <a class="empty-action" href="/discover">Explore Discover <ArrowRight size={14} /></a>
      </section>
    {/if}
  </div>

  <!-- Shared footer INSIDE the page wrapper so the bottom clearance sits
       below it (the Discover / Upcoming / Search structure). appConfig
       comes from the root layout load — no extra loader roundtrip. -->
  <AppFooter telegramUrl={data.appConfig?.telegramUrl ?? null} discordUrl={data.appConfig?.discordUrl ?? null} />
</div>

<!-- Floating action bar — appears when ≥1 titles are selected. ONE shared
     implementation for single + batch status change and single + batch
     delete, so the two can never drift apart. -->
{#if selectionMode && selectedCount > 0}
  <div class="action-bar" role="toolbar" aria-label="Selected titles actions">
    <div class="action-bar-inner">
      <span class="action-bar-count">{selectedCount} selected</span>
      <div class="action-bar-actions">
        <button class="action-btn" type="button" onclick={openStatusSheet} disabled={busy}>
          Status
        </button>
        <button class="action-btn action-btn-danger" type="button" onclick={openDeleteConfirm} disabled={busy}>
          <Trash2 size={14} /> Delete
        </button>
      </div>
    </div>
  </div>
{/if}

<ScrollToTop />

<ConfirmDialog
  open={confirmOpen}
  eyebrow="MAVERO / Remove from Library"
  title={selectedCount === 1 ? 'Remove this title from Library?' : `Remove ${selectedCount} titles from Library?`}
  description="Saved playback progress for {selectedCount === 1 ? 'this title' : 'these titles'} will also be removed. You can always add {selectedCount === 1 ? 'it' : 'them'} back from a detail page."
  primaryLabel={selectedCount === 1 ? 'Remove' : `Remove ${selectedCount}`}
  tone="danger"
  primaryDisabled={busy}
  cancelDisabled={busy}
  onCancel={closeDeleteConfirm}
  onPrimary={applyDelete}
/>

<SelectionSheet
  open={statusSheetOpen}
  eyebrow="MAVERO / Move to"
  title={selectedCount === 1 ? 'Move 1 title to' : `Move ${selectedCount} titles to`}
  options={statusOptions.map((opt) => ({ key: opt.value, label: opt.label, description: opt.description }))}
  selected=""
  onClose={() => { if (!busy) statusSheetOpen = false; }}
  onSelect={(key) => { if (key === 'watching' || key === 'planned' || key === 'completed') void applyStatusChange(key); }}
/>

<style>
  .my-list-page {
    --l-gutter: clamp(16px, 5vw, 48px);
    min-height: calc(100dvh - 76px);
    /* Reserve room for the floating action bar when it appears. */
    padding-bottom: calc(110px + env(safe-area-inset-bottom, 0px));
  }

  .list-header {
    /* The shell already adds the topbar offset (the in-flow sticky
       topbar — LT-19). We only add a deliberate per-page breathing
       room here. */
    padding: 28px var(--l-gutter) 18px;
    border-bottom: 1px solid var(--color-border);
    background:
      radial-gradient(circle at 80% -20%, var(--color-primary-soft), transparent 50%),
      var(--color-bg);
  }
  .header-inner { width: min(1400px, 100%); margin-inline: auto; }
  .header-eyebrow {
    display: inline-flex; align-items: center; gap: 6px;
    color: var(--color-text);
    font-size: clamp(1.4rem, 4vw, 2rem);
    font-weight: 900;
    letter-spacing: -.02em;
    line-height: 1.1;
  }
  .header-eyebrow :global(svg) { color: var(--color-primary); }
  .header-status-row {
    display: flex; align-items: center; justify-content: space-between; gap: 14px;
    margin-top: 10px;
  }
  .list-status {
    display: inline-flex; align-items: center; gap: 7px;
    color: var(--color-text-muted);
    font-size: .58rem; font-weight: 700;
    letter-spacing: .06em; text-transform: uppercase;
    white-space: nowrap;
  }
  .list-status span {
    width: 6px; height: 6px; border-radius: 50%;
    background: var(--sync-idle);
  }
  /* State → colour mapping — identical to the Account sheet dot and the
     Settings identity header (see --sync-* tokens in app.css). */
  .list-status span.ok { background: var(--sync-ok); box-shadow: 0 0 8px rgba(52, 211, 153, .5); }
  .list-status span.syncing { background: var(--sync-busy); animation: pulse 1.6s ease-in-out infinite; }
  .list-status span.pending { background: var(--sync-busy); }
  .list-status span.error { background: var(--sync-error); }
  .list-status span.offline { background: var(--sync-idle); }
  @keyframes pulse { 0%,100% { opacity: .4; } 50% { opacity: 1; } }

  .select-toggle {
    display: inline-flex; align-items: center; gap: 6px;
    min-height: 36px;
    padding: 0 14px;
    border: 1px solid var(--color-border-strong);
    border-radius: 999px;
    color: var(--color-text);
    background: var(--color-primary-soft);
    font: inherit;
    font-size: .72rem; font-weight: 700;
    cursor: pointer;
    transition: background var(--motion-fast) var(--ease-out), border-color var(--motion-fast) var(--ease-out), color var(--motion-fast) var(--ease-out);
  }
  .select-toggle:hover:not(:disabled) { background: var(--color-primary-soft); border-color: var(--color-primary-border); box-shadow: var(--glow-primary); }
  .select-toggle:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 1px; }
  .select-toggle[aria-pressed="true"] {
    color: #050708; border-color: var(--color-primary); background: var(--color-primary);
    box-shadow: var(--glow-primary);
  }
  .select-toggle:disabled { opacity: .5; cursor: not-allowed; }

  .guest-sync-banner {
    display: flex; align-items: center; gap: 10px; margin: 0 16px 10px;
    padding: 10px 12px; border: 1px solid rgba(245, 185, 66, .28); border-radius: 12px;
    background: linear-gradient(180deg, rgba(32, 28, 18, .9), rgba(22, 20, 14, .92));
  }
  .guest-sync-copy { display: grid; gap: 1px; min-width: 0; }
  .guest-sync-copy strong { font-size: .7rem; font-weight: 750; color: #fdf3dc; }
  .guest-sync-copy span { color: #b8a97f; font-size: .6rem; line-height: 1.35; }
  .guest-sync-cta {
    margin-left: auto; flex: 0 0 auto; padding: 7px 13px; border-radius: 9px;
    background: #f5b942; color: #1a1405; font-size: .64rem; font-weight: 800; text-decoration: none;
  }
  .guest-sync-cta:hover { background: #ffc95a; }

  .status-nav {
    display: flex; gap: 8px; overflow-x: auto;
    padding: 18px var(--l-gutter) 18px;
    scrollbar-width: none;
    width: 100%;
    box-sizing: border-box;
  }
  .status-nav::-webkit-scrollbar { display: none; }
  .status-chip {
    display: inline-flex; align-items: center; gap: 8px;
    min-height: 38px;
    padding: 0 14px;
    border: 1px solid var(--color-border);
    border-radius: 999px;
    color: var(--color-text-muted);
    background: var(--color-surface);
    font-size: .72rem; font-weight: 700;
    text-decoration: none;
    white-space: nowrap;
    transition: color var(--motion-fast) var(--ease-out),
                border-color var(--motion-fast) var(--ease-out),
                background var(--motion-fast) var(--ease-out);
  }
  .status-chip:hover { color: var(--color-text); border-color: var(--color-primary-border); background: var(--color-primary-soft); }
  .status-chip:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 1px; }
  .status-chip.active {
    color: #050708; border-color: var(--color-primary); background: var(--color-primary);
    box-shadow: var(--glow-primary);
  }
  .status-chip b {
    min-width: 18px;
    padding: 1px 6px;
    border-radius: 999px;
    font-size: .58rem; font-weight: 800;
    text-align: center;
    background: rgba(242,255,248,.08);
    color: inherit; opacity: .85;
  }
  .status-chip.active b { background: rgba(5,7,8,.18); color: #050708; opacity: 1; }

  .list-body { padding: 0 var(--l-gutter); }

  .list-section { padding-top: 12px; }
  .section-heading {
    display: flex; align-items: end; justify-content: space-between; gap: 15px;
    margin-bottom: 18px;
  }
  .section-eyebrow {
    color: var(--color-text-muted);
    font-size: .6rem; font-weight: 700;
    letter-spacing: .12em; text-transform: uppercase;
  }
  .section-heading h2 {
    margin: 6px 0 0;
    color: var(--color-text);
    font-size: clamp(1.1rem, 2vw, 1.3rem); font-weight: 800;
    letter-spacing: -.015em;
  }
  .section-actions { display: inline-flex; align-items: center; gap: 10px; }
  .quiet-link {
    display: inline-flex; align-items: center; gap: 6px;
    color: var(--color-text-muted);
    font-size: .7rem; font-weight: 700;
    text-decoration: none;
    transition: color var(--motion-fast) var(--ease-out);
  }
  .quiet-link:hover { color: var(--color-primary); }
  .quiet-link:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; border-radius: 4px; }
  .quiet-btn {
    display: inline-flex; align-items: center; gap: 6px;
    min-height: 32px;
    padding: 0 12px;
    border: 1px solid var(--color-border-strong);
    border-radius: 999px;
    color: var(--color-text);
    background: var(--color-primary-soft);
    font: inherit;
    font-size: .68rem; font-weight: 700;
    cursor: pointer;
    transition: background var(--motion-fast) var(--ease-out), border-color var(--motion-fast) var(--ease-out);
  }
  .quiet-btn:hover:not(:disabled) { background: var(--color-primary-soft); border-color: var(--color-primary-border); box-shadow: var(--glow-primary); }
  .quiet-btn:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 1px; }
  .quiet-btn:disabled { opacity: .5; cursor: not-allowed; }
  .media-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(150px, 182px));
    justify-content: start;
    gap: 28px 16px;
  }

  /* === Library controls — ONE row: type chips · sort icon · search icon.
     Tapping the search icon unfolds the search bar left → right over the
     row (clip-path reveal); the bar's own search icon collapses it. === */
  .library-controls {
    position: relative;
    display: flex; align-items: center;
    padding: 0 var(--l-gutter);
    margin-top: -6px;
    min-height: 36px;
  }
  .lib-row {
    display: flex; align-items: center; gap: 8px;
    flex: 1 1 auto; min-width: 0;
    transition: opacity 160ms ease, visibility 0s linear 0s;
  }
  .library-controls.search-open .lib-row {
    opacity: 0; visibility: hidden; pointer-events: none;
    transition: opacity 160ms ease, visibility 0s linear 160ms;
  }
  .lib-type-chips {
    display: flex; gap: 6px;
    flex: 1 1 auto; min-width: 0;
    overflow-x: auto; scrollbar-width: none;
  }
  .lib-type-chips::-webkit-scrollbar { display: none; }
  .lib-type-chip {
    height: 32px; padding: 0 12px;
    border: 1px solid var(--color-border);
    border-radius: 999px;
    background: var(--color-surface);
    color: var(--color-text-muted);
    font: inherit; font-size: .7rem; font-weight: 700;
    white-space: nowrap; cursor: pointer;
    transition: color var(--motion-fast) var(--ease-out),
                border-color var(--motion-fast) var(--ease-out),
                background var(--motion-fast) var(--ease-out);
  }
  .lib-type-chip:hover { color: var(--color-text); border-color: var(--color-primary-border); }
  .lib-type-chip.active { color: #050708; border-color: var(--color-primary); background: var(--color-primary); }
  .lib-type-chip:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 1px; }
  .lib-row-actions { display: inline-flex; align-items: center; gap: 6px; flex: none; }
  /* the compact sort dropdown trigger matches the search icon button */
  .lib-row-actions :global(.dd-trigger.compact) { width: 32px; height: 32px; padding: 0; justify-content: center; }
  .lib-icon-btn {
    display: grid; place-items: center;
    width: 32px; height: 32px;
    border: 1px solid rgba(255, 255, 255, .1);
    border-radius: 999px;
    background: transparent; color: #b7b7bd;
    cursor: pointer;
    transition: color var(--motion-fast) var(--ease-out),
                border-color var(--motion-fast) var(--ease-out),
                background var(--motion-fast) var(--ease-out);
  }
  .lib-icon-btn:hover { color: #f5f5f5; border-color: rgba(255, 255, 255, .22); background: rgba(255, 255, 255, .05); }
  .lib-icon-btn:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 1px; }

  .lib-search {
    position: absolute;
    inset: 0 var(--l-gutter);
    display: flex; align-items: center; gap: 6px;
    padding: 0 6px 0 12px;
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-sm);
    background: var(--color-surface);
    animation: lib-search-unfold 240ms cubic-bezier(.22, 1, .36, 1);
  }
  @keyframes lib-search-unfold {
    from { clip-path: inset(0 100% 0 0); opacity: .4; }
    to { clip-path: inset(0 0 0 0); opacity: 1; }
  }
  .lib-search:focus-within { border-color: var(--color-primary-border); }
  .lib-search input {
    flex: 1 1 auto; min-width: 0;
    border: 0; background: transparent; outline: none;
    color: var(--color-text);
    font: inherit; font-size: .78rem;
  }
  .lib-search input::placeholder { color: var(--color-text-deep); }
  .lib-search input::-webkit-search-cancel-button { display: none; }
  .lib-search-clear, .lib-search-toggle {
    flex: none; display: grid; place-items: center;
    width: 28px; height: 28px;
    border: 0; border-radius: 50%;
    background: transparent; color: var(--color-text-muted);
    cursor: pointer;
  }
  .lib-search-clear:hover, .lib-search-toggle:hover { color: var(--color-text); background: var(--color-primary-soft); }
  .lib-search-clear:focus-visible, .lib-search-toggle:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 1px; }
  @media (prefers-reduced-motion: reduce) {
    .lib-search { animation: none; }
    .lib-row { transition: none; }
  }

  /* === Continue watching rail === */
  .continue-rail { padding-top: 14px; }
  .cw-rail {
    display: grid; grid-auto-flow: column;
    grid-auto-columns: clamp(140px, 38vw, 200px);
    gap: 12px;
    overflow-x: auto;
    scroll-snap-type: x proximity;
    padding-bottom: 6px;
    scrollbar-width: none;
  }
  .cw-rail::-webkit-scrollbar { display: none; }
  .cw-rail > * { scroll-snap-align: start; min-width: 0; }

  /* === Merged section heading (eyebrow + count on one block) === */
  .section-heading h2 .section-eyebrow { display: block; margin-bottom: 5px; }
  .section-count { display: block; }

  /* === Batch pagination === */
  .list-more { display: flex; justify-content: center; padding: 22px 0 6px; }
  .load-more-btn {
    height: 40px; padding: 0 18px;
    border: 1px solid var(--color-border-strong);
    border-radius: 999px;
    background: var(--color-surface-raised);
    color: var(--color-text);
    font: inherit; font-size: .74rem; font-weight: 700;
    cursor: pointer;
    transition: border-color var(--motion-fast) var(--ease-out),
                background var(--motion-fast) var(--ease-out);
  }
  .load-more-btn:hover { border-color: var(--color-primary-border); background: var(--color-primary-soft); }
  .load-more-btn:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }

  /* The filter-empty "Clear filters" is a <button> — strip the link-only
     defaults the shared .empty-action rule does not cover. */
  button.empty-action { border: 0; font: inherit; cursor: pointer; }

  .loading-state {
    display: grid; place-items: center; gap: 12px;
    min-height: 280px;
    color: var(--color-text-muted);
    font-size: .78rem;
  }
  .loading-state :global(svg) { color: var(--color-text-muted); animation: spin 1s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }

  .error-state {
    display: grid; place-items: center; gap: 8px;
    min-height: 240px;
    margin-top: 28px;
    padding: 36px 20px;
    border: 1px solid rgba(255,194,71,.18);
    border-radius: var(--radius-md);
    background: rgba(255,194,71,.03);
    text-align: center;
  }
  .error-mark {
    display: grid; place-items: center;
    width: 44px; height: 44px;
    margin-bottom: 4px;
    border: 1px solid rgba(255,194,71,.35);
    border-radius: 50%;
    color: var(--color-warning);
    background: rgba(255,194,71,.06);
    font-size: 1.2rem; font-weight: 800;
  }
  .error-state h2 { margin: 0; color: var(--color-text); font-size: 1.1rem; font-weight: 800; }
  .error-state p { margin: 0; max-width: 380px; color: var(--color-text-muted); font-size: .8rem; line-height: 1.55; }
  .retry-btn {
    margin-top: 8px;
    padding: 9px 18px;
    border: 1px solid var(--color-border-strong);
    border-radius: 999px;
    color: var(--color-text);
    background: var(--color-primary-soft);
    font: inherit;
    font-size: .76rem; font-weight: 700;
    cursor: pointer;
    transition: background var(--motion-fast) var(--ease-out), border-color var(--motion-fast) var(--ease-out);
  }
  .retry-btn:hover { background: var(--color-primary-soft); border-color: var(--color-primary-border); box-shadow: var(--glow-primary); }
  .retry-btn:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }

  .empty-state {
    display: grid; place-items: center; gap: 8px;
    min-height: 280px;
    margin-top: 24px;
    padding: 48px 24px;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-md);
    background:
      radial-gradient(circle at 50% 30%, var(--color-primary-soft), transparent 60%),
      rgba(255, 255, 255,.01);
    text-align: center;
  }
  .empty-mark {
    display: grid; place-items: center;
    width: 60px; height: 60px;
    margin-bottom: 6px;
    border: 1px solid var(--color-primary-border);
    border-radius: 50%;
    color: var(--color-primary);
    background: var(--color-primary-soft);
    box-shadow: var(--glow-primary);
  }
  .empty-eyebrow {
    color: var(--color-primary);
    font-size: .6rem; font-weight: 800;
    letter-spacing: .14em; text-transform: uppercase;
    text-shadow: 0 0 10px rgba(255, 255, 255,.3);
  }
  .empty-state h2 {
    margin: 4px 0;
    color: var(--color-text);
    font-size: 1.3rem; font-weight: 800;
    letter-spacing: -.015em;
  }
  .empty-state p {
    margin: 0; max-width: 360px;
    color: var(--color-text-muted);
    font-size: .82rem; line-height: 1.6;
  }
  .empty-action {
    display: inline-flex; align-items: center; gap: 6px;
    margin-top: 14px;
    padding: 11px 22px;
    border-radius: 999px;
    color: #050708;
    background: var(--color-primary);
    font-size: .8rem; font-weight: 800;
    text-decoration: none;
    box-shadow: 0 4px 20px rgba(255, 255, 255,.22), var(--glow-primary);
    transition: transform var(--motion-fast) var(--ease-out), filter var(--motion-fast) var(--ease-out);
  }
  .empty-action:hover { transform: translateY(-1px); filter: brightness(1.06); }
  .empty-action:active { transform: scale(.98); }
  .empty-action:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }

  /* Floating action bar. Sits above the floating bottom nav. */
  .action-bar {
    position: fixed;
    left: 50%;
    transform: translateX(-50%);
    z-index: 60;
    bottom: calc(96px + env(safe-area-inset-bottom, 0px));
    width: min(calc(100% - 24px), 520px);
    animation: action-in 200ms var(--ease-out);
  }
  .action-bar-inner {
    display: flex; align-items: center; justify-content: space-between; gap: 12px;
    padding: 9px 12px 9px 16px;
    border: 1px solid var(--color-primary-border);
    border-radius: 999px;
    background: rgba(8, 11, 13, .94);
    backdrop-filter: blur(14px);
    box-shadow: 0 12px 36px rgba(0, 0, 0, .55), var(--glow-primary);
  }
  .action-bar-count {
    color: var(--color-text);
    font-size: .74rem; font-weight: 700;
    letter-spacing: -.005em;
  }
  .action-bar-actions { display: inline-flex; gap: 6px; }
  .action-btn {
    display: inline-flex; align-items: center; gap: 6px;
    min-height: 34px;
    padding: 0 14px;
    border: 1px solid var(--color-border-strong);
    border-radius: 999px;
    color: var(--color-text);
    background: var(--color-primary-soft);
    font: inherit;
    font-size: .72rem; font-weight: 700;
    cursor: pointer;
    transition: background var(--motion-fast) var(--ease-out), border-color var(--motion-fast) var(--ease-out);
  }
  .action-btn:hover:not(:disabled) { background: var(--color-primary-soft); border-color: var(--color-primary-border); box-shadow: var(--glow-primary); }
  .action-btn:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 1px; }
  .action-btn:disabled { opacity: .5; cursor: not-allowed; }
  .action-btn-danger {
    border-color: rgba(255,194,71,.42);
    background: rgba(255,194,71,.16);
    color: var(--color-warning);
  }
  .action-btn-danger:hover:not(:disabled) {
    background: rgba(255,194,71,.28);
    border-color: rgba(255,194,71,.6);
    color: #ffe4a8;
  }
  @keyframes action-in {
    from { opacity: 0; transform: translateX(-50%) translateY(8px); }
    to   { opacity: 1; transform: translateX(-50%) translateY(0); }
  }

  @media (max-width: 760px) {
    .list-header { padding-top: 22px; }
    .header-status-row { gap: 10px; }
  }
  @media (max-width: 640px) {
    .status-chip { min-height: 36px; padding: 0 11px; font-size: .68rem; gap: 6px; }
    .media-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 22px 11px; }
    .empty-state { padding: 36px 18px; }
    .action-bar { width: min(calc(100% - 18px), 480px); }
  }
  /* Tablet — 3-4 columns per row. */
  @media (min-width: 641px) and (max-width: 1024px) {
    .media-grid { grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); gap: 24px 14px; }
  }
  /* Desktop — wider adaptive grid: 5-7 cards per row. */
  @media (min-width: 1025px) {
    .list-header { padding-top: 36px; padding-bottom: 26px; }
    .header-eyebrow { font-size: clamp(1.8rem, 3.2vw, 2.2rem); }
    .media-grid { grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: 28px 16px; }
  }
  /* Large desktop / TV — wider grid, larger cards. */
  @media (min-width: 1900px) {
    .header-inner { width: min(1700px, 100%); }
    .list-body { width: min(1700px, calc(100% - 2 * var(--l-gutter))); margin-inline: auto; }
    .media-grid { grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 32px 18px; }
  }
  @media (prefers-reduced-motion: reduce) {
    .status-chip, .loading-state :global(svg), .list-status span.syncing, .empty-action, .action-bar { transition: none; animation: none; }
  }
</style>
