<script lang="ts">
  /**
   * AdSlot — the single ad-rendering component. Usage:
   *   <AdSlot placement="discover.between" />
   *
   * Design (Phase 1 — ads scaffold, NO payment):
   *   a) Svelte does NOT execute <script> from {@html}. The ad script is
   *      created imperatively: for banners, set window.atOptions then
   *      document.createElement('script') + append; for native, also append
   *      <div id={containerId}>. Everything is removed on destroy.
   *   b) LAZY: loads only within ~300px of the viewport (IntersectionObserver).
   *   c) NO LAYOUT SHIFT: reserves the exact height (banner 90/250, native
   *      250) with a skeleton until the ad fills.
   *   d) NATIVE LOOK: the ad sits inside the app's own card — same radius,
   *      same surface colour, a small mono "SPONSORED" label. Never a bare
   *      network box.
   *   e) HARD BLOCKS — renders NOTHING when: the route is /watch/** or
   *      /admin/**, the user has an active ad-free subscription, the slot is
   *      disabled/missing, or the session cap is hit.
   *   f) CAPS: max 3 display impressions per session (sessionStorage).
   *   g) On script error/timeout: collapse the slot — no empty box, no
   *      console spam.
   */
  import { onMount, onDestroy } from 'svelte';
  import { getContext } from 'svelte';
  import { page } from '$app/state';
  import { getAdSlotsMap, type CachedAdSlot } from '$lib/client/ads/ad-slots-cache';

  let {
    placement,
    /** Optional override; defaults to the server-derived context value. */
    hasActiveAdFree = false,
    /** Reserved height for native slots when no banner dims exist (px). */
    nativeHeight = 250,
  }: {
    placement: string;
    hasActiveAdFree?: boolean;
    nativeHeight?: number;
  } = $props();

  // The ad-free toggle state comes from the SERVER (SSR layout data → root
  // +layout.svelte setContext), never localStorage. AdSlot reads it here so
  // every placement site stays prop-free. An explicit prop override wins
  // (the admin Preview passes false to always render).
  const adFreeFromContext = getContext<() => boolean>('mavero:hasActiveAdFree');
  const effectiveAdFree = $derived(hasActiveAdFree || (adFreeFromContext?.() ?? false));

  // --- HARD BLOCKS (e) — render nothing when any gate fails ---
  const isBlockedRoute = $derived(
    page.url.pathname.startsWith('/watch') || page.url.pathname.startsWith('/admin')
  );

  // Session cap (f): max 3 display impressions per session.
  const SESSION_CAP = 3;
  const CAP_KEY = 'mavero:ad-impressions';
  function sessionImpressions(): number {
    if (typeof sessionStorage === 'undefined') return 0;
    try { return Number(sessionStorage.getItem(CAP_KEY) ?? '0'); } catch { return 0; }
  }
  function bumpSessionImpressions(): void {
    if (typeof sessionStorage === 'undefined') return;
    try {
      const n = sessionImpressions() + 1;
      sessionStorage.setItem(CAP_KEY, String(n));
    } catch { /* must never throw */ }
  }

  let slot: CachedAdSlot | null = $state(null);
  let loading = $state(true);
  let collapsed = $state(false);
  let visible = $state(false); // IO: within ~300px of viewport
  let containerEl: HTMLDivElement | undefined = $state(undefined);
  let injected: HTMLScriptElement | null = null;
  let injectedContainer: HTMLDivElement | null = null;
  let io: IntersectionObserver | null = null;
  let loadTimeout: ReturnType<typeof setTimeout> | null = null;

  // The reserved height (no layout shift). Banner dims win; native falls back.
  // $derived.by reads `slot` once into a local so the narrowing holds.
  const reservedHeight = $derived.by(() => {
    const s = slot;
    return s && s.height !== null && s.height > 0 ? s.height : nativeHeight;
  });

  // Whether this slot is allowed to render at all (gates evaluated once the
  // slot config loads + on route/ad-free changes).
  const allowed = $derived(
    !isBlockedRoute &&
    !effectiveAdFree &&
    Boolean(slot) &&
    sessionImpressions() < SESSION_CAP
  );

  onMount(() => {
    // Blocked routes / ad-free users never fetch.
    if (isBlockedRoute || effectiveAdFree) {
      loading = false;
      return;
    }
    void getAdSlotsMap().then((map) => {
      slot = map.get(placement) ?? null;
      loading = false;
      if (!slot) return;
      // Set up the lazy observer only when the slot exists + cap not hit.
      if (sessionImpressions() >= SESSION_CAP) { collapsed = true; return; }
      setupIntersection();
    });
  });

  function setupIntersection(): void {
    if (typeof IntersectionObserver === 'undefined' || !containerEl) {
      // No IO support — just render.
      visible = true;
      void injectAd();
      return;
    }
    io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            visible = true;
            io?.disconnect();
            io = null;
            void injectAd();
          }
        }
      },
      { rootMargin: '300px' },
    );
    if (containerEl) io.observe(containerEl);
  }

  /**
   * Imperatively inject the ad script (a). Svelte does NOT execute <script>
   * from {@html}, so the nodes are created by hand and appended to the
   * container ref. Banners set window.atOptions first; native slots also
   * append the container div the script targets.
   */
  async function injectAd(): Promise<void> {
    if (!slot || !containerEl) return;
    // Cap check at inject time (a slot may have entered view after the cap
    // was hit by other slots).
    if (sessionImpressions() >= SESSION_CAP) { collapsed = true; return; }
    try {
      if (slot.kind === 'banner') {
        // Adsterra banners read window.atOptions for the slot key + dimensions.
        (window as unknown as Record<string, unknown>).atOptions = {
          key: slot.slot_key,
          format: 'iframe',
          height: slot.height ?? 90,
          width: slot.width ?? 728,
          async: true,
        };
      }
      // Native: the script targets a container div by id — create it first.
      if (slot.kind === 'native' && slot.container_id) {
        injectedContainer = document.createElement('div');
        injectedContainer.id = slot.container_id;
        containerEl.appendChild(injectedContainer);
      }
      injected = document.createElement('script');
      injected.type = 'text/javascript';
      injected.async = true;
      injected.src = slot.script_url;
      // On error: collapse (g). No console spam.
      injected.onerror = () => { collapsed = true; };
      containerEl.appendChild(injected);
      bumpSessionImpressions();
      // Timeout: if the script does not populate within 8s, collapse.
      loadTimeout = setTimeout(() => {
        // If the container still has no child content, collapse.
        if (containerEl && containerEl.children.length <= (injectedContainer ? 1 : 0) + 1) {
          collapsed = true;
        }
      }, 8000);
    } catch {
      collapsed = true;
    }
  }

  function cleanup(): void {
    if (loadTimeout) { clearTimeout(loadTimeout); loadTimeout = null; }
    if (io) { io.disconnect(); io = null; }
    if (injected) { try { injected.remove(); } catch { /* */ } injected = null; }
    if (injectedContainer) { try { injectedContainer.remove(); } catch { /**/ } injectedContainer = null; }
  }

  onDestroy(cleanup);
</script>

{#if !loading && allowed && slot && !collapsed}
  <div
    class="ad-slot"
    class:banner={slot.kind === 'banner'}
    class:native={slot.kind === 'native'}
    bind:this={containerEl}
    style={`min-height:${reservedHeight}px`}
    role="complementary"
    aria-label="Sponsored content"
  >
    <span class="ad-label">SPONSORED</span>
    {#if !visible}
      <div class="ad-skeleton" style={`height:${reservedHeight}px`} aria-hidden="true"></div>
    {/if}
  </div>
{/if}

<style>
  /* The ad sits inside the app's own card — same radius, same surface colour,
     never a bare network box. The skeleton reserves the exact height so there
     is zero layout shift before the ad fills. */
  .ad-slot {
    position: relative;
    display: flex;
    flex-direction: column;
    border-radius: 14px;
    background: var(--color-surface, rgba(255, 255, 255, 0.04));
    border: 1px solid var(--color-border, rgba(255, 255, 255, 0.08));
    overflow: hidden;
    margin: 0 auto;
  }
  .ad-slot.banner { max-width: 728px; width: 100%; }
  .ad-slot.native { max-width: 100%; }
  .ad-label {
    position: absolute;
    top: 6px;
    left: 10px;
    z-index: 2;
    font-size: 9px;
    font-weight: 700;
    letter-spacing: 0.12em;
    color: var(--color-text-dim, rgba(255, 255, 255, 0.4));
    text-transform: uppercase;
    pointer-events: none;
  }
  .ad-skeleton {
    width: 100%;
    background: linear-gradient(
      90deg,
      rgba(255, 255, 255, 0.03) 0%,
      rgba(255, 255, 255, 0.07) 50%,
      rgba(255, 255, 255, 0.03) 100%
    );
    background-size: 200% 100%;
    animation: ad-shimmer 1.4s infinite;
  }
  @keyframes ad-shimmer {
    0% { background-position: 200% 0; }
    100% { background-position: -200% 0; }
  }
  @media (prefers-reduced-motion: reduce) {
    .ad-skeleton { animation: none; }
  }
  /* The injected ad content fills the card. */
  .ad-slot :global(iframe),
  .ad-slot :global(div) {
    border: 0;
  }
</style>
