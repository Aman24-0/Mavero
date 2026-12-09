<script lang="ts">
  /**
   * AdSlot — renders an ad inside an ISOLATED same-origin iframe.
   *   <AdSlot placement="discover.between" onEmpty={() => …} />
   *
   * FIX A — the real fix:
   *   The ad runs inside /ads/frame?placement=… — a minimal HTML document
   *   with its OWN permissive CSP. The app's strict CSP no longer blocks
   *   Adsterra's loader (eval/blob/extra CDNs). The iframe is same-origin
   *   so the parent can read contentDocument for reliable fill detection.
   *
   *   (b) <iframe src="/ads/frame?placement=…" width={w} height={h}
   *       scrolling="no" frameborder="0" title="Sponsored"> — sized exactly
   *       to the slot, border-radius inherited, background transparent.
   *       The app's SPONSORED label stays ABOVE the iframe.
   *   (c) Fill detection: on iframe load, poll every 400ms for 12s reading
   *       iframe.contentDocument — filled = body.scrollHeight > 40 OR a
   *       querySelector('iframe,img,ins'). On fill → report 'filled' + keep.
   *       On no fill by 12s → report 'empty' + unmount (0px, no label).
   *   (d) Hero slide: on empty fire onEmpty → parent removes slide + dot.
   *
   * Gates kept: master switch (adsEnabled), ad-free subscription, /watch +
   * /admin block, session cap (3), lazy IntersectionObserver.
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
  let containerEl: HTMLDivElement | undefined = $state(undefined);
  let iframeEl: HTMLIFrameElement | undefined = $state(undefined);
  let io: IntersectionObserver | null = null;
  let fillTimer: ReturnType<typeof setInterval> | null = null;
  let fillDeadline: ReturnType<typeof setTimeout> | null = null;
  let injectStartMs = 0;

  const reservedHeight = $derived.by(() => {
    const s = slot;
    return s && s.height !== null && s.height > 0 ? s.height : nativeHeight;
  });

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
            // The iframe binds in the template once `visible` is true; the
            // fill poll starts on the iframe's onload.
            bumpSessionImpressions();
            injectStartMs = Date.now();
          }
        }
      },
      { rootMargin: '300px' },
    );
    if (containerEl) io.observe(containerEl);
  }

  /** FIX A(c): on iframe load, poll contentDocument for real content. */
  function onIframeLoad(): void {
    startFillPoll();
  }

  function startFillPoll(): void {
    const POLL_MS = 400;
    const DEADLINE_MS = 12000;
    fillTimer = setInterval(() => {
      if (hasFill()) {
        report('filled', Date.now() - injectStartMs);
        stopFillPoll();
      }
    }, POLL_MS);
    fillDeadline = setTimeout(() => {
      stopFillPoll();
      if (!collapsed) collapse('empty');
    }, DEADLINE_MS);
  }

  function hasFill(): boolean {
    if (!iframeEl) return false;
    try {
      const doc = iframeEl.contentDocument;
      if (!doc || !doc.body) return false;
      if (doc.body.scrollHeight > 40) return true;
      if (doc.querySelector('iframe, img, ins')) return true;
      return false;
    } catch {
      // cross-origin — can't read; treat as not-yet-filled.
      return false;
    }
  }

  function stopFillPoll(): void {
    if (fillTimer) { clearInterval(fillTimer); fillTimer = null; }
    if (fillDeadline) { clearTimeout(fillDeadline); fillDeadline = null; }
  }

  function collapse(reason: 'empty' | 'error'): void {
    if (collapsed) return;
    collapsed = true;
    stopFillPoll();
    const durationMs = Date.now() - injectStartMs;
    const childrenFound = hasFill() ? 1 : 0;
    report(reason === 'error' ? 'error' : 'empty', durationMs);
    recordAdDiagnostic({
      placement,
      scriptUrl: slot?.script_url ?? '',
      containerId: slot?.container_id ?? null,
      childrenFound,
      durationMs,
      at: new Date().toISOString(),
    });
    onEmpty?.();
  }

  /** Fire-and-forget POST to /api/ads/report. Never throws, never awaited. */
  function report(status: 'filled' | 'empty' | 'error', durationMs: number): void {
    if (typeof fetch === 'undefined') return;
    try {
      void fetch('/api/ads/report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ placement, status, durationMs }),
        keepalive: true,
      }).catch(() => undefined);
    } catch { /* must never throw */ }
  }

  function cleanup(): void {
    stopFillPoll();
    if (io) { io.disconnect(); io = null; }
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
    {#if visible}
      <iframe
        bind:this={iframeEl}
        src={`/ads/frame?placement=${encodeURIComponent(placement)}`}
        width={frameWidth ?? '100%'}
        height={reservedHeight}
        scrolling="no"
        frameborder="0"
        title="Sponsored"
        onload={onIframeLoad}
        onerror={() => collapse('error')}
        class="ad-frame"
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
    height: 100%;
    border: 0;
    background: transparent;
    display: block;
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
