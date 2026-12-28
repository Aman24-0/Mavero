<script lang="ts">
  // ============================================================
  // Search upgrade — the FILTER SHEET (bottom sheet).
  //
  // The Upcoming sheet's pattern, Search's data: opens from the compact
  // row's [Filters (N)] button; closes with swipe-down (drag handle),
  // backdrop tap, ✕ or Escape (the same dismiss contract as the
  // Discover / Upcoming sheets). Groups, in order:
  //   Genre    — the shared TMDB taxonomy (DISCOVER_GENRES), narrowed to
  //              the active type; the chip sends the NUMERIC id the
  //              /api/content/search endpoint already filters on
  //   Provider — OTT / provider keys from the shared ottProviders list
  //              (netflix, prime-video, …) with their logos
  //   Sort     — Relevance (default, clears the param) · Newest first
  //              (release-desc) · Oldest first (release-asc)
  // Footer: [Reset]  [Apply filters]
  //
  // DRAFT STATE: cloned from the applied state when the sheet opens;
  // [Apply filters] hands the draft to the page, which re-runs page 1
  // with the existing abort/race guard and writes every value into the
  // URL next to q / type (shareable, back-safe).
  // ============================================================
  import { X } from 'lucide-svelte';
  import { haptic } from '$lib/client/haptics';
  import { DISCOVER_GENRES, type DiscoverGenreOption } from '$lib/shared/discover-taxonomy';
  import { ottProviders } from '$lib/shared/ott';

  export type SearchSheetState = { genre: string; ott: string; sort: string };

  const SEARCH_SORT_OPTIONS: readonly { value: string; label: string }[] = [
    { value: '', label: 'Relevance' },
    { value: 'release-desc', label: 'Newest first' },
    { value: 'release-asc', label: 'Oldest first' }
  ];

  let {
    open = false,
    /** The APPLIED state (URL state) — the draft is cloned from it. */
    applied,
    /** The active type the genre list narrows to ('All' | 'Movie' | 'TV Show'). */
    typeFilter = 'All',
    onApply = () => {},
    onClose = () => {}
  }: {
    open?: boolean;
    applied: SearchSheetState;
    typeFilter?: 'All' | 'Movie' | 'TV Show';
    onApply?: (state: SearchSheetState) => void;
    onClose?: () => void;
  } = $props();

  let draft = $state<SearchSheetState>({ genre: '', ott: '', sort: '' });
  let closeBtn: HTMLButtonElement | undefined = $state();
  let dragging = $state(false);
  let dragY = $state(0);
  let dragStartY = 0;
  let previouslyFocused: HTMLElement | null = null;

  // The genre list narrows to the ACTIVE type so a chip never filters the
  // half of the catalog that cannot carry it: a movie-only genre id (e.g.
  // Horror 27) would empty the TV half of an All/Movie query. TMDB's movie
  // and TV genre taxonomies only overlap on the shared ids (`kind: 'both'`).
  const genreOptions = $derived.by<readonly DiscoverGenreOption[]>(() => {
    if (typeFilter === 'Movie') return DISCOVER_GENRES.filter((genre) => genre.kind !== 'tv');
    if (typeFilter === 'TV Show') return DISCOVER_GENRES.filter((genre) => genre.kind !== 'movie');
    return DISCOVER_GENRES.filter((genre) => genre.kind === 'both');
  });

  // Open/close lifecycle: clone the applied state into the draft, lock
  // body scroll, move focus in (the Discover sheet modal contract).
  $effect(() => {
    if (open) {
      draft = { ...applied };
      previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      document.body.style.overflow = 'hidden';
      requestAnimationFrame(() => closeBtn?.focus({ preventScroll: true }));
    } else {
      if (previouslyFocused?.isConnected) previouslyFocused.focus({ preventScroll: true });
      previouslyFocused = null;
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  });

  function handleKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
  }

  function close() {
    onClose();
  }
  function apply() {
    haptic();
    onApply({ ...draft });
  }
  function reset() {
    haptic();
    draft = { genre: '', ott: '', sort: '' };
  }

  // ---------- draft mutators (tap again to clear — the sheet contract) ----------
  function setGenre(id: string) {
    haptic();
    draft.genre = draft.genre === id ? '' : id;
  }
  function setProvider(key: string) {
    haptic();
    draft.ott = draft.ott === key ? '' : key;
  }
  function setSort(value: string) {
    haptic();
    draft.sort = value;
  }

  // Swipe-down dismiss (drag handle zone) — the Discover sheet contract.
  const SWIPE_CLOSE_THRESHOLD = 90;

  function onHandlePointerDown(event: PointerEvent) {
    dragging = true;
    dragStartY = event.clientY;
    dragY = 0;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  }
  function onHandlePointerMove(event: PointerEvent) {
    if (!dragging) return;
    dragY = Math.max(0, event.clientY - dragStartY);
  }
  function onHandlePointerUp() {
    if (!dragging) return;
    dragging = false;
    if (dragY > SWIPE_CLOSE_THRESHOLD) {
      haptic();
      close();
    }
    dragY = 0;
  }
</script>

<svelte:window onkeydown={open ? handleKeydown : undefined} />

{#if open}
  <!-- Backdrop: click to dismiss. -->
  <div class="sfsheet-backdrop" onclick={close} aria-hidden="true"></div>
  <div
    class="sfsheet"
    role="dialog"
    aria-modal="true"
    aria-label="Search filters"
    tabindex="-1"
    style={dragging ? `transform: translateY(${dragY}px); transition: none;` : ''}
  >
    <div
      class="sfsheet-grip"
      onpointerdown={onHandlePointerDown}
      onpointermove={onHandlePointerMove}
      onpointerup={onHandlePointerUp}
      onpointercancel={onHandlePointerUp}
      aria-hidden="true"
    >
      <span class="sfsheet-handle"></span>
    </div>
    <div class="sfsheet-head">
      <h2>Filters</h2>
      <button class="sfsheet-close" type="button" bind:this={closeBtn} onclick={close} aria-label="Close filters">
        <X size={15} />
      </button>
    </div>

    <div class="sfsheet-body">
      <!-- Genre (the shared TMDB taxonomy, narrowed to the active type) -->
      <section class="sfsheet-group" aria-label="Genre">
        <div class="sfsheet-lab"><span>Genre</span><em>the shared TMDB list — tap again to clear</em></div>
        <div class="sfsheet-chips">
          {#each genreOptions as genre (genre.id)}
            <button
              class="sfsheet-chip"
              class:on={draft.genre === String(genre.id)}
              type="button"
              aria-pressed={draft.genre === String(genre.id)}
              onclick={() => setGenre(String(genre.id))}
            >{genre.name}</button>
          {/each}
        </div>
      </section>

      <!-- Provider (OTT) -->
      <section class="sfsheet-group" aria-label="Provider">
        <div class="sfsheet-lab"><span>Provider</span><em>where the title streams — tap again to clear</em></div>
        <div class="sfsheet-chips">
          {#each ottProviders as provider (provider.key)}
            <button
              class="sfsheet-chip sfsheet-provider"
              class:on={draft.ott === provider.key}
              type="button"
              aria-pressed={draft.ott === provider.key}
              onclick={() => setProvider(provider.key)}
            >
              <img src={provider.logoUrl} alt="" loading="lazy" width="16" height="16" />
              <span>{provider.label}</span>
            </button>
          {/each}
        </div>
      </section>

      <!-- Sort -->
      <section class="sfsheet-group" aria-label="Sort">
        <div class="sfsheet-lab"><span>Sort</span><em>release date order — Relevance is the default</em></div>
        <div class="sfsheet-chips">
          {#each SEARCH_SORT_OPTIONS as option (option.value)}
            <button
              class="sfsheet-chip"
              class:on={draft.sort === option.value}
              type="button"
              aria-pressed={draft.sort === option.value}
              onclick={() => setSort(option.value)}
            >{option.label}</button>
          {/each}
        </div>
      </section>
    </div>

    <div class="sfsheet-footer">
      <button class="sfsheet-reset" type="button" onclick={reset}>Reset</button>
      <button class="sfsheet-apply" type="button" onclick={apply}>Apply filters</button>
    </div>
  </div>
{/if}

<style>
  .sfsheet-backdrop {
    position: fixed; inset: 0; z-index: 90;
    background: rgba(3, 4, 5, 0.72);
    backdrop-filter: blur(2px);
  }
  .sfsheet {
    position: fixed; left: 0; right: 0; bottom: 0; z-index: 91;
    display: flex; flex-direction: column;
    max-height: 86vh;
    border-radius: 20px 20px 0 0;
    border: 1px solid var(--color-border-strong);
    border-bottom: 0;
    background: var(--color-surface-elevated);
    box-shadow: 0 -18px 50px rgba(0, 0, 0, 0.55);
    transform: translateY(0);
    transition: transform 220ms cubic-bezier(0.22, 1, 0.36, 1);
  }
  .sfsheet-grip {
    flex: none;
    display: grid; place-items: center;
    padding: 10px 0 2px;
    cursor: grab;
    touch-action: none;
  }
  .sfsheet-grip:active { cursor: grabbing; }
  .sfsheet-handle {
    width: 44px; height: 4px; border-radius: 999px;
    background: var(--color-border-strong);
  }
  .sfsheet-head {
    flex: none;
    display: flex; align-items: center; justify-content: space-between;
    padding: 4px 16px 10px;
  }
  .sfsheet-head h2 { margin: 0; font-size: 0.95rem; font-weight: 800; letter-spacing: -0.01em; }
  .sfsheet-close {
    display: grid; place-items: center;
    width: 32px; height: 32px; border-radius: 10px;
    border: 1px solid var(--color-border);
    background: var(--color-surface-raised);
    color: var(--color-text-muted);
    cursor: pointer;
  }
  .sfsheet-body {
    flex: 1 1 auto;
    overflow-y: auto;
    overscroll-behavior: contain;
    display: flex; flex-direction: column; gap: 16px;
    padding: 2px 16px 12px;
  }
  .sfsheet-group { display: flex; flex-direction: column; gap: 8px; }
  .sfsheet-lab {
    display: flex; justify-content: space-between; align-items: baseline; gap: 10px;
    font-size: 0.58rem; letter-spacing: 0.1em; text-transform: uppercase;
    color: var(--color-text-deep); font-weight: 700;
  }
  .sfsheet-lab em {
    font-style: normal; text-transform: none; letter-spacing: 0.02em;
    font-size: 0.6rem; font-weight: 500; color: var(--color-text-deep);
    text-align: right;
  }
  .sfsheet-chips { display: flex; flex-wrap: wrap; gap: 6px; }
  .sfsheet-chip {
    display: inline-flex; align-items: center; gap: 6px;
    font-size: 0.68rem; padding: 6px 10px;
    border-radius: 9px;
    border: 1px solid var(--color-border);
    background: rgba(255, 255, 255, 0.02);
    color: var(--color-text-muted);
    cursor: pointer;
  }
  .sfsheet-chip.on {
    /* The app's white accent (the same contract as the Discover / Upcoming sheets). */
    border-color: var(--color-primary);
    color: var(--color-text);
    background: var(--color-primary-soft);
    font-weight: 700;
  }
  .sfsheet-chip:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }
  .sfsheet-provider img { border-radius: 4px; object-fit: contain; border: 1px solid var(--color-border-strong); }
  .sfsheet-provider span { max-width: 130px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .sfsheet-footer {
    flex: none;
    display: flex; gap: 8px;
    padding: 10px 16px calc(10px + env(safe-area-inset-bottom, 0px));
    border-top: 1px solid var(--color-border);
    background: var(--color-surface-elevated);
  }
  .sfsheet-reset {
    flex: none;
    border-radius: 12px; padding: 12px 16px;
    border: 1px solid var(--color-border);
    background: transparent;
    color: var(--color-text-muted);
    font-weight: 700; font-size: 0.78rem;
    cursor: pointer;
  }
  .sfsheet-apply {
    flex: 1 1 auto;
    border: 0; border-radius: 12px; padding: 12px;
    /* The app's primary action (white, dark text). */
    background: var(--color-primary);
    color: #050708;
    font-weight: 800; font-size: 0.78rem;
    cursor: pointer;
  }
  .sfsheet-apply:hover { filter: brightness(1.05); }
  .sfsheet-reset:focus-visible, .sfsheet-apply:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }
  @media (max-width: 420px) {
    .sfsheet-lab em { max-width: 55%; }
  }
</style>
