<script lang="ts">
  /**
   * AdSlot — the single ad-rendering component. Usage:
   *   <AdSlot placement="discover.between" onEmpty={() => …} />
   *
   * FIX 3 — fill detection → auto-hide:
   *   After injecting, poll for REAL content for 12s: an iframe/img/ins/div
   *   with offsetWidth > 20 && offsetHeight > 10 (ignoring our own injected
   *   script tag + container div). If no fill by 12s → unmount the whole
   *   slot (no label, no reserved height, 0px). Never a bare SPONSORED label
   *   without an ad under it. The `onEmpty` callback fires so the parent
   *   (e.g. the hero carousel) can remove the slide + its dot.
   *
   * FIX 4 — master switch + live status:
   *   Reads `adsEnabled` from the /api/ads/slots cache. When the master
   *   switch is OFF, renders nothing (no fetch, no reserved space). Reports
   *   the outcome (filled/empty/error) to /api/ads/report (fire-and-forget)
   *   so the admin can see live green/red/grey dots.
   *
   * FIX 1 — diagnostics:
   *   On a no-fill, records { placement, scriptUrl, containerId,
   *   childrenFound, durationMs } for the admin Diagnostics card. Also
   *   initialises the CSP violation listener (securitypolicyviolation).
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

  const nativeClaimedIds: Set<string> = new Set();

  let slot: CachedAdSlot | null = $state(null);
  let adsEnabled = $state(true);
  let loading = $state(true);
  let collapsed = $state(false);
  let nativeBlocked = $state(false);
  let visible = $state(false);
  let containerEl: HTMLDivElement | undefined = $state(undefined);
  let injected: HTMLScriptElement | null = null;
  let injectedContainer: HTMLDivElement | null = null;
  let io: IntersectionObserver | null = null;
  let fillTimer: ReturnType<typeof setInterval> | null = null;
  let fillDeadline: ReturnType<typeof setTimeout> | null = null;
  let injectStartMs = 0;

  const reservedHeight = $derived.by(() => {
    const s = slot;
    return s && s.height !== null && s.height > 0 ? s.height : nativeHeight;
  });

  const allowed = $derived(
    !loading && adsEnabled && !isBlockedRoute && !effectiveAdFree && Boolean(slot) && !nativeBlocked &&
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
      if (slot.kind === 'native' && slot.container_id) {
        if (nativeClaimedIds.has(slot.container_id)) {
          nativeBlocked = true;
          return;
        }
        nativeClaimedIds.add(slot.container_id);
      }
      if (sessionImpressions() >= SESSION_CAP) { collapse('empty'); return; }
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

  async function injectAd(): Promise<void> {
    if (!slot || !containerEl) return;
    if (sessionImpressions() >= SESSION_CAP) { collapse('empty'); return; }
    injectStartMs = Date.now();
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
      injected.setAttribute('data-cfasync', 'false');
      injected.src = slot.script_url;
      injected.onerror = () => { collapse('error'); };
      containerEl.appendChild(injected);
      bumpSessionImpressions();
      startFillPoll();
    } catch {
      collapse('error');
    }
  }

  /**
   * FIX 3: poll for REAL content every 500ms for 12s. Fill = an
   * iframe/img/ins/div (NOT our injected script or container div) with
   * offsetWidth > 20 && offsetHeight > 10. On fill → report 'filled' +
   * stop polling. On no fill by 12s → collapse('empty').
   */
  function startFillPoll(): void {
    const POLL_MS = 500;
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
    if (!containerEl) return false;
    // Scan the container + the native sub-container for real ad content.
    const roots = [containerEl];
    if (injectedContainer) roots.push(injectedContainer);
    for (const root of roots) {
      const els = root.querySelectorAll('iframe, img, ins, div, video, canvas');
      for (const el of els) {
        // Skip our own injected nodes.
        if (el === injected || el === injectedContainer) continue;
        const w = (el as HTMLElement).offsetWidth;
        const h = (el as HTMLElement).offsetHeight;
        if (w > 20 && h > 10) return true;
      }
    }
    return false;
  }

  function stopFillPoll(): void {
    if (fillTimer) { clearInterval(fillTimer); fillTimer = null; }
    if (fillDeadline) { clearTimeout(fillDeadline); fillDeadline = null; }
  }

  /**
   * Collapse the slot (unmount). Reports the outcome + records a diagnostic
   * for the admin Diagnostics card, then fires onEmpty so the parent can
   * remove the slide/dot.
   */
  function collapse(reason: 'empty' | 'error'): void {
    if (collapsed) return;
    collapsed = true;
    stopFillPoll();
    const durationMs = Date.now() - injectStartMs;
    const childrenFound = containerEl ? countAdChildren() : 0;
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

  function countAdChildren(): number {
    if (!containerEl) return 0;
    let n = 0;
    const els = containerEl.querySelectorAll('iframe, img, ins, div, video, canvas');
    for (const el of els) {
      if (el === injected || el === injectedContainer) continue;
      n++;
    }
    return n;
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
    if (injected) { try { injected.remove(); } catch { /* */ } injected = null; }
    if (injectedContainer) { try { injectedContainer.remove(); } catch { /**/ } injectedContainer = null; }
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
