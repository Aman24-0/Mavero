<script lang="ts">
  /**
   * AdSlot — renders an ad inside an ISOLATED same-origin iframe.
   *   <AdSlot placement="discover.between" onEmpty={() => …} />
   *
   * FIX 2 — the frame owns the verdict:
   *   The parent NO LONGER guesses fill by reading contentDocument (that was
   *   the false-positive source — it checked for an iframe/img ELEMENT, not
   *   real rendered size). Instead the frame document measures the ad's
   *   getBoundingClientRect and postMessages {type:'mavero-ad-fill',
   *   placement, filled, height} to the parent.
   *
   *   (a) Remove the parent-side hasFill() heuristic entirely.
   *   (b) Listen for postMessage; validate origin === location.origin and
   *       data.type === 'mavero-ad-fill' && placement matches.
   *   (c) On filled:true → set the iframe height to data.height (no clipping,
   *       no dead space) and keep the slot.
   *   (d) On filled:false → collapse (unmount: 0px, no label).
   *   (e) Timeout guard: if no message within 12s → treat as empty, collapse.
   *   (f) Native (hero) routes through the SAME message protocol — one path.
   *   (g) No fixed 250px reservation for banners — the height comes from the
   *       ad itself (90 for 728x90, 250 for 300x250, measured for native).
   *
   * Gates kept: master switch, ad-free subscription, /watch + /admin block,
   * session cap, lazy IntersectionObserver. The parent does NOT report — the
   * frame's server-side POST is the ONLY writer for filled/empty.
   */
  import { onMount, onDestroy } from 'svelte';
  import { getContext } from 'svelte';
  import { page } from '$app/state';
  import { getAdSlotsCache, type CachedAdSlot } from '$lib/client/ads/ad-slots-cache';
  import { initCspViolationListener, recordAdDiagnostic } from '$lib/client/ads/csp-violations';

  let {
    placement,
    hasActiveAdFree = false,
    nativeHeight = 250,
    variant = 'card',
    onEmpty,
  }: {
    placement: string;
    hasActiveAdFree?: boolean;
    nativeHeight?: number;
    variant?: 'card' | 'hero-slide';
    onEmpty?: () => void;
  } = $props();

  const adFreeFromContext = getContext<() => boolean>('mavero:hasActiveAdFree');
  const effectiveAdFree = $derived(hasActiveAdFree || (adFreeFromContext?.() ?? false));

  const isBlockedRoute = $derived(
    page.url.pathname.startsWith('/watch') || page.url.pathname.startsWith('/admin')
  );

  const SESSION_CAP = 3;
  const CAP_KEY = 'mavero:ad-impressions';
  function sessionImpressions(): number {
    if (typeof sessionStorage === 'undefined') return 0;
    try { return Number(sessionStorage.getItem(CAP_KEY) ?? '0'); } catch { return 0; }
  }
  function bumpSessionImpressions(): void {
    if (typeof sessionStorage === 'undefined') return;
    try { sessionStorage.setItem(CAP_KEY, String(sessionImpressions() + 1)); } catch { /* */ }
  }

  let slot: CachedAdSlot | null = $state(null);
  let adsEnabled = $state(true);
  let loading = $state(true);
  let collapsed = $state(false);
  let visible = $state(false);
  let measuredHeight = $state(0); // the ad's real height from the frame's postMessage
  let containerEl: HTMLDivElement | undefined = $state(undefined);
  let iframeEl: HTMLIFrameElement | undefined = $state(undefined);
  let io: IntersectionObserver | null = null;
  let messageDeadline: ReturnType<typeof setTimeout> | null = null;
  let messageHandler: ((e: MessageEvent) => void) | null = null;
  let injectStartMs = 0;

  // The initial reserved height (skeleton while the frame loads + measures).
  // For banners this is the configured height (90/250); for native it's the
  // nativeHeight prop. Once the frame reports, measuredHeight takes over.
  const reservedHeight = $derived.by(() => {
    const s = slot;
    return s && s.height !== null && s.height > 0 ? s.height : nativeHeight;
  });

  // The LIVE height: the frame's measured height once it reports, else the
  // reserved height while waiting.
  const liveHeight = $derived(measuredHeight > 0 ? measuredHeight : reservedHeight);

  const frameWidth = $derived.by(() => {
    const s = slot;
    return s && s.width !== null && s.width > 0 ? s.width : null;
  });

  const allowed = $derived(
    !loading && adsEnabled && !isBlockedRoute && !effectiveAdFree && Boolean(slot) &&
    sessionImpressions() < SESSION_CAP
  );

  onMount(() => {
    initCspViolationListener();
    if (isBlockedRoute || effectiveAdFree) {
      loading = false;
      return;
    }
    void getAdSlotsCache().then(({ map, adsEnabled: enabled }) => {
      adsEnabled = enabled;
      slot = map.get(placement) ?? null;
      loading = false;
      if (!enabled || !slot) return;
      if (sessionImpressions() >= SESSION_CAP) { collapse('empty'); return; }
      setupIntersection();
    });
    // FIX 2(b): listen for the frame's postMessage verdict.
    messageHandler = (e: MessageEvent) => {
      if (e.origin !== window.location.origin) return;
      const d = e.data as Record<string, unknown> | undefined;
      if (!d || d.type !== 'mavero-ad-fill') return;
      if (d.placement !== placement) return;
      onFrameVerdict(Boolean(d.filled), typeof d.height === 'number' ? d.height : 0);
    };
    window.addEventListener('message', messageHandler);
  });

  function setupIntersection(): void {
    if (typeof IntersectionObserver === 'undefined' || !containerEl) {
      visible = true;
      return;
    }
    io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            visible = true;
            io?.disconnect();
            io = null;
            bumpSessionImpressions();
            injectStartMs = Date.now();
            // FIX 2(e): start the 12s timeout guard — if the frame doesn't
            // post a verdict by then, treat as empty.
            messageDeadline = setTimeout(() => {
              if (!collapsed) collapse('empty');
            }, 12000);
          }
        }
      },
      { rootMargin: '300px' },
    );
    if (containerEl) io.observe(containerEl);
  }

  /**
   * FIX 2(c,d): the frame's verdict. On filled → set the iframe height to
   * the measured height (no clipping, no dead space) + clear the timeout.
   * On false → collapse (unmount).
   */
  function onFrameVerdict(filled: boolean, height: number): void {
    if (collapsed) return;
    if (messageDeadline) { clearTimeout(messageDeadline); messageDeadline = null; }
    if (filled) {
      measuredHeight = height > 0 ? height : reservedHeight;
      // The frame ALSO POSTs the server-side report — the parent does NOT
      // report, so the two cannot disagree.
    } else {
      collapse('empty');
    }
  }

  function collapse(reason: 'empty' | 'error'): void {
    if (collapsed) return;
    collapsed = true;
    if (messageDeadline) { clearTimeout(messageDeadline); messageDeadline = null; }
    const durationMs = injectStartMs ? Date.now() - injectStartMs : 0;
    // FIX 3: the parent does NOT report filled/empty — the frame is the
    // ONLY writer. The parent only records a local diagnostic.
    recordAdDiagnostic({
      placement,
      scriptUrl: slot?.script_url ?? '',
      containerId: slot?.container_id ?? null,
      childrenFound: measuredHeight > 0 ? 1 : 0,
      durationMs,
      at: new Date().toISOString(),
    });
    onEmpty?.();
  }

  function cleanup(): void {
    if (messageDeadline) { clearTimeout(messageDeadline); messageDeadline = null; }
    if (io) { io.disconnect(); io = null; }
    if (messageHandler) { window.removeEventListener('message', messageHandler); messageHandler = null; }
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
    style={`min-height:${liveHeight}px`}
    role="complementary"
    aria-label="Sponsored content"
  >
    <span class="ad-label">SPONSORED</span>
    {#if visible}
      <iframe
        bind:this={iframeEl}
        src={`/ads/frame?placement=${encodeURIComponent(placement)}`}
        width={frameWidth ?? '100%'}
        height={liveHeight}
        scrolling="no"
        frameborder="0"
        title="Sponsored"
        onerror={() => collapse('error')}
        class="ad-frame"
        style={`height:${liveHeight}px`}
      ></iframe>
    {:else}
      <div class="ad-skeleton" style={`height:${reservedHeight}px`} aria-hidden="true"></div>
    {/if}
  </div>
{/if}

<style>
  .ad-slot {
    position: relative;
    display: flex;
    flex-direction: column;
    border-radius: 14px;
    background: var(--color-surface, rgba(255, 255, 255, 0.04));
    border: 1px solid var(--color-border, rgba(255, 255, 255, 0.08));
    overflow: hidden;
    margin: 0 auto;
    transition: min-height 0.2s ease;
  }
  .ad-slot.banner { max-width: 728px; width: 100%; }
  .ad-slot.native { max-width: 100%; }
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
  .ad-frame {
    width: 100%;
    border: 0;
    background: transparent;
    display: block;
    transition: height 0.2s ease;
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
</style>
