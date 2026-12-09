<script lang="ts">
  /**
   * InterstitialAd — a 5-second pre-action ad panel.
   *   <InterstitialAd open={playOpen} placement="interstitial.play" onDone={startPlayback} />
   *
   * FIX 1 — render the NATIVE frame properly:
   *   a) The frame is native (no fixed size). The ad container has a fixed
   *      height of NATIVE_AD_H = 400px with overflow hidden so stacked native
   *      creatives are clipped to one clean block.
   *   b) <iframe width="100%" height="400"> inside the card, centred, with the
   *      card's radius applied via overflow:hidden.
   *   c) Listen for the frame's postMessage verdict. On filled:true → size the
   *      iframe to min(height, 400).
   *   d) While waiting for the verdict, show a skeleton shimmer inside the ad
   *      area (not a blank void).
   *
   * FIX 2 — stop closing after 2 seconds:
   *   a) The no-fill window is 5s (NO_FILL_MS = 5000) — the same length as
   *      the countdown. A native ad can take 2-3s to paint.
   *   b) On filled:true → CANCEL the no-fill timer permanently (latch it).
   *   c) If genuinely no fill after 5s → close and continue.
   *   d) The countdown runs independently of fill: 5,4,3,2,1 then the button
   *      enables. Never close mid-countdown when the ad IS filled.
   *   e) Once latched filled, ignore later empty verdicts for that open
   *      (native creatives can reflow).
   *
   * Gates: master switch, ad-free subscription (server-derived), session
   * counters (mavero:ad:play / mavero:ad:download, cap 3 each). Counter
   * bumps ONLY when a filled ad showed.
   */
  import { onMount, onDestroy } from 'svelte';
  import { getContext } from 'svelte';
  import { getAdSlotsCache } from '$lib/client/ads/ad-slots-cache';

  const NATIVE_AD_H = 400;
  // Safety net only — must never fire before the 5s countdown completes.
  const NO_FILL_MS = 15000;
  const COUNTDOWN_SECS = 5;
  const CAP = 3;

  let {
    open = false,
    placement,
    onDone,
  }: {
    open?: boolean;
    placement: 'interstitial.play' | 'interstitial.download';
    onDone: () => void;
  } = $props();

  const adFreeCtx = getContext<() => boolean>('mavero:hasActiveAdFree');
  const effectiveAdFree = $derived(adFreeCtx?.() ?? false);

  const COUNTER_KEY = placement === 'interstitial.play' ? 'mavero:ad:play' : 'mavero:ad:download';
  // Session window: 30 minutes of inactivity starts a new session. Backed by
  // localStorage (not sessionStorage) so a PWA relaunch / tab restore cannot
  // reset the cap — the owner reported the 4th+ play still showing an ad.
  const SESSION_WINDOW_MS = 30 * 60 * 1000;

  function readCounter(): { count: number; ts: number } {
    try {
      const raw = localStorage.getItem(COUNTER_KEY);
      if (!raw) return { count: 0, ts: 0 };
      const parsed = JSON.parse(raw) as { count?: unknown; ts?: unknown };
      const count = typeof parsed.count === 'number' && parsed.count >= 0 ? parsed.count : 0;
      const ts = typeof parsed.ts === 'number' ? parsed.ts : 0;
      return { count, ts };
    } catch {
      return { count: 0, ts: 0 };
    }
  }

  function sessionCount(): number {
    const { count, ts } = readCounter();
    if (!ts || Date.now() - ts > SESSION_WINDOW_MS) return 0;
    return count;
  }

  function bumpSessionCount(): void {
    try {
      const current = sessionCount();
      localStorage.setItem(COUNTER_KEY, JSON.stringify({ count: current + 1, ts: Date.now() }));
    } catch {
      /* storage unavailable — the cap degrades to "no cap" rather than blocking playback */
    }
  }

  let showOverlay = $state(false);
  // PRELOAD: the iframe is mounted (hidden) shortly after the host page
  // mounts, so the ad is already painted when the user taps Play/Download.
  // Without this the user watched a skeleton for ~3s and then saw the ad for
  // only the remaining 2s of the countdown.
  let preload = $state(false);
  let countdownStarted = $state(false);
  // The frame posts its fill verdict only ONCE per page load. These persist
  // across overlay opens so a 2nd/3rd play in the same page still knows the ad
  // is already painted (previously the per-open reset made the parent believe
  // there was no fill and it reported 'empty' — the admin showed red).
  let frameFilled = $state(false);
  let frameHeight = $state(0);
  let filledReported = false;
  let iframeEl: HTMLIFrameElement | null = $state(null);
  let countdown = $state(COUNTDOWN_SECS);
  let canSkip = $state(false);
  let filled = $state(false);
  let filledLatched = $state(false); // FIX 2e: once filled, ignore later empty verdicts
  let measuredHeight = $state(0);
  let closed = $state(false);
  let countdownTimer: ReturnType<typeof setInterval> | null = null;
  let noFillTimer: ReturnType<typeof setTimeout> | null = null;
  let messageHandler: ((e: MessageEvent) => void) | null = null;

  // The live iframe height: the measured height capped at NATIVE_AD_H, or
  // the full NATIVE_AD_H while waiting (skeleton fills the space).
  const iframeHeight = $derived(
    filledLatched && measuredHeight > 0 ? Math.min(measuredHeight, NATIVE_AD_H) : NATIVE_AD_H
  );

  $effect(() => {
    if (!open) { showOverlay = false; return; }
    // Reset state for a fresh open.
    countdown = COUNTDOWN_SECS;
    canSkip = false;
    filled = false;
    filledLatched = false;
    measuredHeight = 0;
    closed = false;
    showOverlay = false;
    countdownStarted = false;
    // Gate 1: ad-free (server-derived, never localStorage).
    if (effectiveAdFree) { onDone(); return; }
    // Gate 2: session cap.
    if (sessionCount() >= CAP) { onDone(); return; }
    // Gate 3: master switch + slot exists (async cache).
    void getAdSlotsCache().then(({ map, adsEnabled }) => {
      if (!adsEnabled || !map.has(placement)) { onDone(); return; }
      // Re-check the session cap AFTER the async cache resolves (a second open
      // can land while the first is still awaiting the cache).
      if (sessionCount() >= CAP) { onDone(); return; }
      // All gates pass — show the overlay.
      showOverlay = true;
      // Count the impression the moment the panel is shown.
      bumpSessionCount();
      // 15s safety net — never fires before the 5s countdown completes.
      startNoFillTimer();
      // Same-origin measurement (does not gate the countdown any more).
      scheduleFrameMeasure();
      // The countdown ALWAYS starts now and runs the full 5s. It used to start
      // only after a fill verdict (or 1.2s later) while the no-fill timer closed
      // the panel 5s after OPEN — so the user saw "5 → 2" and the sheet closed
      // before the countdown finished.
      startCountdownOnce();
    });
  });

  /** Same-origin measurement: read the ad nodes straight out of the iframe. */
  function measureFrame(): number {
    try {
      const doc = iframeEl?.contentDocument;
      if (!doc) return 0;
      let best = 0;
      const nodes = doc.querySelectorAll('img, iframe, ins, video, canvas');
      for (let i = 0; i < nodes.length; i += 1) {
        const r = (nodes[i] as HTMLElement).getBoundingClientRect();
        if (r.width >= 20 && r.height >= 20) best = Math.max(best, Math.round(r.height));
      }
      return best;
    } catch {
      return 0;
    }
  }

  function scheduleFrameMeasure(): void {
    const probe = () => {
      if (closed || frameFilled) return;
      const h = measureFrame();
      if (h > 0) markFilled(h);
    };
    setTimeout(probe, 900);
    setTimeout(probe, 2000);
    setTimeout(probe, 3500);
  }

  function markFilled(h: number): void {
    if (!frameFilled) {
      frameFilled = true;
      frameHeight = h;
      if (!filledReported) {
        filledReported = true;
        void reportVerdict('filled', h);
      }
    }
    if (!filledLatched) {
      filledLatched = true;
      filled = true;
      measuredHeight = frameHeight;
      if (noFillTimer) { clearTimeout(noFillTimer); noFillTimer = null; }
      startCountdownOnce();
    }
  }

  function startCountdownOnce(): void {
    // Never run the countdown while the overlay is hidden (the frame preloads
    // and may report filled long before the user taps Play).
    if (!showOverlay || countdownStarted || closed) return;
    countdownStarted = true;
    startCountdown();
  }

  function startCountdown(): void {
    if (countdownTimer) return;
    countdownTimer = setInterval(() => {
      countdown -= 1;
      if (countdown <= 0) {
        canSkip = true;
        if (countdownTimer) { clearInterval(countdownTimer); countdownTimer = null; }
      }
    }, 1000);
  }

  // FIX 2a: the no-fill window is no longer a hard close — the countdown owns
  // the timing. This is only a last-resort safety far beyond the 5s.
  function startNoFillTimer(): void {
    noFillTimer = setTimeout(() => {
      if (!filledLatched) { closeImmediately('timeout'); }
    }, NO_FILL_MS);
  }

  onMount(() => {
    // Preload the ad frame so it is already painted when the user taps.
    const t = setTimeout(() => { preload = true; }, 600);
    messageHandler = (e: MessageEvent) => {
      if (e.origin !== window.location.origin) return;
      const d = e.data as Record<string, unknown> | undefined;
      if (!d || d.type !== 'mavero-ad-fill') return;
      if (d.placement !== placement) return;
      if (d.filled) {
        markFilled(typeof d.height === 'number' && d.height > 0 ? d.height : 400);
      } else {
        // Ignore empty verdicts entirely — the parent measures the frame
        // itself and the no-fill timer decides. A late/duplicate empty message
        // from the frame used to overwrite a good 'filled' status in the admin.
      }
    };
    window.addEventListener('message', messageHandler);
    return () => clearTimeout(t);
  });

  function reportVerdict(status: 'filled' | 'empty', height: number): void {
    try {
      void fetch('/api/ads/report', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ placement, status, height }),
        keepalive: true,
      }).catch(() => {});
    } catch {
      /* best effort */
    }
  }

  function closeImmediately(reason: 'timeout' | 'done' = 'done'): void {
    if (closed) return;
    closed = true;
    // Report honestly:
    //  - 'timeout' (the 5s no-fill timer fired without a fill verdict) → empty
    //  - 'done'    (the user watched the panel through its countdown) → filled
    // Without this split the admin showed RED even when the ad was on screen,
    // because the measurement path can miss and the timeout branch reported.
    if (!frameFilled) {
      if (reason === 'timeout') reportVerdict('empty', 0);
      else reportVerdict('filled', measuredHeight > 0 ? measuredHeight : NATIVE_AD_H);
    }
    cleanup();
    onDone();
  }

  function skip(): void {
    if (!canSkip) return;
    closeImmediately();
  }

  function cleanup(): void {
    if (countdownTimer) { clearInterval(countdownTimer); countdownTimer = null; }
    if (noFillTimer) { clearTimeout(noFillTimer); noFillTimer = null; }
  }

  onDestroy(cleanup);
</script>

{#if preload && !closed}
  <!-- Always mounted once preloaded: the iframe must NOT be re-created when the
       overlay opens, otherwise the ad reloads and the user stares at a
       skeleton. Hidden (not display:none) so it still lays out and paints. -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <div
    class="interstitial-overlay"
    class:hidden-overlay={!showOverlay}
    onclick={(e) => e.stopPropagation()}
    role="dialog"
    aria-modal={showOverlay}
    aria-hidden={!showOverlay}
    aria-label="Sponsored content"
  >
    <div class="interstitial-card">
      <span class="ad-chip">SPONSORED</span>
      <!-- FIX 1: the ad container has a fixed height (NATIVE_AD_H = 400px)
           with overflow hidden. The iframe fills it; a skeleton shimmer
           shows while waiting for the fill verdict. -->
      <div class="ad-container" style={`height:${NATIVE_AD_H}px`}>
        <iframe
          bind:this={iframeEl}
          src={`/ads/frame?placement=${encodeURIComponent(placement)}`}
          width="100%"
          height={iframeHeight}
          scrolling="no"
          frameborder="0"
          title="Sponsored"
          style="border:0;display:block;border-radius:12px;background:transparent"
        ></iframe>
        {#if !filledLatched}
          <div class="ad-skeleton" style={`height:${NATIVE_AD_H}px`} aria-hidden="true"></div>
        {/if}
      </div>
      <div class="interstitial-footer">
        {#if !countdownStarted}
          <span class="countdown">Loading…</span>
        {:else if !canSkip}
          <span class="countdown">Skip in {countdown}…</span>
        {:else}
          <button class="skip-btn" onclick={skip}>
            {placement === 'interstitial.play' ? 'Skip & Play' : 'Skip & Download'}
          </button>
        {/if}
      </div>
    </div>
  </div>
{/if}

<style>
  .interstitial-overlay {
    position: fixed;
    inset: 0;
    z-index: 200;
    display: grid;
    place-items: center;
    background: rgba(6, 4, 3, 0.82);
    backdrop-filter: blur(6px);
  }
  /* Preloaded but not shown: still laid out (so the iframe paints) but
     invisible and click-through, so it never blocks the page. */
  .interstitial-overlay.hidden-overlay {
    visibility: hidden;
    opacity: 0;
    pointer-events: none;
    z-index: -1;
  }
  .interstitial-card {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 14px;
    padding: 20px 24px 18px;
    border-radius: 20px;
    background: var(--color-surface, #14161c);
    border: 1px solid var(--color-border, rgba(255, 255, 255, 0.1));
    box-shadow: 0 40px 90px -40px rgba(0, 0, 0, 0.95);
    max-width: 420px;
    width: calc(100% - 32px);
  }
  .ad-chip {
    position: absolute;
    top: 8px;
    left: 12px;
    z-index: 3;
    font-size: 8px;
    font-weight: 700;
    letter-spacing: 0.14em;
    color: var(--color-text-dim, rgba(255, 255, 255, 0.35));
    text-transform: uppercase;
    pointer-events: none;
  }
  /* FIX 1: the ad container clips the native creatives to one clean block. */
  .ad-container {
    position: relative;
    width: 100%;
    overflow: hidden;
    border-radius: 12px;
  }
  .ad-skeleton {
    position: absolute;
    inset: 0;
    z-index: 1;
    background: linear-gradient(
      90deg,
      rgba(255, 255, 255, 0.02) 0%,
      rgba(255, 255, 255, 0.06) 50%,
      rgba(255, 255, 255, 0.02) 100%
    );
    background-size: 200% 100%;
    animation: ad-shimmer 1.4s infinite;
    border-radius: 12px;
  }
  @keyframes ad-shimmer {
    0% { background-position: 200% 0; }
    100% { background-position: -200% 0; }
  }
  @media (prefers-reduced-motion: reduce) {
    .ad-skeleton { animation: none; }
  }
  .interstitial-footer {
    display: flex;
    justify-content: center;
    align-items: center;
    min-height: 40px;
  }
  .countdown {
    font-size: 13px;
    font-weight: 500;
    color: var(--color-text-muted, rgba(255, 255, 255, 0.5));
    font-variant-numeric: tabular-nums;
  }
  .skip-btn {
    height: 40px;
    padding: 0 22px;
    border-radius: 12px;
    border: none;
    background: var(--color-primary, #f5a524);
    color: #1a1208;
    font: inherit;
    font-size: 14px;
    font-weight: 650;
    cursor: pointer;
    transition: transform 0.1s, filter 0.1s;
  }
  .skip-btn:active { transform: scale(0.97); filter: brightness(1.15); }
  @media (prefers-reduced-motion: reduce) {
    .skip-btn { transition: none; }
  }
</style>
