<script lang="ts">
  // ============================================================
  // Upcoming upgrade — the FILTER SHEET (bottom sheet).
  //
  // Discover's pattern, Upcoming's data: opens from the compact row's
  // [Filters (N)] button; closes with swipe-down (drag handle),
  // backdrop tap, ✕ or Escape (the same dismiss contract as the
  // Discover filter sheet). Groups, in order:
  //   Dates       — quick chips (Today · Tomorrow · This week · Next 7
  //                 days · Next 30 days) + the From date input with
  //                 prev/next window arrows (±30 days)
  //   Type        — Movies · Shows · Anime (the server filter)
  //   Language    — the closed original-language list (server filter)
  //   Release kind— Any · Theatrical · OTT (releaseKinds)
  //   Provider    — India flatrate providers present in the loaded
  //                 data (top 12, with logos)
  //   Genre       — genres present in the loaded items
  //   Search      — "title contains" over the loaded items
  // Footer: [Reset]  [Apply filters]
  //
  // DRAFT STATE: cloned from the applied state when the sheet opens;
  // [Apply filters] hands the draft to the page, which routes it —
  // server filters (dates/type/language) through goto (pagination
  // reset), the rest through a local history.replaceState (the cursor
  // pagination keeps loading; the loaded items re-filter instantly).
  // Every value lives in the URL either way — shareable + back-safe.
  // ============================================================
  import { X } from 'lucide-svelte';
  import { haptic } from '$lib/client/haptics';
  import {
    defaultUpcomingSheetState,
    quickDateTarget,
    shiftUtcDate,
    UPCOMING_WHEN_OPTIONS,
    upcomingKindLabel,
    type UpcomingProviderOption,
    type UpcomingSheetState,
    type UpcomingWhenKey
  } from '$lib/shared/upcoming-view';

  let {
    open = false,
    /** The APPLIED state (URL state) — the draft is cloned from it. */
    applied,
    /** The closed original-language list (shared policy module). */
    languageOptions = [],
    /** Providers present in the loaded data (most common first). */
    providerOptions = [],
    /** Genres present in the loaded items (most common first). */
    genreOptions = [],
    /** Today's UTC date (baseline for quick dates + Reset). */
    todayDate,
    onApply = () => {},
    onClose = () => {}
  }: {
    open?: boolean;
    applied: UpcomingSheetState;
    languageOptions?: { code: string; label: string }[];
    providerOptions?: UpcomingProviderOption[];
    genreOptions?: string[];
    todayDate: string;
    onApply?: (state: UpcomingSheetState) => void;
    onClose?: () => void;
  } = $props();

  let draft = $state<UpcomingSheetState>(defaultUpcomingSheetState(todayDate));
  let closeBtn: HTMLButtonElement | undefined = $state();
  let dragging = $state(false);
  let dragY = $state(0);
  let dragStartY = 0;
  let previouslyFocused: HTMLElement | null = null;

  function cloneState(source: UpcomingSheetState): UpcomingSheetState {
    return { ...source };
  }

  // Open/close lifecycle: clone the applied state into the draft, lock
  // body scroll, move focus in (the Discover sheet modal contract).
  $effect(() => {
    if (open) {
      draft = cloneState(applied);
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
    onApply(cloneState(draft));
  }
  function reset() {
    haptic();
    draft = cloneState(defaultUpcomingSheetState(todayDate));
  }

  // ---------- draft mutators ----------
  function pickQuickDate(when: UpcomingWhenKey) {
    haptic();
    const target = quickDateTarget(when, todayDate);
    draft.when = target.when;
    draft.startDate = target.startDate;
  }

  function shiftWindow(days: number) {
    haptic();
    draft.startDate = shiftUtcDate(draft.startDate, days);
    // An explicit window move abandons the quick-date zoom (a Today
    // zoom over a window that starts next month would always be empty).
    draft.when = '';
  }

  function setStartDate(value: string) {
    if (!value) return;
    draft.startDate = value;
    // The explicit From date owns the window — clear the zoom.
    draft.when = '';
  }

  function setType(value: UpcomingSheetState['type']) {
    haptic();
    draft.type = value;
  }

  function setLanguage(value: string) {
    haptic();
    draft.language = value;
  }

  function setKind(value: UpcomingSheetState['kind']) {
    haptic();
    draft.kind = value;
  }

  function setProvider(value: string) {
    haptic();
    draft.provider = draft.provider === value ? '' : value;
  }

  function setGenre(value: string) {
    haptic();
    draft.genre = draft.genre === value ? '' : value;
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

  const kindOptions: UpcomingSheetState['kind'][] = ['', 'theatrical', 'digital'];
</script>

<svelte:window onkeydown={open ? handleKeydown : undefined} />

{#if open}
  <!-- Backdrop: click to dismiss. -->
  <div class="ufsheet-backdrop" onclick={close} aria-hidden="true"></div>
  <div
    class="ufsheet"
    role="dialog"
    aria-modal="true"
    aria-label="Upcoming filters"
    tabindex="-1"
    style={dragging ? `transform: translateY(${dragY}px); transition: none;` : ''}
  >
    <div
      class="ufsheet-grip"
      onpointerdown={onHandlePointerDown}
      onpointermove={onHandlePointerMove}
      onpointerup={onHandlePointerUp}
      onpointercancel={onHandlePointerUp}
      aria-hidden="true"
    >
      <span class="ufsheet-handle"></span>
    </div>
    <div class="ufsheet-head">
      <h2>Filters</h2>
      <button class="ufsheet-close" type="button" bind:this={closeBtn} onclick={close} aria-label="Close filters">
        <X size={15} />
      </button>
    </div>

    <div class="ufsheet-body">
      <!-- Dates: quick chips + From input with prev/next window arrows -->
      <section class="ufsheet-group" aria-label="Dates">
        <div class="ufsheet-lab"><span>Dates</span><em>quick windows move the 30-day view with them</em></div>
        <div class="ufsheet-chips">
          {#each UPCOMING_WHEN_OPTIONS as option (option.value)}
            <button
              class="ufsheet-chip"
              class:on={draft.when === (option.value === '30d' ? '' : option.value)}
              type="button"
              aria-pressed={draft.when === (option.value === '30d' ? '' : option.value)}
              onclick={() => pickQuickDate(option.value === '30d' ? '' : option.value)}
            >{option.label}</button>
          {/each}
        </div>
        <div class="ufsheet-from">
          <button class="ufsheet-arrow" type="button" aria-label="Previous 30-day window" onclick={() => shiftWindow(-30)}>
            ‹
          </button>
          <label class="ufsheet-field">
            <span>From</span>
            <input
              type="date"
              value={draft.startDate}
              max="2100-12-31"
              min="1900-01-01"
              onchange={(e) => {
                const value = (e.currentTarget as HTMLInputElement).value;
                if (value) setStartDate(value);
              }}
            />
          </label>
          <button class="ufsheet-arrow" type="button" aria-label="Next 30-day window" onclick={() => shiftWindow(30)}>
            ›
          </button>
        </div>
      </section>

      <!-- Type -->
      <section class="ufsheet-group" aria-label="Type">
        <div class="ufsheet-lab"><span>Type</span></div>
        <div class="ufsheet-chips">
          {#each [{ value: 'movie', label: 'Movies' }, { value: 'series', label: 'Shows' }, { value: 'anime', label: 'Anime' }] as option (option.value)}
            <button
              class="ufsheet-chip"
              class:on={draft.type === option.value}
              type="button"
              aria-pressed={draft.type === option.value}
              onclick={() => setType(option.value as UpcomingSheetState['type'])}
            >{option.label}</button>
          {/each}
        </div>
      </section>

      <!-- Language (original language — the closed server-side list) -->
      <section class="ufsheet-group" aria-label="Language">
        <div class="ufsheet-lab"><span>Language</span><em>original language, not dub audio</em></div>
        <div class="ufsheet-chips">
          {#each languageOptions as option (option.code)}
            <button
              class="ufsheet-chip"
              class:on={draft.language === option.code}
              type="button"
              aria-pressed={draft.language === option.code}
              onclick={() => setLanguage(option.code)}
            >{option.label}</button>
          {/each}
        </div>
      </section>

      <!-- Release kind -->
      <section class="ufsheet-group" aria-label="Release kind">
        <div class="ufsheet-lab"><span>Release kind</span><em>movies only — series and anime always stream</em></div>
        <div class="ufsheet-chips">
          {#each kindOptions as value (value)}
            <button
              class="ufsheet-chip"
              class:on={draft.kind === value}
              type="button"
              aria-pressed={draft.kind === value}
              onclick={() => setKind(value)}
            >{value === '' ? 'Any' : upcomingKindLabel(value)}</button>
          {/each}
        </div>
      </section>

      <!-- Provider (India) -->
      {#if providerOptions.length > 0}
        <section class="ufsheet-group" aria-label="Provider">
          <div class="ufsheet-lab"><span>Provider</span><em>India streaming apps in the loaded window</em></div>
          <div class="ufsheet-chips">
            {#each providerOptions as option (option.id)}
              <button
                class="ufsheet-chip ufsheet-provider"
                class:on={draft.provider === String(option.id)}
                type="button"
                aria-pressed={draft.provider === String(option.id)}
                onclick={() => setProvider(String(option.id))}
              >
                <img src={option.logo} alt="" loading="lazy" width="16" height="16" />
                <span>{option.name}</span>
              </button>
            {/each}
          </div>
        </section>
      {/if}

      <!-- Genre -->
      {#if genreOptions.length > 0}
        <section class="ufsheet-group" aria-label="Genre">
          <div class="ufsheet-lab"><span>Genre</span><em>genres in the loaded window — tap again to clear</em></div>
          <div class="ufsheet-chips">
            {#each genreOptions as genre (genre)}
              <button
                class="ufsheet-chip"
                class:on={draft.genre === genre}
                type="button"
                aria-pressed={draft.genre === genre}
                onclick={() => setGenre(genre)}
              >{genre}</button>
            {/each}
          </div>
        </section>
      {/if}

      <!-- Search: title contains -->
      <section class="ufsheet-group" aria-label="Search">
        <div class="ufsheet-lab"><span>Search</span><em>title contains</em></div>
        <label class="ufsheet-search">
          <span class="ufsheet-visually-hidden">Title contains</span>
          <input
            type="search"
            placeholder="e.g. season finale"
            maxlength="80"
            bind:value={draft.q}
          />
        </label>
      </section>
    </div>

    <div class="ufsheet-footer">
      <button class="ufsheet-reset" type="button" onclick={reset}>Reset</button>
      <button class="ufsheet-apply" type="button" onclick={apply}>Apply filters</button>
    </div>
  </div>
{/if}

<style>
  .ufsheet-backdrop {
    position: fixed; inset: 0; z-index: 90;
    background: rgba(3, 4, 5, 0.72);
    backdrop-filter: blur(2px);
  }
  .ufsheet {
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
  .ufsheet-grip {
    flex: none;
    display: grid; place-items: center;
    padding: 10px 0 2px;
    cursor: grab;
    touch-action: none;
  }
  .ufsheet-grip:active { cursor: grabbing; }
  .ufsheet-handle {
    width: 44px; height: 4px; border-radius: 999px;
    background: var(--color-border-strong);
  }
  .ufsheet-head {
    flex: none;
    display: flex; align-items: center; justify-content: space-between;
    padding: 4px 16px 10px;
  }
  .ufsheet-head h2 { margin: 0; font-size: 0.95rem; font-weight: 800; letter-spacing: -0.01em; }
  .ufsheet-close {
    display: grid; place-items: center;
    width: 32px; height: 32px; border-radius: 10px;
    border: 1px solid var(--color-border);
    background: var(--color-surface-raised);
    color: var(--color-text-muted);
    cursor: pointer;
  }
  .ufsheet-body {
    flex: 1 1 auto;
    overflow-y: auto;
    overscroll-behavior: contain;
    display: flex; flex-direction: column; gap: 16px;
    padding: 2px 16px 12px;
  }
  .ufsheet-group { display: flex; flex-direction: column; gap: 8px; }
  .ufsheet-lab {
    display: flex; justify-content: space-between; align-items: baseline; gap: 10px;
    font-size: 0.58rem; letter-spacing: 0.1em; text-transform: uppercase;
    color: var(--color-text-deep); font-weight: 700;
  }
  .ufsheet-lab em {
    font-style: normal; text-transform: none; letter-spacing: 0.02em;
    font-size: 0.6rem; font-weight: 500; color: var(--color-text-deep);
    text-align: right;
  }
  .ufsheet-chips { display: flex; flex-wrap: wrap; gap: 6px; }
  .ufsheet-chip {
    display: inline-flex; align-items: center; gap: 6px;
    font-size: 0.68rem; padding: 6px 10px;
    border-radius: 9px;
    border: 1px solid var(--color-border);
    background: rgba(255, 255, 255, 0.02);
    color: var(--color-text-muted);
    cursor: pointer;
  }
  .ufsheet-chip.on {
    /* The app's white accent (the same contract as the Discover sheet). */
    border-color: var(--color-primary);
    color: var(--color-text);
    background: var(--color-primary-soft);
    font-weight: 700;
  }
  .ufsheet-chip:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }
  .ufsheet-provider img { border-radius: 4px; object-fit: contain; border: 1px solid var(--color-border-strong); }
  .ufsheet-provider span { max-width: 130px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ufsheet-from { display: flex; align-items: flex-end; gap: 8px; }
  .ufsheet-arrow {
    display: grid; place-items: center;
    width: 34px; height: 34px;
    border-radius: 10px;
    border: 1px solid var(--color-border);
    background: var(--color-surface-raised);
    color: var(--color-text-muted);
    font-size: 1rem; line-height: 1;
    cursor: pointer;
    flex: 0 0 auto;
  }
  .ufsheet-arrow:hover { border-color: var(--color-primary-border); color: var(--color-text); }
  .ufsheet-arrow:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }
  .ufsheet-field { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
  .ufsheet-field span {
    font-size: 0.58rem; letter-spacing: 0.08em; text-transform: uppercase;
    color: var(--color-text-deep); font-weight: 700;
  }
  .ufsheet-field input {
    appearance: none;
    width: 100%;
    min-height: 34px;
    border: 1px solid var(--color-border);
    border-radius: 10px;
    padding: 0 10px;
    background: var(--color-surface-raised);
    color: var(--color-text);
    font: inherit;
    font-size: 0.74rem;
    font-weight: 600;
    cursor: pointer;
  }
  .ufsheet-field input::-webkit-calendar-picker-indicator { filter: invert(0.7); cursor: pointer; }
  .ufsheet-field input:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }
  .ufsheet-search { display: block; }
  .ufsheet-search input {
    width: 100%;
    min-height: 36px;
    border: 1px solid var(--color-border);
    border-radius: 10px;
    padding: 0 12px;
    background: var(--color-surface-raised);
    color: var(--color-text);
    font: inherit;
    font-size: 0.76rem;
  }
  .ufsheet-search input::placeholder { color: var(--color-text-deep); }
  .ufsheet-search input:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 1px; }
  .ufsheet-visually-hidden {
    position: absolute; width: 1px; height: 1px;
    margin: -1px; padding: 0; overflow: hidden;
    clip: rect(0 0 0 0); white-space: nowrap; border: 0;
  }
  .ufsheet-footer {
    flex: none;
    display: flex; gap: 8px;
    padding: 10px 16px calc(10px + env(safe-area-inset-bottom, 0px));
    border-top: 1px solid var(--color-border);
    background: var(--color-surface-elevated);
  }
  .ufsheet-reset {
    flex: none;
    border-radius: 12px; padding: 12px 16px;
    border: 1px solid var(--color-border);
    background: transparent;
    color: var(--color-text-muted);
    font-weight: 700; font-size: 0.78rem;
    cursor: pointer;
  }
  .ufsheet-apply {
    flex: 1 1 auto;
    border: 0; border-radius: 12px; padding: 12px;
    /* The app's primary action (white, dark text). */
    background: var(--color-primary);
    color: #050708;
    font-weight: 800; font-size: 0.78rem;
    cursor: pointer;
  }
  .ufsheet-apply:hover { filter: brightness(1.05); }
  @media (max-width: 420px) {
    .ufsheet-lab em { max-width: 55%; }
  }
</style>
