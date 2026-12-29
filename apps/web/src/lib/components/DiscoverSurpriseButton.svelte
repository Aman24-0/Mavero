<script lang="ts">
  // ============================================================
  // MAVERO — Discover redesign P4: SURPRISE ME.
  //
  // The floating pill above the bottom nav (bottom-LEFT — the
  // ScrollToTop FAB owns the bottom-right). Tap → ONE random title:
  //
  //   1. a filter / mood / collection / vibe is active → the SAME
  //      filter, a RANDOM page within the known totalPages, a random
  //      item on it (two-step: page 1 reveals totalPages, then the
  //      random page);
  //   2. otherwise → the "Picked for you" pool (the same aggregate
  //      query the personal rail uses);
  //   3. otherwise → a popular page (type=all, popularity sort).
  //
  // NEVER a not-interested item: the device-local exclude list rides
  // the endpoint's exclude param AND the chosen rows are filtered
  // again client-side. A miss ("nothing found") is a small toast —
  // never an error page. The button is a normal <button> (keyboard /
  // desktop fine) and shows a brief spinner while resolving.
  //
  // FINAL POLISH E4 — the pick opens a COMPACT BOTTOM SHEET instead of
  // navigating: backdrop · poster thumbnail · title · release year ·
  // genres · short overview · big [▶ Play] (the watch page) · a corner
  // "Full details" (the detail page) · close (✕ + backdrop tap +
  // swipe-down on the handle). The page NEVER navigates automatically —
  // the user stays in control of the surprise. The not-interested guard
  // and the resolving spinner are unchanged.
  // ============================================================
  import { tick } from 'svelte';
  import { page } from '$app/state';
  import { Dices, LoaderCircle, Play, X } from 'lucide-svelte';
  import type { MediaItem } from '$data/content';
  import { detailHref as detailPath, watchHref as watchPath } from '$lib/shared/routes';
  import { appendReturnTo } from '$lib/shared/navigation';
  import { haptic } from '$lib/client/haptics';
  import { showToast } from '$lib/client/toast.svelte';
  import { canonicalDiscoverId, getNotInterestedIds } from '$lib/shared/discover-feedback.svelte';
  import { serializeDiscoverFilterApiQuery, type DiscoverFilterState } from '$lib/shared/discover-taxonomy';

  let {
    filter,
    filterActive = false,
    pickedForYouQuery = ''
  }: {
    /** The ACTIVE filter state (the SAME state the grid renders with). */
    filter: DiscoverFilterState;
    /** True when a filter / mood / collection / vibe is applied. */
    filterActive?: boolean;
    /** The "Picked for you" API query (page 1) — empty when the
     *  aggregate has no signals. */
    pickedForYouQuery?: string;
  } = $props();

  let resolving = $state(false);
  /** The drawn title — non-null opens the compact bottom sheet. */
  let picked = $state<MediaItem | null>(null);

  /** TMDB's own hard cap on discover pagination. */
  const MAX_PAGE = 500;

  type FilterPage = { items: MediaItem[]; totalPages: number };

  async function fetchPage(baseQuery: string, page: number): Promise<FilterPage | null> {
    try {
      // The base query MAY already carry page=1 (the serialiser always
      // appends it) — set() overwrites it instead of duplicating the
      // param (the server reads the FIRST occurrence).
      const params = new URLSearchParams(baseQuery);
      params.set('page', String(page));
      const exclude = getNotInterestedIds();
      if (exclude.length > 0) params.set('exclude', exclude.join(','));
      const response = await fetch(`/api/discover/filter?${params.toString()}`);
      if (!response.ok) return null;
      const payload = await response.json();
      if (!payload?.ok || !Array.isArray(payload.items)) return null;
      return { items: payload.items as MediaItem[], totalPages: typeof payload.totalPages === 'number' ? payload.totalPages : 0 };
    } catch {
      return null;
    }
  }

  /** Client-side belt (the exclude param is the braces): a CDN/batch
   *  copy can still carry a hidden row. */
  function randomVisible(items: MediaItem[]): MediaItem | null {
    const exclude = getNotInterestedIds();
    const visible = items.filter((item) => !exclude.includes(canonicalDiscoverId(item)));
    if (visible.length === 0) return null;
    return visible[Math.floor(Math.random() * visible.length)];
  }

  /** Two-step random pick: page 1 reveals totalPages → a random page
   *  → a random not-hidden item. One retry on another random page
   *  when the first draw lands entirely on hidden rows. */
  async function randomFromQuery(baseQuery: string): Promise<MediaItem | null> {
    const first = await fetchPage(baseQuery, 1);
    if (!first || first.items.length === 0 || first.totalPages <= 0) return null;
    const maxPage = Math.min(first.totalPages, MAX_PAGE);
    const target = 1 + Math.floor(Math.random() * maxPage);
    const sheet = target === 1 ? first : await fetchPage(baseQuery, target);
    const pick = sheet ? randomVisible(sheet.items) : null;
    if (pick) return pick;
    // One honest retry: a different random page (when one exists).
    if (maxPage > 1) {
      const retry = 1 + Math.floor(Math.random() * maxPage);
      const retryPage = retry === target ? first : await fetchPage(baseQuery, retry);
      const retryPick = retryPage ? randomVisible(retryPage.items) : null;
      if (retryPick) return retryPick;
    }
    // Last resort: whatever page 1 (already in hand) can offer.
    return randomVisible(first.items);
  }

  async function surprise() {
    if (resolving) return;
    haptic('light');
    resolving = true;
    try {
      // 1. An active filter / mood / collection / vibe → the SAME filter.
      let pick: MediaItem | null = null;
      if (filterActive) {
        pick = await randomFromQuery(serializeDiscoverFilterApiQuery(filter, 1));
        // A miss stays a miss (honest) — no silent pool switch while a
        // filter is active.
      } else {
        // 2. The "Picked for you" pool.
        if (pickedForYouQuery) {
          pick = await randomFromQuery(pickedForYouQuery);
        }
        // 3. Otherwise a popular page.
        if (!pick) {
          pick = await randomFromQuery('type=all&sort=popularity');
        }
      }
      if (!pick) {
        showToast('Nothing to surprise you with right now — try again in a moment.', 'info');
        return;
      }
      haptic('success');
      // E4: NO automatic navigation — the pick opens the compact sheet
      // and the user chooses [▶ Play] or [Full details].
      picked = pick;
    } finally {
      resolving = false;
    }
  }

  // ------------------------------------------------------------
  // Sheet lifecycle: focus in, body scroll lock, Escape to close.
  // Every programmatic focus uses preventScroll — a fixed overlay must
  // never scroll the page (the same contract as the card action sheet).
  // ------------------------------------------------------------
  let sheetEl = $state<HTMLDivElement>();
  let previouslyFocused: HTMLElement | null = null;

  const origin = $derived(`${page.url.pathname}${page.url.search}${page.url.hash}`);

  function closeSheet() {
    picked = null;
  }

  $effect(() => {
    if (picked) {
      previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      document.body.style.overflow = 'hidden';
      void tick().then(() => sheetEl?.focus({ preventScroll: true }));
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
    if (!picked) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      closeSheet();
    }
  }

  // ------------------------------------------------------------
  // Swipe-down dismiss (the handle zone — the same contract as the
  // filter sheet's grip).
  // ------------------------------------------------------------
  const SWIPE_CLOSE_THRESHOLD = 80;
  let dragging = $state(false);
  let dragY = $state(0);
  let dragStartY = 0;

  function onHandlePointerDown(event: PointerEvent) {
    if (!picked) return;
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
      closeSheet();
    }
    dragY = 0;
  }
</script>

<svelte:window onkeydown={handleKeydown} />

<button
  class="surprise-pill"
  type="button"
  onclick={surprise}
  disabled={resolving}
  aria-label="Surprise me — open a random title"
>
  {#if resolving}
    <LoaderCircle size={15} class="surprise-spin" aria-hidden="true" />
    <span>Picking…</span>
  {:else}
    <Dices size={15} aria-hidden="true" />
    <span>Surprise me</span>
  {/if}
</button>

{#if picked}
  <!-- E4 — the compact surprise sheet: the pick is PRESENTED, never
       auto-opened. Backdrop tap / ✕ / swipe-down / Escape all close. -->
  <div class="ss-layer" role="presentation">
    <button class="ss-backdrop" aria-label="Close surprise" onclick={closeSheet}></button>
    <div
      class="ss-sheet"
      bind:this={sheetEl}
      role="dialog"
      aria-modal="true"
      aria-label={`Surprise: ${picked.title}`}
      tabindex="-1"
      style={dragging ? `transform: translateY(${dragY}px); transition: none;` : ''}
    >
      <div
        class="ss-grip"
        onpointerdown={onHandlePointerDown}
        onpointermove={onHandlePointerMove}
        onpointerup={onHandlePointerUp}
        onpointercancel={onHandlePointerUp}
        aria-hidden="true"
      >
        <span class="ss-handle"></span>
      </div>
      <button class="ss-close" type="button" onclick={closeSheet} aria-label="Close">
        <X size={15} />
      </button>

      <div class="ss-body">
        {#if picked.poster}
          <img class="ss-poster" src={picked.posterSmall || picked.poster} alt="" loading="lazy" width="92" height="138" />
        {:else}
          <div class="ss-poster ss-poster-fallback" aria-hidden="true"><Dices size={22} /></div>
        {/if}
        <div class="ss-copy">
          <div class="ss-kicker">{picked.type === 'movie' ? 'Movie' : picked.type === 'series' ? 'Series' : 'Anime'}</div>
          <h2 class="ss-title">{picked.title}</h2>
          <div class="ss-meta">
            {#if picked.year > 0}<span>{picked.year}</span>{/if}
            {#if picked.rating > 0}<span>★ {picked.rating.toFixed(1)}</span>{/if}
          </div>
          {#if picked.genres?.length}
            <div class="ss-genres">{picked.genres.slice(0, 3).join(' · ')}</div>
          {/if}
        </div>
      </div>

      {#if picked.description?.trim()}
        <p class="ss-overview">{picked.description.trim()}</p>
      {/if}

      <div class="ss-actions">
        <a
          class="ss-play"
          href={appendReturnTo(watchPath(picked.id, picked.type, picked.isAnime, picked.animeFormat), origin)}
        >
          <Play size={15} fill="currentColor" strokeWidth={0} aria-hidden="true" />
          <span>Play</span>
        </a>
        <a
          class="ss-details"
          href={appendReturnTo(detailPath(picked.id, picked.type, picked.isAnime, picked.animeFormat), origin)}
        >Full details</a>
      </div>
    </div>
  </div>
{/if}

<style>
  /* Floating pill — bottom-LEFT so it never collides with the
     ScrollToTop FAB (bottom-right, same lane). LT-19-safe:
     edge-anchored (left + margin), never a centering transform. */
  .surprise-pill {
    position: fixed;
    left: clamp(14px, 4vw, 24px);
    /* Above the floating bottom nav on mobile; a comfortable corner on
       desktop (same lane the ScrollToTop FAB uses on the right). */
    bottom: calc(96px + env(safe-area-inset-bottom, 0px));
    z-index: 45;
    display: inline-flex; align-items: center; gap: 7px;
    padding: 11px 18px;
    border: 1px solid var(--color-primary-border);
    border-radius: 999px;
    background: var(--color-primary);
    color: #050708;
    font-size: .76rem; font-weight: 800; letter-spacing: .01em;
    box-shadow: 0 10px 26px rgba(0, 0, 0, .45), var(--glow-primary);
    cursor: pointer;
    animation: surprise-in 220ms var(--ease-out);
    transition: transform var(--motion-fast) var(--ease-out), filter var(--motion-fast) var(--ease-out);
  }
  .surprise-pill:hover { transform: translateY(-2px); filter: brightness(1.05); }
  .surprise-pill:active { transform: scale(.96); }
  .surprise-pill:disabled { cursor: wait; opacity: .85; }
  .surprise-pill:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 3px; }
  /* The spinner class lands on the lucide component's rendered <svg>
     (class passes through) — a :global selector so the scoped CSS
     applies to it (and svelte-check never flags it unused). */
  .surprise-pill :global(.surprise-spin) { animation: surprise-spin 900ms linear infinite; }

  /* E4 — the compact bottom sheet (the same sheet language as the card
     action sheet: fixed layer, blurred backdrop, raised surface). */
  .ss-layer { position: fixed; inset: 0; z-index: 90; }
  .ss-backdrop {
    position: absolute; inset: 0; border: 0; padding: 0;
    background: rgba(5, 7, 8, .6); backdrop-filter: blur(3px); cursor: default;
  }
  .ss-sheet {
    position: absolute; left: 0; right: 0; bottom: 0;
    margin: 0 auto;
    width: min(100%, 460px);
    padding: 6px 16px calc(16px + env(safe-area-inset-bottom, 0px));
    border: 1px solid var(--color-border-strong);
    border-radius: 18px 18px 0 0;
    background: var(--color-surface-raised);
    box-shadow: 0 -14px 40px rgba(0, 0, 0, .5);
    transform: translateY(0);
    transition: transform 220ms cubic-bezier(0.22, 1, 0.36, 1);
    outline: none;
  }
  .ss-grip {
    display: grid; place-items: center;
    padding: 6px 0 8px;
    cursor: grab;
    touch-action: none;
  }
  .ss-grip:active { cursor: grabbing; }
  .ss-handle {
    width: 40px; height: 4px;
    border-radius: 999px; background: var(--color-border-strong);
  }
  .ss-close {
    position: absolute; top: 10px; right: 12px;
    display: grid; place-items: center;
    width: 30px; height: 30px;
    border: 1px solid var(--color-border);
    border-radius: 10px;
    background: var(--color-surface-elevated);
    color: var(--color-text-muted);
    cursor: pointer;
  }
  .ss-close:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }
  .ss-body { display: flex; gap: 12px; align-items: flex-start; padding: 2px 2px 0; }
  .ss-poster {
    flex: 0 0 auto;
    width: 92px; height: 138px; object-fit: cover;
    border-radius: 10px;
    border: 1px solid var(--color-border);
    background: var(--color-surface-elevated);
  }
  .ss-poster-fallback { display: grid; place-items: center; color: var(--color-text-deep); }
  .ss-copy { min-width: 0; padding-right: 34px; }
  .ss-kicker {
    font-size: .56rem; font-weight: 800; letter-spacing: .12em;
    text-transform: uppercase; color: var(--color-text-deep);
  }
  .ss-title {
    margin: 3px 0 0;
    font-size: 1rem; font-weight: 800; letter-spacing: -.01em;
    color: var(--color-text);
  }
  .ss-meta {
    display: flex; flex-wrap: wrap; gap: 8px;
    margin-top: 5px;
    font-size: .7rem; font-weight: 600;
    color: var(--color-text-muted);
  }
  .ss-genres {
    margin-top: 4px;
    font-size: .64rem; font-weight: 600;
    color: var(--color-text-muted);
  }
  .ss-overview {
    margin: 10px 2px 0;
    font-size: .72rem; line-height: 1.5;
    color: var(--color-text-muted);
    display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; line-clamp: 3; overflow: hidden;
  }
  .ss-actions {
    display: flex; align-items: center; gap: 8px;
    margin-top: 14px;
  }
  .ss-play {
    flex: 1 1 auto;
    display: inline-flex; align-items: center; justify-content: center; gap: 7px;
    padding: 11px 18px;
    border-radius: 999px;
    background: var(--color-primary);
    color: #050708;
    font-size: .82rem; font-weight: 800; text-decoration: none;
    box-shadow: 0 4px 20px rgba(255, 255, 255, .22), var(--glow-primary);
    transition: transform var(--motion-fast) var(--ease-out), filter var(--motion-fast) var(--ease-out);
  }
  .ss-play:hover { transform: translateY(-1px); filter: brightness(1.06); }
  .ss-play:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 3px; }
  .ss-details {
    flex: none;
    display: inline-flex; align-items: center;
    padding: 11px 14px;
    border-radius: 999px;
    border: 1px solid var(--color-border-strong);
    background: var(--color-primary-soft);
    color: var(--color-text);
    font-size: .74rem; font-weight: 700; text-decoration: none;
  }
  .ss-details:hover { border-color: var(--color-primary-border); box-shadow: var(--glow-primary); }
  .ss-details:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }

  /* Desktop: no bottom nav — sit at the corner height. */
  @media (min-width: 641px) {
    .surprise-pill { bottom: calc(28px + env(safe-area-inset-bottom, 0px)); }
  }
  /* 2026-12-29 — DESKTOP SIDEBAR CLEARANCE. The pill is fixed, so it ignored
     the sidebar and slid under it (the collapsed rail AND the expanded panel).
     From 1025px up (the sidebar breakpoint) it starts AFTER the sidebar's
     live width — --sidebar-current is the same variable .app-main uses, so
     expanding/collapsing the sidebar moves the pill with the content. */
  @media (min-width: 1025px) {
    .surprise-pill { left: calc(var(--sidebar-current, 240px) + 24px); }
  }
  /* Small phones: never wider than the viewport. */
  @media (max-width: 420px) {
    .surprise-pill { padding: 10px 14px; font-size: .72rem; max-width: calc(100vw - 28px); }
  }

  @keyframes surprise-in {
    from { opacity: 0; transform: translateY(8px) scale(.94); }
    to { opacity: 1; transform: translateY(0) scale(1); }
  }
  @keyframes surprise-spin {
    to { transform: rotate(360deg); }
  }

  @media (prefers-reduced-motion: reduce) {
    .surprise-pill { animation: none; transition: none; }
    .surprise-pill :global(.surprise-spin) { animation: none; }
    .ss-sheet { transition: none; }
  }
</style>
