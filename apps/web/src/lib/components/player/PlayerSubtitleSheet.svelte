<script lang="ts">
  // Subtitle Settings sheet — focused player fixes (Issues 1+2+3, 2026-10).
  //
  // ONE Mavero-styled surface combining:
  //   * track selection (Off + every REAL track — never fabricated options);
  //   * Subtitle Sync / Offset — ±0.5 s steps, live value display, an
  //     obvious reset-to-zero, and the convention spelled out
  //     ("+ delays · − shows earlier");
  //   * Text size (stepper, bounded), Vertical position (bottom→top slider),
  //     Text colour (fixed preset swatches), Border style
  //     (None/Outline/Shadow/Box);
  //   * Reset — restores the default appearance AND offset.
  //
  // Focused-fix Issue 2 (2026-10): the sheet is now organised into TWO
  // tabs — Languages (the default) and Settings — so the user reaches
  // subtitle sync / appearance with ONE tap, regardless of how many
  // subtitle tracks the source exposes (a source like Swapped ships
  // 15+ languages and used to force a long scroll to reach sync). Tab
  // state is pure local UI state — switching tabs NEVER resets the
  // selected subtitle track or unsaved/current preferences; the parent
  // shell stays the single source of truth for both. The existing
  // PlayerOptionSheet chrome (dialog semantics, focus trap+restore,
  // Escape/outside-click, safe-area, independent scroll) is reused
  // unchanged.
  import { Check, RotateCcw, Settings2, Languages } from 'lucide-svelte';
  import PlayerOptionSheet from './PlayerOptionSheet.svelte';
  import type { PlayerSubtitleTrack } from '$lib/shared/player';
  import {
    DEFAULT_SUBTITLE_PREFERENCES,
    SUBTITLE_COLOR_PRESETS,
    SUBTITLE_OFFSET,
    SUBTITLE_POSITION,
    SUBTITLE_SIZE_SCALE,
    formatSubtitleOffset,
    stepSubtitleOffset,
    stepSubtitleSize,
    type SubtitleBorderStyle,
    type SubtitleColorKey,
    type SubtitlePreferences,
  } from '$lib/client/player/subtitles/subtitle-preferences';

  // Player redesign (approved concept, round 50): the sheet is an ANCHORED
  // POPOVER — the `anchor` prop is the trigger chip, the placement and the
  // surface come from the shared PlayerOptionSheet shell (popoverAnchor
  // action + the single-blur-layer frosted surface), and `closing` rides the
  // parent's 90ms exit animation. The tabs, source selector and every
  // control below are unchanged — restyled only (hairline dividers,
  // small-caps labels).
  export let tracks: PlayerSubtitleTrack[] = [];
  export let selectedSubtitle = '';
  /** Honest feature-state text ('Checking subtitles…' / 'No subtitles available' / 'Subtitles unavailable'). */
  export let notice = '';
  /** The trigger chip the popover anchors to (round 50). */
  export let anchor: HTMLElement | null = null;
  /** True while the parent runs the 90ms exit animation (round 50). */
  export let closing = false;
  export let prefs: SubtitlePreferences = DEFAULT_SUBTITLE_PREFERENCES;
  export let onSubtitle: (url: string) => void = () => {};
  export let onPrefs: (next: SubtitlePreferences) => void = () => {};
  export let onClose: () => void = () => {};

  // Issue 2: tab state is purely local — switching tabs does NOT touch the
  // selected track or does NOT re-render the parent's prefs. The default
  // tab is Languages (the most common action).
  type SubtitleTab = 'languages' | 'settings';
  let activeTab: SubtitleTab = 'languages';

  // Round 36 E / Round 42/45/53 — subtitle source selector. Tracks with
  // origin: 'vidstream' are grouped under the "Vidstream" source, tracks
  // Subtitle source labels: the origin tag stamped by the adapter that produced
  // the track.
  const subtitleSourceLabels: Record<string, string> = { vidstream: 'Vidstream' };
  $: subtitleSources = [...new Set(tracks.map((t) => t.origin ?? 'default'))];
  let activeSubtitleSource = 'all';
  $: filteredTracks = activeSubtitleSource === 'all'
    ? tracks
    : tracks.filter((t) => (t.origin ?? 'default') === activeSubtitleSource);

  function trackLabel(track: PlayerSubtitleTrack, index: number): string {
    return track.label ?? track.language ?? `Track ${index + 1}`;
  }

  const BORDER_OPTIONS: ReadonlyArray<{ key: SubtitleBorderStyle; label: string }> = [
    { key: 'none', label: 'None' },
    { key: 'outline', label: 'Outline' },
    { key: 'shadow', label: 'Shadow' },
    { key: 'box', label: 'Box' },
  ];

  function positionValueText(value: number): string {
    if (value <= 0) return 'Bottom';
    if (value >= 100) return 'Top';
    return `${Math.round(value)}% from bottom`;
  }

  $: sizePercent = `${Math.round(prefs.sizeScale * 100)}%`;
  $: offsetAtMin = prefs.offsetSeconds <= SUBTITLE_OFFSET.min;
  $: offsetAtMax = prefs.offsetSeconds >= SUBTITLE_OFFSET.max;
  $: sizeAtMin = prefs.sizeScale <= SUBTITLE_SIZE_SCALE.min;
  $: sizeAtMax = prefs.sizeScale >= SUBTITLE_SIZE_SCALE.max;
</script>

<PlayerOptionSheet title="Sync & style" {anchor} {closing} {onClose}>
  <!-- Part 6 — the sheet is now the ADVANCED subtitle surface ONLY: sync/
       offset, vertical position, text colour, border/outline, reset. The
       Language + Size + Background controls that used to live here were
       DUPLICATES of the Settings sheet's rows — they are stripped. No tab
       header (one surface). -->
  <div class="tab-panel">
    <!-- Section: Subtitle Sync / Offset. Positive = LATER (the convention
         is stated verbatim next to the control). -->
    <div class="section-label" id="mav-sub-sync-label">Subtitle sync</div>
    <div class="control-row">
      <span class="control-copy" id="mav-sub-offset-label">Offset</span>
      <div class="stepper" role="group" aria-labelledby="mav-sub-offset-label">
        <button class="step-button" type="button" aria-label="Show subtitles 0.5 seconds earlier" disabled={offsetAtMin} onclick={() => onPrefs({ ...prefs, offsetSeconds: stepSubtitleOffset(prefs.offsetSeconds, -1) })}>&minus;0.5s</button>
        <span class="step-value" aria-live="polite">{formatSubtitleOffset(prefs.offsetSeconds)}</span>
        <button class="step-button" type="button" aria-label="Delay subtitles 0.5 seconds later" disabled={offsetAtMax} onclick={() => onPrefs({ ...prefs, offsetSeconds: stepSubtitleOffset(prefs.offsetSeconds, 1) })}>+0.5s</button>
        <button class="mini-reset" type="button" aria-label="Reset subtitle offset to zero" disabled={prefs.offsetSeconds === 0} onclick={() => onPrefs({ ...prefs, offsetSeconds: 0 })}><RotateCcw size={13} /></button>
      </div>
    </div>
    <p class="hint">Positive delays subtitles &middot; negative shows them earlier</p>

    <!-- Section: vertical position (clear bottom→top semantics). -->
    <div class="section-label" id="mav-sub-pos-label">Vertical position</div>
    <div class="control-row slider-row">
      <span class="slider-bound">Bottom</span>
      <input class="pos-slider" type="range" min={SUBTITLE_POSITION.min} max={SUBTITLE_POSITION.max} step={SUBTITLE_POSITION.step} value={prefs.position} aria-labelledby="mav-sub-pos-label" aria-valuetext={positionValueText(prefs.position)} oninput={(event) => onPrefs({ ...prefs, position: Number((event.currentTarget as HTMLInputElement).value) })} />
      <span class="slider-bound">Top</span>
    </div>

    <!-- Section: text colour (fixed presets only). -->
    <div class="section-label" id="mav-sub-color-label">Colour</div>
    <div class="swatch-row" role="group" aria-labelledby="mav-sub-color-label">
      {#each SUBTITLE_COLOR_PRESETS as preset (preset.key)}
        <button class="swatch" class:selected={prefs.color === preset.key} type="button" style={`background: ${preset.hex}`} aria-label={`Subtitle colour ${preset.label}`} aria-pressed={prefs.color === preset.key} onclick={() => onPrefs({ ...prefs, color: preset.key as SubtitleColorKey })}>
          {#if prefs.color === preset.key}<Check size={13} />{/if}
        </button>
      {/each}
    </div>

    <!-- Section: border / outline (None / Outline / Shadow / Box). -->
    <div class="section-label" id="mav-sub-border-label">Border / outline</div>
    <div class="segmented" role="group" aria-labelledby="mav-sub-border-label">
      {#each BORDER_OPTIONS as option (option.key)}
        <button class="segment" class:selected={prefs.borderStyle === option.key} type="button" aria-pressed={prefs.borderStyle === option.key} onclick={() => onPrefs({ ...prefs, borderStyle: option.key })}>{option.label}</button>
      {/each}
    </div>

    <!-- Section: reset everything (appearance + offset). -->
    <button class="reset-all" type="button" onclick={() => onPrefs({ ...DEFAULT_SUBTITLE_PREFERENCES })}><RotateCcw size={14} /> Reset subtitle settings</button>
  </div>
</PlayerOptionSheet>

<style>
  /* Issue 2: two-tab header. The tabs use the same Mavero dark/cinematic
     surface as the rest of the sheet — no second unrelated modal, no
     browser-default dropdown. They sit ABOVE the active tab body and
     never reset the selected track or current prefs. */
  .tab-row {
    display: flex;
    gap: 4px;
    padding: 6px 6px 10px;
    border-bottom: 1px solid var(--pg-line-soft, rgba(12, 16, 24, 0.07));
    margin-bottom: 4px;
  }
  .tab {
    flex: 1 1 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-height: 38px;
    border: 1px solid var(--pg-line, rgba(12, 16, 24, 0.1));
    border-radius: 10px;
    color: var(--pg-ink-dim, #5b6573);
    background: rgba(12, 16, 24, 0.04);
    cursor: pointer;
    font: inherit;
    font-size: 0.6rem;
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    transition: border-color var(--motion-fast) var(--ease-out), background var(--motion-fast) var(--ease-out), color var(--motion-fast) var(--ease-out);
  }
  .tab:hover, .tab:focus-visible {
    border-color: var(--pg-line, rgba(12, 16, 24, 0.1));
    background: rgba(255, 77, 125, 0.13);
    color: var(--pg-ink, #0e1218);
    outline: none;
  }
  .tab.active {
    border-color: var(--pg-accent, #ff4d7d);
    background: rgba(255, 77, 125, 0.13);
    color: var(--pg-ink, #0e1218);
    box-shadow: 0 0 0 1px var(--accent-soft);
  }
  .tab:focus-visible {
    outline: 2px solid var(--pg-accent-ink, #c81f52);
    outline-offset: 2px;
  }
  .tab-panel {
    display: flex;
    flex-direction: column;
    min-height: 0;
  }
  .section-label { color: var(--pg-ink-deep, #8b95a3); font-family: 'Azeret Mono', ui-monospace, monospace; font-size: 9.5px; font-weight: 700; letter-spacing: 0.16em; text-transform: uppercase; padding: 12px 6px 6px; border-top: 1px solid var(--pg-line-soft, rgba(12, 16, 24, 0.07)); margin-top: 8px; }
  .section-label:first-child { border-top: 0; margin-top: 0; padding-top: 4px; }
  .track-list { display: grid; gap: 3px; }
  .track-row { display: flex; align-items: center; gap: 11px; min-height: 46px; border: 1px solid transparent; border-radius: 10px; padding: 7px 12px; color: var(--pg-ink-dim, #5b6573); background: transparent; cursor: pointer; text-align: left; font: inherit; }
  .track-row:hover, .track-row:focus-visible, .track-row.selected { border-color: var(--pg-line, rgba(12, 16, 24, 0.1)); background: rgba(255, 77, 125, 0.13); }
  .track-row.selected { color: var(--pg-ink, #0e1218); }
  .row-mark { display: grid; flex: 0 0 22px; place-items: center; width: 22px; height: 22px; color: var(--pg-ink-deep, #8b95a3); }
  .track-row.selected .row-mark { border: 1px solid var(--pg-line, rgba(12, 16, 24, 0.1)); border-radius: 50%; color: var(--pg-accent, #ff4d7d); }
  .row-copy { min-width: 0; }
  .row-copy strong { display: block; color: var(--pg-ink, #0e1218); font-size: 0.72rem; overflow-wrap: anywhere; }
  .row-copy small { display: block; margin-top: 2px; color: var(--pg-ink-deep, #8b95a3); font-size: 0.55rem; }
  .notice-row { min-height: 40px; display: flex; align-items: center; padding: 7px 12px; color: var(--pg-ink-deep, #8b95a3); font-size: 0.64rem; }
  .control-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; min-height: 44px; padding: 0 6px; }
  .control-copy { color: var(--pg-ink, #0e1218); font-size: 0.68rem; font-variant-numeric: tabular-nums; }
  .stepper { display: inline-flex; align-items: center; gap: 6px; }
  .step-button { display: inline-grid; place-items: center; min-width: 44px; min-height: 38px; border: 1px solid var(--pg-line, rgba(12, 16, 24, 0.1)); border-radius: 10px; color: var(--pg-ink, #0e1218); background: rgba(12, 16, 24, 0.06); cursor: pointer; font: inherit; font-size: 0.6rem; font-weight: 600; font-variant-numeric: tabular-nums; }
  .step-button:hover:not(:disabled), .step-button:focus-visible { border-color: var(--pg-accent, #ff4d7d); background: rgba(255, 77, 125, 0.13); }
  .step-button:disabled { opacity: 0.4; cursor: default; }
  .step-value { min-width: 58px; text-align: center; color: var(--pg-accent, #ff4d7d); font-size: 0.74rem; font-weight: 700; font-variant-numeric: tabular-nums; }
  .mini-reset { display: inline-grid; place-items: center; width: 34px; height: 34px; border: 1px solid var(--pg-line, rgba(12, 16, 24, 0.1)); border-radius: 10px; color: var(--pg-ink-deep, #8b95a3); background: rgba(12, 16, 24, 0.04); cursor: pointer; }
  .mini-reset:hover:not(:disabled), .mini-reset:focus-visible { border-color: var(--pg-line, rgba(12, 16, 24, 0.1)); color: var(--pg-ink, #0e1218); }
  .mini-reset:disabled { opacity: 0.4; cursor: default; }
  .size-preview { display: grid; place-items: center; min-width: 44px; height: 38px; color: var(--pg-ink, #0e1218); font-weight: 700; }
  .hint { margin: 2px 6px 0; color: var(--pg-ink-deep, #8b95a3); font-size: 0.55rem; }
  .slider-row { gap: 8px; }
  .slider-bound { color: var(--pg-ink-deep, #8b95a3); font-size: 0.55rem; white-space: nowrap; }
  .pos-slider { flex: 1; min-width: 0; accent-color: var(--pg-accent, #ff4d7d); }
  .swatch-row { display: flex; flex-wrap: wrap; gap: 8px; padding: 2px 6px; }
  .swatch { display: grid; place-items: center; width: 36px; height: 36px; border: 2px solid var(--pg-line, rgba(12, 16, 24, 0.1)); border-radius: 50%; color: #111; cursor: pointer; }
  .swatch:hover, .swatch:focus-visible { border-color: var(--pg-ink, #0e1218); }
  .swatch.selected { border-color: var(--pg-accent, #ff4d7d); box-shadow: 0 0 0 2px rgba(255, 77, 125, 0.2); }
  .segmented { display: flex; flex-wrap: wrap; gap: 5px; padding: 2px 6px; }
  .segment { display: inline-flex; align-items: center; justify-content: center; min-height: 38px; padding: 0 12px; border: 1px solid var(--pg-line, rgba(12, 16, 24, 0.1)); border-radius: 10px; color: var(--pg-ink-dim, #5b6573); background: rgba(12, 16, 24, 0.04); cursor: pointer; font: inherit; font-size: 0.6rem; font-weight: 600; }
  .segment:hover, .segment:focus-visible { border-color: var(--pg-line, rgba(12, 16, 24, 0.1)); background: rgba(255, 77, 125, 0.13); color: var(--pg-ink, #0e1218); }
  .segment.selected { border-color: var(--pg-accent, #ff4d7d); background: rgba(255, 77, 125, 0.13); color: var(--pg-ink, #0e1218); }
  .reset-all { display: inline-flex; align-items: center; gap: 7px; min-height: 42px; margin: 14px 6px 2px; border: 1px solid var(--pg-line, rgba(12, 16, 24, 0.1)); border-radius: 10px; padding: 0 14px; color: var(--pg-ink, #0e1218); background: rgba(12, 16, 24, 0.06); cursor: pointer; font: inherit; font-size: 0.62rem; font-weight: 600; }
  .reset-all:hover, .reset-all:focus-visible { border-color: var(--pg-accent, #ff4d7d); background: rgba(255, 77, 125, 0.13); }
  /* Round 36 E — subtitle source tabs */
  .source-tabs { display: flex; gap: 4px; padding: 4px; margin-bottom: 8px; border-bottom: 1px solid var(--pg-line-soft, rgba(12, 16, 24, 0.07)); }
  .source-tab { flex: 1 1 auto; min-height: 36px; padding: 6px 12px; border: 1px solid transparent; border-radius: 10px; color: var(--pg-ink-dim, #5b6573); background: transparent; font: inherit; font-size: .72rem; font-weight: 700; cursor: pointer; text-align: center; }
  .source-tab:hover, .source-tab:focus-visible { border-color: var(--pg-line, rgba(12, 16, 24, 0.1)); background: rgba(255, 77, 125, 0.13); }
  .source-tab.active { color: var(--pg-ink, #0e1218); border-color: var(--pg-accent, #ff4d7d); background: rgba(255, 77, 125, 0.13); }
  /* Round 51 (Phase 4 — keyboard focus): every control inside the subtitle
     popover joins the focus ring system — 2px solid white, 2px offset, each
     element's own radius (browsers round outlines to the element's
     border-radius). */
  .source-tab:focus-visible, .track-row:focus-visible, .step-button:focus-visible, .mini-reset:focus-visible, .swatch:focus-visible, .segment:focus-visible, .reset-all:focus-visible { outline: 2px solid var(--pg-accent-ink, #c81f52); outline-offset: 2px; }
  /* Round 51 (Phase 4 — preferences): more contrast → the sheet's internal
     hairlines bump to the same 0.28 white the chips/popover border use
     (reduced transparency is handled by the popover surface itself). */
  @media (prefers-contrast: more) {
    .tab-row, .section-label, .source-tabs { border-color: rgba(12, 16, 24, 0.28); }
  }
</style>
