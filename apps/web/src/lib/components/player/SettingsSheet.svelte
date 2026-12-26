<script lang="ts">
  // Player v3 concept port — the SETTINGS SHEET (grouped), opened from the
  // bottom-bar gear.
  //
  //   Playback   : Speed                        ← QUALITY IS NOT HERE (it
  //                                               lives in the SERVER sheet)
  //   Subtitles  : on/off · Language · Size · Background (+ Sync & style)
  //   Video      : Scaling [Fit | Fill | Stretch] segmented · Aspect ratio
  //               (Original / 16:9 / 4:3 / 2.39:1) — letterboxes the direct
  //               video to the chosen aspect (CSS-only; embeds own their
  //               surface, so the control is direct-source only).
  //   Audio      : Audio track — FOLLOWS THE SERVER KIND
  //   Behaviour  : Autoplay next · Skip intro · Auto quality
  //
  // The AUDIO row rule (the port's key new rule):
  //   * 'split' server (one URL per language) → the row is STATIC, reads
  //     "Default (from source)" and carries the note "This server returns
  //     one URL per language — pick the language in Source."
  //   * 'hls' server (one stream with a quality ladder + multiple audio
  //     tracks) → the row is CLICKABLE, cycles the REAL engine tracks, and
  //     carries the note "Single HLS stream with multiple audio tracks —
  //     switch here."
  //   Switching servers updates the row immediately (the kind derives from
  //   the engine's live audio-track surface).
  //
  // DEVIATIONS from the mockup (stated in the port report, never silent):
  //   * Aspect ratio row — OMITTED: the player has no real aspect-ratio
  //     control; a cycling row with no effect would be a dead control.
  //     Scaling (object-fit) covers the video-geometry use case.
  //   * Volume boost row — OMITTED: HTMLMediaElement volume caps at 1.0 and
  //     the player has no Web-Audio gain graph; a boost row would be dead.
  //   * "Sync & style" row — ADDED (not in the mockup) so the existing rich
  //     subtitle sheet (sync offset, position, colour, border) is not lost.
  import PlayerGlassSheet from './PlayerGlassSheet.svelte';
  import InlinePicker from './InlinePicker.svelte';
  import { AudioLines, Captions, ChevronRight, Gauge, Maximize2, Play, SkipForward, Sparkles, Languages, Type, Settings2 } from 'lucide-svelte';
  import { playbackSpeeds } from '$lib/shared/player';
  import type { PlayerAudioTrackOption, PlayerSubtitleTrack } from '$lib/shared/player';
  import { cleanSubtitleLanguageName, SUBTITLE_LANGUAGE_FALLBACK } from '$lib/shared/subtitle-language';
  import {
    DEFAULT_SUBTITLE_PREFERENCES,
    SUBTITLE_SIZE_SCALE,
    type SubtitleBorderStyle,
    type SubtitlePreferences,
  } from '$lib/client/player/subtitles/subtitle-preferences';

  export let playbackRate = 1;
  export let onPlaybackRate: (value: number) => void = () => {};
  export let subtitles: PlayerSubtitleTrack[] = [];
  export let selectedSubtitle = '';
  export let subtitleNotice = '';
  export let onSubtitle: (url: string) => void = () => {};
  export let subtitlePrefs: SubtitlePreferences = DEFAULT_SUBTITLE_PREFERENCES;
  export let onSubtitlePreferences: (prefs: SubtitlePreferences) => void = () => {};
  /** Opens the existing rich subtitle sheet — sync offset, position, colour
   *  AND (FIX 3) the full language picker. */
  export let onOpenAdvancedSubtitles: () => void = () => {};
  /** FIX 3 — the Language row opens the subtitle sheet (all available
   *  subtitles, grouped by language). Same surface as Sync & style. */
  export let onOpenSubtitleSheet: () => void = () => {};
  export let displayMode: 'fit' | 'fill' | 'stretch' = 'fit';
  export let onDisplayMode: (mode: 'fit' | 'fill' | 'stretch') => void = () => {};
  // v3 — Aspect ratio: cycles Original / 16:9 / 4:3 / 2.39:1. 'original' = the
  // video's native aspect (no letterbox); any other value letterboxes the
  // direct video to that aspect via a CSS class on the player root.
  export let aspectOverride: 'original' | '16/9' | '4/3' | '2.39/1' = 'original';
  export let onAspectOverride: (value: 'original' | '16/9' | '4/3' | '2.39/1') => void = () => {};
  // FIX 1: Play UI theme — 'dark' (default) or 'light'.
  export let playerTheme: 'dark' | 'light' = 'dark';
  export let onPlayerTheme: (value: 'dark' | 'light') => void = () => {};
  /** 'split' = audio decided by the Source column; 'hls' = real engine tracks. */
  export let audioKind: 'split' | 'hls' = 'split';
  export let audioTracks: PlayerAudioTrackOption[] = [];
  export let selectedAudioTrack: number | null = null;
  export let onAudioTrack: (index: number) => void = () => {};
  export let autoplayNext = false;
  export let onAutoplayNext: (value: boolean) => void = () => {};
  export let skipIntro = false;
  export let onSkipIntro: (value: boolean) => void = () => {};
  /** Pressed state of the AUTO quality selection (engine AUTO id / stream ''). */
  export let autoQuality = false;
  export let onAutoQuality: () => void = () => {};
  export let anchor: HTMLElement | null = null;
  export let closing = false;
  export let onClose: () => void = () => {};
  export let onOpenChange: (open: boolean) => void = () => {};

  // ----- Playback: Speed — FIX 4, segmented CHIP selection (no scroll list) -----
  $: speedOptions = playbackSpeeds.map((speed) => `${speed}x`);
  $: speedSelected = `${playbackRate}x`;
  function selectSpeed(value: string): void {
    const numeric = parseFloat(value);
    if (Number.isFinite(numeric)) onPlaybackRate(numeric);
  }

  // Subtitle group (FIX 3 — the Language row shows ONLY the clean language
  // name and OPENS the subtitle sheet; no inline scroll list, no raw labels).
  $: subtitleOn = selectedSubtitle !== '';
  $: selectedSubtitleTrack = selectedSubtitle ? subtitles.find((track) => track.url === selectedSubtitle) : null;
  $: subtitleLanguageValue = subtitles.length === 0
    ? (subtitleNotice || 'None')
    : (selectedSubtitleTrack
      ? (cleanSubtitleLanguageName(selectedSubtitleTrack) || SUBTITLE_LANGUAGE_FALLBACK)
      : (subtitleOn ? SUBTITLE_LANGUAGE_FALLBACK : 'Off'));
  function toggleSubtitles(): void {
    if (subtitles.length === 0) return;
    if (subtitleOn) onSubtitle('');
    else onSubtitle(subtitles[0]?.url ?? '');
  }
  // Size: four honest steps inside the SANITIZED bounds (0.7–1.6).
  // FIX 4 — segmented CHIP selection (no scroll list).
  const SIZE_STEPS: ReadonlyArray<{ value: number; label: string }> = [
    { value: 0.8, label: 'Small' },
    { value: 1, label: 'Medium' },
    { value: 1.3, label: 'Large' },
    { value: 1.6, label: 'XL' },
  ];
  $: sizeSelected = SIZE_STEPS.find((step) => Math.abs(step.value - subtitlePrefs.sizeScale) < 0.001)?.label ?? `${Math.round(subtitlePrefs.sizeScale * 100)}%`;
  function selectSubtitleSize(label: string): void {
    const step = SIZE_STEPS.find((s) => s.label === label);
    if (!step) return;
    const clamped = Math.min(SUBTITLE_SIZE_SCALE.max, Math.max(SUBTITLE_SIZE_SCALE.min, step.value));
    onSubtitlePreferences({ ...subtitlePrefs, sizeScale: clamped });
  }
  // Background: REMOVED from the Settings sheet (Part 6) — it duplicated the
  // subtitle sheet's Border/outline control (same `borderStyle` pref). The
  // subtitle sheet's Border/outline (4 options incl Outline) is the
  // authoritative control, opened via the "Sync & style" row below.

  // ----- Audio row (follows the server kind) -----
  function audioTrackLabel(track: PlayerAudioTrackOption): string {
    const name = typeof track.name === 'string' ? track.name.trim() : '';
    if (name) return name;
    const lang = typeof track.lang === 'string' ? track.lang.trim() : '';
    return lang || `Track ${track.id + 1}`;
  }
  $: audioOptions = audioTracks.map((track) => audioTrackLabel(track));
  $: audioSelected = audioKind === 'hls' ? (selectedAudioTrack !== null && audioTracks[selectedAudioTrack] ? audioTrackLabel(audioTracks[selectedAudioTrack]!) : (audioOptions[0] ?? 'Default')) : 'Default (from source)';
  function selectAudioTrack(label: string): void {
    if (audioKind !== 'hls') return;
    const idx = audioOptions.indexOf(label);
    const track = audioTracks[idx];
    if (track) onAudioTrack(track.id);
  }

  // ----- Video: Scaling segmented + Aspect ratio — FIX 4, chips for both -----
  const displayOptions: ReadonlyArray<{ id: 'fit' | 'fill' | 'stretch'; label: string }> = [
    { id: 'fit', label: 'Fit' },
    { id: 'fill', label: 'Fill' },
    { id: 'stretch', label: 'Stretch' },
  ];
  const ASPECT_STEPS: ReadonlyArray<{ id: 'original' | '16/9' | '4/3' | '2.39/1'; label: string }> = [
    { id: 'original', label: 'Original' },
    { id: '16/9', label: '16:9' },
    { id: '4/3', label: '4:3' },
    { id: '2.39/1', label: '2.39:1' },
  ];
  $: aspectSelected = ASPECT_STEPS.find((step) => step.id === aspectOverride)?.label ?? 'Original';
  function selectAspect(label: string): void {
    const step = ASPECT_STEPS.find((s) => s.label === label);
    if (step) onAspectOverride(step.id);
  }
</script>

<PlayerGlassSheet title="Settings" sub="player" placement="right" scrollBody {anchor} {closing} {onClose} {onOpenChange}>
  <div class="sgroup">
    <div class="sgroup-title">Playback</div>
    <div class="srow static chip-row">
      <div class="chip-head">
        <span class="si"><Gauge size={17} strokeWidth={1.7} aria-hidden="true" /></span>
        <span class="sl">Speed</span>
      </div>
      <span class="seg" role="group" aria-label="Speed">
        {#each speedOptions as option (option)}
          <button type="button" aria-pressed={speedSelected === option} onclick={() => selectSpeed(option)}>{option}</button>
        {/each}
      </span>
    </div>
  </div>

  <div class="sgroup">
    <div class="sgroup-title">Subtitles</div>
    <button class="srow" type="button" aria-pressed={subtitleOn} aria-label={subtitles.length ? (subtitleOn ? 'Subtitles on' : 'Subtitles off') : subtitleNotice || 'No subtitles available'} disabled={subtitles.length === 0} onclick={toggleSubtitles}>
      <span class="si"><Captions size={17} strokeWidth={1.7} aria-hidden="true" /></span>
      <span class="sl">Subtitles</span>
      {#if subtitles.length === 0}
        <span class="sv">{subtitleNotice || 'None'}</span>
      {:else}
        <span class="switch" aria-hidden="true"></span>
      {/if}
    </button>
    {#if subtitles.length}
      <!-- FIX 3 — the Language row shows ONLY the clean language name and
           opens the subtitle sheet (all available subtitles, grouped by
           language). No inline scroll list of raw labels. -->
      <button class="srow" type="button" aria-haspopup="dialog" aria-label={`Subtitle language: ${subtitleLanguageValue} — tap to choose`} onclick={onOpenSubtitleSheet}>
        <span class="si"><Languages size={17} strokeWidth={1.7} aria-hidden="true" /></span>
        <span class="sl">Language</span>
        <span class="sv">{subtitleLanguageValue}</span>
        <span class="chev" aria-hidden="true"><ChevronRight size={13} strokeWidth={2.2} /></span>
      </button>
    {/if}
    <div class="srow static chip-row">
      <div class="chip-head">
        <span class="si"><Type size={17} strokeWidth={1.7} aria-hidden="true" /></span>
        <span class="sl">Subtitle size</span>
      </div>
      <span class="seg" role="group" aria-label="Subtitle size">
        {#each SIZE_STEPS as step (step.label)}
          <button type="button" aria-pressed={sizeSelected === step.label} onclick={() => selectSubtitleSize(step.label)}>{step.label}</button>
        {/each}
      </span>
    </div>
    <button class="srow" type="button" aria-label="Subtitle sync and style" onclick={onOpenAdvancedSubtitles}>
      <span class="si"><Settings2 size={17} strokeWidth={1.7} aria-hidden="true" /></span>
      <span class="sl">Sync &amp; style</span><span class="sv">More…</span>
    </button>
  </div>

  <div class="sgroup">
    <div class="sgroup-title">Video</div>
    <div class="srow static chip-row">
      <div class="chip-head">
        <span class="si"><Maximize2 size={17} strokeWidth={1.7} aria-hidden="true" /></span>
        <span class="sl">Scaling</span>
      </div>
      <span class="seg" role="group" aria-label="Scaling">
        {#each displayOptions as option (option.id)}
          <button type="button" aria-pressed={displayMode === option.id} onclick={() => onDisplayMode(option.id)}>{option.label}</button>
        {/each}
      </span>
    </div>
    <div class="srow static chip-row">
      <div class="chip-head">
        <span class="si"><Maximize2 size={17} strokeWidth={1.7} aria-hidden="true" /></span>
        <span class="sl">Aspect ratio</span>
      </div>
      <span class="seg" role="group" aria-label="Aspect ratio">
        {#each ASPECT_STEPS as step (step.label)}
          <button type="button" aria-pressed={aspectSelected === step.label} onclick={() => selectAspect(step.label)}>{step.label}</button>
        {/each}
      </span>
    </div>
  </div>

  <div class="sgroup">
    <div class="sgroup-title">Audio</div>
    {#if audioKind === 'hls' && audioTracks.length > 0}
      <InlinePicker label="Audio track" icon={AudioLines} options={audioOptions} selected={audioSelected} onSelect={selectAudioTrack} />
    {:else}
      <button class="srow static" type="button" aria-label="Audio track: default, decided by the source language" aria-disabled="true" disabled>
        <span class="si"><AudioLines size={17} strokeWidth={1.7} aria-hidden="true" /></span>
        <span class="sl">Audio track</span><span class="sv">Default (from source)</span>
      </button>
    {/if}
    <p class="srow-note">{audioKind === 'split' ? 'This server returns one URL per language — pick the language in Source.' : 'Single HLS stream with multiple audio tracks — switch here.'}</p>
  </div>

  <div class="sgroup">
    <div class="sgroup-title">Behaviour</div>
    <div class="srow static chip-row">
      <div class="chip-head">
        <span class="si"><Maximize2 size={17} strokeWidth={1.7} aria-hidden="true" /></span>
        <span class="sl">Play UI</span>
      </div>
      <span class="seg" role="group" aria-label="Play UI theme">
        <button type="button" aria-pressed={playerTheme === 'dark'} onclick={() => onPlayerTheme('dark')}>Dark</button>
        <button type="button" aria-pressed={playerTheme === 'light'} onclick={() => onPlayerTheme('light')}>Light</button>
      </span>
    </div>
    <button class="srow" type="button" aria-pressed={autoplayNext} aria-label="Autoplay next episode" onclick={() => onAutoplayNext(!autoplayNext)}>
      <span class="si"><Play size={17} strokeWidth={1.7} aria-hidden="true" /></span>
      <span class="sl">Autoplay next</span>
      <span class="switch" aria-hidden="true"></span>
    </button>
    <button class="srow" type="button" aria-pressed={skipIntro} aria-label="Show skip intro button" onclick={() => onSkipIntro(!skipIntro)}>
      <span class="si"><SkipForward size={17} strokeWidth={1.7} aria-hidden="true" /></span>
      <span class="sl">Skip intro button</span>
      <span class="switch" aria-hidden="true"></span>
    </button>
    <button class="srow" type="button" aria-pressed={autoQuality} aria-label="Automatic quality" onclick={onAutoQuality}>
      <span class="si"><Sparkles size={17} strokeWidth={1.7} aria-hidden="true" /></span>
      <span class="sl">Auto quality</span>
      <span class="switch" aria-hidden="true"></span>
    </button>
  </div>
</PlayerGlassSheet>

<style>
  .sgroup { padding: 6px 4px; }
  .sgroup + .sgroup { border-top: 1px solid var(--pg-line-soft, rgba(12, 16, 24, 0.07)); }
  .sgroup-title { font-family: 'Azeret Mono', ui-monospace, monospace; font-size: 9.5px; letter-spacing: 0.16em; text-transform: uppercase; color: var(--pg-ink-deep, #8b95a3); padding: 6px 8px 7px; }
  .srow {
    display: flex; align-items: center; gap: 10px; padding: 8px 9px; border-radius: 10px;
    cursor: pointer; border: 0; background: transparent; color: var(--pg-ink, #0e1218);
    font: inherit; text-align: left; width: 100%;
    transition: background 0.14s var(--pg-ease, ease-out);
  }
  .srow:hover:not(:disabled) { background: rgba(12, 16, 24, 0.06); }
  .srow:focus-visible { outline: 2px solid var(--pg-accent-ink, #c81f52); outline-offset: 1px; }
  .srow:disabled { cursor: default; opacity: 0.75; }
  .srow.static { cursor: default; }
  .srow.static:hover { background: transparent; }
  .si { width: 17px; height: 17px; color: var(--pg-ink-dim, #5b6573); flex: 0 0 auto; display: inline-flex; align-items: center; }
  .sl { font-size: 12.5px; font-weight: 550; }
  .sv { margin-left: auto; font-family: 'Azeret Mono', ui-monospace, monospace; font-size: 11px; color: var(--pg-ink-deep, #8b95a3); flex: 0 0 auto; }
  .srow-note { padding: 2px 9px 8px 36px; margin: 0; font-size: 10.5px; line-height: 1.45; color: var(--pg-ink-deep, #8b95a3); }
  /* FIX 3 — the Language row's chevron (it opens the subtitle sheet). */
  .chev { flex: 0 0 auto; color: var(--pg-ink-deep, #8b95a3); display: inline-flex; align-items: center; }

  /* FIX 6 — every chip row is STACKED: the option NAME (icon + label) on
     its own line and the chips on a FULL ROW beneath it. Equal-width chips
     (flex: 1) use the whole row width with even spacing — the old
     mid-row start + max-width 62% wrap (0.5x 0.75x 1x / 1.25x 1.5x 1.75x /
     2x raggedness) is gone. Same treatment for EVERY chip row. */
  .chip-row { flex-direction: column; align-items: stretch; gap: 7px; }
  .chip-head { display: flex; align-items: center; gap: 10px; min-width: 0; }
  .seg { display: flex; gap: 4px; width: 100%; background: rgba(12, 16, 24, 0.06); padding: 3px; border-radius: 9px; }
  .seg button {
    flex: 1 1 0; min-width: 0; text-align: center; white-space: nowrap;
    border: 0; background: transparent; color: var(--pg-ink-dim, #5b6573); font: inherit;
    font-size: 11px; font-weight: 600; padding: 5px 9px; border-radius: 7px; cursor: pointer;
    transition: background 0.14s var(--pg-ease, ease-out), color 0.14s var(--pg-ease, ease-out);
  }
  /* FIX 5 — the ACTIVE chip must ALWAYS use a DARK ink. `.theme-dark`
     redefines --pg-ink to #f5f5f7 (near-white), which used to make the
     white-on-white active chip ("Fill", "Dark") unreadable. The chip's
     background is fixed #fff, so the ink is fixed dark #0e1218 — theme
     independent. */
  .seg button[aria-pressed='true'] { background: #fff; color: #0e1218; box-shadow: 0 1px 4px rgba(0, 0, 0, 0.12); }
  .seg button:focus-visible { outline: 2px solid var(--pg-accent-ink, #c81f52); outline-offset: 1px; }

  .switch { width: 36px; height: 21px; border-radius: 99px; background: rgba(12, 16, 24, 0.16); position: relative; margin-left: auto; transition: background 0.18s var(--pg-ease, ease-out); flex: 0 0 auto; }
  .switch::after { content: ''; position: absolute; top: 3px; left: 3px; width: 15px; height: 15px; border-radius: 50%; background: #fff; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.25); transition: transform 0.18s var(--pg-ease, ease-out); }
  .srow[aria-pressed='true'] .switch { background: var(--pg-accent, #ff4d7d); }
  .srow[aria-pressed='true'] .switch::after { transform: translateX(15px); }

  @media (prefers-reduced-motion: reduce) {
    .srow, .seg button, .switch, .switch::after { transition: none; }
  }
</style>
