<script lang="ts">
  // Player v3 concept port — the WHITE FROSTED-GLASS CHROME.
  //
  // CHROME MAP (concept v3 — nothing else floats over the video):
  //   TOP-LEFT    server pill: status dot + server name + "lang · quality"
  //               + chevron → opens the SERVER SHEET (three columns).
  //   TOP-RIGHT   lock · cast · picture-in-picture (pill). Fullscreen is NOT
  //               here — it lives only in the bottom bar.
  //   CENTRE      back-10 · play/pause (large white circle) · forward-10.
  //   BOTTOM      play · volume (slider on hover) · current time · progress ·
  //               remaining/total time · settings gear · fullscreen.
  //   Everything else (subtitles, scaling, audio, behaviour) lives INSIDE the
  //   settings sheet; quality lives in the server sheet.
  //
  // SURFACES: rgba(255,255,255,.82)/.94 with backdrop-filter
  // saturate(1.5) blur(26px); icons and text are DARK (--pg-ink #0e1218,
  // --pg-ink-dim #5b6573); hairline borders rgba(12,16,24,.10) + inset top
  // highlight; the progress bar is DARK (#111722) on a LIGHT track.
  //
  // Every existing behaviour contract is preserved: cast gating (local-only
  // controls stand down while casting), PiP support gating, the settled-pause
  // card + Up-next cards, the 90ms sheet exit, onMenuOpenChange so the shell
  // stands its shortcuts/gestures down, buffering-seek-disabled, and the full
  // props/events surface of the previous PlayerControls (plus the new
  // sourceOptions/activeSourceId/onChooseSource and behaviour-toggle wiring
  // the two v3 sheets need).
  import { Cast, ChevronDown, Lock, LockOpen, Maximize2, Minimize2, Pause, PictureInPicture2, Play, RotateCcwSquare, RotateCwSquare, Settings, Volume1, Volume2, VolumeX } from 'lucide-svelte';
  import { onDestroy } from 'svelte';
  import type { PlayerAudioTrackOption, PlayerInternalQualityOption, PlayerQualityOption, PlayerServerOption, PlayerSourceOption, PlayerSubtitleTrack } from '$lib/shared/player';
  import { formatPlayerTime, playbackSpeeds, PLAYER_AUTO_QUALITY_ID } from '$lib/shared/player';
  import PlayerSubtitleSheet from './PlayerSubtitleSheet.svelte';
  import PlayerUpNextCard from './PlayerUpNextCard.svelte';
  import ServerSheet from './ServerSheet.svelte';
  import SettingsSheet from './SettingsSheet.svelte';
  import { DEFAULT_SUBTITLE_PREFERENCES, type SubtitlePreferences } from '$lib/client/player/subtitles/subtitle-preferences';

  export let playing = false;
  // Round 52 (F1) — the SETTLED-pause derivation (see the derivation block
  // below). The v3 chrome stays VISIBLE while paused (concept v3: "paused —
  // centre play button, chrome visible"); the flag now drives ONLY the
  // paused metadata card + Up-next cards, never the chrome zones.
  let pausedSettled = false;
  /** Round 52 (F1): a pause must persist this long before it is "settled". */
  const PAUSE_SETTLE_MS = 400;
  /** The shell's source/quality/audio/server switching flag (its loading-card condition, passed as-is). */
  export let switching = false;
  // v3 states: "buffering — smaller ring, seek disabled". The shell passes
  // its live buffering state; the timeline and the ±10 s buttons stand down.
  export let buffering = false;
  // Part 9 — true while a CENTRE overlay/card is on screen (loading, buffering,
  // error, ended). The centre transport (play + skip-10) yields to it.
  export let centreOverlayActive = false;
  // svelte-ignore export_let_unused -- accepted for API compatibility with the shell's prop wiring; the v3 chrome opens sheets by click only (the hover-chip system is retired with the chips).
  export let gestureActive = false;
  export let muted = false;
  export let volume = 1;
  export let currentTime = 0;
  export let duration = 0;
  export let buffered = 0;
  export let playbackRate = 1;
  export let fullscreenActive = false;
  export let onFullscreen: () => void = () => {};
  // Touch lock: when locked the shell hides this control surface entirely and
  // renders the persistent unlock FAB (top-right) itself — the lock control
  // here is the UNLOCKED-state entry point.
  export let locked = false;
  export let onToggleLock: () => void = () => {};
  export let pictureInPictureSupported = false;
  export let pictureInPicture = false;
  export let subtitles: PlayerSubtitleTrack[] = [];
  export let selectedSubtitle = '';
  export let subtitleNotice = '';
  export let qualities: PlayerQualityOption[] = [];
  export let selectedQuality = '';
  // Engine-driven HLS quality options (AUTO + real manifest levels).
  export let internalQualities: PlayerInternalQualityOption[] = [];
  export let selectedInternalQuality: string = PLAYER_AUTO_QUALITY_ID;
  // Phase 10 (GOAL 18): the HLS engine's REAL audio tracks. >1 track = the
  // 'hls' server kind (the audio row cycles REAL tracks); anything else is
  // the 'split' kind (audio decided by the Source column).
  export let audioTracks: PlayerAudioTrackOption[] = [];
  export let selectedAudioTrack: number | null = null;
  export let onAudioTrack: (index: number) => void = () => {};
  // Resolver-exposed servers (one URL per language for 'split' sources) —
  // the SERVER SHEET's Source column.
  export let servers: PlayerServerOption[] = [];
  export let selectedServer = '';
  export let onServer: (url: string) => void = () => {};
  // v3 Part 1 — the SERVER column shows ADAPTERS (from servers[].server),
  // not providers. Provider switching (native ⇄ embed) lives in the shell's
  // right-side source chip + its source sheet — NOT in PlayerControls.
  // svelte-ignore export_let_unused -- retained for API compatibility with the shell's prop wiring; the v3 server sheet derives adapters from `servers` directly.
  export let sourceOptions: PlayerSourceOption[] = [];
  export let activeSourceId = '';
  export let onChooseSource: (sourceId: string, variant?: string) => void = () => {};
  // Display mode (Fit/Fill/Stretch) — the settings sheet's Video group.
  export let displayMode: 'fit' | 'fill' | 'stretch' = 'fit';
  export let onDisplayMode: (mode: 'fit' | 'fill' | 'stretch') => void = () => {};
  // v3 — Aspect ratio (the settings sheet's Video group cycle).
  export let aspectOverride: 'original' | '16/9' | '4/3' | '2.39/1' = 'original';
  export let onAspectOverride: (value: 'original' | '16/9' | '4/3' | '2.39/1') => void = () => {};
  // FIX 1: Play UI theme — 'dark' (default) or 'light'.
  export let playerTheme: 'dark' | 'light' = 'dark';
  export let onPlayerTheme: (value: 'dark' | 'light') => void = () => {};
  // BUG 2: the health ledger from PlayerShell — passed to ServerSheet.
  export let serverHealthLedger: Record<string, 'untried' | 'green' | 'red'> = {};
  export let subtitlePrefs: SubtitlePreferences = DEFAULT_SUBTITLE_PREFERENCES;
  export let onSubtitlePreferences: (prefs: SubtitlePreferences) => void = () => {};
  // Issue 3: the shell stands its shortcuts/gestures down while a controls
  // sheet is open — one flag for the whole surface, driven by open/close.
  export let onMenuOpenChange: (open: boolean) => void = () => {};
  export let onTogglePlay: () => void = () => {};
  export let onSeek: (time: number) => void = () => {};
  export let onVolume: (value: number) => void = () => {};
  export let onToggleMute: () => void = () => {};
  export let onPlaybackRate: (value: number) => void = () => {};
  export let onSubtitle: (value: string) => void = () => {};
  export let onQuality: (value: string) => void = () => {};
  export let onInternalQuality: (id: string) => void = () => {};
  export let onPictureInPicture: () => void = () => {};
  export let onStep: (delta: number) => void = () => {};
  // Cast: the button renders ONLY when `castAvailable` is true; while
  // `castActive` the LOCAL-only surfaces (volume, PiP, server pill, settings
  // gear) stand down — the platform cast dialog owns receiver volume/tracks;
  // play/pause, the timeline, ±10 s and the lock keep working.
  export let castAvailable = false;
  export let castActive = false;
  export let onCast: () => void = () => {};
  // Round 50 — header + paused metadata card (display-only).
  export let title = '';
  export let metaLine = '';
  export let overview = '';
  export let resumeLabel = '';
  export let onResume: (() => void) | null = null;
  // Part 4 — the TMDB title logo URL (transparent PNG). Rendered as the
  // paused-card title; falls back to the styled text title when empty.
  export let titleLogoUrl = '';
  // Round 51 — paused/auto Up-next card.
  export let upNext: { still: string; title: string; season: number; episode: number } | null = null;
  export let onUpNext: (() => void) | null = null;
  // v3 — the settings sheet's Behaviour group (the shell owns the state).
  export let autoplayNext = false;
  export let onAutoplayNext: (value: boolean) => void = () => {};
  export let skipIntroEnabled = false;
  export let onSkipIntroToggle: (value: boolean) => void = () => {};

  const UP_NEXT_REMAINING_S = 120; // Part 12 — the up-next card appears only in the LAST 2 MINUTES (120s).
  $: upNextAutoOpen = playing && upNext !== null && openSheet === null && !locked && safeDuration > 0 && safeDuration - currentTime <= UP_NEXT_REMAINING_S;

  // ----- Sheet state -----
  // Exactly ONE sheet open at a time (the v3 pair: servers + settings, plus
  // the existing rich subtitle sheet). openMenu/closeMenu stay the SINGLE
  // writers of the shell's open flag; the 90ms exit keeps the sheet mounted
  // while it fades so it never blinks out; reduced motion closes instantly.
  let openSheet: 'servers' | 'settings' | 'subtitles' | null = null;
  let sheetClosing = false;
  let sheetCloseTimer: ReturnType<typeof setTimeout> | undefined = undefined;
  let serverPillAnchor: HTMLButtonElement | undefined = undefined;
  let gearAnchor: HTMLButtonElement | undefined = undefined;

  function openMenu(kind: 'servers' | 'settings' | 'subtitles') {
    if (sheetCloseTimer) {
      clearTimeout(sheetCloseTimer);
      sheetCloseTimer = undefined;
    }
    sheetClosing = false;
    openSheet = kind;
    onMenuOpenChange(true);
  }
  function closeMenu() {
    if (openSheet === null || sheetClosing) return;
    if (sheetCloseTimer) clearTimeout(sheetCloseTimer);
    sheetClosing = true;
    const reduced = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    sheetCloseTimer = setTimeout(() => {
      sheetCloseTimer = undefined;
      openSheet = null;
      sheetClosing = false;
      onMenuOpenChange(false);
    }, reduced ? 0 : 90);
  }
  onDestroy(() => {
    if (sheetCloseTimer !== undefined) clearTimeout(sheetCloseTimer);
  });

  /** v3 — the shell's S-key and error banner open the SERVER sheet through
   *  the bound component instance (the pill is direct-source chrome). */
  export function openServerSheet(): void {
    if (openSheet === 'servers') return;
    openMenu('servers');
  }

  // ----- Round 52 (F1): the SETTLED-pause derivation (unchanged) -----
  let pausedSettleTimer: ReturnType<typeof setTimeout> | undefined;
  $: {
    if (!playing && openSheet === null && !switching) {
      if (!pausedSettled && pausedSettleTimer === undefined) {
        pausedSettleTimer = setTimeout(() => {
          pausedSettleTimer = undefined;
          if (!playing && openSheet === null && !switching) pausedSettled = true;
        }, PAUSE_SETTLE_MS);
      }
    } else if (pausedSettled || pausedSettleTimer !== undefined) {
      if (pausedSettleTimer !== undefined) {
        clearTimeout(pausedSettleTimer);
        pausedSettleTimer = undefined;
      }
      pausedSettled = false;
    }
  }
  onDestroy(() => {
    if (pausedSettleTimer !== undefined) clearTimeout(pausedSettleTimer);
  });

  $: safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 0;
  // Round 53 (F6) — the RIGHT time label toggles TOTAL ↔ REMAINING.
  let durationMode: 'total' | 'remaining' = 'total';
  function toggleDurationMode() {
    durationMode = durationMode === 'total' ? 'remaining' : 'total';
  }
  $: durationLabelText = durationMode === 'remaining' && safeDuration > 0
    ? `-${formatPlayerTime(Math.max(0, safeDuration - currentTime))}`
    : formatPlayerTime(safeDuration);
  $: progressPercent = safeDuration ? Math.min(100, Math.max(0, (currentTime / safeDuration) * 100)) : 0;
  $: bufferedPercent = safeDuration ? Math.min(100, Math.max(0, (buffered / safeDuration) * 100)) : 0;
  $: volumeIcon = muted || volume === 0 ? 'muted' : volume < 0.5 ? 'low' : 'high';
  // The volume slider's DARK filled portion (webkit has no ::-range-progress,
  // so the track is a hard colour stop at this percent).
  $: volumeFillPercent = muted || volume <= 0 ? 0 : Math.round(Math.min(1, Math.max(0, volume)) * 100);

  function handleSeek(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    onSeek(Number(input.value));
  }

  function handleVolume(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    onVolume(Number(input.value));
  }

  function qualityLabel(option: PlayerQualityOption) {
    return option.label ?? (option.height ? `${option.height}p` : 'Source');
  }

  $: selectedSubtitleTrack = selectedSubtitle ? subtitles.find((track) => track.url === selectedSubtitle) : undefined;

  // Quality list (the SERVER SHEET's quality column): engine levels (AUTO +
  // manifest levels) when present, the per-stream list otherwise. NEVER both.
  let qualityMode: 'internal' | 'stream' | 'none';
  $: qualityMode = internalQualities.length > 1 ? 'internal' : qualities.length > 1 ? 'stream' : 'none';
  $: qualityOptions = qualityMode === 'internal'
    ? [{ id: PLAYER_AUTO_QUALITY_ID, label: 'Auto', selected: selectedInternalQuality === PLAYER_AUTO_QUALITY_ID }, ...internalQualities.map((option) => ({ id: option.id, label: option.label, selected: option.id === selectedInternalQuality && option.id !== PLAYER_AUTO_QUALITY_ID }))]
    : qualityMode === 'stream'
      ? [{ id: '', label: 'Auto', selected: selectedQuality === '' }, ...qualities.map((option) => ({ id: option.url, label: qualityLabel(option), selected: option.url === selectedQuality }))]
      : [];
  $: qualityButtonLabel = qualityMode === 'internal'
    ? (selectedInternalQuality === PLAYER_AUTO_QUALITY_ID ? 'Auto' : internalQualities.find((option) => option.id === selectedInternalQuality)?.label ?? 'Auto')
    : qualityMode === 'stream'
      ? (selectedQuality ? (qualities.find((option) => option.url === selectedQuality) ? qualityLabel(qualities.find((option) => option.url === selectedQuality)!) : 'Auto') : 'Auto')
      : '';

  function chooseQuality(id: string, mode: 'internal' | 'stream') {
    if (mode === 'internal') {
      if (id !== selectedInternalQuality) onInternalQuality(id);
    } else if (mode === 'stream') {
      onQuality(id);
    }
    closeMenu();
  }

  // ----- v3: the top-left server pill + the server kind -----
  // Server kind (the AUDIO row rule): 'hls' when the ACTIVE engine exposes
  // more than one REAL audio track (one stream, quality ladder, multi-audio);
  // otherwise 'split' — the audio track is decided by the Source column (one
  // URL per language). Derived from live engine data, NEVER a server-name
  // list; switching servers updates it the moment the engine re-reports.
  let serverKind: 'split' | 'hls';
  $: serverKind = audioTracks.length > 1 ? 'hls' : 'split';
  // Part 1 — the pill name is the ADAPTER of the currently-playing source
  // row (servers[].server: Vidstream, VidMovies, VidGrid, …). Falls back to the
  // provider name (activeSourceOption) when no adapter is resolved yet, then
  // to 'Server'. NEVER 'DirectStream' (that is the native player name).
  // Item 5 fix (Dec-21): when the resolve returned EXACTLY ONE server, the
  // pill uses that SERVER's name ("Vidstream") even though the primary URL
  // plays without an explicit `selectedServer` pick — the old chain fell
  // straight through to `activeSourceOption?.name` ("DirectStream") because
  // `selectedServer` was ''. Multi-server titles keep the existing fallback
  // (the real name appears once the user picks a row, as before).
  $: activeSourceOption = sourceOptions.find((option) => option.id === activeSourceId) ?? null;
  $: pillServerName = (selectedServer && servers.find((server) => server.url === selectedServer)?.server)
    || (servers.length === 1 ? (servers[0].server || servers[0].label || '') : '')
    || activeSourceOption?.name || 'Server';
  // No per-adapter status data exists on servers entries — the pill dot is
  // green (ok) while a source is selected; the provider status is not
  // surfaced here (it lives on the right-side embed-provider sheet).
  $: pillStatusClass = '';
  $: pillServerEntry = servers.find((server) => server.url === selectedServer) ?? servers[0];
  $: pillLanguage = pillServerEntry?.language ?? pillServerEntry?.label ?? '';
  $: pillMeta = [pillLanguage, qualityButtonLabel || 'Auto'].filter(Boolean).join(' · ');

  // ----- v3: Behaviour (the settings sheet's group) -----
  $: autoQualityPressed = qualityMode === 'internal'
    ? selectedInternalQuality === PLAYER_AUTO_QUALITY_ID
    : qualityMode === 'stream' ? selectedQuality === '' : true;
  function applyAutoQuality(): void {
    if (qualityMode === 'internal') onInternalQuality(PLAYER_AUTO_QUALITY_ID);
    else if (qualityMode === 'stream') onQuality('');
  }

  function chooseServer(url: string) {
    if (url !== selectedServer) onServer(url);
    closeMenu();
  }
</script>

<div class="controls" class:casting={castActive} role="group" aria-label="Playback controls">
  <!-- Round 51 — PAUSED ZONE: the paused metadata card + Up-next card render
       while settled-paused. The v3 chrome STAYS visible while paused
       (concept v3), so the zone lifts the card above the bottom bar. -->
  <!-- Round 51 — PAUSED ZONE: the paused metadata card renders while
       settled-paused. Part 11 — NO up-next card while paused (the up-next is
       PLAYING-only, last 2 minutes — see the auto instance below). The v3
       chrome stays visible while paused (concept rule). -->
  {#if pausedSettled && !locked && safeDuration > 0 && (titleLogoUrl || title || metaLine || overview)}
    <div class="paused-zone">
      {#if title || metaLine || overview}
        <div class="paused-card">
          {#if titleLogoUrl}
          <img class="paused-logo" src={titleLogoUrl} alt={title} />
        {:else if title}<div class="paused-title">{title}</div>{/if}
          {#if metaLine}<div class="paused-meta">{metaLine}</div>{/if}
          {#if overview}<p class="paused-overview">{overview}</p>{/if}
          {#if onResume}
            <button class="resume-pill" type="button" aria-label={resumeLabel || 'Resume'} onclick={onResume}>
              <Play size={14} fill="currentColor" aria-hidden="true" />
              <span>{resumeLabel || 'Resume'}</span>
            </button>
          {/if}
        </div>
      {/if}
    </div>
  {/if}

  <!-- TOP-LEFT: the server pill (status dot + name + "lang · quality" +
       chevron) — opens the SERVER SHEET. Sits beside the shell's Back FAB
       (the FAB keeps its own top-left spot; the pill offsets past it). -->
  {#if !castActive}
    <button bind:this={serverPillAnchor} class="server-pill" class:open={openSheet === 'servers'} type="button" aria-haspopup="dialog" aria-expanded={openSheet === 'servers'} aria-label={`Server: ${pillServerName}${pillMeta ? ` (${pillMeta})` : ''} — open server, source and quality`} onclick={() => (openSheet === 'servers' ? closeMenu() : openMenu('servers'))}>
      <span class="srv-dot {pillStatusClass}" aria-hidden="true"></span>
      <span class="srv-name">{pillServerName}</span>
      {#if pillMeta}<span class="srv-meta">{pillMeta}</span>{/if}
      <span class="chev" aria-hidden="true"><ChevronDown size={13} strokeWidth={2.2} /></span>
    </button>
  {/if}

  <!-- TOP-RIGHT pill: lock · cast · picture-in-picture. Fullscreen is NOT
       here — it lives only in the bottom bar. -->
  <div class="top-right">
    <button class="ib" type="button" aria-label={locked ? 'Unlock player controls' : 'Lock player controls'} aria-pressed={locked} onclick={onToggleLock}>{#if locked}<LockOpen size={19} strokeWidth={1.7} aria-hidden="true" />{:else}<Lock size={19} strokeWidth={1.7} aria-hidden="true" />{/if}</button>
    {#if castAvailable}
      <button class="ib" type="button" aria-label={castActive ? 'Disconnect cast session' : 'Cast to a device'} aria-pressed={castActive} onclick={onCast}><Cast size={19} strokeWidth={1.7} aria-hidden="true" /></button>
    {/if}
    {#if !castActive && pictureInPictureSupported}
      <button class="ib" type="button" aria-label={pictureInPicture ? 'Exit Picture-in-Picture' : 'Enter Picture-in-Picture'} aria-pressed={pictureInPicture} onclick={onPictureInPicture}><PictureInPicture2 size={19} strokeWidth={1.7} aria-hidden="true" /></button>
    {/if}
  </div>

  <!-- CENTRE transport: back-10 · play/pause (large white circle) ·
       forward-10. Works while casting too (routed to the receiver). -->
  <!-- Part 11 — while paused the centre transport is HIDDEN (no big centre
       play button). The user resumes by tapping the video or the Resume pill
       on the metadata card. Part 9 — the transport also yields to any centre
       overlay (loading/buffering/error/ended). -->
  {#if !pausedSettled && !centreOverlayActive}
  <div class="transport" aria-hidden={false}>
    <button class="tbtn skip" type="button" aria-label="Seek backward 10 seconds" aria-keyshortcuts="ArrowLeft" disabled={buffering} onclick={() => onStep(-10)}>
      <RotateCcwSquare size={24} strokeWidth={1.8} aria-hidden="true" />
      <span class="num" aria-hidden="true">10</span>
    </button>
    <button class="tbtn main" type="button" aria-label={playing ? 'Pause' : 'Play'} aria-keyshortcuts="Space" onclick={onTogglePlay}>
      {#if playing}<Pause size={26} fill="currentColor" stroke="none" aria-hidden="true" />{:else}<Play size={26} fill="currentColor" stroke="none" aria-hidden="true" />{/if}
    </button>
    <button class="tbtn skip" type="button" aria-label="Seek forward 10 seconds" aria-keyshortcuts="ArrowRight" disabled={buffering} onclick={() => onStep(10)}>
      <RotateCwSquare size={24} strokeWidth={1.8} aria-hidden="true" />
      <span class="num" aria-hidden="true">10</span>
    </button>
  </div>
  {/if}

  <!-- BOTTOM bar: play · volume (slider on hover) · current time · progress ·
       remaining/total time · settings gear · fullscreen. -->
  <div class="bar">
    <button class="ib" type="button" aria-label={playing ? 'Pause' : 'Play'} aria-keyshortcuts="Space" onclick={onTogglePlay}>
      {#if playing}<Pause size={18} fill="currentColor" stroke="none" aria-hidden="true" />{:else}<Play size={18} fill="currentColor" stroke="none" aria-hidden="true" />{/if}
    </button>

    {#if !castActive}
      <div class="volume-wrap">
        <button class="ib" type="button" aria-label={muted ? 'Unmute' : 'Mute'} onclick={onToggleMute}>
          {#if volumeIcon === 'muted'}<VolumeX size={18} strokeWidth={1.7} aria-hidden="true" />{:else if volumeIcon === 'low'}<Volume1 size={18} strokeWidth={1.7} aria-hidden="true" />{:else}<Volume2 size={18} strokeWidth={1.7} aria-hidden="true" />{/if}
        </button>
        <!-- Part 8 — a VERTICAL popup above the volume button (~90px tall,
             bottom-anchored, appears on hover/focus/tap, closes on
             mouse-leave/blur). Never overlaps the progress bar (it rises
             upward from the button). -->
        <div class="volume-popup">
          <input type="range" min="0" max="1" step="0.05" value={muted ? 0 : volume} oninput={handleVolume} aria-label="Volume" style={`--volume-fill: ${volumeFillPercent}%;`} />
        </div>
      </div>
    {/if}

    <span class="time now" aria-live="off">{formatPlayerTime(currentTime)}</span>

    <div class="progress-wrap">
      <div class="progress-track" aria-hidden="true">
        <span class="progress-buffer" style={`width: ${bufferedPercent}%`}></span>
        <span class="progress-fill" style={`width: ${progressPercent}%`}></span>
        <span class="progress-knob" style={`left: ${progressPercent}%`}></span>
      </div>
      <input class="progress-input" type="range" min="0" max={safeDuration} step="0.1" value={currentTime} disabled={buffering} oninput={handleSeek} aria-label="Seek playback" aria-valuetext={formatPlayerTime(currentTime)} />
    </div>

    <button class="time duration-toggle" type="button" aria-pressed={durationMode === 'remaining'} aria-label={durationMode === 'total' ? 'Show remaining time' : 'Show total duration'} onclick={toggleDurationMode}>{durationLabelText}</button>

    {#if !castActive}
      <button bind:this={gearAnchor} class="ib gear" type="button" aria-haspopup="dialog" aria-expanded={openSheet === 'settings'} aria-label="Settings" onclick={() => (openSheet === 'settings' ? closeMenu() : openMenu('settings'))}>
        <Settings size={18} strokeWidth={1.7} aria-hidden="true" />
      </button>
    {/if}

    <button class="ib" type="button" aria-label={fullscreenActive ? 'Exit fullscreen' : 'Enter fullscreen'} aria-pressed={fullscreenActive} onclick={onFullscreen}>
      {#if fullscreenActive}<Minimize2 size={18} strokeWidth={1.7} aria-hidden="true" />{:else}<Maximize2 size={18} strokeWidth={1.7} aria-hidden="true" />{/if}
    </button>
  </div>

  <!-- Round 52 (F4) — the AUTO Up-next card while playing near the end. -->
  {#if upNextAutoOpen && upNext}
    <PlayerUpNextCard {upNext} onUpNext={onUpNext} variant="auto" />
  {/if}

  <!-- ===== The v3 sheets ===== -->
  {#if openSheet === 'servers'}
    <ServerSheet {servers} {selectedServer} onServer={chooseServer} {serverHealthLedger} {qualityOptions} {qualityMode} onChooseQuality={chooseQuality} {serverKind} anchor={serverPillAnchor ?? null} closing={sheetClosing} onClose={closeMenu} onOpenChange={(open) => { if (!open && openSheet === null) onMenuOpenChange(false); }} />
  {/if}
  {#if openSheet === 'settings'}
    <!-- FIX 3 — onOpenSubtitleSheet: the Settings "Language" row opens the
         PlayerSubtitleSheet (all available subtitles, grouped by language);
         the same openMenu('subtitles') chain the Sync & style row uses. -->
    <SettingsSheet {playbackRate} onPlaybackRate={onPlaybackRate} subtitles={subtitles} selectedSubtitle={selectedSubtitle} subtitleNotice={subtitleNotice} onSubtitle={(url) => { onSubtitle(url); }} subtitlePrefs={subtitlePrefs} onSubtitlePreferences={onSubtitlePreferences} onOpenAdvancedSubtitles={() => { closeMenu(); setTimeout(() => openMenu('subtitles'), 0); }} onOpenSubtitleSheet={() => { closeMenu(); setTimeout(() => openMenu('subtitles'), 0); }} displayMode={displayMode} onDisplayMode={onDisplayMode} aspectOverride={aspectOverride} onAspectOverride={onAspectOverride} {playerTheme} onPlayerTheme={onPlayerTheme} audioKind={serverKind} audioTracks={audioTracks} selectedAudioTrack={selectedAudioTrack} onAudioTrack={onAudioTrack} autoplayNext={autoplayNext} onAutoplayNext={onAutoplayNext} skipIntro={skipIntroEnabled} onSkipIntro={onSkipIntroToggle} autoQuality={autoQualityPressed} onAutoQuality={applyAutoQuality} anchor={gearAnchor ?? null} closing={sheetClosing} onClose={closeMenu} onOpenChange={(open) => { if (!open && openSheet === null) onMenuOpenChange(false); }} />
  {/if}
  {#if openSheet === 'subtitles'}
    <PlayerSubtitleSheet tracks={subtitles} {selectedSubtitle} notice={subtitleNotice} prefs={subtitlePrefs} anchor={gearAnchor ?? null} closing={sheetClosing} onSubtitle={(url) => { onSubtitle(url); }} onPrefs={onSubtitlePreferences} onClose={closeMenu} />
  {/if}
</div>

<style>
  /* The control surface is a full-shell, pointer-transparent overlay; each
     zone re-enables pointer events for its own interactive children. Taps
     that miss every control reach the video surface (gestures/reveal). */
  .controls { position: absolute; inset: 0; z-index: 10; pointer-events: none; }

  /* ---- TOP-LEFT: the server pill (glass) ---- */
  .server-pill {
    pointer-events: auto;
    position: absolute; z-index: 2;
    /* Beside the shell's Back FAB (the FAB keeps its top-left spot). */
    top: max(10px, var(--pl-chrome-top, 16px));
    left: calc(max(16px, env(safe-area-inset-left)) + var(--pl-chip-size, 40px) + 10px);
    display: flex; align-items: center; gap: 9px;
    padding: 8px 14px 8px 10px; border-radius: 999px;
    border: 1px solid var(--pg-line, rgba(12, 16, 24, 0.1));
    background: var(--pg-glass, rgba(255, 255, 255, 0.82));
    backdrop-filter: var(--pg-blur, saturate(1.5) blur(26px));
    -webkit-backdrop-filter: var(--pg-blur, saturate(1.5) blur(26px));
    box-shadow: 0 18px 44px -26px rgba(0, 0, 0, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.6);
    color: var(--pg-ink, #0e1218);
    font: inherit; cursor: pointer;
    max-width: min(62vw, 420px);
    transition: transform 0.18s var(--pg-ease, ease-out), background 0.18s var(--pg-ease, ease-out);
  }
  .server-pill:hover { background: var(--pg-glass-strong, rgba(255, 255, 255, 0.94)); transform: translateY(-1px); }
  .server-pill:focus-visible { outline: 2px solid var(--pg-accent-ink, #c81f52); outline-offset: 2px; }
  .server-pill .srv-dot { width: 8px; height: 8px; border-radius: 50%; flex: 0 0 auto; background: #16a34a; box-shadow: 0 0 0 3px rgba(22, 163, 74, 0.16); }
  .server-pill .srv-dot.warn { background: #d97706; box-shadow: 0 0 0 3px rgba(217, 119, 6, 0.16); }
  .server-pill .srv-dot.off { background: #b6bec9; box-shadow: 0 0 0 3px rgba(182, 190, 201, 0.2); }
  .server-pill .srv-name { font-size: 12.5px; font-weight: 650; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
  .server-pill .srv-meta { font-family: 'Azeret Mono', ui-monospace, monospace; font-size: 10.5px; color: var(--pg-ink-dim, #5b6573); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
  .server-pill .chev { flex: 0 0 auto; color: var(--pg-ink-deep, #8b95a3); display: inline-flex; align-items: center; transition: transform 0.18s var(--pg-ease, ease-out); }
  .server-pill.open .chev { transform: rotate(180deg); }

  /* ---- TOP-RIGHT pill: lock · cast · PiP ---- */
  .top-right {
    pointer-events: auto;
    position: absolute; z-index: 2;
    top: max(10px, var(--pl-chrome-top, 16px));
    right: max(12px, env(safe-area-inset-right));
    display: flex; align-items: center; gap: 2px; padding: 6px; border-radius: 999px;
    border: 1px solid var(--pg-line, rgba(12, 16, 24, 0.1));
    background: var(--pg-glass, rgba(255, 255, 255, 0.82));
    backdrop-filter: var(--pg-blur, saturate(1.5) blur(26px));
    -webkit-backdrop-filter: var(--pg-blur, saturate(1.5) blur(26px));
    box-shadow: 0 18px 44px -26px rgba(0, 0, 0, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.6);
    color: var(--pg-ink, #0e1218);
  }

  /* Shared icon button (top-right pill + bottom bar). */
  .ib {
    width: 34px; height: 34px; border-radius: 999px; border: 0; background: transparent;
    color: var(--pg-ink, #0e1218); display: grid; place-items: center; cursor: pointer;
    font: inherit;
    transition: background 0.16s var(--pg-ease, ease-out), transform 0.12s var(--pg-ease, ease-out);
  }
  .ib:hover { background: rgba(12, 16, 24, 0.08); }
  .ib:active { transform: scale(0.93); }
  .ib:disabled { opacity: 0.45; cursor: default; }
  .ib:disabled:hover { background: transparent; }
  .ib[aria-pressed='true'] { background: rgba(255, 77, 125, 0.16); color: var(--pg-accent-ink, #c81f52); }
  .ib:focus-visible { outline: 2px solid var(--pg-accent-ink, #c81f52); outline-offset: 2px; }

  /* ---- CENTRE transport ---- */
  .transport {
    pointer-events: auto;
    position: absolute; z-index: 3;
    left: 50%; top: 50%; transform: translate(-50%, -50%);
    display: flex; align-items: center; gap: clamp(14px, 2.4vw, 26px);
  }
  .tbtn {
    position: relative; display: grid; place-items: center; cursor: pointer;
    border: 1px solid rgba(255, 255, 255, 0.5); border-radius: 999px;
    background: rgba(255, 255, 255, 0.3); color: #0b0e13;
    width: clamp(40px, 4.6vw, 48px); aspect-ratio: 1;
    backdrop-filter: var(--pg-blur, saturate(1.5) blur(26px));
    -webkit-backdrop-filter: var(--pg-blur, saturate(1.5) blur(26px));
    box-shadow: 0 10px 30px -14px rgba(0, 0, 0, 0.6);
    transition: transform 0.18s var(--pg-ease, ease-out), background 0.18s var(--pg-ease, ease-out);
  }
  .tbtn:hover { background: rgba(255, 255, 255, 0.55); transform: scale(1.05); }
  .tbtn:active { transform: scale(0.95); }
  .tbtn:disabled { opacity: 0.5; cursor: default; }
  .tbtn:disabled:hover { transform: none; }
  .tbtn:focus-visible { outline: 2px solid #fff; outline-offset: 3px; }
  .tbtn .num { position: absolute; font-family: 'Azeret Mono', ui-monospace, monospace; font-size: 9px; font-weight: 700; margin-top: 20px; }
  .tbtn.main { width: clamp(62px, 7.4vw, 80px); background: #fff; color: #0a0c11; border-color: #fff; box-shadow: 0 18px 44px -16px rgba(0, 0, 0, 0.8); }
  .tbtn.main:hover { background: #fff; transform: scale(1.06); }

  /* ---- BOTTOM bar ---- */
  .bar {
    pointer-events: auto;
    position: absolute; z-index: 4;
    left: clamp(10px, 1.8vw, 20px); right: clamp(10px, 1.8vw, 20px);
    bottom: clamp(10px, 1.8vw, 20px);
    display: flex; align-items: center; gap: clamp(6px, 1vw, 12px);
    padding: 9px clamp(10px, 1.4vw, 14px); border-radius: 999px;
    border: 1px solid var(--pg-line, rgba(12, 16, 24, 0.1));
    background: var(--pg-glass, rgba(255, 255, 255, 0.82));
    backdrop-filter: var(--pg-blur, saturate(1.5) blur(26px));
    -webkit-backdrop-filter: var(--pg-blur, saturate(1.5) blur(26px));
    box-shadow: 0 18px 44px -26px rgba(0, 0, 0, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.6);
    color: var(--pg-ink, #0e1218);
  }
  .bar .ib { width: 36px; height: 36px; }
  .time { font-family: 'Azeret Mono', ui-monospace, monospace; font-size: 12px; color: var(--pg-ink-dim, #5b6573); font-variant-numeric: tabular-nums; min-width: 46px; text-align: center; letter-spacing: -0.02em; border: 0; background: transparent; font-weight: 400; cursor: default; padding: 0; }
  .time.now { color: var(--pg-ink, #0e1218); font-weight: 600; }
  .time.duration-toggle { cursor: pointer; border-radius: 8px; }
  .time.duration-toggle:hover { background: rgba(12, 16, 24, 0.06); }
  .time.duration-toggle:focus-visible { outline: 2px solid var(--pg-accent-ink, #c81f52); outline-offset: 1px; }

  /* Progress: DARK fill on a LIGHT track (the v3 signature). The range
     input stays the interaction surface (keyboard + drag) as a transparent
     overlay across the full 26px hit area. */
  .progress-wrap { position: relative; flex: 1 1 auto; min-width: 60px; height: 26px; display: flex; align-items: center; }
  .progress-track { position: relative; width: 100%; height: 4px; border-radius: 99px; background: rgba(12, 16, 24, 0.16); transition: height 0.16s var(--pg-ease, ease-out); overflow: visible; }
  .progress-wrap:hover .progress-track, .progress-wrap:focus-within .progress-track { height: 7px; }
  .progress-buffer { position: absolute; left: 0; top: 0; bottom: 0; border-radius: 99px; background: rgba(12, 16, 24, 0.22); }
  .progress-fill { position: absolute; left: 0; top: 0; bottom: 0; border-radius: 99px; background: #111722; }
  .progress-knob { position: absolute; top: 50%; left: 0; width: 13px; height: 13px; border-radius: 50%; background: #111722; border: 2px solid #fff; transform: translate(-50%, -50%) scale(0); transition: transform 0.16s var(--pg-ease, ease-out); box-shadow: 0 2px 10px rgba(0, 0, 0, 0.35); }
  .progress-wrap:hover .progress-knob, .progress-wrap:focus-within .progress-knob { transform: translate(-50%, -50%) scale(1); }
  .progress-input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; }
  .progress-input:disabled { cursor: default; }
  .progress-input:focus-visible { outline: 2px solid var(--pg-accent-ink, #c81f52); outline-offset: 3px; border-radius: 99px; }

  /* Volume: the slider reveals on hover / focus-within (desktop); touch
     devices keep the mute toggle + the swipe gesture. */
  /* Part 8 — VERTICAL volume popup: bottom-anchored above the button (~90px
     tall), appears on hover/focus-within, closes on mouse-leave/blur. Rises
     upward so it NEVER overlaps the progress bar. Glass surface so it reads
     over the video. */
  .volume-wrap { position: relative; display: flex; align-items: center; }
  .volume-popup { position: absolute; bottom: calc(100% + 8px); left: 50%; transform: translateX(-50%) scale(0.96); transform-origin: bottom center; display: flex; align-items: center; justify-content: center; height: 96px; width: 36px; padding: 8px 0; border-radius: 12px; background: var(--pg-glass-strong, rgba(255, 255, 255, 0.94)); border: 1px solid var(--pg-line, rgba(12, 16, 24, 0.1)); backdrop-filter: var(--pg-blur, saturate(1.5) blur(26px)); -webkit-backdrop-filter: var(--pg-blur, saturate(1.5) blur(26px)); box-shadow: 0 18px 44px -26px rgba(0, 0, 0, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.6); opacity: 0; visibility: hidden; pointer-events: none; transition: opacity 0.18s var(--pg-ease, ease-out), transform 0.18s var(--pg-ease, ease-out), visibility 0s linear 0.18s; }
  .volume-wrap:hover .volume-popup, .volume-wrap:focus-within .volume-popup { opacity: 1; visibility: visible; pointer-events: auto; transform: translateX(-50%) scale(1); transition: opacity 0.18s var(--pg-ease, ease-out), transform 0.18s var(--pg-ease, ease-out), visibility 0s linear 0s; }
  /* Vertical range: writing-mode makes the native track vertical (modern
     browsers); direction: rtl so UP = higher volume. */
  .volume-popup input { -webkit-appearance: none; appearance: none; writing-mode: vertical-lr; direction: rtl; width: 4px; height: 76px; border-radius: 99px; background: linear-gradient(0deg, #111722 var(--volume-fill, 70%), rgba(12, 16, 24, 0.2) var(--volume-fill, 70%)); outline: none; cursor: pointer; }
  .volume-popup input::-webkit-slider-thumb { -webkit-appearance: none; width: 12px; height: 12px; border-radius: 50%; background: #111722; border: 2px solid #fff; box-shadow: 0 1px 6px rgba(0, 0, 0, 0.35); }
  .volume-popup input::-moz-range-thumb { width: 12px; height: 12px; border: 2px solid #fff; border-radius: 50%; background: #111722; }
  .volume-popup input:focus-visible { outline: 2px solid var(--pg-accent-ink, #c81f52); outline-offset: 4px; }

  .gear { background: rgba(12, 16, 24, 0.07); }
  .gear:hover { background: rgba(12, 16, 24, 0.14); }

  /* ---- Paused zone (card + Up-next while settled-paused) ---- */
  .paused-zone { position: absolute; z-index: 2; top: 68px; left: 16px; right: 16px; bottom: calc(84px + env(safe-area-inset-bottom, 0px)); pointer-events: none; display: flex; flex-direction: column-reverse; justify-content: flex-start; }
  .paused-zone > * { pointer-events: auto; }
  .paused-card { position: absolute; left: 0; bottom: 0; display: flex; flex-direction: column; gap: 4px; max-width: 520px; max-height: 100%; padding: 4px 10px; }
  .paused-title { font-size: clamp(19px, 2.6vw, 26px); font-weight: 700; letter-spacing: -0.02em; line-height: 1.12; color: #fff; text-shadow: 0 2px 18px rgba(0, 0, 0, 0.55); }
  /* Part 4 — the TMDB title logo (transparent PNG) rendered as the title. */
  .paused-logo { max-height: clamp(48px, 9vw, 84px); max-width: min(420px, 70vw); width: auto; height: auto; object-fit: contain; filter: drop-shadow(0 2px 18px rgba(0, 0, 0, 0.55)); }
  .paused-meta { font-family: 'Azeret Mono', ui-monospace, monospace; font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; color: rgba(255, 255, 255, 0.72); }
  .paused-overview { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; max-width: 60ch; margin: 4px 0 0; font-size: 12.5px; line-height: 1.55; color: rgba(255, 255, 255, 0.66); }
  .resume-pill { display: inline-flex; align-items: center; gap: 7px; align-self: flex-start; height: 38px; margin-top: 6px; padding: 0 18px; border: 0; border-radius: 999px; color: #101013; background: #fff; font: inherit; font-size: 13px; font-weight: 650; cursor: pointer; box-shadow: 0 6px 22px rgba(0, 0, 0, 0.4); transition: transform var(--pg-ease, ease-out), box-shadow var(--pg-ease, ease-out); }
  .resume-pill:hover, .resume-pill:focus-visible { transform: scale(1.02); box-shadow: 0 8px 26px rgba(0, 0, 0, 0.5); }
  .resume-pill:active { transform: scale(0.98); }

  /* ---- Landscape phones: the bar stays PINNED in EVERY state ---- */
  @media (orientation: landscape) and (max-height: 560px) {
    .bar { bottom: max(8px, env(safe-area-inset-bottom)); left: 8px; right: 8px; padding: 7px 10px; gap: 6px; }
    .bar .ib { width: 32px; height: 32px; }
    .time { min-width: 40px; font-size: 11px; }
    .transport { gap: 14px; }
    .tbtn { width: 40px; }
    .tbtn.main { width: 56px; }
    .server-pill, .top-right { top: max(10px, env(safe-area-inset-top)); }
    .server-pill { left: calc(max(10px, env(safe-area-inset-left)) + var(--pl-chip-size, 40px) + 8px); padding: 6px 12px 6px 9px; }
    .top-right { right: 10px; }
    .server-pill .srv-meta { display: none; }
    .paused-zone { top: 56px; bottom: calc(64px + env(safe-area-inset-bottom, 0px)); }
  }
  @media (max-width: 720px) {
    .server-pill .srv-meta { display: none; }
    .time { min-width: 40px; font-size: 11px; }
  }
  @media (max-width: 480px) {
    .volume-wrap:hover .volume-slider, .volume-wrap:focus-within .volume-slider { width: 64px; }
    .volume-slider input { width: 58px; }
  }
  /* Preference media queries: solid surfaces (no translucency), stronger
     hairlines (more contrast), no motion. */
  @media (prefers-reduced-transparency: reduce) {
    .server-pill, .top-right, .bar, .tbtn { background: rgba(250, 250, 252, 0.96); backdrop-filter: none; -webkit-backdrop-filter: none; }
    .tbtn.main { background: #fff; }
  }
  @media (prefers-contrast: more) {
    .server-pill, .top-right, .bar { border-color: rgba(12, 16, 24, 0.28); }
  }
  @media (prefers-reduced-motion: reduce) {
    .server-pill, .ib, .tbtn, .progress-track, .progress-knob, .volume-slider, .time, .chev, .resume-pill { transition: none; }
  }
</style>
