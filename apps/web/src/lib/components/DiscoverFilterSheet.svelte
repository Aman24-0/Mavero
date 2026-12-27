<script lang="ts">
  // ============================================================
  // Discover redesign P1 — the FILTER SHEET (bottom sheet).
  //
  // Opens from the filter bar's [Filters] button; closes with
  // swipe-down (drag handle), backdrop tap, ✕ or Escape (the same
  // dismiss contract as the AccountSheet). Groups, in order:
  //   Genre (3-state chips: off → include → exclude → off)
  //   Tags & tropes (same 3-state chips — TMDB keywords)
  //   Year (from/to)
  //   Rating (min rating + min votes)
  //   Runtime (≤90 / ≤120 / any — movies only)
  //   Language / industry
  //   Sort by (Popularity · Rating · Newest)
  // Footer: [Reset]  [Show N titles]
  //
  // DRAFT STATE: cloned from the applied filter when the sheet opens;
  // [Show N titles] applies the draft to the page URL (source of
  // truth) and closes. The N is a debounced count fetch against the
  // filter endpoint (page 1 — totalResults comes free with any TMDB
  // discover response); when the draft equals the applied filter the
  // count the grid already reported is reused (no extra request).
  //
  // Mobile-first: the chips wrap, the sheet scrolls, nothing
  // overflows at 360px. Include chips carry the app's white accent,
  // exclude chips red strikethrough (the mockup's 3-state contract).
  // ============================================================
  import { X } from 'lucide-svelte';
  import { haptic } from '$lib/client/haptics';
  import {
    DISCOVER_FILTER_DEFAULT,
    DISCOVER_FILTER_LANGUAGES,
    DISCOVER_FILTER_SORTS,
    DISCOVER_RUNTIME_CHOICES,
    DISCOVER_TAGS,
    discoverGenresForType,
    serializeDiscoverFilterApiQuery,
    serializeDiscoverFilterParams,
    type DiscoverFilterState
  } from '$lib/shared/discover-taxonomy';

  let {
    open = false,
    /** The APPLIED filter (URL state) — the draft is cloned from it.
     *  Named `applied` (never `state`): a local binding called `state`
     *  shadows the $state rune (svelte store_rune_conflict). */
    applied = DISCOVER_FILTER_DEFAULT,
    /** The count the results grid already reported for the applied
     *  filter (skips the count fetch when the draft is unchanged). */
    totalResultsHint = null,
    onApply = () => {},
    onClose = () => {}
  }: {
    open?: boolean;
    applied?: DiscoverFilterState;
    totalResultsHint?: number | null;
    onApply?: (state: DiscoverFilterState) => void;
    onClose?: () => void;
  } = $props();

  let draft = $state<DiscoverFilterState>(cloneState(DISCOVER_FILTER_DEFAULT));
  let closeBtn: HTMLButtonElement | undefined = $state();
  let dragging = $state(false);
  let dragY = $state(0);
  let dragStartY = 0;
  let countLoading = $state(false);
  let draftCount = $state<number | null>(null);
  let previouslyFocused: HTMLElement | null = null;

  function cloneState(source: DiscoverFilterState): DiscoverFilterState {
    return { ...source, genreIds: [...source.genreIds], excludeGenreIds: [...source.excludeGenreIds], keywordIds: [...source.keywordIds], excludeKeywordIds: [...source.excludeKeywordIds] };
  }

  // Open/close lifecycle: clone the applied state into the draft, lock
  // body scroll, move focus in (the AccountSheet modal contract).
  $effect(() => {
    if (open) {
      draft = cloneState(applied);
      draftCount = totalResultsHint;
      previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      document.body.style.overflow = 'hidden';
      requestAnimationFrame(() => closeBtn?.focus({ preventScroll: true }));
    } else {
      // preventScroll: restoring focus to the control that opened the
      // sheet must never scroll the page (same contract as the card
      // action sheet — the overlay is fixed, the page must not move).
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
    onApply(cloneState(draft));
  }
  function reset() {
    haptic();
    draft = cloneState(DISCOVER_FILTER_DEFAULT);
  }

  // ------------------------------------------------------------
  // 3-state chips — tap cycles off → include → exclude → off.
  // ------------------------------------------------------------
  type ChipPhase = 'off' | 'include' | 'exclude';

  function phaseOf(include: number[], exclude: number[], id: number): ChipPhase {
    if (include.includes(id)) return 'include';
    if (exclude.includes(id)) return 'exclude';
    return 'off';
  }

  function genrePhase(id: number): ChipPhase {
    return phaseOf(draft.genreIds, draft.excludeGenreIds, id);
  }
  function cycleGenre(id: number) {
    haptic();
    const phase = genrePhase(id);
    if (phase === 'off') {
      draft.genreIds = [...draft.genreIds, id];
    } else if (phase === 'include') {
      draft.genreIds = draft.genreIds.filter((entry) => entry !== id);
      draft.excludeGenreIds = [...draft.excludeGenreIds, id];
    } else {
      draft.excludeGenreIds = draft.excludeGenreIds.filter((entry) => entry !== id);
    }
  }

  function keywordPhase(id: number): ChipPhase {
    return phaseOf(draft.keywordIds, draft.excludeKeywordIds, id);
  }
  function cycleKeyword(id: number) {
    haptic();
    const phase = keywordPhase(id);
    if (phase === 'off') {
      draft.keywordIds = [...draft.keywordIds, id];
    } else if (phase === 'include') {
      draft.keywordIds = draft.keywordIds.filter((entry) => entry !== id);
      draft.excludeKeywordIds = [...draft.excludeKeywordIds, id];
    } else {
      draft.excludeKeywordIds = draft.excludeKeywordIds.filter((entry) => entry !== id);
    }
  }

  function setRuntime(value: number | null) {
    haptic();
    draft.runtimeMax = value;
  }
  function setLanguage(value: string | null) {
    haptic();
    draft.language = value;
  }
  function setSort(value: DiscoverFilterState['sort']) {
    haptic();
    draft.sort = value;
  }

  // ------------------------------------------------------------
  // Debounced count fetch for the [Show N titles] footer button.
  // ------------------------------------------------------------
  let countAbort: AbortController | undefined;

  // P2: a preset (mood/collection) state serializes to ONLY its preset
  // key, so the raw serialiser cannot track draft-field edits while a
  // mood is on. The count signature therefore compares the EXPLICIT
  // fields (preset stripped) — it reads every dimension (the reactivity
  // tracking), distinguishes a fresh preset draft from an edited one,
  // and an unedited preset draft still hits the totalResultsHint reuse.
  function explicitSignature(state: DiscoverFilterState): string {
    return serializeDiscoverFilterParams({ ...state, preset: null });
  }

  $effect(() => {
    if (!open) return;
    const serialized = explicitSignature(draft);
    const sameAsApplied = serialized === explicitSignature(applied);
    if (sameAsApplied && totalResultsHint !== null) {
      draftCount = totalResultsHint;
      return;
    }
    const timer = setTimeout(async () => {
      countAbort?.abort();
      const controller = new AbortController();
      countAbort = controller;
      countLoading = true;
      try {
        const response = await fetch(`/api/discover/filter?${serializeDiscoverFilterApiQuery(draft, 1)}`, { signal: controller.signal });
        const payload = await response.json();
        if (payload?.ok && typeof payload.totalResults === 'number') draftCount = payload.totalResults;
        else draftCount = null;
      } catch {
        /* aborted or failed — keep the last known count */
      } finally {
        if (!controller.signal.aborted) countLoading = false;
      }
    }, 600);
    return () => clearTimeout(timer);
  });

  function formatCount(count: number): string {
    return count.toLocaleString('en-US');
  }

  // ------------------------------------------------------------
  // Swipe-down dismiss (drag handle zone).
  // ------------------------------------------------------------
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

  const yearOptions = Array.from({ length: new Date().getFullYear() + 1 - 1970 }, (_, index) => new Date().getFullYear() + 1 - index);
  const ratingOptions = [9, 8, 7, 6, 5];
  const votesOptions = [5000, 1000, 500, 100];
</script>

<svelte:window onkeydown={open ? handleKeydown : undefined} />

{#if open}
  <!-- Backdrop: click to dismiss (the AccountSheet dismiss contract). -->
  <div class="dfsheet-backdrop" onclick={close} aria-hidden="true"></div>
  <div
    class="dfsheet"
    role="dialog"
    aria-modal="true"
    aria-label="Discover filters"
    tabindex="-1"
    style={dragging ? `transform: translateY(${dragY}px); transition: none;` : ''}
  >
    <div
      class="dfsheet-grip"
      onpointerdown={onHandlePointerDown}
      onpointermove={onHandlePointerMove}
      onpointerup={onHandlePointerUp}
      onpointercancel={onHandlePointerUp}
      aria-hidden="true"
    >
      <span class="dfsheet-handle"></span>
    </div>
    <div class="dfsheet-head">
      <h2>Filters</h2>
      <button class="dfsheet-close" type="button" bind:this={closeBtn} onclick={close} aria-label="Close filters">
        <X size={15} />
      </button>
    </div>

    <div class="dfsheet-body">
      <!-- Genre — 3-state chips -->
      <section class="dfsheet-group" aria-label="Genre">
        <div class="dfsheet-lab"><span>Genre</span><em>tap to include · again to exclude · again to clear</em></div>
        <div class="dfsheet-chips">
          {#each discoverGenresForType(draft.type) as genre (genre.id)}
            <button
              class="dfsheet-chip"
              class:on={genrePhase(genre.id) === 'include'}
              class:no={genrePhase(genre.id) === 'exclude'}
              type="button"
              aria-pressed={genrePhase(genre.id) === 'include'}
              onclick={() => cycleGenre(genre.id)}
            >{genre.name}</button>
          {/each}
        </div>
      </section>

      <!-- Tags & tropes — same 3-state chips -->
      <section class="dfsheet-group" aria-label="Tags and tropes">
        <div class="dfsheet-lab"><span>Tags &amp; tropes</span><em>powered by TMDB keywords</em></div>
        <div class="dfsheet-chips">
          {#each DISCOVER_TAGS as tag (tag.id)}
            <button
              class="dfsheet-chip"
              class:on={keywordPhase(tag.id) === 'include'}
              class:no={keywordPhase(tag.id) === 'exclude'}
              type="button"
              aria-pressed={keywordPhase(tag.id) === 'include'}
              onclick={() => cycleKeyword(tag.id)}
            >{tag.label}</button>
          {/each}
        </div>
      </section>

      <!-- Year -->
      <section class="dfsheet-group" aria-label="Year">
        <div class="dfsheet-lab"><span>Year</span></div>
        <div class="dfsheet-pair">
          <label class="dfsheet-field">
            <span>From</span>
            <select bind:value={draft.yearFrom} aria-label="From year">
              <option value={null}>Any</option>
              {#each yearOptions as year (year)}<option value={year}>{year}</option>{/each}
            </select>
          </label>
          <label class="dfsheet-field">
            <span>To</span>
            <select bind:value={draft.yearTo} aria-label="To year">
              <option value={null}>Any</option>
              {#each yearOptions as year (year)}<option value={year}>{year}</option>{/each}
            </select>
          </label>
        </div>
      </section>

      <!-- Rating -->
      <section class="dfsheet-group" aria-label="Rating">
        <div class="dfsheet-lab"><span>Rating</span></div>
        <div class="dfsheet-pair">
          <label class="dfsheet-field">
            <span>Min rating</span>
            <select bind:value={draft.minRating} aria-label="Minimum rating">
              <option value={null}>Any</option>
              {#each ratingOptions as rating (rating)}<option value={rating}>★ {rating}+</option>{/each}
            </select>
          </label>
          <label class="dfsheet-field">
            <span>Min votes</span>
            <select bind:value={draft.minVotes} aria-label="Minimum votes">
              <option value={null}>Any</option>
              {#each votesOptions as votes (votes)}<option value={votes}>{votes}+</option>{/each}
            </select>
          </label>
        </div>
      </section>

      <!-- Runtime — movies only -->
      {#if draft.type === 'all' || draft.type === 'movie'}
        <section class="dfsheet-group" aria-label="Runtime">
          <div class="dfsheet-lab"><span>Runtime</span><em>{draft.type === 'all' ? 'movies only' : 'under 2 hours'}</em></div>
          <div class="dfsheet-chips">
            {#each DISCOVER_RUNTIME_CHOICES as minutes (minutes)}
              <button
                class="dfsheet-chip"
                class:on={draft.runtimeMax === minutes}
                type="button"
                aria-pressed={draft.runtimeMax === minutes}
                onclick={() => setRuntime(minutes)}
              >≤ {minutes} min</button>
            {/each}
            <button
              class="dfsheet-chip"
              class:on={draft.runtimeMax === null}
              type="button"
              aria-pressed={draft.runtimeMax === null}
              onclick={() => setRuntime(null)}
            >Any</button>
          </div>
        </section>
      {/if}

      <!-- Language / industry -->
      <section class="dfsheet-group" aria-label="Language">
        <div class="dfsheet-lab"><span>Language / industry</span><em>{draft.type === 'anime' ? 'anime is Japanese by definition — a non-Japanese language returns no anime' : ''}</em></div>
        <div class="dfsheet-chips">
          <button
            class="dfsheet-chip"
            class:on={draft.language === null}
            type="button"
            aria-pressed={draft.language === null}
            onclick={() => setLanguage(null)}
          >Any</button>
          {#each DISCOVER_FILTER_LANGUAGES as option (option.code)}
            <button
              class="dfsheet-chip"
              class:on={draft.language === option.code}
              type="button"
              aria-pressed={draft.language === option.code}
              onclick={() => setLanguage(option.code)}
            >{option.label}</button>
          {/each}
        </div>
      </section>

      <!-- Sort by -->
      <section class="dfsheet-group" aria-label="Sort by">
        <div class="dfsheet-lab"><span>Sort by</span></div>
        <div class="dfsheet-chips">
          {#each DISCOVER_FILTER_SORTS as option (option.value)}
            <button
              class="dfsheet-chip"
              class:on={draft.sort === option.value}
              type="button"
              aria-pressed={draft.sort === option.value}
              onclick={() => setSort(option.value)}
            >{option.label}</button>
          {/each}
        </div>
      </section>
    </div>

    <div class="dfsheet-footer">
      <button class="dfsheet-reset" type="button" onclick={reset}>Reset</button>
      <button class="dfsheet-apply" type="button" onclick={apply}>
        {#if countLoading && draftCount === null}
          Show titles…
        {:else if draftCount !== null}
          Show {formatCount(draftCount)} titles
        {:else}
          Show titles
        {/if}
      </button>
    </div>
  </div>
{/if}

<style>
  .dfsheet-backdrop {
    position: fixed; inset: 0; z-index: 90;
    background: rgba(3, 4, 5, 0.72);
    backdrop-filter: blur(2px);
  }
  .dfsheet {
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
  .dfsheet-grip {
    flex: none;
    display: grid; place-items: center;
    padding: 10px 0 2px;
    cursor: grab;
    touch-action: none;
  }
  .dfsheet-grip:active { cursor: grabbing; }
  .dfsheet-handle {
    width: 44px; height: 4px; border-radius: 999px;
    background: var(--color-border-strong);
  }
  .dfsheet-head {
    flex: none;
    display: flex; align-items: center; justify-content: space-between;
    padding: 4px 16px 10px;
  }
  .dfsheet-head h2 { margin: 0; font-size: 0.95rem; font-weight: 800; letter-spacing: -0.01em; }
  .dfsheet-close {
    display: grid; place-items: center;
    width: 32px; height: 32px; border-radius: 10px;
    border: 1px solid var(--color-border);
    background: var(--color-surface-raised);
    color: var(--color-text-muted);
    cursor: pointer;
  }
  .dfsheet-body {
    flex: 1 1 auto;
    overflow-y: auto;
    overscroll-behavior: contain;
    display: flex; flex-direction: column; gap: 16px;
    padding: 2px 16px 12px;
  }
  .dfsheet-group { display: flex; flex-direction: column; gap: 8px; }
  .dfsheet-lab {
    display: flex; justify-content: space-between; align-items: baseline; gap: 10px;
    font-size: 0.58rem; letter-spacing: 0.1em; text-transform: uppercase;
    color: var(--color-text-deep); font-weight: 700;
  }
  .dfsheet-lab em {
    font-style: normal; text-transform: none; letter-spacing: 0.02em;
    font-size: 0.6rem; font-weight: 500; color: var(--color-text-deep);
    text-align: right;
  }
  .dfsheet-chips { display: flex; flex-wrap: wrap; gap: 6px; }
  .dfsheet-chip {
    font-size: 0.68rem; padding: 6px 10px;
    border-radius: 9px;
    border: 1px solid var(--color-border);
    background: rgba(255, 255, 255, 0.02);
    color: var(--color-text-muted);
    cursor: pointer;
  }
  .dfsheet-chip.on {
    /* FINAL POLISH B — include state: the app's white accent (danger
       stays ONLY on the exclude state below). */
    border-color: var(--color-primary);
    color: var(--color-text);
    background: var(--color-primary-soft);
    font-weight: 700;
  }
  .dfsheet-chip.no {
    border-color: var(--color-danger);
    color: var(--color-danger);
    background: rgba(255, 77, 109, 0.12);
    text-decoration: line-through;
  }
  .dfsheet-pair { display: flex; gap: 8px; }
  .dfsheet-field {
    flex: 1 1 0; min-width: 0;
    display: flex; flex-direction: column; gap: 4px;
  }
  .dfsheet-field span {
    font-size: 0.58rem; letter-spacing: 0.08em; text-transform: uppercase;
    color: var(--color-text-deep); font-weight: 700;
  }
  .dfsheet-field select {
    appearance: none;
    width: 100%;
    border: 1px solid var(--color-border);
    border-radius: 10px;
    padding: 8px 10px;
    background: var(--color-surface-raised);
    color: var(--color-text);
    font-size: 0.74rem;
  }
  .dfsheet-footer {
    flex: none;
    display: flex; gap: 8px;
    padding: 10px 16px calc(10px + env(safe-area-inset-bottom, 0px));
    border-top: 1px solid var(--color-border);
    background: var(--color-surface-elevated);
  }
  .dfsheet-reset {
    flex: none;
    border-radius: 12px; padding: 12px 16px;
    border: 1px solid var(--color-border);
    background: transparent;
    color: var(--color-text-muted);
    font-weight: 700; font-size: 0.78rem;
    cursor: pointer;
  }
  .dfsheet-apply {
    flex: 1 1 auto;
    border: 0; border-radius: 12px; padding: 12px;
    /* FINAL POLISH B — the app's primary action (white, dark text). */
    background: var(--color-primary);
    color: #050708;
    font-weight: 800; font-size: 0.78rem;
    cursor: pointer;
  }
  .dfsheet-apply:hover { filter: brightness(1.05); }
  @media (max-width: 420px) {
    .dfsheet-lab em { max-width: 55%; }
  }
</style>
