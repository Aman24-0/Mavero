<script lang="ts">
  // Player v3 Part 7 — a reusable INLINE scroll picker for multi-option rows.
  //
  // Expands IN THE SAME ROW (no new sheet, no modal, transparent background):
  //   * three visible lines — the previous option above (faded), the selected
  //     centred and solid, the next below (faded);
  //   * mouse wheel scrolls (PC), touch drag scrolls (phone), click/tap on a
  //     line selects it;
  //   * keyboard: ArrowUp/ArrowDown moves the highlight, Enter selects,
  //     Escape collapses;
  //   * tapping outside (or Escape) collapses the picker.
  //
  // Used by every multi-option settings row (Speed, Language, Size,
  // Background, Aspect, Audio track). Toggle switches + the Scaling segmented
  // control keep their own behaviour.
  import { onDestroy } from 'svelte';
  import { browser } from '$app/environment';
  import { ChevronDown } from 'lucide-svelte';

  export let label = '';
  // A lucide icon component constructor (typed loosely — it is a presentation
  // prop rendered via <svelte:component this={icon} size strokeWidth />).
  // svelte-ignore ts-no-explicit-any -- presentation prop: a lucide icon component
  export let icon: any = null;
  /** The option list (display labels). */
  export let options: string[] = [];
  /** The currently-selected option (a display label). */
  export let selected = '';
  /** Fires with the new display label when the user selects. */
  export let onSelect: (value: string) => void = () => {};
  /** When true the row is non-interactive (e.g. the audio row for a 'split'\n     server). The picker never opens. */
  export let disabled = false;

  let expanded = false;
  // The highlighted index while the picker is open (drives the 3-line wheel).
  // Defaults to the selected option's index.
  $: selectedIndex = Math.max(0, options.indexOf(selected));
  let highlightIndex = selectedIndex;

  function open(): void {
    if (disabled || options.length === 0) return;
    highlightIndex = selectedIndex;
    expanded = true;
  }
  function collapse(): void { expanded = false; }
  function toggle(): void { expanded ? collapse() : open(); }

  function clampIndex(i: number): number {
    if (options.length === 0) return 0;
    return ((i % options.length) + options.length) % options.length;
  }
  function step(delta: number): void { highlightIndex = clampIndex(highlightIndex + delta); }
  function commit(i: number): void {
    const value = options[i];
    if (value !== undefined && value !== selected) onSelect(value);
    collapse();
  }

  function onWheel(event: WheelEvent): void {
    if (!expanded) return;
    event.preventDefault();
    step(event.deltaY > 0 ? 1 : -1);
  }

  // Touch drag: track the start Y, step on each ~28px of vertical drag.
  let touchStartY: number | null = null;
  let touchAccum = 0;
  const TOUCH_STEP_PX = 28;
  function onTouchStart(event: TouchEvent): void {
    if (!expanded) return;
    touchStartY = event.touches[0]?.clientY ?? null;
    touchAccum = 0;
  }
  function onTouchMove(event: TouchEvent): void {
    if (!expanded || touchStartY === null) return;
    const y = event.touches[0]?.clientY ?? touchStartY;
    const delta = touchStartY - y;
    touchAccum += delta - (touchAccum % TOUCH_STEP_PX);
    const whole = Math.trunc((touchStartY - y) / TOUCH_STEP_PX);
    if (whole !== 0) {
      step(whole);
      touchStartY = y;
    }
  }

  function onKeydown(event: KeyboardEvent): void {
    if (!expanded) return;
    if (event.key === 'ArrowDown') { event.preventDefault(); step(1); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); step(-1); }
    else if (event.key === 'Enter') { event.preventDefault(); commit(highlightIndex); }
    else if (event.key === 'Escape') { event.preventDefault(); collapse(); }
  }

  // Outside-tap collapses: a window pointerdown that is NOT inside the picker.
  let rootEl: HTMLElement | undefined;
  function onWindowPointerDown(event: PointerEvent): void {
    if (!expanded || !rootEl) return;
    if (event.target instanceof Node && !rootEl.contains(event.target)) collapse();
  }
  $: if (browser) {
    if (expanded) window.addEventListener('pointerdown', onWindowPointerDown, true);
    else window.removeEventListener('pointerdown', onWindowPointerDown, true);
  }
  onDestroy(() => { if (browser) window.removeEventListener('pointerdown', onWindowPointerDown, true); });

  // The three visible wheel lines: previous, current, next (wrapped).
  $: prevLabel = options.length ? options[clampIndex(highlightIndex - 1)] : '';
  $: curLabel = options.length ? options[highlightIndex] : '';
  $: nextLabel = options.length ? options[clampIndex(highlightIndex + 1)] : '';
</script>

<div class="inline-picker" bind:this={rootEl}>
  <button class="srow" type="button" aria-haspopup="listbox" aria-expanded={expanded} aria-label={`${label}: ${selected} — click to change`} {disabled} onclick={toggle}>
    {#if icon}<span class="si"><svelte:component this={icon} size={17} strokeWidth={1.7} aria-hidden="true" /></span>{/if}
    <span class="sl">{label}</span>
    <span class="sv">{selected}</span>
    <span class="chev" class:open={expanded} aria-hidden="true"><ChevronDown size={13} strokeWidth={2.2} /></span>
  </button>
  {#if expanded}
    <div class="wheel" role="listbox" aria-label={label} tabindex="0" onwheel={onWheel} ontouchstart={onTouchStart} ontouchmove={onTouchMove} onkeydown={onKeydown}>
      <button class="wheel-line faded" type="button" tabindex="-1" aria-hidden="true" onclick={() => step(-1)}>{prevLabel}</button>
      <button class="wheel-line cur" type="button" aria-selected="true" onclick={() => commit(highlightIndex)}>{curLabel}</button>
      <button class="wheel-line faded" type="button" tabindex="-1" aria-hidden="true" onclick={() => step(1)}>{nextLabel}</button>
    </div>
  {/if}
</div>

<style>
  .inline-picker { position: relative; }
  .srow {
    display: flex; align-items: center; gap: 10px; padding: 8px 9px; border-radius: 10px;
    cursor: pointer; border: 0; background: transparent; color: var(--pg-ink, #0e1218);
    font: inherit; text-align: left; width: 100%;
    transition: background 0.14s var(--pg-ease, ease-out);
  }
  .srow:hover:not(:disabled) { background: rgba(12, 16, 24, 0.06); }
  .srow:focus-visible { outline: 2px solid var(--pg-accent-ink, #c81f52); outline-offset: 1px; }
  .srow:disabled { cursor: default; opacity: 0.75; }
  .si { width: 17px; height: 17px; color: var(--pg-ink-dim, #5b6573); flex: 0 0 auto; display: inline-flex; align-items: center; }
  .sl { font-size: 12.5px; font-weight: 550; }
  .sv { margin-left: auto; font-family: 'Azeret Mono', ui-monospace, monospace; font-size: 11px; color: var(--pg-ink-deep, #8b95a3); flex: 0 0 auto; }
  .chev { flex: 0 0 auto; color: var(--pg-ink-deep, #8b95a3); display: inline-flex; align-items: center; transition: transform 0.18s var(--pg-ease, ease-out); }
  .chev.open { transform: rotate(180deg); }

  /* The 3-line wheel — transparent background, no border, no shadow (it sits
     inside the settings sheet's glass surface). The centred line is solid;
     the prev/next lines are faded. */
  .wheel { display: flex; flex-direction: column; align-items: stretch; gap: 0; padding: 2px 9px 6px 26px; outline: none; }
  .wheel:focus-visible { outline: 2px solid var(--pg-accent-ink, #c81f52); outline-offset: 1px; border-radius: 8px; }
  .wheel-line {
    border: 0; background: transparent; color: var(--pg-ink-deep, #8b95a3); font: inherit;
    font-size: 12px; font-weight: 500; padding: 6px 8px; text-align: right; cursor: pointer;
    transition: color 0.12s var(--pg-ease, ease-out), background 0.12s var(--pg-ease, ease-out);
    line-height: 1.3;
  }
  .wheel-line.faded { opacity: 0.5; font-size: 11px; }
  .wheel-line.faded:hover { opacity: 0.85; }
  .wheel-line.cur { color: var(--pg-ink, #0e1218); font-size: 13px; font-weight: 650; }
  .wheel-line.cur:hover, .wheel-line.cur:focus-visible { background: rgba(255, 77, 125, 0.13); color: var(--pg-accent-ink, #c81f52); }
  .wheel-line:focus-visible { outline: none; }

  @media (prefers-reduced-motion: reduce) {
    .srow, .wheel-line, .chev { transition: none; }
  }
</style>
