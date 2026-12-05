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
  import { AudioLines, Captions, Gauge, Maximize2, Play, SkipForward, Sparkles, Languages, Type, Square, Settings2 } from 'lucide-svelte';
  import { playbackSpeeds } from '$lib/shared/player';
  import type { PlayerAudioTrackOption, PlayerSubtitleTrack } from '$lib/shared/player';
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
  /** Opens the existing rich subtitle sheet (sync offset, position, colour). */
  export let onOpenAdvancedSubtitles: () => void = () => {};
  export let displayMode: 'fit' | 'fill' | 'stretch' = 'fit';
  export let onDisplayMode: (mode: 'fit' | 'fill' | 'stretch') => void = () => {};
  // v3 — Aspect ratio: cycles Original / 16:9 / 4:3 / 2.39:1. 'original' = the
  // video's native aspect (no letterbox); any other value letterboxes the
  // direct video to that aspect via a CSS class on the player root.
  export let aspectOverride: 'original' | '16/9' | '4/3' | '2.39/1' = 'original';
  export let onAspectOverride: (value: 'original' | '16/9' | '4/3' | '2.39/1') => void = () => {};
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

  // ----- Playback: Speed (cycles the REAL playbackSpeeds allowlist) -----
  function cycleSpeed(): void {
    const index = playbackSpeeds.indexOf(playbackRate as (typeof playbackSpeeds)[number]);
    const next = playbackSpeeds[(index + 1 + playbackSpeeds.length) % playbackSpeeds.length] ?? 1;
    onPlaybackRate(next);
  }

  // ----- Subtitles group -----
  $: subtitleOn = selectedSubtitle !== '';
  $: subtitleLanguageLabel = selectedSubtitle
    ? subtitles.find((track) => track.url === selectedSubtitle)?.label ?? subtitles.find((track) => track.url === selectedSubtitle)?.language ?? 'On'
    : 'Off';
  function toggleSubtitles(): void {
    if (subtitles.length === 0) return;
    if (subtitleOn) onSubtitle('');
    else onSubtitle(subtitles[0]?.url ?? '');
  }
  function cycleSubtitleLanguage(): void {
    if (subtitles.length === 0) return;
    const index = subtitles.findIndex((track) => track.url === selectedSubtitle);
    const next = index < 0 || index + 1 >= subtitles.length ? subtitles[0] : subtitles[index + 1];
    onSubtitle(next?.url ?? '');
  }
  // Size: four honest steps inside the SANITIZED bounds (0.7–1.6).
  const SIZE_STEPS: ReadonlyArray<{ value: number; label: string }> = [
    { value: 0.8, label: 'Small' },
    { value: 1, label: 'Medium' },
    { value: 1.3, label: 'Large' },
    { value: 1.6, label: 'XL' },
  ];
  $: sizeLabel = (() => {
    const current = SIZE_STEPS.find((step) => Math.abs(step.value - subtitlePrefs.sizeScale) < 0.001);
    return current?.label ?? `${Math.round(subtitlePrefs.sizeScale * 100)}%`;
  })();
  function cycleSubtitleSize(): void {
    // Snap to the nearest step, then advance (unknown values land on Medium).
    const nearest = SIZE_STEPS.reduce((best, step) => (Math.abs(step.value - subtitlePrefs.sizeScale) < Math.abs(best.value - subtitlePrefs.sizeScale) ? step : best), SIZE_STEPS[1]!);
    const index = SIZE_STEPS.indexOf(nearest);
    const next = SIZE_STEPS[(index + 1) % SIZE_STEPS.length] ?? SIZE_STEPS[1]!;
    const clamped = Math.min(SUBTITLE_SIZE_SCALE.max, Math.max(SUBTITLE_SIZE_SCALE.min, next.value));
    onSubtitlePreferences({ ...subtitlePrefs, sizeScale: clamped });
  }
  // Background: the subtitle box style (None / Dim / Solid).
  const BACKGROUND_STEPS: ReadonlyArray<{ key: SubtitleBorderStyle; label: string }> = [
    { key: 'none', label: 'None' },
    { key: 'shadow', label: 'Dim' },
    { key: 'box', label: 'Solid' },
  ];
  $: backgroundLabel = BACKGROUND_STEPS.find((step) => step.key === subtitlePrefs.borderStyle)?.label ?? 'Dim';
  function cycleSubtitleBackground(): void {
    const index = BACKGROUND_STEPS.findIndex((step) => step.key === subtitlePrefs.borderStyle);
    const next = BACKGROUND_STEPS[(index + 1) % BACKGROUND_STEPS.length] ?? BACKGROUND_STEPS[1]!;
    onSubtitlePreferences({ ...subtitlePrefs, borderStyle: next.key });
  }

  // ----- Audio row (follows the server kind) -----
  function audioTrackLabel(track: PlayerAudioTrackOption): string {
    const name = typeof track.name === 'string' ? track.name.trim() : '';
    if (name) return name;
    const lang = typeof track.lang === 'string' ? track.lang.trim() : '';
    return lang || `Track ${track.id + 1}`;
  }
  $: audioRowLabel = audioKind === 'split' ? 'Default (from source)' : (selectedAudioTrack !== null && audioTracks[selectedAudioTrack] ? audioTrackLabel(audioTracks[selectedAudioTrack]!) : 'Default');
  function cycleAudioTrack(): void {
    if (audioKind !== 'hls' || audioTracks.length === 0) return;
    const index = audioTracks.findIndex((track) => track.id === selectedAudioTrack);
    const next = index < 0 || index + 1 >= audioTracks.length ? audioTracks[0] : audioTracks[index + 1];
    if (next) onAudioTrack(next.id);
  }

  // ----- Video: Scaling segmented + Aspect ratio cycle -----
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
  $: aspectLabel = ASPECT_STEPS.find((step) => step.id === aspectOverride)?.label ?? 'Original';
  function cycleAspect(): void {
    const index = ASPECT_STEPS.findIndex((step) => step.id === aspectOverride);
    const next = ASPECT_STEPS[(index + 1) % ASPECT_STEPS.length] ?? ASPECT_STEPS[0]!;
    onAspectOverride(next.id);
  }
</script>

<PlayerGlassSheet title="Settings" sub="player" placement="right" scrollBody {anchor} {closing} {onClose} {onOpenChange}>
  <div class="sgroup">
    <div class="sgroup-title">Playback</div>
    <button class="srow" type="button" aria-label={`Playback speed: ${playbackRate}x — click to change`} onclick={cycleSpeed}>
      <span class="si"><Gauge size={17} strokeWidth={1.7} aria-hidden="true" /></span>
      <span class="sl">Speed</span><span class="sv">{playbackRate}&times;</span>
    </button>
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
    <button class="srow" type="button" aria-label={`Subtitle language: ${subtitleLanguageLabel} — click to change`} disabled={subtitles.length === 0} onclick={cycleSubtitleLanguage}>
      <span class="si"><Languages size={17} strokeWidth={1.7} aria-hidden="true" /></span>
      <span class="sl">Language</span><span class="sv">{subtitleLanguageLabel}</span>
    </button>
    <button class="srow" type="button" aria-label={`Subtitle size: ${sizeLabel} — click to change`} onclick={cycleSubtitleSize}>
      <span class="si"><Type size={17} strokeWidth={1.7} aria-hidden="true" /></span>
      <span class="sl">Subtitle size</span><span class="sv">{sizeLabel}</span>
    </button>
    <button class="srow" type="button" aria-label={`Subtitle background: ${backgroundLabel} — click to change`} onclick={cycleSubtitleBackground}>
      <span class="si"><Square size={17} strokeWidth={1.7} aria-hidden="true" /></span>
      <span class="sl">Subtitle background</span><span class="sv">{backgroundLabel}</span>
    </button>
    <button class="srow" type="button" aria-label="Subtitle sync and style" onclick={onOpenAdvancedSubtitles}>
      <span class="si"><Settings2 size={17} strokeWidth={1.7} aria-hidden="true" /></span>
      <span class="sl">Sync &amp; style</span><span class="sv">More…</span>
    </button>
  </div>

  <div class="sgroup">
    <div class="sgroup-title">Video</div>
    <div class="srow static">
      <span class="si"><Maximize2 size={17} strokeWidth={1.7} aria-hidden="true" /></span>
      <span class="sl">Scaling</span>
      <span class="seg" role="group" aria-label="Scaling">
        {#each displayOptions as option (option.id)}
          <button type="button" aria-pressed={displayMode === option.id} onclick={() => onDisplayMode(option.id)}>{option.label}</button>
        {/each}
      </span>
    </div>
    <button class="srow" type="button" aria-label={`Aspect ratio: ${aspectLabel} — click to change`} onclick={cycleAspect}>
      <span class="si"><Maximize2 size={17} strokeWidth={1.7} aria-hidden="true" /></span>
      <span class="sl">Aspect ratio</span><span class="sv">{aspectLabel}</span>
    </button>
  </div>

  <div class="sgroup">
    <div class="sgroup-title">Audio</div>
    <button class="srow" class:static={audioKind === 'split'} type="button" aria-label={audioKind === 'split' ? 'Audio track: default, decided by the source language' : `Audio track: ${audioRowLabel} — click to change`} aria-disabled={audioKind === 'split'} disabled={audioKind === 'split'} onclick={cycleAudioTrack}>
      <span class="si"><AudioLines size={17} strokeWidth={1.7} aria-hidden="true" /></span>
      <span class="sl">Audio track</span><span class="sv">{audioRowLabel}</span>
    </button>
    <p class="srow-note">{audioKind === 'split' ? 'This server returns one URL per language — pick the language in Source.' : 'Single HLS stream with multiple audio tracks — switch here.'}</p>
  </div>

  <div class="sgroup">
    <div class="sgroup-title">Behaviour</div>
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

  .seg { display: flex; gap: 4px; margin-left: auto; background: rgba(12, 16, 24, 0.06); padding: 3px; border-radius: 9px; }
  .seg button {
    border: 0; background: transparent; color: var(--pg-ink-dim, #5b6573); font: inherit;
    font-size: 11px; font-weight: 600; padding: 5px 9px; border-radius: 7px; cursor: pointer;
    transition: background 0.14s var(--pg-ease, ease-out), color 0.14s var(--pg-ease, ease-out);
  }
  .seg button[aria-pressed='true'] { background: #fff; color: var(--pg-ink, #0e1218); box-shadow: 0 1px 4px rgba(0, 0, 0, 0.12); }
  .seg button:focus-visible { outline: 2px solid var(--pg-accent-ink, #c81f52); outline-offset: 1px; }

  .switch { width: 36px; height: 21px; border-radius: 99px; background: rgba(12, 16, 24, 0.16); position: relative; margin-left: auto; transition: background 0.18s var(--pg-ease, ease-out); flex: 0 0 auto; }
  .switch::after { content: ''; position: absolute; top: 3px; left: 3px; width: 15px; height: 15px; border-radius: 50%; background: #fff; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.25); transition: transform 0.18s var(--pg-ease, ease-out); }
  .srow[aria-pressed='true'] .switch { background: var(--pg-accent, #ff4d7d); }
  .srow[aria-pressed='true'] .switch::after { transform: translateX(15px); }

  @media (prefers-reduced-motion: reduce) {
    .srow, .seg button, .switch, .switch::after { transition: none; }
  }
</style>
