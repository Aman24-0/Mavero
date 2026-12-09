<script lang="ts">
  /**
   * InterstitialAd — a 5-second pre-action ad panel.
   *   <InterstitialAd open={playOpen} placement="interstitial.play" onDone={startPlayback} />
   *
   * Behaviour:
   *   a) Full-screen overlay above everything; app background dimmed. The card
   *      is OURS: same radius + surface tokens, small mono "SPONSORED" chip.
   *   b) Inside the card: the ad via the existing /ads/frame iframe (300x250).
   *   c) 5-second countdown ("Skip in 5…4…3…2…1"), then the button becomes
   *      "Skip & Play" / "Skip & Download". Button disabled until 5s.
   *   d) NO FILL → close immediately (within 1.5s) and continue the action.
   *   e) Master switch OFF → never show (onDone immediately).
   *   f) Ad-free subscription active → never show.
   *   g) Session counters (sessionStorage): mavero:ad:play (cap 3) /
   *      mavero:ad:download (cap 3). Increment ONLY when a filled ad showed.
   *   h) Once shown, the overlay stays the full 5s.
   */
  import { onMount, onDestroy } from 'svelte';
  import { getContext } from 'svelte';
  import { getAdSlotsCache } from '$lib/client/ads/ad-slots-cache';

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

  const CAP = 3;
  const COUNTER_KEY = placement === 'interstitial.play' ? 'mavero:ad:play' : 'mavero:ad:download';
  function sessionCount(): number {
    if (typeof sessionStorage === 'undefined') return CAP;
    try { return Number(sessionStorage.getItem(COUNTER_KEY) ?? '0'); } catch { return CAP; }
  }
  function bumpSessionCount(): void {
    if (typeof sessionStorage === 'undefined') return;
    try { sessionStorage.setItem(COUNTER_KEY, String(sessionCount() + 1)); } catch { /* */ }
  }

  let showOverlay = $state(false);
  let countdown = $state(5);
  let canSkip = $state(false);
  let filled = $state(false);
  let closed = $state(false);
  let countdownTimer: ReturnType<typeof setInterval> | null = null;
  let noFillTimer: ReturnType<typeof setTimeout> | null = null;
  let messageHandler: ((e: MessageEvent) => void) | null = null;

  // When `open` flips true, check all gates. If any fail → onDone immediately
  // (no visible overlay). If all pass → show the overlay + start countdown.
  $effect(() => {
    if (!open) { showOverlay = false; return; }
    // Reset state for a fresh open.
    countdown = 5;
    canSkip = false;
    filled = false;
    closed = false;
    showOverlay = false;
    // Gate 1: ad-free (server-derived, never localStorage).
    if (effectiveAdFree) { onDone(); return; }
    // Gate 2: session cap.
    if (sessionCount() >= CAP) { onDone(); return; }
    // Gate 3: master switch + slot exists (async cache).
    void getAdSlotsCache().then(({ map, adsEnabled }) => {
      if (!adsEnabled || !map.has(placement)) { onDone(); return; }
      // All gates pass — show the overlay.
      showOverlay = true;
      startCountdown();
      startNoFillTimer();
    });
  });

  function startCountdown(): void {
    countdownTimer = setInterval(() => {
      countdown -= 1;
      if (countdown <= 0) {
        canSkip = true;
        if (countdownTimer) { clearInterval(countdownTimer); countdownTimer = null; }
      }
    }, 1000);
  }

  // FIX (d): if the frame reports empty within 1.5s, close immediately.
  function startNoFillTimer(): void {
    noFillTimer = setTimeout(() => {
      if (!filled) { closeImmediately(); }
    }, 1500);
  }

  onMount(() => {
    messageHandler = (e: MessageEvent) => {
      if (e.origin !== window.location.origin) return;
      const d = e.data as Record<string, unknown> | undefined;
      if (!d || d.type !== 'mavero-ad-fill') return;
      if (d.placement !== placement) return;
      if (d.filled) {
        // Fill confirmed — the ad showed. Bump the counter + clear the
        // no-fill timer. The 5s countdown continues (FIX h: stays full 5s).
        filled = true;
        if (noFillTimer) { clearTimeout(noFillTimer); noFillTimer = null; }
        bumpSessionCount();
      } else {
        // No fill → close immediately, do not block the user.
        closeImmediately();
      }
    };
    window.addEventListener('message', messageHandler);
  });

  function closeImmediately(): void {
    if (closed) return;
    closed = true;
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

{#if showOverlay && !closed}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <div class="interstitial-overlay" onclick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Sponsored content">
    <div class="interstitial-card">
      <span class="ad-chip">SPONSORED</span>
      <iframe
        src={`/ads/frame?placement=${encodeURIComponent(placement)}`}
        width="300"
        height="250"
        scrolling="no"
        frameborder="0"
        title="Sponsored"
        class="ad-frame"
      ></iframe>
      <div class="interstitial-footer">
        {#if !canSkip}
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
    max-width: 360px;
    width: calc(100% - 32px);
  }
  .ad-chip {
    position: absolute;
    top: 8px;
    left: 12px;
    font-size: 8px;
    font-weight: 700;
    letter-spacing: 0.14em;
    color: var(--color-text-dim, rgba(255, 255, 255, 0.35));
    text-transform: uppercase;
    pointer-events: none;
  }
  .ad-frame {
    border: 0;
    border-radius: 12px;
    background: transparent;
    width: 300px;
    height: 250px;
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
