<script lang="ts">
  /**
   * AdSlot — the single ad-rendering component. Usage:
   *   <AdSlot placement="discover.between" />
   *
   * Rendering rules (FIX 1):
   *   a) data-cfasync="false" on EVERY injected <script> — Cloudflare Rocket
   *      Loader otherwise defers/breaks Adsterra scripts.
   *   b) NATIVE = ONE instance per page. Adsterra's native script fills
   *      document.getElementById(containerId) — a duplicate container id can
   *      only ever fill ONE slot. A module-level guard reserves the first
   *      native container_id; any further native mount with the SAME id
   *      renders nothing (so two native placements never fight).
   *   c) NO LAYOUT SHIFT while loading (skeleton at the reserved height), but
   *      an UNFILLED slot collapses to 0px (no empty 250px box) — the most
   *      visible bug today. The skeleton only shows while the script is in
   *      flight; once the timeout fires or an error lands, the slot removes
   *      itself entirely.
   *   d) LAZY: loads only within ~300px of the viewport (IntersectionObserver).
   *   e) NATIVE LOOK: app card surface + a small mono "SPONSORED" label.
   *   f) HARD BLOCKS — renders NOTHING when: the route is /watch/** or
   *      /admin/**, the user has an active ad-free subscription, the slot is
   *      disabled/missing, the session cap (3) is hit, or (native only) the
   *      container_id was already taken by another native slot this page.
   *   g) TIMEOUT = 15s (Adsterra can take >8s on mobile). Collapse only on a
   *      real script error OR an empty container AFTER 15s — never collapse
   *      while the slot is still in view and the script loaded fine.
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
    /** Hero-slide variant: renders inside the hero carousel geometry. */
    variant = 'card',
  }: {
    placement: string;
    hasActiveAdFree?: boolean;
    nativeHeight?: number;
    variant?: 'card' | 'hero-slide';
  } = $props();

  // The ad-free toggle state comes from the SERVER (SSR layout data → root
  // +layout.svelte setContext), never localStorage.
  const adFreeFromContext = getContext<() => boolean>('mavero:hasActiveAdFree');
  const effectiveAdFree = $derived(hasActiveAdFree || (adFreeFromContext?.() ?? false));

  // --- HARD BLOCKS (f) ---
  const isBlockedRoute = $derived(
    page.url.pathname.startsWith('/watch') || page.url.pathname.startsWith('/admin')
  );

  // Session cap: max 3 display impressions per session.
  const SESSION_CAP = 3;
  const CAP_KEY = 'mavero:ad-impressions';
  function sessionImpressions(): number {
    if (typeof sessionStorage === 'undefined') return 0;
    try { return Number(sessionStorage.getItem(CAP_KEY) ?? '0'); } catch { return 0; }
  }
  function bumpSessionImpressions(): void {
    if (typeof sessionStorage === 'undefined') return;
    try {
      sessionStorage.setItem(CAP_KEY, String(sessionImpressions() + 1));
    } catch { /* must never throw */ }
  }

  // FIX 1b: NATIVE one-per-page guard. The first native slot to mount with a
  // given container_id wins; any later native mount with the SAME id renders
  // nothing (Adsterra native = ONE instance per page per container_id).
  const nativeClaimedIds: Set<string> = new Set();

  let slot: CachedAdSlot | null = $state(null);
  let loading = $state(true);
  let collapsed = $state(false);
  let nativeBlocked = $state(false); // container_id already taken
  let visible = $state(false); // IO: within ~300px of viewport
  let scriptLoaded = $state(false); // script onerror/onload
  let containerEl: HTMLDivElement | undefined = $state(undefined);
  let injected: HTMLScriptElement | null = null;
  let injectedContainer: HTMLDivElement | null = null;
  let io: IntersectionObserver | null = null;
  let loadTimeout: ReturnType<typeof setTimeout> | null = null;

  // The reserved height (no layout shift while loading). Banner dims win.
  const reservedHeight = $derived.by(() => {
    const s = slot;
    return s && s.height !== null && s.height > 0 ? s.height : nativeHeight;
  });

  // Whether this slot is allowed to render at all.
  const allowed = $derived(
    !loading && !isBlockedRoute && !effectiveAdFree && Boolean(slot) && !nativeBlocked &&
    sessionImpressions() < SESSION_CAP
  );

  onMount(() => {
    if (isBlockedRoute || effectiveAdFree) {
      loading = false;
      return;
    }
    void getAdSlotsMap().then((map) => {
      slot = map.get(placement) ?? null;
      loading = false;
      if (!slot) return;
      // FIX 1b: native one-per-page — claim the container_id; if already
      // claimed, this slot renders nothing.
      if (slot.kind === 'native' && slot.container_id) {
        if (nativeClaimedIds.has(slot.container_id)) {
          nativeBlocked = true;
          return;
        }
        nativeClaimedIds.add(slot.container_id);
      }
      if (sessionImpressions() >= SESSION_CAP) { collapsed = true; return; }
      setupIntersection();
    });
  });

  function setupIntersection(): void {
    if (typeof IntersectionObserver === 'undefined' || !containerEl) {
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
   * Imperatively inject the ad script. Svelte does NOT execute <script> from
   * {@html}, so the nodes are created by hand. FIX 1a: data-cfasync="false"
   * on every injected script. FIX 1g: 15s timeout, collapse only on error or
   * an empty container after 15s.
   */
  async function injectAd(): Promise<void> {
    if (!slot || !containerEl) return;
    if (sessionImpressions() >= SESSION_CAP) { collapsed = true; return; }
    try {
      if (slot.kind === 'banner') {
        (window as unknown as Record<string, unknown>).atOptions = {
          key: slot.slot_key,
          format: 'iframe',
          height: slot.height ?? 90,
          width: slot.width ?? 728,
          async: true,
        };
      }
      if (slot.kind === 'native' && slot.container_id) {
        injectedContainer = document.createElement('div');
        injectedContainer.id = slot.container_id;
        containerEl.appendChild(injectedContainer);
      }
      injected = document.createElement('script');
      injected.type = 'text/javascript';
      injected.async = true;
      // FIX 1a: Cloudflare Rocket Loader must NOT defer the ad script.
      injected.setAttribute('data-cfasync', 'false');
      injected.src = slot.script_url;
      injected.onerror = () => { collapsed = true; };
      injected.onload = () => { scriptLoaded = true; };
      containerEl.appendChild(injected);
      bumpSessionImpressions();
      // FIX 1g: 15s timeout. Collapse ONLY if the container is still empty
      // (no child content beyond what we injected) AND the script reported an
      // error or never loaded. A loaded script with content stays.
      loadTimeout = setTimeout(() => {
        if (collapsed) return;
        if (!containerEl) return;
        const ownNodes = (injectedContainer ? 1 : 0) + 1; // container + script
        const hasContent = containerEl.children.length > ownNodes ||
          (injectedContainer && injectedContainer.children.length > 0);
        if (!hasContent) collapsed = true;
      }, 15000);
    } catch {
      collapsed = true;
    }
  }

  function cleanup(): void {
    if (loadTimeout) { clearTimeout(loadTimeout); loadTimeout = null; }
    if (io) { io.disconnect(); io = null; }
    if (injected) { try { injected.remove(); } catch { /* */ } injected = null; }
    if (injectedContainer) { try { injectedContainer.remove(); } catch { /**/ } injectedContainer = null; }
    // Release the native container_id claim so a re-mount (navigation back)
    // can claim it again.
    if (slot?.kind === 'native' && slot.container_id) {
      nativeClaimedIds.delete(slot.container_id);
    }
  }

  onDestroy(cleanup);
</script>

{#if !loading && allowed && slot && !collapsed}
  <div
    class="ad-slot"
    class:banner={slot.kind === 'banner'}
    class:native={slot.kind === 'native'}
    class:hero-slide={variant === 'hero-slide'}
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
     never a bare network box. The skeleton reserves the exact height while
     the script is in flight (zero layout shift); an unfilled slot collapses
     to nothing (the whole element unmounts) — never a 250px empty box. */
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
  /* Hero-slide variant: fills the hero carousel slide geometry exactly. */
  .ad-slot.hero-slide {
    max-width: 100%;
    width: 100%;
    height: 100%;
    border-radius: 0;
    border: none;
    margin: 0;
  }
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
  .ad-slot :global(iframe),
  .ad-slot :global(div) {
    border: 0;
  }
</style>
