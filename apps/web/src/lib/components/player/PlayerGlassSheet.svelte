<script lang="ts">
  // Player v3 concept port — shared WHITE FROSTED-GLASS sheet chrome.
  //
  // One surface for the v3 player's two sheets (ServerSheet, SettingsSheet):
  //   * a dark scrim over the stage (click = dismiss);
  //   * a corner-anchored frosted panel (rgba(255,255,255,.94), ONE blur
  //     layer saturate(1.5) blur(26px), hairline rgba(12,16,24,.10) border,
  //     radius 20, layered shadow + inset top highlight, DARK ink);
  //   * head row (title + mono sub + 30px close button) and a slot body.
  //
  // CONTRACTS (mirroring PlayerOptionSheet so behaviour is unchanged):
  //   * Dismissal: close button, scrim click, Escape, or the parent's own
  //     selection handler.
  //   * Focus: on open focus moves to the close button; on close focus
  //     restores to the ANCHOR (the trigger pill/gear) when still mounted,
  //     else to the pre-open focused element.
  //   * Tab is TRAPPED inside the sheet while open; the shell's global
  //     shortcut handler stands down while a sheet is open (the shell
  //     receives the open state through onMenuOpenChange in the parent).
  //   * `closing` rides the parent's exit animation — the element stays
  //     mounted for the fade-out, then the parent unmounts it.
  //   * Landscape phones ((orientation: landscape) and (max-height: 560px)):
  //     the sheet shrinks (smaller offsets + caps) and the BODY scrolls —
  //     nothing overflows the short viewport.
  //   * prefers-reduced-motion → opacity-only transitions; reduced
  //     transparency → solid surface, no blur.
  import { onDestroy, onMount } from 'svelte';
  import { X } from 'lucide-svelte';

  /** Sheet title + accessible dialog label. */
  export let title = '';
  /** Mono sub-label on the head row (e.g. 'per-language URLs'). */
  export let sub = '';
  /** Which corner the panel anchors to: 'left' (below the top-left server
   *  pill) or 'right' (above the bottom-right bar end). */
  export let placement: 'left' | 'right' = 'left';
  /** The trigger element — focus returns to it on close. */
  export let anchor: HTMLElement | null = null;
  /** True while the parent runs the exit animation (element stays mounted). */
  export let closing = false;
  /** True when the sheet body itself scrolls (SettingsSheet); false when the
   *  slot owns its own scroll containers (ServerSheet columns). */
  export let scrollBody = false;
  export let onClose: () => void = () => {};
  export let onOpenChange: (open: boolean) => void = () => {};

  let previousFocus: HTMLElement | null = null;
  let closeBtn: HTMLElement | undefined;
  let sheetEl: HTMLElement | undefined;

  onMount(() => {
    previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    onOpenChange(true);
    // Focus the close button after the sheet enters the DOM.
    requestAnimationFrame(() => closeBtn?.focus());
  });
  onDestroy(() => {
    onOpenChange(false);
    // Focus returns to the trigger first (the sheet is its context menu);
    // the pre-open focused element is the fallback when it is gone.
    const target = anchor && anchor.isConnected ? anchor : previousFocus;
    if (target && target.isConnected) {
      try { target.focus(); } catch { /* element not focusable */ }
    }
  });

  function handleKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.preventDefault();
      // Keep the shell's global handler out of this Escape (it stands down
      // on the open flag anyway — this makes the ordering irrelevant).
      event.stopImmediatePropagation();
      onClose();
      return;
    }
    if (event.key !== 'Tab') return;
    const sheet = sheetEl;
    if (!sheet) return;
    const focusables = Array.from(sheet.querySelectorAll<HTMLElement>('button, a, input, select, textarea, [tabindex]:not([tabindex="-1"])')).filter((el) => el.offsetParent !== null);
    if (!focusables.length) {
      event.preventDefault();
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;
    if (event.shiftKey) {
      if (active === first || !sheet.contains(active)) {
        event.preventDefault();
        last.focus();
      }
    } else if (active === last || !sheet.contains(active)) {
      event.preventDefault();
      first.focus();
    }
  }
</script>

<svelte:window onkeydown={handleKeydown} />

<!-- Scrim: dark click-catcher over the stage (dismiss on tap). The sheet is
     a SIBLING, so clicks inside never bubble into the scrim. -->
<div class="glass-scrim" class:closing role="presentation" onclick={onClose}></div>
<div bind:this={sheetEl} class="glass-sheet" class:left={placement === 'left'} class:right={placement === 'right'} class:scroll-body={scrollBody} class:closing role="dialog" aria-modal="true" aria-label={title} tabindex="-1" onkeydown={handleKeydown}>
  <div class="sheet-head">
    <div class="sheet-head-copy">
      {#if title}<h3>{title}</h3>{/if}
      {#if sub}<span class="sub">{sub}</span>{/if}
    </div>
    <button bind:this={closeBtn} class="sheet-close" type="button" aria-label={`Close ${title || 'menu'}`} onclick={onClose}><X size={15} /></button>
  </div>
  <div class="sheet-body"><slot /></div>
</div>

<style>
  .glass-scrim {
    position: absolute;
    z-index: 20;
    inset: 0;
    background: rgba(4, 6, 10, 0.42);
    pointer-events: auto;
    animation: glass-scrim-in 200ms var(--pg-ease, ease-out);
  }
  .glass-scrim.closing { animation: glass-scrim-out 90ms ease-out forwards; }

  /* The v3 frosted panel: white glass, dark ink, radius 20. */
  .glass-sheet {
    pointer-events: auto;
    position: absolute;
    z-index: 21;
    border-radius: 20px;
    padding: 14px;
    background: var(--pg-glass-strong, rgba(255, 255, 255, 0.94));
    border: 1px solid var(--pg-line, rgba(12, 16, 24, 0.1));
    backdrop-filter: var(--pg-blur, saturate(1.5) blur(26px));
    -webkit-backdrop-filter: var(--pg-blur, saturate(1.5) blur(26px));
    box-shadow: 0 30px 70px -30px rgba(0, 0, 0, 0.75), inset 0 1px 0 rgba(255, 255, 255, 0.7);
    color: var(--pg-ink, #0e1218);
    display: flex;
    flex-direction: column;
    min-width: 0;
    /* Part 10 — clamp the sheet inside the viewport with a hard max-height so
       it NEVER overflows the top/right edges; the body scrolls internally. */
    max-height: calc(100dvh - 32px - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px));
    animation: glass-sheet-in 220ms var(--pg-ease, cubic-bezier(0.22, 0.61, 0.36, 1));
  }
  .glass-sheet.closing { animation: glass-sheet-out 90ms var(--pg-ease, ease-out) forwards; }
  /* Corner anchors. 'left' = below the top-left server pill; 'right' = above
     the bottom bar's right end (mockup v3 geometry: 16px / 60px top; 74px
     above the shell bottom). */
  .glass-sheet.left { left: max(16px, env(safe-area-inset-left, 0px)); top: calc(60px + env(safe-area-inset-top, 0px)); max-width: calc(100vw - 32px - env(safe-area-inset-left, 0px) - env(safe-area-inset-right, 0px)); }
  .glass-sheet.right { right: max(16px, env(safe-area-inset-right, 0px)); bottom: calc(74px + env(safe-area-inset-bottom, 0px)); top: auto; max-width: calc(100vw - 32px - env(safe-area-inset-left, 0px) - env(safe-area-inset-right, 0px)); max-height: min(400px, calc(100dvh - 96px - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px))); }

  .sheet-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 10px; padding: 0 4px; }
  .sheet-head-copy { display: flex; flex-direction: column; min-width: 0; }
  .sheet-head h3 { font-size: 13.5px; font-weight: 650; color: inherit; line-height: 1.2; }
  .sheet-head .sub { font-family: 'Azeret Mono', ui-monospace, monospace; font-size: 10px; color: var(--pg-ink-deep, #8b95a3); letter-spacing: 0.1em; text-transform: uppercase; margin-top: 3px; }
  .sheet-close {
    display: grid; place-items: center; flex: 0 0 auto;
    width: 30px; height: 30px; border: 0; border-radius: 9px;
    color: var(--pg-ink, #0e1218); background: rgba(12, 16, 24, 0.06);
    cursor: pointer; transition: background 0.14s var(--pg-ease, ease-out);
  }
  .sheet-close:hover { background: rgba(12, 16, 24, 0.12); }
  .sheet-close:focus-visible { outline: 2px solid var(--pg-accent-ink, #c81f52); outline-offset: 2px; }

  .sheet-body { min-width: 0; min-height: 0; }
  .glass-sheet.scroll-body .sheet-body { overflow-y: auto; overscroll-behavior: contain; -webkit-overflow-scrolling: touch; max-height: 100%; }
  .sheet-body::-webkit-scrollbar { width: 5px; }
  .sheet-body::-webkit-scrollbar-thumb { background: rgba(12, 16, 24, 0.18); border-radius: 99px; }

  @keyframes glass-sheet-in { from { opacity: 0; transform: translateY(10px) scale(0.985); } to { opacity: 1; transform: none; } }
  @keyframes glass-sheet-out { to { opacity: 0; transform: translateY(6px) scale(0.99); } }
  @keyframes glass-scrim-in { from { opacity: 0; } to { opacity: 1; } }
  @keyframes glass-scrim-out { to { opacity: 0; } }

  /* Landscape phones: the sheet SHRINKS (tighter corner offsets + caps) and
     scrolls — it can never overflow the short viewport. */
  @media (orientation: landscape) and (max-height: 560px) {
    .glass-sheet.left { top: 52px; left: 10px; }
    .glass-sheet.right { right: 10px; bottom: 60px; top: auto; max-height: calc(100dvh - 80px - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px)); }
    .glass-sheet.scroll-body .sheet-body { max-height: calc(100% - 100px); }
  }
  @media (prefers-reduced-transparency: reduce) {
    .glass-sheet { background: rgba(250, 250, 252, 0.98); backdrop-filter: none; -webkit-backdrop-filter: none; }
  }
  @media (prefers-contrast: more) {
    .glass-sheet { border-color: rgba(12, 16, 24, 0.28); }
  }
  @media (prefers-reduced-motion: reduce) {
    .glass-sheet, .glass-scrim { animation-duration: 0.001ms; }
    .glass-sheet.closing, .glass-scrim.closing { animation: glass-fade-out 0.001ms forwards; }
  }
  @keyframes glass-fade-out { to { opacity: 0; } }
</style>
