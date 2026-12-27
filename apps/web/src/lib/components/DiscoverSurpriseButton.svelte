<script lang="ts">
  // ============================================================
  // MAVERO — Discover redesign P4: SURPRISE ME.
  //
  // The amber floating pill above the bottom nav (bottom-LEFT — the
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
  // ============================================================
  import { goto } from '$app/navigation';
  import { Dices, LoaderCircle } from 'lucide-svelte';
  import type { MediaItem } from '$data/content';
  import { detailHref as detailPath } from '$lib/shared/routes';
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
    const page = target === 1 ? first : await fetchPage(baseQuery, target);
    const pick = page ? randomVisible(page.items) : null;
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
      await goto(detailPath(pick.id, pick.type, pick.isAnime, pick.animeFormat));
    } finally {
      resolving = false;
    }
  }
</script>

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

<style>
  /* Floating amber pill — the mockup's "Surprise me". Bottom-LEFT so it
     never collides with the ScrollToTop FAB (bottom-right, same lane).
     LT-19-safe: edge-anchored (left + margin), never a centering
     transform. */
  .surprise-pill {
    position: fixed;
    left: clamp(14px, 4vw, 24px);
    /* Above the floating bottom nav on mobile; a comfortable corner on
       desktop (same lane the ScrollToTop FAB uses on the right). */
    bottom: calc(96px + env(safe-area-inset-bottom, 0px));
    z-index: 45;
    display: inline-flex; align-items: center; gap: 7px;
    padding: 11px 18px;
    border: 1px solid rgba(5, 7, 8, .25);
    border-radius: 999px;
    background: var(--color-warning);
    color: #050708;
    font-size: .76rem; font-weight: 800; letter-spacing: .01em;
    box-shadow: 0 10px 26px rgba(0, 0, 0, .45), 0 0 0 1px rgba(255, 255, 255, .06);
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

  /* Desktop: no bottom nav — sit at the corner height. */
  @media (min-width: 641px) {
    .surprise-pill { bottom: calc(28px + env(safe-area-inset-bottom, 0px)); }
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
  }
</style>
