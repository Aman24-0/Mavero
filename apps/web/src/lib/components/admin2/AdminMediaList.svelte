<script lang="ts" module>
  // MAV-FOCUSED — Compact Media Library list with filters, grid/list, pagination (2026-10).
  //
  // Replaces the old AdminHostingAssets (2262 lines) with a simple list:
  //   * Grid/List view toggle with poster display.
  //   * Search by title, filter by content type / provider / status.
  //   * 20-item incremental pagination with infinite scroll.
  //   * Three-dot menu: Delete (Mavero-side only) + Update link.
  //
  // TASK 2 (2026-10-15) — PARENT/EPISODE HIERARCHY:
  //   * Series and anime-series render ONE parent card (never one card
  //     per episode). The card shows the episode rollup (seasons, linked
  //     episodes) and OPENS the accessible episode sheet (season chips +
  //     full TMDB episode list merged with linked ground truth).
  //   * Movies stay flat one-card-per-movie cards.
  //
  // 2026-10-16 final round:
  //   * LAYOUT — the page runs in the shell's FILL MODE: the toolbar
  //     (search + controls) is a static block and the CARDS REGION below
  //     it is the page's single scroll container. This replaces the
  //     position:sticky toolbar, which was inert on mobile (the shell's
  //     `.a2-main` keeps overflow-y:auto while the document scrolls, so
  //     the sticky scrollport never scrolled) — the toolbar scrolled
  //     away and the first card slid under the fixed admin header.
  //   * ZERO-LINK EXCLUSION — the server list() only returns titles
  //     with at least one ACTIVE (non-deleted) link. A parent whose
  //     final episode link is removed leaves the library immediately
  //     (after any delete/bulk-unlink refresh); demand-backed zero-link
  //     titles live ONLY in Missing Media.
  //
  // Uses the /api/admin/media/manual-link endpoint for create/update/delete.
  // Uses the /api/admin/media/bulk-link endpoint for per-episode bulk links.
  // Uses the /api/admin/media/bulk-unlink endpoint for SELECTED-episode bulk deletes.
  // Uses the /api/admin/media/search endpoint for TMDB search (via the wizard).
  // Uses the /api/admin/media/library endpoint for the list (top-level rows
  // only — the server rolls episode children into episode_summary).

  export type MediaRow = {
    id: string;
    title: string;
    contentType: string;
    tmdbId: string;
    providerAssetId: string;
    providerSourceId: string;
    providerName: string;
    status: string;
    maveroStatus: string;
    mediaAssetId: string;
    posterPath?: string | null;
    /** Task 2 — true for parent series/anime rows: the card opens the
     *  episode sheet instead of the flat-episode actions. */
    isParent: boolean;
    /** Task 2 — episode rollup for parent rows. */
    seasonCount?: number;
    episodeCount?: number;
    linkedEpisodeCount?: number;
    /** Task 1 — true when episodeCount is the COMPLETE TMDB total (the
     *  "1/28" denominator). False = metadata unavailable: the card shows
     *  "N ep linked" WITHOUT a denominator (a total is never invented). */
    metadataAvailable?: boolean;
    year?: number | null;
  };
</script>

<script lang="ts">
  import { Plus, MoreVertical, Trash2, Link2, Loader2, Film, Tv, Sparkles, AlertCircle, Search, LayoutGrid, List as ListIcon, SlidersHorizontal, X, Layers } from 'lucide-svelte';
  import { untrack } from 'svelte';
  import AdminAddFileWizard from './AdminAddFileWizard.svelte';
  import type { UpdateTarget, PreselectedMediaItem } from './AdminAddFileWizard.svelte';
  import AdminEpisodeSheet from './AdminEpisodeSheet.svelte';
  import type { EpisodeSheetParent } from './AdminEpisodeSheet.svelte';
  import { dialogOpened, dialogClosed, isTopDialog } from './dialog-stack.svelte';

  const DELETE_DIALOG_ID = 'admin-media-delete-confirm';
  const FILTER_DIALOG_ID = 'admin-media-filter-sheet';

  // --- Props ---
  let {
    providers = [] as Array<{ adapterId: string; name: string; sourceId: string }>,
    registerAddFile = undefined as ((fn: (() => void) | null) => void) | undefined,
    /** Task 2 fix (2026-10-15) — URL-derived deep-link filters from the
     *  library page server (Hosting Control provider navigation, Jobs/
     *  Activity/Attention mediaItem links, shared URLs). Applied ONCE at
     *  component init so the FIRST loadList() request already carries
     *  them (previously the swap from AdminHostingAssets to AdminMediaList
     *  dropped this contract — ?provider=vidara landed on an unfiltered
     *  list even though the page server still parsed it). */
    initialFilters = null as { q?: string; provider?: string; contentType?: string; status?: string; sort?: string } | null,
  }: {
    providers?: Array<{ adapterId: string; name: string; sourceId: string }>;
    registerAddFile?: ((fn: (() => void) | null) => void) | undefined;
    initialFilters?: { q?: string; provider?: string; contentType?: string; status?: string; sort?: string } | null;
  } = $props();

  // --- State ---
  let items = $state<MediaRow[]>([]);
  let loading = $state(true);
  let loadingMore = $state(false);
  let error = $state<string | null>(null);
  let hasMore = $state(false);
  let currentPage = $state(1);
  const PAGE_SIZE = 20;

  // --- Filters ---
  // Deep-audit Section 7: the four filter dropdowns NO LONGER stack as
  // separate toolbar rows — they live in a filter SHEET. The toolbar is
  // ONE compact row: search (flex) + view toggle + Filter button. The
  // sheet drafts locally and Apply commits (predictable close, applied
  // filters preserved, active-count badge on the button).
  let searchQuery = $state('');
  let filterType = $state<string>('all');
  let filterProvider = $state<string>('all');
  let filterStatus = $state<string>('all');
  let sortBy = $state<string>('recently_updated');
  let viewMode = $state<'grid' | 'list'>('list');

  // --- Filter sheet state ---
  let filterSheetOpen = $state(false);
  let draftType = $state<string>('all');
  let draftProvider = $state<string>('all');
  let draftStatus = $state<string>('all');
  let draftSort = $state<string>('recently_updated');

  function activeFilterCount(): number {
    return (filterType !== 'all' ? 1 : 0)
      + (filterProvider !== 'all' ? 1 : 0)
      + (filterStatus !== 'all' ? 1 : 0)
      + (sortBy !== 'recently_updated' ? 1 : 0);
  }

  function openFilterSheet() {
    draftType = filterType;
    draftProvider = filterProvider;
    draftStatus = filterStatus;
    draftSort = sortBy;
    filterSheetOpen = true;
  }

  function closeFilterSheet() {
    filterSheetOpen = false;
  }

  function applyFilters() {
    filterType = draftType;
    filterProvider = draftProvider;
    filterStatus = draftStatus;
    sortBy = draftSort;
    filterSheetOpen = false;
    void loadList(true);
  }

  function clearFilters() {
    draftType = 'all';
    draftProvider = 'all';
    draftStatus = 'all';
    draftSort = 'recently_updated';
    filterType = 'all';
    filterProvider = 'all';
    filterStatus = 'all';
    sortBy = 'recently_updated';
    filterSheetOpen = false;
    void loadList(true);
  }

  function onFilterKeydown(event: KeyboardEvent) {
    if (event.key !== 'Escape') return;
    // Task 3 — Escape closes the TOPMOST dialog only. The delete
    // confirmation and the filter sheet are owned here; the episode sheet
    // and the wizard handle theirs (registered in the shared stack).
    if (deleteTarget) {
      if (isTopDialog(DELETE_DIALOG_ID)) {
        event.stopPropagation();
        if (!deleting) deleteTarget = null;
      }
      return;
    }
    if (filterSheetOpen) {
      if (isTopDialog(FILTER_DIALOG_ID)) {
        event.stopPropagation();
        closeFilterSheet();
      }
    }
  }

  // Task 3 — register the two locally-owned dialogs in the shared stack
  // so the topmost-dialog routing is deterministic.
  $effect(() => {
    if (deleteTarget) {
      dialogOpened(DELETE_DIALOG_ID);
      return () => dialogClosed(DELETE_DIALOG_ID);
    }
  });

  $effect(() => {
    if (filterSheetOpen) {
      dialogOpened(FILTER_DIALOG_ID);
      return () => dialogClosed(FILTER_DIALOG_ID);
    }
  });

  // --- Wizard + delete state ---
  let wizardOpen = $state(false);
  let wizardUpdateTarget = $state<UpdateTarget | null>(null);
  let wizardPreselected = $state<PreselectedMediaItem | null>(null);
  let deleteTarget = $state<(MediaRow & { episodeLabel?: string }) | null>(null);
  let deleting = $state(false);

  // --- Task 2: episode sheet state ---
  let sheetOpen = $state(false);
  let sheetParent = $state<EpisodeSheetParent | null>(null);
  // Task 3 — bumped after a wizard save / delete that happened ABOVE the
  // episode sheet; the sheet reloads its linked rows without closing.
  let sheetRefreshKey = $state(0);

  function openEpisodeSheet(row: MediaRow) {
    if (!row.isParent) return;
    sheetParent = {
      id: row.id,
      title: row.title,
      contentType: row.contentType,
      tmdbId: row.tmdbId,
      year: row.year ?? null,
      posterPath: row.posterPath ?? null,
    };
    sheetOpen = true;
  }

  // Task 3 (2026-10-15) — PORTAL ACTION MENU.
  //
  // The old dropdowns were absolutely positioned INSIDE the card/row
  // subtree: in grid mode `.grid-card{overflow:hidden}` clipped the menu
  // on every side, and in list mode the `.media-list{overflow-y:auto}`
  // scroll container clipped it near the bottom of the scroll area. Both
  // defects are ancestor-overflow clipping — unfixable from inside the
  // subtree with any z-index.
  //
  // The menu is now a SINGLE floating element portaled to document.body
  // and positioned with `position:fixed` from the trigger's bounding
  // rect: below-right of the trigger by default, flipped above when the
  // viewport bottom is too close, and clamped to an 8px viewport margin
  // on every edge (bottom/right edges and narrow mobile widths included).
  // Scrolling repositions (and closes when the trigger leaves the
  // viewport), outside pointerdown + Escape close it, focus returns to
  // the trigger, and because the menu lives OUTSIDE the card subtree a
  // menu click can never bubble into the card/row handlers.
  let openMenuId = $state<string | null>(null);
  let openMenuRow = $derived<MediaRow | null>(openMenuId ? items.find((r) => r.id === openMenuId) ?? null : null);
  let menuTriggerEl: HTMLElement | null = null;
  let menuEl = $state<HTMLElement | null>(null);
  let menuPos = $state<{ top: number; left: number }>({ top: 0, left: 0 });
  const MENU_VIEWPORT_MARGIN = 8;
  const MENU_GAP = 6;
  const MENU_ESTIMATED_SIZE = { width: 176, height: 88 };

  function portal(node: HTMLElement): { destroy(): void } {
    document.body.appendChild(node);
    return { destroy() { node.remove(); } };
  }

  function clampMenuPosition(top: number, left: number, width: number, height: number): { top: number; left: number } {
    const maxLeft = Math.max(MENU_VIEWPORT_MARGIN, window.innerWidth - width - MENU_VIEWPORT_MARGIN);
    const maxTop = Math.max(MENU_VIEWPORT_MARGIN, window.innerHeight - height - MENU_VIEWPORT_MARGIN);
    return { top: Math.min(Math.max(top, MENU_VIEWPORT_MARGIN), maxTop), left: Math.min(Math.max(left, MENU_VIEWPORT_MARGIN), maxLeft) };
  }

  function positionMenu(): void {
    if (!menuTriggerEl || typeof window === 'undefined') return;
    const rect = menuTriggerEl.getBoundingClientRect();
    // The trigger scrolled out of the viewport while the menu was open —
    // an invisible anchor is a stale menu: close it (never float an
    // orphaned menu mid-viewport).
    if (rect.bottom < 0 || rect.top > window.innerHeight || rect.left > window.innerWidth || rect.right < 0) {
      closeMenu(false);
      return;
    }
    const size = menuEl
      ? { width: menuEl.offsetWidth, height: menuEl.offsetHeight }
      : MENU_ESTIMATED_SIZE;
    // Prefer below-right of the trigger (the historical anchor corner);
    // flip above when the bottom edge would clip. Both axes clamp.
    let top = rect.bottom + MENU_GAP;
    if (rect.bottom + MENU_GAP + size.height > window.innerHeight - MENU_VIEWPORT_MARGIN && rect.top - MENU_GAP - size.height >= MENU_VIEWPORT_MARGIN) {
      top = rect.top - MENU_GAP - size.height;
    }
    let left = rect.right - size.width;
    const clamped = clampMenuPosition(top, left, size.width, size.height);
    menuPos = clamped;
  }

  function openMenu(row: MediaRow, trigger: HTMLElement): void {
    openMenuId = row.id;
    menuTriggerEl = trigger;
    // Position SYNCHRONOUSLY from the estimate so the very first paint is
    // already anchored (a (0,0) first frame would flash the menu at the
    // viewport corner). The rAF correction below then refines with the
    // real rendered size.
    positionMenu();
    requestAnimationFrame(() => positionMenu());
  }

  function toggleMenu(row: MediaRow, event: Event): void {
    event.stopPropagation();
    const trigger = event.currentTarget as HTMLElement | null;
    if (openMenuId === row.id) { closeMenu(); return; }
    if (!trigger) return;
    openMenu(row, trigger);
  }

  function closeMenu(refocus = true): void {
    if (openMenuId === null) return;
    openMenuId = null;
    const trigger = menuTriggerEl;
    menuTriggerEl = null;
    if (refocus && trigger && typeof trigger.focus === 'function') trigger.focus();
  }

  function onMenuKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.stopPropagation();
      closeMenu();
      return;
    }
    // Arrow navigation between the two actions.
    if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && menuEl) {
      event.preventDefault();
      const focusables = Array.from(menuEl.querySelectorAll<HTMLElement>('button[role="menuitem"]'));
      if (focusables.length === 0) return;
      const index = focusables.indexOf(document.activeElement as HTMLElement);
      const next = event.key === 'ArrowDown' ? (index + 1 + focusables.length) % focusables.length : (index - 1 + focusables.length) % focusables.length;
      focusables[next].focus();
    }
  }

  // Global listeners live exactly as long as the menu is open.
  $effect(() => {
    if (openMenuId === null || typeof document === 'undefined') return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (menuEl?.contains(target)) return;          // clicks inside the menu are actions
      if (menuTriggerEl?.contains(target)) return;   // the trigger handles its own toggle
      closeMenu(false);
    };
    const onKeydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeMenu();
    };
    const onReposition = () => positionMenu();
    // Capture-phase scroll: scroll events do not bubble, and the list/grid
    // containers scroll independently of the window.
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeydown, true);
    window.addEventListener('scroll', onReposition, { capture: true, passive: true });
    window.addEventListener('resize', onReposition);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeydown, true);
      window.removeEventListener('scroll', onReposition, { capture: true });
      window.removeEventListener('resize', onReposition);
    };
  });

  // --- Debounce for search ---
  let searchDebounce: ReturnType<typeof setTimeout> | null = null;
  let searchToken = 0;

  // --- TMDB image helper ---
  const TMDB_IMAGE_BASE = 'https://image.tmdb.org/t/p/w342';
  function posterUrl(path?: string | null): string | null {
    if (!path) return null;
    if (path.startsWith('http')) return path;
    return `${TMDB_IMAGE_BASE}${path}`;
  }

  // --- Lifecycle — mount + deep-link filter application (Task 2 fix) ---
  //
  // The effect tracks ONLY `initialFilters` (referenced at the top): it
  // runs on mount AND whenever a navigation changes the URL params
  // (SvelteKit re-runs load → new initialFilters object identity → the
  // new deep-link state is applied and the list reloads — Hosting
  // Control's ?provider=<id> navigation now works end-to-end).
  //
  // The filter STATE reads/writes and loadList() run inside untrack()
  // so the effect does not accidentally depend on the filter state it
  // just wrote (which would loop). Closed-vocabulary mapping with
  // graceful fallbacks: anything invalid/absent keeps the defaults.
  $effect(() => {
    const init = initialFilters;
    untrack(() => {
      if (init) {
        if (typeof init.q === 'string' && init.q.trim()) {
          searchQuery = init.q.trim();
        } else {
          searchQuery = '';
        }
        filterType = (init.contentType === 'movie' || init.contentType === 'series' || init.contentType === 'anime') ? init.contentType : 'all';
        filterProvider = (init.provider === 'vidara' || init.provider === 'abyss') ? init.provider : 'all';
        filterStatus = (init.status === 'available' || init.status === 'missing' || init.status === 'ready') ? init.status : 'all';
        sortBy = (init.sort === 'recently_updated' || init.sort === 'recently_added' || init.sort === 'title') ? init.sort : 'recently_updated';
      }
      void loadList(true);
    });
  });

  $effect(() => {
    if (registerAddFile) {
      registerAddFile(() => { openAddWizard(); });
    }
  });

  // (The legacy close-on-window-click effect was removed with Task 3 —
  // the portaled menu owns its lifecycle via the capture-phase
  // pointerdown + Escape + scroll listeners declared below.)

  // --- Load list with filters + pagination ---
  async function loadList(reset: boolean = false) {
    if (reset) {
      currentPage = 1;
      items = [];
      loading = true;
      error = null;
      // Task 3: the list is about to change — an open menu would anchor to
      // an unmounted trigger (the derived row lookup would clear it, but
      // close it eagerly for deterministic focus handling).
      closeMenu(false);
    } else {
      loadingMore = true;
    }

    const token = ++searchToken;

    const params = new URLSearchParams({
      status: filterStatus,
      sort: sortBy,
      limit: String(PAGE_SIZE),
      page: String(currentPage),
    });
    if (searchQuery.trim()) params.set('q', searchQuery.trim());
    if (filterType !== 'all') params.set('type', filterType);
    // Provider filter uses source_id — we need to find it from the providers list.
    if (filterProvider !== 'all') {
      const prov = providers.find(p => p.adapterId === filterProvider);
      if (prov) params.set('provider', prov.sourceId);
    }

    try {
      const res = await fetch(`/api/admin/media/library?${params.toString()}`);
      const json = await res.json();
      if (token !== searchToken) return; // stale response

      if (json.ok) {
        // 2026-10-16 zero-link round — the server owns the "at least one
        // ACTIVE link" rule (top-level rows only; parents roll up their
        // episodes; zero-link rows — demand-backed included — are
        // excluded and belong to Missing Media). No client-side
        // mediaAssetId filtering.
        const newItems = (json.items ?? []).map(mapLibraryItem);
        if (reset) {
          items = newItems;
        } else {
          // Deduplicate by row id (parent cards + movie cards share the
          // media_items id space — one identity, one card).
          const existingIds = new Set(items.map(i => i.id));
          const filtered = newItems.filter((i: MediaRow) => !existingIds.has(i.id));
          items = [...items, ...filtered];
        }
        hasMore = json.has_more ?? false;
      } else {
        error = json.error?.message ?? 'Failed to load media library.';
        if (reset) items = [];
      }
    } catch (err) {
      if (token !== searchToken) return;
      error = err instanceof Error ? err.message : 'Failed to load media library.';
      if (reset) items = [];
    } finally {
      if (token === searchToken) {
        loading = false;
        loadingMore = false;
      }
    }
  }

  // --- Filter change handler ---
  function onFilterChange() {
    if (searchDebounce) clearTimeout(searchDebounce);
    searchDebounce = setTimeout(() => { void loadList(true); }, 300);
  }

  // Section element ref (Task 2 infinite-scroll proximity check).
  let sectionEl = $state<HTMLElement | null>(null);

  // --- Infinite scroll ---
  // 2026-10-16 layout round — the CARDS REGION is the page's only scroll
  // container (fill-mode shell). Scroll events do not bubble, so the
  // proximity check ALSO runs on a capture-phase window listener (the
  // same pattern the portaled menu uses) which sees every scroller; the
  // scroll handler on the cards container itself stays as the primary
  // path.
  function onScroll(event: Event) {
    const target = event.target as HTMLElement;
    if (!target) return;
    const nearBottom = target.scrollHeight - target.scrollTop - target.clientHeight < 200;
    if (nearBottom && !loadingMore && !loading && hasMore) {
      currentPage++;
      void loadList(false);
    }
  }

  function checkCardsNearViewportBottom(): void {
    if (loadingMore || loading || !hasMore) return;
    const cards = sectionEl?.querySelector<HTMLElement>('[data-media-cards]');
    if (!cards) return;
    const rect = cards.getBoundingClientRect();
    // Load more when the cards area's bottom is within 600px of the
    // viewport bottom (works for both scroll architectures).
    if (rect.bottom < window.innerHeight + 600) {
      currentPage++;
      void loadList(false);
    }
  }

  $effect(() => {
    if (typeof window === 'undefined') return;
    const onWindowScroll = () => { checkCardsNearViewportBottom(); };
    window.addEventListener('scroll', onWindowScroll, { capture: true, passive: true });
    return () => {
      window.removeEventListener('scroll', onWindowScroll, { capture: true } as AddEventListenerOptions);
    };
  });

  // --- Mapping ---
  function mapLibraryItem(item: any): MediaRow {
    // 2026-10-16 zero-link round — the server EXCLUDES zero-asset rows
    // (Media Library = titles with ≥1 active link; demand-backed
    // zero-link titles live in Missing Media only), so every movie row
    // carries at least one non-deleted asset. The asset fallback stays
    // defensive but no longer special-cases the 'pending' state.
    // Task 2 — PARENT rows (series/anime with episode_summary): one card,
    // identity = the series; the episode rollup drives the subtitle and
    // the card opens the episode sheet. Episode rows NEVER reach this
    // mapper (the server returns top-level rows only).
    // Task 1 — the rollup carries metadata_available: true = the TOTAL
    // is the complete TMDB episode count ("1/28"); false = local-only
    // (no denominator is rendered).
    const isParent = (item.content_type === 'series' || item.content_type === 'anime')
      && item.episode_summary != null;
    if (isParent) {
      const summary = item.episode_summary;
      return {
        id: item.id,
        title: item.title,
        contentType: item.content_type,
        tmdbId: item.tmdb_id,
        providerAssetId: '',
        providerSourceId: '',
        providerName: '',
        status: item.hosting_state ?? 'unknown',
        maveroStatus: item.hosting_state ?? 'unknown',
        mediaAssetId: '',
        posterPath: item.poster_path ?? null,
        isParent: true,
        seasonCount: summary.season_count ?? 0,
        episodeCount: summary.episode_count ?? 0,
        linkedEpisodeCount: summary.linked_episode_count ?? 0,
        metadataAvailable: summary.metadata_available === true,
        year: item.year ?? null,
      };
    }
    const asset = (item.assets ?? []).find((a: any) => a.status !== 'deleted') ?? item.assets?.[0];
    const providerName = asset ? providerNameForSource(asset.provider_source_id) : 'Unknown';
    return {
      id: item.id,
      title: item.title + (item.episode_title ? ` — ${item.episode_title}` : ''),
      contentType: item.content_type,
      tmdbId: item.tmdb_id,
      providerAssetId: asset?.provider_asset_id ?? '',
      providerSourceId: asset?.provider_source_id ?? '',
      providerName,
      status: asset?.status ?? 'unknown',
      maveroStatus: asset?.mavero_status ?? item.hosting_state ?? 'unknown',
      mediaAssetId: asset?.id ?? '',
      posterPath: item.poster_path ?? null,
      isParent: false,
      year: item.year ?? null,
    };
  }

  function providerNameForSource(sourceId: string): string {
    const p = providers.find((p) => p.sourceId === sourceId);
    return p?.name ?? p?.adapterId ?? 'Unknown';
  }

  // --- Delete ---
  async function confirmDelete() {
    if (!deleteTarget) return;
    deleting = true;
    try {
      const res = await fetch('/api/admin/media/manual-link', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mediaAssetId: deleteTarget.mediaAssetId }),
      });
      const json = await res.json();
      if (json.ok) {
        deleteTarget = null;
        await loadList(true);
        // Task 3 — the delete may have been confirmed ABOVE the open
        // episode sheet: refresh its linked rows without closing it.
        sheetRefreshKey++;
      } else {
        error = json.error?.message ?? 'Delete failed.';
      }
    } catch (err) {
      error = err instanceof Error ? err.message : 'Network error during delete.';
    } finally {
      deleting = false;
    }
  }

  // --- Wizard control ---
  function openAddWizard() {
    wizardUpdateTarget = null;
    wizardPreselected = null;
    wizardOpen = true;
  }

  // Task 2 — open the wizard PRESELECTED to one episode (the episode
  // sheet's "Add link" action) or to a movie (the pending-card action).
  // The wizard skips search entirely and lands on the edit form with
  // the season/episode chosen (episodic) or the plain movie form.
  function openPreselectedWizard(target: {
    tmdbId: string; contentType: string; title: string; year?: number | null;
    season?: number; episode?: number; episodeTitle?: string | null; posterPath?: string | null;
  }) {
    wizardUpdateTarget = null;
    wizardPreselected = {
      title: target.title,
      contentType: target.contentType,
      tmdbId: target.tmdbId,
      year: target.year ?? null,
      season: target.season ?? null,
      episode: target.episode ?? null,
      episodeTitle: target.episodeTitle ?? null,
      poster: target.posterPath ?? null,
    };
    wizardOpen = true;
  }

  function openUpdateWizard(row: MediaRow & { episodeLabel?: string }) {
    wizardUpdateTarget = {
      mediaAssetId: row.mediaAssetId,
      title: row.title,
      contentType: row.contentType,
      tmdbId: row.tmdbId,
      providerName: row.providerName,
      providerAssetId: row.providerAssetId,
    };
    wizardPreselected = null;
    wizardOpen = true;
  }

  // --- Helpers ---
  function contentTypeLabel(type: string): string {
    return type === 'movie' ? 'Movie' : type === 'series' ? 'TV Series' : type === 'anime' ? 'Anime' : type;
  }

  function providerLabel(row: MediaRow): string {
    return row.providerName === 'vidara' || row.providerName.toLowerCase().includes('vidara') ? 'Vidara'
      : row.providerName === 'abyss' || row.providerName.toLowerCase().includes('abyss') ? 'Abyss'
      : row.providerName;
  }

  function providerShort(row: MediaRow): string {
    const label = providerLabel(row);
    return label === 'Vidara' ? 'Vid' : label === 'Abyss' ? 'Ab' : label.slice(0, 3);
  }

  // Load view mode from localStorage.
  try {
    const saved = typeof localStorage !== 'undefined' ? localStorage.getItem('mav-library-view') : null;
    if (saved === 'grid' || saved === 'list') viewMode = saved;
  } catch { /* ignore */ }

  function toggleView(mode: 'grid' | 'list') {
    viewMode = mode;
    // Task 3: the trigger is unmounted by the view switch — close the
    // floating menu instead of leaving it anchored to a removed element.
    closeMenu(false);
    try { if (typeof localStorage !== 'undefined') localStorage.setItem('mav-library-view', mode); } catch { /* ignore */ }
  }
</script>

<svelte:window onkeydown={onFilterKeydown} />

<section class="media-library" aria-label="Media Library" bind:this={sectionEl} data-media-library>
  <!-- 2026-10-16 layout round — TWO toolbar rows, in this exact order:
         Row 1: search — full available row width.
         Row 2: Add File (left) + view toggle + filter (right).
       The toolbar is a STATIC block at the top of the page's flex column
       (fill-mode shell): the ONLY scroll container on the page is the
       cards region BELOW it, so the toolbar can never scroll away, the
       first card always begins fully below it, and no sticky offset is
       needed at all (the old position:sticky design was inert on mobile
       because the shell's main region kept overflow-y:auto while the
       document scrolled). -->
  <div class="toolbar" data-media-toolbar>
    <div class="search-row">
      <div class="search-input-wrap">
        <span class="search-icon"><Search size={14} aria-hidden="true" /></span>
        <input type="text" class="search-input" placeholder="Search by title or TMDB ID…" bind:value={searchQuery} oninput={onFilterChange} autocomplete="off" aria-label="Search media library" />
      </div>
    </div>
    <div class="controls-row">
      <button type="button" class="add-file-btn" onclick={openAddWizard} disabled={loading} aria-label="Add file — link a new title">
        <Plus size={14} />
        <span>Add file</span>
      </button>
      <div class="controls-right">
        <div class="view-toggle" role="group" aria-label="View mode">
          <button type="button" class:active={viewMode === 'list'} onclick={() => toggleView('list')} aria-label="List view" aria-pressed={viewMode === 'list'}><ListIcon size={15} /></button>
          <button type="button" class:active={viewMode === 'grid'} onclick={() => toggleView('grid')} aria-label="Grid view" aria-pressed={viewMode === 'grid'}><LayoutGrid size={15} /></button>
        </div>
        <button type="button" class="filter-btn" class:filters-active={activeFilterCount() > 0} onclick={openFilterSheet} aria-haspopup="dialog" aria-expanded={filterSheetOpen}>
          <SlidersHorizontal size={14} />
          <span>Filter</span>
          {#if activeFilterCount() > 0}<span class="filter-count" aria-label="{activeFilterCount()} active filters">{activeFilterCount()}</span>{/if}
        </button>
      </div>
    </div>
  </div>

  <!-- 2026-10-16 layout round — THE page scroll container. Every content
       state (loading/error/empty/list/grid/load-more/end-of-list) lives
       INSIDE it so the whole content region scrolls as one; the toolbar
       above never moves. The box's height is bounded by the fill-mode
       flex chain (viewport − fixed header − mobile bottom nav), so the
       LAST card always scrolls fully into view above the bottom nav. -->
  <div class="cards-scroll" data-media-cards-scroll onscroll={onScroll}>
    {#if loading}
      <div class="state-msg"><span class="spinner"><Loader2 size={20} aria-hidden="true" /></span> Loading media library…</div>
    {:else if error}
      <div class="state-msg state-error" role="alert"><AlertCircle size={20} /> {error}<button class="retry-btn" onclick={() => loadList(true)}>Retry</button></div>
    {:else if items.length === 0}
      <div class="state-msg state-empty"><Film size={32} /><p>No media linked yet. Click "Add file" to link your first video.</p></div>
    {:else if viewMode === 'grid'}
      <div class="media-grid" data-media-cards>
        {#each items as row (row.id)}
          {#if row.isParent}
            <!-- Task 2 — ONE parent card per series/anime: opens the episode
                 sheet; the menu offers the same entry plus Add file. -->
            <div class="grid-card" data-status={row.maveroStatus}>
              <div class="grid-poster">
                {#if posterUrl(row.posterPath)}
                  <img src={posterUrl(row.posterPath)} alt={row.title} loading="lazy" width="48" height="72" />
                {:else}
                  <div class="grid-poster-fallback">{#if row.contentType === 'anime'}<Sparkles size={24} />{:else}<Tv size={24} />{/if}</div>
                {/if}
                <button type="button" class="grid-menu-btn" onclick={(e) => toggleMenu(row, e)} aria-label="Actions" aria-haspopup="menu" aria-expanded={openMenuId === row.id}>
                  <MoreVertical size={14} />
                </button>
              </div>
              <div class="grid-info">
                <div class="grid-title">{row.title}</div>
                <div class="grid-meta">
                  <span class="badge-type">{contentTypeLabel(row.contentType)}</span>
                  <span class="badge-progress" data-metadata={row.metadataAvailable ? 'tmdb' : 'local'}>
                    {#if row.metadataAvailable}{row.linkedEpisodeCount}/{row.episodeCount} ep{:else}{row.linkedEpisodeCount} ep linked{/if}
                  </span>
                </div>
                <button type="button" class="grid-open-episodes" onclick={() => openEpisodeSheet(row)} aria-label="View episodes of {row.title} — {row.linkedEpisodeCount} of {row.episodeCount} episodes linked">
                  <Layers size={11} /> Episodes
                </button>
              </div>
            </div>
          {:else}
            <div class="grid-card" data-status={row.maveroStatus}>
              <div class="grid-poster">
                {#if posterUrl(row.posterPath)}
                  <img src={posterUrl(row.posterPath)} alt={row.title} loading="lazy" width="48" height="72" />
                {:else}
                  <div class="grid-poster-fallback">{#if row.contentType === 'movie'}<Film size={24} />{:else if row.contentType === 'anime'}<Sparkles size={24} />{:else}<Tv size={24} />{/if}</div>
                {/if}
                <button type="button" class="grid-menu-btn" onclick={(e) => toggleMenu(row, e)} aria-label="Actions" aria-haspopup="menu" aria-expanded={openMenuId === row.id}>
                  <MoreVertical size={14} />
                </button>
              </div>
              <div class="grid-info">
                <div class="grid-title">{row.title}</div>
                <div class="grid-meta">
                  <span class="badge-type">{contentTypeLabel(row.contentType)}</span>
                  {#if row.mediaAssetId}
                    <span class="badge-provider" data-provider={providerLabel(row).toLowerCase()}>{providerLabel(row)}</span>
                  {/if}
                </div>
              </div>
            </div>
          {/if}
        {/each}
      </div>
    {:else}
      <div class="media-list" data-media-cards>
        {#each items as row (row.id)}
          {#if row.isParent}
            <!-- Task 2 — ONE parent row per series/anime; the whole row is a
                 button that opens the accessible episode sheet (season chips
                 + per-episode links + bulk link). -->
            <div class="media-row media-row-parent" data-status={row.maveroStatus}>
              <div class="media-poster">
                {#if posterUrl(row.posterPath)}
                  <img src={posterUrl(row.posterPath)} alt="" loading="lazy" width="48" height="72" />
                {:else}
                  {#if row.contentType === 'anime'}<Sparkles size={18} />{:else}<Tv size={18} />{/if}
                {/if}
              </div>
              <button type="button" class="media-info media-open" data-episode-sheet-opener={row.id} onclick={() => openEpisodeSheet(row)} aria-label="Open episodes of {row.title} — {row.seasonCount} season{row.seasonCount === 1 ? '' : 's'}, {row.linkedEpisodeCount} of {row.episodeCount} episodes linked">
                <div class="media-title">{row.title}</div>
                <div class="media-meta">
                  <span class="badge-type">{contentTypeLabel(row.contentType)}</span>
                  <span class="badge-progress">{row.seasonCount} season{row.seasonCount === 1 ? '' : 's'}</span>
                  <span class="badge-progress" data-metadata={row.metadataAvailable ? 'tmdb' : 'local'}>
                    {#if row.metadataAvailable}{row.linkedEpisodeCount}/{row.episodeCount} episodes linked{:else}{row.linkedEpisodeCount} linked episode{row.linkedEpisodeCount === 1 ? '' : 's'}{/if}
                  </span>
                </div>
              </button>
              <div class="media-actions">
                <button type="button" class="menu-trigger" onclick={(e) => toggleMenu(row, e)} aria-label="Actions" aria-haspopup="menu" aria-expanded={openMenuId === row.id}><MoreVertical size={16} /></button>
              </div>
            </div>
          {:else}
            <div class="media-row" data-status={row.maveroStatus}>
              <div class="media-poster">
                {#if posterUrl(row.posterPath)}
                  <img src={posterUrl(row.posterPath)} alt="" loading="lazy" width="48" height="72" />
                {:else}
                  {#if row.contentType === 'movie'}<Film size={18} />{:else if row.contentType === 'anime'}<Sparkles size={18} />{:else}<Tv size={18} />{/if}
                {/if}
              </div>
              <div class="media-info">
                <div class="media-title">{row.title}</div>
                <div class="media-meta">
                  <span class="badge-type">{contentTypeLabel(row.contentType)}</span>
                  {#if row.mediaAssetId}
                    <span class="badge-provider" data-provider={providerLabel(row).toLowerCase()}>{providerLabel(row)}</span>
                  {/if}
                  <span class="tmdb-id">TMDB: {row.tmdbId}</span>
                </div>
              </div>
              <div class="media-actions">
                <button type="button" class="menu-trigger" onclick={(e) => toggleMenu(row, e)} aria-label="Actions" aria-haspopup="menu" aria-expanded={openMenuId === row.id}><MoreVertical size={16} /></button>
              </div>
            </div>
          {/if}
        {/each}
      </div>
    {/if}

    <!-- Loading more indicator -->
    {#if loadingMore}
      <div class="loading-more"><span class="spinner"><Loader2 size={16} aria-hidden="true" /></span> Loading more…</div>
    {/if}
    {#if !loading && !loadingMore && !hasMore && items.length > 0}
      <div class="end-of-list">End of list</div>
    {/if}
  </div>

  <!-- Task 3 — PORTAL action menu (grid + list share ONE instance).
       Portaled to document.body so NO ancestor overflow (the grid
       card's overflow:hidden, the list scroll container) can clip it;
       position:fixed + viewport clamping keep it fully visible near the
       bottom/right edges and on narrow mobile widths. -->
  {#if openMenuRow}
    <div
      bind:this={menuEl}
      use:portal
      class="menu-dropdown floating"
      role="menu"
      tabindex="-1"
      aria-label="Actions for {openMenuRow.title}"
      style="top:{menuPos.top}px;left:{menuPos.left}px"
      onkeydown={onMenuKeydown}
    >
      {#if openMenuRow.isParent}
        <button type="button" class="menu-item" role="menuitem" onclick={() => { const row = openMenuRow; closeMenu(false); if (row) openEpisodeSheet(row); }}><Layers size={14} /> View episodes</button>
        <button type="button" class="menu-item" role="menuitem" onclick={() => { const row = openMenuRow; closeMenu(false); if (row) openPreselectedWizard({ tmdbId: row.tmdbId, contentType: row.contentType, title: row.title, year: row.year }); }}><Link2 size={14} /> Add file</button>
      {:else}
        <!-- Movie row — the 2026-10-16 zero-link exclusion guarantees every
             movie card carries an active asset: Update link + Delete. -->
        <button type="button" class="menu-item" role="menuitem" onclick={() => { const row = openMenuRow; closeMenu(false); if (row) openUpdateWizard(row); }}><Link2 size={14} /> Update link</button>
        <button type="button" class="menu-item menu-item-danger" role="menuitem" onclick={() => { const row = openMenuRow; closeMenu(false); if (row) deleteTarget = row; }}><Trash2 size={14} /> Delete</button>
      {/if}
    </div>
  {/if}
</section>

<!-- Shared Add File / Update Link Wizard -->
<AdminAddFileWizard
  bind:open={wizardOpen}
  {providers}
  updateTarget={wizardUpdateTarget}
  preselectedMediaItem={wizardPreselected}
  onsaved={() => {
    void loadList(true);
    // Task 3 — the save may have happened ABOVE the open episode sheet
    // (Add/Update from inside the sheet): refresh its linked rows +
    // counts WITHOUT closing it.
    sheetRefreshKey++;
  }}
/>

<!-- Task 2 — the accessible episode sheet for a parent series/anime card.
     All per-episode actions delegate back here: Add link → the wizard
     (preselected to that episode), Update link → the wizard (update
     mode, season/episode preselected), Delete → the shared confirm
     dialog. Bulk link lives INSIDE the sheet (Task 3). -->
<AdminEpisodeSheet
  bind:open={sheetOpen}
  parent={sheetParent}
  {providers}
  refreshKey={sheetRefreshKey}
  onsaved={() => { void loadList(true); }}
  onaddlink={(target) => { openPreselectedWizard(target); }}
  onupdatelink={(target) => {
    wizardUpdateTarget = target;
    wizardPreselected = null;
    wizardOpen = true;
  }}
  ondeletelink={(target) => {
    deleteTarget = {
      id: target.mediaAssetId,
      title: target.title,
      episodeLabel: target.episodeLabel,
      contentType: sheetParent?.contentType ?? 'series',
      tmdbId: sheetParent?.tmdbId ?? '',
      providerAssetId: '',
      providerSourceId: '',
      providerName: '',
      status: '',
      maveroStatus: '',
      mediaAssetId: target.mediaAssetId,
      posterPath: sheetParent?.posterPath ?? null,
      isParent: false,
    };
  }}
/>

<!-- Filter sheet: ALL filters in ONE modal — never stacked toolbar rows.
     Draft values commit on Apply; Clear resets everything. Escape and
     the overlay close predictably (drafts discarded, applied filters
     preserved). -->
{#if filterSheetOpen}
  <div class="wizard-overlay" onclick={closeFilterSheet} role="presentation">
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <div class="filter-sheet" role="dialog" aria-modal="true" aria-labelledby="filter-title" tabindex="-1" onclick={(e) => e.stopPropagation()}>
      <div class="filter-head">
        <h3 id="filter-title"><SlidersHorizontal size={14} /> Filters</h3>
        <button type="button" class="wizard-close" onclick={closeFilterSheet} aria-label="Close filters"><X size={16} /></button>
      </div>
      <div class="filter-body">
        <div class="field-group">
          <label class="field-label" for="filter-type">Content type</label>
          <select id="filter-type" class="ref-input" bind:value={draftType}>
            <option value="all">All</option>
            <option value="movie">Movie</option>
            <option value="series">TV Series</option>
            <option value="anime">Anime</option>
          </select>
        </div>
        <div class="field-group">
          <label class="field-label" for="filter-provider">Provider</label>
          <select id="filter-provider" class="ref-input" bind:value={draftProvider}>
            <option value="all">All</option>
            <option value="vidara">Vidara</option>
            <option value="abyss">Abyss</option>
          </select>
        </div>
        <div class="field-group">
          <label class="field-label" for="filter-status">Status</label>
          <select id="filter-status" class="ref-input" bind:value={draftStatus}>
            <option value="all">All</option>
            <option value="available">Available</option>
            <option value="missing">Missing</option>
            <option value="ready">Ready</option>
          </select>
        </div>
        <div class="field-group">
          <label class="field-label" for="filter-sort">Sort</label>
          <select id="filter-sort" class="ref-input" bind:value={draftSort}>
            <option value="recently_updated">Recently Updated</option>
            <option value="recently_added">Recently Added</option>
            <option value="title">Title A-Z</option>
          </select>
        </div>
      </div>
      <div class="filter-actions">
        <button type="button" class="btn btn-cancel" onclick={clearFilters}>Clear</button>
        <button type="button" class="btn btn-apply" onclick={applyFilters}>Apply</button>
      </div>
    </div>
  </div>
{/if}

<!-- Delete Confirmation -->
{#if deleteTarget}
  <div class="wizard-overlay" onclick={() => { if (!deleting) deleteTarget = null; }} role="presentation">
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <div class="confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="delete-title" tabindex="-1" onclick={(e) => e.stopPropagation()}>
      <h3 id="delete-title"><Trash2 size={16} /> Delete media link?</h3>
      <p class="confirm-desc">This will remove <strong>{deleteTarget.episodeLabel ? `${deleteTarget.title} — ${deleteTarget.episodeLabel}` : deleteTarget.title}</strong> from the Media Library.</p>
      <p class="confirm-note"><strong>The hosted file{deleteTarget.providerName ? ` on ${providerLabel(deleteTarget)}` : ''} will NOT be deleted.</strong> It remains on the provider and can be re-linked later.</p>
      <div class="confirm-actions">
        <button type="button" class="btn btn-cancel" onclick={() => { deleteTarget = null; }} disabled={deleting}>Cancel</button>
        <button type="button" class="btn btn-danger" onclick={confirmDelete} disabled={deleting}>
          {#if deleting}<span class="spinner"><Loader2 size={12} aria-hidden="true" /></span> Deleting…{:else}<Trash2 size={12} /> Delete{/if}
        </button>
      </div>
    </div>
  </div>
{/if}

<style>
  /* 2026-10-16 layout round — the section fills the fill-mode page body
     (flex: 1 + min-height: 0) and is a flex column: toolbar (fixed
     height, never scrolls) + cards region (the ONLY scroller). */
  .media-library { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; gap: var(--a2-space-2); }

  /* TWO-row toolbar:
       row 1 = full-width search,
       row 2 = Add File (left) + view toggle + filter (right).
     STATIC positioning (no sticky): the cards region below is the page's
     single scroll container, so the toolbar physically cannot scroll
     away and the first card always begins completely below it — no
     sticky offset, no overlap, no ancestor-overflow failure modes. The
     relative positioning keeps the toolbar above the cards in paint
     order for its opaque background. */
  .toolbar {
    position: relative;
    z-index: 30;
    flex: 0 0 auto;
    display: flex;
    flex-direction: column;
    gap: var(--a2-space-2);
    padding: var(--a2-space-2) 0 var(--a2-space-2);
    background: var(--a2-bg);
  }
  .search-row { display: flex; }
  .search-input-wrap { display: flex; align-items: center; gap: 8px; padding: 0 12px; height: 38px; background: var(--a2-surface-3); border: 1px solid var(--a2-border); border-radius: var(--a2-radius-sm); flex: 1; min-width: 0; }
  .search-input-wrap:focus-within { border-color: var(--a2-cyan); }
  .search-input { flex: 1; min-width: 0; border: 0; outline: 0; background: transparent; color: var(--a2-text); font-size: var(--a2-text-sm); }
  .search-input::placeholder { color: var(--a2-text-dim); }
  .search-icon { color: var(--a2-text-dim); flex-shrink: 0; display: inline-flex; align-items: center; }
  .controls-row { display: flex; align-items: center; justify-content: space-between; gap: var(--a2-space-2); }
  .controls-right { display: flex; align-items: center; gap: var(--a2-space-2); flex-shrink: 0; }
  .add-file-btn { display: inline-flex; align-items: center; gap: 6px; height: 36px; padding: 0 14px; border: 1px solid var(--a2-cyan-border); border-radius: var(--a2-radius-sm); background: var(--a2-cyan-soft); color: var(--a2-cyan); font-size: var(--a2-text-sm); font-weight: 600; cursor: pointer; transition: background var(--a2-motion-micro) var(--a2-ease-out), border-color var(--a2-motion-micro) var(--a2-ease-out); }
  .add-file-btn:hover:not(:disabled) { background: var(--a2-surface-3); border-color: var(--a2-cyan); }
  .add-file-btn:disabled { opacity: 0.5; cursor: not-allowed; }
  .add-file-btn:focus-visible { outline: 2px solid var(--a2-cyan); outline-offset: 2px; }
  .view-toggle { display: inline-flex; gap: 2px; border: 1px solid var(--a2-border); border-radius: var(--a2-radius-sm); overflow: hidden; flex-shrink: 0; }
  .view-toggle button { padding: 7px 10px; border: 0; background: transparent; color: var(--a2-text-muted); cursor: pointer; display: grid; place-items: center; }
  .view-toggle button.active { background: rgba(0,200,200,0.12); color: var(--a2-cyan); }
  .filter-btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 36px; padding: 0 12px; flex-shrink: 0; min-width: 76px; border: 1px solid var(--a2-border); border-radius: var(--a2-radius-sm); background: var(--a2-surface-3); color: var(--a2-text); font-size: var(--a2-text-xs); font-weight: 600; cursor: pointer; }
  .filter-btn:hover { border-color: var(--a2-cyan); color: var(--a2-cyan); }
  .filter-btn.filters-active { border-color: var(--a2-cyan); color: var(--a2-cyan); background: rgba(0,200,200,0.08); }
  .filter-count { display: inline-grid; place-items: center; min-width: 16px; height: 16px; padding: 0 4px; border-radius: 8px; background: var(--a2-cyan); color: #001418; font-size: 0.6rem; font-weight: 800; }

  /* Filter sheet */
  .filter-sheet { position: relative; z-index: 91; width: min(400px, calc(100vw - 32px)); max-height: calc(100dvh - 64px); display: flex; flex-direction: column; background: var(--a2-surface-2, #1a1a1a); border: 1px solid var(--a2-border-strong, #333); border-radius: 12px; box-shadow: 0 20px 60px rgba(0,0,0,0.5); overflow: hidden; }
  .filter-head { display: flex; align-items: center; justify-content: space-between; padding: 14px 18px; border-bottom: 1px solid var(--a2-border, #222); }
  .filter-head h3 { display: flex; align-items: center; gap: 8px; margin: 0; font-size: 0.9rem; font-weight: 700; color: var(--a2-text-bright, #f0f0f0); }
  .wizard-close { display: grid; place-items: center; width: 32px; height: 32px; border: 0; border-radius: 8px; background: transparent; color: var(--a2-text-muted, #888); cursor: pointer; }
  .wizard-close:hover { background: var(--a2-surface-3, #222); color: var(--a2-text, #ddd); }
  .filter-body { padding: 14px 18px; display: flex; flex-direction: column; gap: 12px; overflow-y: auto; }
  .field-group { display: flex; flex-direction: column; gap: 6px; }
  .field-label { font-size: 0.68rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em; color: var(--a2-text-muted, #888); }
  .ref-input { height: 38px; padding: 0 12px; background: var(--a2-surface-3, #1a1a1a); border: 1px solid var(--a2-border, #222); border-radius: 8px; color: var(--a2-text, #ddd); font-size: 0.82rem; outline: 0; }
  .ref-input:focus { border-color: var(--a2-cyan, #0ff); }
  .filter-actions { display: flex; justify-content: flex-end; gap: 8px; padding: 12px 18px; border-top: 1px solid var(--a2-border, #222); }
  .btn { display: inline-flex; align-items: center; gap: 6px; padding: 8px 16px; border: 1px solid transparent; border-radius: 8px; font-size: 0.78rem; font-weight: 700; cursor: pointer; }
  .btn-cancel { background: var(--a2-surface-3, #1a1a1a); border-color: var(--a2-border, #222); color: var(--a2-text-muted, #888); }
  .btn-apply { background: rgba(0,200,200,0.12); border-color: rgba(0,200,200,0.3); color: var(--a2-cyan, #0ff); }
  .btn-apply:hover { background: rgba(0,200,200,0.2); }

  .state-msg { display: flex; flex-direction: column; align-items: center; gap: var(--a2-space-3); padding: var(--a2-space-8); color: var(--a2-text-muted); font-size: var(--a2-text-sm); }
  .state-error { color: var(--a2-red); }
  .state-empty p { margin: 0; text-align: center; max-width: 420px; }
  .retry-btn { padding: 6px 14px; border: 1px solid var(--a2-border-strong); border-radius: var(--a2-radius-sm); background: var(--a2-surface-3); color: var(--a2-text); font-size: var(--a2-text-xs); font-weight: 600; cursor: pointer; }
  .retry-btn:hover { border-color: var(--a2-cyan); color: var(--a2-cyan); }
  .loading-more { display: flex; align-items: center; justify-content: center; gap: 8px; padding: var(--a2-space-3); color: var(--a2-text-muted); font-size: var(--a2-text-xs); }
  .end-of-list { text-align: center; padding: var(--a2-space-2); color: var(--a2-text-dim); font-size: var(--a2-text-2xs); }

  /* 2026-10-16 layout round — THE page scroll container. All content
     states (loading/error/empty/list/grid/load-more/end-of-list) render
     inside it; the box is bounded by the fill-mode flex chain
     (viewport − fixed header − mobile bottom nav, all derived from the
     real --a2-*-safe tokens), so the last card and its actions always
     scroll fully into view above the bottom navigation. ONE scroller —
     the list/grid containers themselves have no overflow rules. */
  .cards-scroll {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding-bottom: var(--a2-space-3);
  }

  /* List view — plain stacked rows inside the cards scroller. */
  .media-list { display: flex; flex-direction: column; gap: 2px; }
  .media-row { display: flex; align-items: center; gap: var(--a2-space-3); padding: var(--a2-space-3); background: var(--a2-surface-2); border: 1px solid var(--a2-border); border-radius: var(--a2-radius-sm); transition: border-color 140ms ease; }
  .media-row:hover { border-color: var(--a2-border-strong); }
  .media-row[data-status="missing"] { opacity: 0.6; }
  .media-poster { display: grid; place-items: center; width: 40px; height: 60px; flex-shrink: 0; border-radius: var(--a2-radius-sm); background: var(--a2-surface-4); color: var(--a2-text-dim); overflow: hidden; }
  .media-poster img { width: 100%; height: 100%; object-fit: cover; }
  .media-info { flex: 1; min-width: 0; }
  .media-title { font-size: var(--a2-text-sm); font-weight: 600; color: var(--a2-text-bright); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .media-meta { display: flex; gap: var(--a2-space-2); align-items: center; margin-top: 3px; }
  .badge-type { padding: 1px 6px; border-radius: var(--a2-radius-xs); background: var(--a2-surface-4); font-size: var(--a2-text-2xs); font-weight: 700; text-transform: uppercase; color: var(--a2-cyan); letter-spacing: 0.04em; }
  .badge-provider { padding: 1px 6px; border-radius: var(--a2-radius-xs); font-size: var(--a2-text-2xs); font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; }
  .badge-provider[data-provider="vidara"] { background: rgba(99, 102, 241, 0.15); color: #818cf8; }
  .badge-provider[data-provider="abyss"] { background: rgba(245, 158, 11, 0.15); color: #fbbf24; }
  .badge-progress { padding: 1px 6px; border-radius: var(--a2-radius-xs); background: rgba(0,200,200,0.08); font-size: var(--a2-text-2xs); font-weight: 700; color: var(--a2-text-muted); letter-spacing: 0.04em; }
  .tmdb-id { font-family: var(--a2-font-mono); font-size: var(--a2-text-2xs); color: var(--a2-text-dim); }

  /* Task 2 — parent rows/cards: the open-episodes control. */
  .media-row-parent .media-open { text-align: left; border: 0; background: transparent; cursor: pointer; padding: 0; font: inherit; color: inherit; }
  .media-row-parent .media-open:hover .media-title { color: var(--a2-cyan); }
  .media-row-parent .media-open:focus-visible { outline: 2px solid var(--a2-cyan); outline-offset: 2px; border-radius: var(--a2-radius-xs); }
  .grid-open-episodes { display: inline-flex; align-items: center; gap: 5px; margin-top: 6px; height: 24px; padding: 0 8px; border: 1px solid rgba(0,200,200,0.3); border-radius: 6px; background: rgba(0,200,200,0.06); color: var(--a2-cyan); font-size: var(--a2-text-2xs); font-weight: 700; cursor: pointer; }
  .grid-open-episodes:hover { background: rgba(0,200,200,0.14); }
  .grid-open-episodes:focus-visible { outline: 2px solid var(--a2-cyan); outline-offset: 1px; }

  /* Grid view — same single-scroller contract as the list. */
  .media-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(130px, 1fr)); gap: var(--a2-space-3); }
  .grid-card { display: flex; flex-direction: column; background: var(--a2-surface-2); border: 1px solid var(--a2-border); border-radius: var(--a2-radius-sm); overflow: hidden; transition: border-color 140ms ease; }
  .grid-card:hover { border-color: var(--a2-border-strong); }
  .grid-card[data-status="missing"] { opacity: 0.6; }
  .grid-poster { position: relative; width: 100%; aspect-ratio: 2/3; background: var(--a2-surface-4); display: grid; place-items: center; }
  .grid-poster img { width: 100%; height: 100%; object-fit: cover; }
  .grid-poster-fallback { color: var(--a2-text-dim); }
  .grid-menu-btn { position: absolute; top: 4px; right: 4px; width: 44px; height: 44px; display: grid; place-items: center; padding: 0; border: 0; border-radius: var(--a2-radius-xs); background: rgba(0,0,0,0.6); color: var(--a2-text); cursor: pointer; opacity: 0; transition: opacity 140ms ease; }
  .grid-card:hover .grid-menu-btn, .grid-menu-btn:focus-visible, .grid-menu-btn[aria-expanded="true"] { opacity: 1; }
  .grid-menu-btn:focus-visible { outline: 2px solid var(--a2-accent, #9b87f5); outline-offset: 1px; }
  .grid-info { padding: 8px; }
  .grid-title { font-size: var(--a2-text-xs); font-weight: 600; color: var(--a2-text-bright); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .grid-meta { display: flex; gap: 4px; align-items: center; margin-top: 4px; flex-wrap: wrap; }

  /* Menu */
  /* Task 3: the dropdown is PORTALED to document.body (see the script
     block). The legacy absolute rules below are kept for the `.floating`
     surface reuse; the floating variant overrides the anchoring with
     position:fixed + inline top/left and lifts the z-index above the
     wizard/confirm overlays (90/91) so an open menu is never buried. */
  .media-actions { position: relative; flex-shrink: 0; }
  .menu-trigger { display: grid; place-items: center; width: 44px; height: 44px; border: 0; border-radius: var(--a2-radius-sm); background: transparent; color: var(--a2-text-muted); cursor: pointer; }
  .menu-trigger:hover { background: var(--a2-surface-3); color: var(--a2-text); }
  .menu-dropdown { position: absolute; right: 0; top: 100%; z-index: 10; min-width: 160px; background: var(--a2-surface-3); border: 1px solid var(--a2-border-strong); border-radius: var(--a2-radius-sm); box-shadow: 0 8px 24px rgba(0,0,0,0.3); overflow: hidden; }
  .menu-dropdown.floating { position: fixed; right: auto; top: 0; left: 0; z-index: 1000; min-width: 176px; padding: 4px 0; }
  .menu-item { display: flex; align-items: center; gap: 8px; width: 100%; padding: 10px 12px; border: 0; background: transparent; color: var(--a2-text); font-size: var(--a2-text-xs); font-weight: 600; cursor: pointer; text-align: left; }
  .menu-item:focus-visible { outline: 2px solid var(--a2-accent, #9b87f5); outline-offset: -2px; }
  .menu-item:hover { background: var(--a2-surface-4); }
  .menu-item-danger { color: var(--a2-red); }
  .menu-item-danger:hover { background: var(--a2-red-soft); }

  /* NOTE (2026-10-16): .badge-unlinked was retired with the zero-link
     exclusion — demand-backed zero-asset titles no longer render in the
     library (they live in Missing Media), so the "Requested" badge has
     no remaining source row. */

  /* Delete confirmation */
  /* Task 3 — the delete confirmation and filter sheet render ABOVE the
     episode sheet (z 92) so dialogs opened FROM the sheet are always
     visible immediately. Ladder: sheet 92 < bulk-delete 93 < these 94
     < portaled menu 1000. */
  .wizard-overlay { position: fixed; inset: 0; z-index: 94; background: rgba(0,0,0,0.6); backdrop-filter: blur(4px); display: flex; align-items: center; justify-content: center; }
  .confirm-dialog { position: relative; z-index: 91; width: min(420px, calc(100vw - 32px)); background: var(--a2-surface-2, #1a1a1a); border: 1px solid var(--a2-border-strong, #333); border-radius: 12px; box-shadow: 0 20px 60px rgba(0,0,0,0.5); overflow: hidden; padding: 20px; }
  .confirm-dialog h3 { display: flex; align-items: center; gap: 8px; margin: 0 0 8px; font-size: 0.9rem; color: var(--a2-text-bright, #f0f0f0); }
  .confirm-desc { margin: 0 0 8px; font-size: 0.8rem; color: var(--a2-text, #ddd); }
  .confirm-note { margin: 0 0 16px; font-size: 0.7rem; color: var(--a2-text-muted, #888); }
  .confirm-actions { display: flex; justify-content: flex-end; gap: 8px; }
  .btn { display: inline-flex; align-items: center; gap: 6px; padding: 8px 16px; border: 1px solid transparent; border-radius: 8px; font-size: 0.78rem; font-weight: 700; cursor: pointer; }
  .btn:disabled { opacity: 0.5; cursor: not-allowed; }
  .btn-cancel { background: var(--a2-surface-3, #1a1a1a); border-color: var(--a2-border, #222); color: var(--a2-text-muted, #888); }
  .btn-danger { background: rgba(220,60,60,0.12); border-color: rgba(220,60,60,0.3); color: #c44; }
  .btn-danger:hover { background: rgba(220,60,60,0.2); }
  .spinner { animation: spin 1s linear infinite; display: inline-flex; align-items: center; }

  @keyframes spin { from { transform: rotate(0); } to { transform: rotate(360deg); } }

  @media (max-width: 640px) {
    /* The toolbar rows adapt: search stays full-width; Add File and the
       right-aligned controls share the second row (Add File may shrink
       to icon+label, the filter button to its icon). */
    .toolbar { gap: 6px; padding: var(--a2-space-1) 0 var(--a2-space-2); }
    .controls-row { gap: 6px; }
    .add-file-btn { padding: 0 10px; }
    .filter-btn { min-width: 44px; padding: 0 10px; }
    .filter-btn span:not(.filter-count) { display: none; }
    .media-grid { grid-template-columns: repeat(auto-fill, minmax(100px, 1fr)); }
    .media-poster { width: 32px; height: 48px; }
    .media-title { font-size: var(--a2-text-xs); }
    .media-meta { flex-wrap: wrap; gap: 4px; }
  }
</style>
