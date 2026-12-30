<script lang="ts" context="module">
  // Watch/player fixes (topic 3.2) — the VidVault silent-embed diagnostic
  // fires ONCE PER APP SESSION: this module-scope flag survives PlayerShell
  // remounts (watch → detail → watch) and resets only on a full page load,
  // so one session can never spam more than one 'vidvault-silent' report.
  let vidvaultSilentReportedThisSession = false;
</script>

<script lang="ts">
  /**
   * Part E — PLAYER STATE MACHINE
   *
   *   idle → preparing → loading → playing ⇄ paused → buffering → ended
   *
   * Error classes (Part A — never share a single string):
   *   castHint    — transient, non-blocking (cast cancel, feature unavailable)
   *   sourceError — recoverable, scoped to the current source
   *   fatalError  — the player itself cannot work (media error, timeout, no source)
   *
   * Legal transitions:
   *   preparing    → loading | embed-loading | error | source-unavailable
   *   loading      → playing | paused | error | switching-source
   *   playing      → paused | buffering | ended | error | switching-source
   *   paused       → playing | buffering | error | switching-source
   *   buffering    → playing | paused | error
   *   ended        → playing (replay) | switching-source
   *   error        → switching-source (retry) | preparing (new source)
   *   switching-source → preparing | loading | embed-loading | error
   *
   * Only fatalError may render the full-screen overlay.
   * castHint auto-hides in 3s and NEVER blocks playback.
   * sourceError shows a compact banner; the player element stays alive.
   */
  import { browser } from '$app/environment';
  import { onDestroy, onMount, tick } from 'svelte';
  import { AlertTriangle, ArrowLeft, Check, Loader2, LockOpen, Maximize2, Minimize2, Play, RotateCcw, RotateCcwSquare, RotateCwSquare, Settings2, Sun, Volume2, X } from 'lucide-svelte';
  // Task 13: safe source icon renderer + centralized badge labels for the
  // source selector (presentation metadata from the public streaming config).
  import SourceIcon from '$lib/components/source/SourceIcon.svelte';
  import { sourceBadgeLabel } from '$lib/shared/source-presentation';
  import PlayerControls from './PlayerControls.svelte';
  import PlayerViewport from './PlayerViewport.svelte';
  import type { PlayerContentContext, PlayerEpisode, PlayerEpisodeTarget, PlayerInternalQualityOption, PlayerPlaybackState, PlayerProgressEvent, PlayerQualityOption, PlayerSeasonOption, PlayerSeasonView, PlayerSource, PlayerSourceOption } from '$lib/shared/player';
  import { PLAYER_AUTO_QUALITY_ID, formatPlayerTime } from '$lib/shared/player';
  import { sourceIsExpired, isEmbedOriginAllowed, isPlayablePlayerSource } from '$lib/shared/player-guards';
  import { providerExpectsPostMessage } from '$lib/shared/player-capabilities';
  import { adjacentEpisode, adjacentSource, clampSeek } from '$lib/shared/player-state';
  // Phase 9: robust pending-seek state machine (streaming VOD seeking) — pure,
  // unit-tested; the shell feeds it media snapshots and applies the result.
  import { applyPendingSeek, capturePendingSeek, createPendingSeek, type PendingSeekState } from '$lib/client/player/pending-seek';
  // Player UI V2 (Part 1, Phase 2): touch gestures (left = simulated
  // brightness overlay, right = volume) + the pure helpers for the indicator.
  // Player V2 corrections: the tap-gesture controller adds double-tap seek
  // (left −10 s / right +10 s) and press-and-hold 2× with exact restore.
  // Round 53 (F1b): the wheel controller drives the SAME brightness/volume
  // handlers + HUD from the desktop mouse wheel (pointer-fine devices only).
  // Round 53 (F1c): the tap controller also feeds on mouse clicks (pointer
  // events, pointerType 'mouse' only) so a desktop click toggles play/pause.
  import { brightnessDimOpacity, clampBrightness, createPlayerGestureController, createPlayerTapGestureController, createPlayerWheelController, gestureIndicatorPercent, type GestureKind, type PlayerGestureController, type PlayerTapGestureController, type TapSeekDirection } from '$lib/client/player/touch/gestures';
  // Player UI V2 (Part 1, Phase 3A): external (VDRK) subtitle lists — same-origin
  // proxy tracks, bounded TTL cache, validated entries. The request-key
  // helper aliases the controller's OWN key space — the shell's stale guards
  // must compare results against it (see loadExternalSubtitles below).
  import { createExternalSubtitleController, externalSubtitlesKey as externalSubtitleRequestKey, mergeSubtitleTracks, type ExternalSubtitleRequest, type ExternalSubtitleTrack } from '$lib/client/player/subtitles/external-subtitles';
  // Focused player fixes (Issues 1+2): versioned local subtitle preferences
  // (size / position / sync offset / colour / border) — safe defaults, no DB.
  import { DEFAULT_SUBTITLE_PREFERENCES, loadSubtitlePreferences, sanitizeSubtitlePreferences, saveSubtitlePreferences, type SubtitlePreferences } from '$lib/client/player/subtitles/subtitle-preferences';
  // Player UI V2 (Part 1, Phase 3B): TheIntroDB Skip Intro lookup — read-only,
  // optional-by-design, validated segments in SECONDS for the player seek API.
  import { createIntroLookup, introRequestKey, type IntroMediaRequest, type IntroSegment } from '$lib/client/player/intro/intro-client';
  // Player UI V2 (Part 2, Phase 4): Google Cast (Web Sender) for eligible
  // direct-media sources — static eligibility gates + CORS probe + CAF SDK
  // controller (lazy, once per page; remote state mirrored into the shell).
  import {
    createCastController,
    evaluateCastEligibility,
    probeMediaCastability,
    type CastControllerState,
    type CastEligibility,
  } from '$lib/client/player/cast/cast-client';
  // Phase 10 (GOAL 18): audio-track display — a LOCAL structural type so the
  // shell stays engine-library-name-free (same pattern as WakeLockSentinelHandle).
  type AudioTrackHandle = { id: number; lang?: string; name?: string; default?: boolean };
  // Phase 10 (GOALS 12–15): honest badges for uncertain formats.
  import { checkMediaCompatibility, type MediaCompatibilityDecision } from '$lib/client/player/media-capabilities';
  import { markPlayerMilestone, measurePlayerStartup } from '$lib/client/player/player-timing';
  // C) Error telemetry — trackPlaybackFailure for player-side failures.
  import { trackPlaybackFailure } from '$lib/client/analytics/track';
  // FIX 1 — in-player episode sheet: unreleased episodes must be INACTIVE.
  // The shared helper (the same one SeasonEpisodes.svelte uses) decides
  // release eligibility from the episode's airDate; missing/invalid dates
  // stay conservatively released (trusted-availability fallback).
  import { isEpisodeReleased } from '$lib/shared/episode-eligibility';
  // Watch/player fixes (topic 4c) — the player's episode sheet mirrors the
  // detail page's read-only watch state (completed tick + muted title,
  // in-progress bar) from the SAME local progress store. Read-only consumer:
  // no writes, no DB mutation, no server call from the shell.
  import { getLocalProgressRecords } from '$lib/client/progress/service';
  import type { WatchProgressRecord } from '$lib/client/progress/types';
  // TASK B — DevTools-level diagnostics collector: window errors,
  // failed player fetch/XHR and engine fatals are captured while the session
  // is open and attached to every playback failure report.
  import { startPlayerDiagnostics, stopPlayerDiagnostics, collectPlayerDiagnostics, recordEmbedMessageProbe } from '$lib/client/player/diagnostics';
  import { isHDPlay4uUrl } from '$lib/client/player/providers/hdplay4u-adapter';
  // Embed message defense-in-depth: postMessage provider adapters drop any
  // message whose event.source is not the ACTIVE embed iframe's window while
  // this shell has one bound (origin validation stays the primary gate).
  import { setActiveIframeWindowResolver } from '$lib/client/player/providers/post-message-utils';
  // Per-source Landscape-control positioning (Admin "Player Controls Position").
  import { landscapeControlInlineStyle, controlsPlacementInlineStyle, controlsSizeInlineStyle, resolveControlPlacement, resolveControlSize, resolveLandscapeControlPlacement, resolveGridCell, gridCellInlineStyle } from '$lib/shared/player-controls-position';
  // MAVP-3 Issue 1: the MAVP-2 landscape-first presentation (click-time
  // request + shell mount adoption) was REMOVED — playback opens in the
  // device's EXISTING orientation on every entry path. The manual Landscape
  // control (toggleLandscape) and the F-key fullscreen remain the only
  // orientation/fullscreen entry points, exactly as before.

  export let source: PlayerSource | null = null;
  export let content: PlayerContentContext;
  export let initialProgress = 0;
  export let sourceOptions: PlayerSourceOption[] = [];
  export let episodes: PlayerEpisode[] = [];
  export let currentEpisode: PlayerEpisodeTarget | null = null;
  export let onProgress: (event: PlayerProgressEvent) => void = () => {};
  export let onSourceChange: (sourceId: string, variant?: string) => void = () => {};
  // 2026-10 round 33 — the FRESH-FETCH retry contract. When the parent
  // provides `onRetry` (the watch route re-runs prepareSource for the
  // CURRENT source — a brand-new POST /api/playback/resolve), the manual
  // "Try again" button ALWAYS delegates to it. The old internal-only paths
  // could never recover a RESOLUTION failure: with `source` null (resolve
  // failed) `videoElement.load()` has nothing to reload and the parent's
  // resolutionError stays set — the error card never cleared and the button
  // looked dead. The prop is optional so every other shell consumer keeps
  // the legacy self-contained behavior.
  export let onRetry: (() => void) | null = null;
  export let onEpisodeChange: (target: PlayerEpisodeTarget) => void = () => {};
  // Task 6 (2026-10-15) — in-sheet season switching. OPTIONAL props: when
  // `seasons` is empty (movies, anime movies, single-season shows) the
  // sheet renders EXACTLY as before. The watch page owns the data (the
  // existing /api/content/series/[id]/season/[season] contract) and hands
  // the selected season's episodes to the sheet via `seasonView` — no new
  // API, no separate playback state system.
  export let seasons: PlayerSeasonOption[] = [];
  export let seasonView: PlayerSeasonView | null = null;
  export let onSeasonSelect: (season: number) => void = () => {};
  export let onSeasonRetry: () => void = () => {};
  export let onClose: () => void = () => {};
  // svelte-ignore export_let_unused -- accepted by the watch route for API compatibility; the immersive redesign uses a Back FAB instead of a Details button
  export let onDetails: () => void = () => {};
  export let onIframeReady: (iframe: HTMLIFrameElement) => void = () => {};
  // Phase 6 audit fix 2: embed playback event sink. The watch route sets this
  // prop to { type, _seq, sourceId } whenever the PlaybackManager receives a
  // normalized provider playback event from an embed adapter. PlayerShell
  // watches this prop reactively and acquires/releases the Wake Lock
  // accordingly. The `sourceId` field lets PlayerShell reject stale events
  // from an old source after a source switch — the PlaybackManager has its
  // own session guards, but a stale postMessage could still arrive between
  // the source switch and the adapter destroy. The `embedPlaying` state is
  // driven ONLY by these normalized events (never by iframe DOM load), so
  // black-box embed providers that never post play/pause events never
  // acquire a wake lock — which is correct (iframe load ≠ actual playback).
  // MAVP-4 Issue 1: the forward also carries 'timeupdate'/'ready' — the
  // presentation signals for the embed presentation gate (see
  // handleEmbedPlaybackEvent). 2026-12-21: it also carries 'error' — an
  // EXPLICIT normalized provider error event (manager 'error'/'provider-'
  // 'error'), the only provider-reported crash evidence the shell can act
  // on (see handleEmbedPlaybackEvent).
  export let embedPlaybackEvent: { type: 'play' | 'pause' | 'ended' | 'timeupdate' | 'ready' | 'error'; _seq?: number; sourceId?: string } | null = null;
  export let resolving = false;
  // MAVP-3 Issue 4: explicit control-position CALIBRATION session. The watch
  // route sets this when the player was opened with `?controls=calibrate` —
  // the documented way to inspect a per-source calibration in the running
  // player. While the calibration session is open, the floating controls and
  // the positioning are held visible (the inactivity timer is never armed);
  // every playback session opened WITHOUT the parameter keeps the exact 5s
  // auto-hide contract. The mode is per-session, opt-in, and never disables
  // auto-hide globally or forces controls visible during normal playback.
  export let calibrationMode = false;
  // MAVP-3 Issue 1: the deviceType prop was removed together with the
  // automatic landscape-first presentation it existed to gate. The shell no
  // longer rotates or locks orientation on any entry path; desktop/TV and
  // mobile behave identically at startup (the device's current orientation).
  export let resolutionError = '';
  export let resolutionMessage = '';
  // Player UI V2 (Part 1, Phase 1C): 'title-unavailable' is forwarded when the
  // resolver CONFIRMED the title does not exist on the selected source
  // (TITLE_NOT_AVAILABLE). The card then shows the title-unavailable heading
  // with the failing source's display name + a source-switch action.
  export let resolutionKind: 'provider-error' | 'unsupported' | 'unavailable' | 'title-unavailable' = 'provider-error';
  // Player UI V2 (Part 1, Phase 1C): display name of the source the user last
  // requested (watch route); used only by the title-unavailable heading.
  export let resolutionSourceName = '';
  let viewport: PlayerViewport;
  let videoElement: HTMLVideoElement | undefined;
  let iframeElement: HTMLIFrameElement | undefined;
  let playerRoot: HTMLElement;
  let currentTime = initialProgress;
  let duration = 0;
  let buffered = 0;
  let playing = false;
  let muted = false;
  let volume = 1;
  let playbackRate = 1;
  // Player V2 corrections (real-device feedback): display mode of the DIRECT
  // video surface — 'fit' (object-fit: contain, the historical default),
  // 'fill' (cover — aspect preserved, crop allowed), 'stretch' (fill — both
  // axes, distortion allowed). CSS-only: switching never restarts the stream
  // and never moves the playhead. Embeds never receive the control.
  let displayMode: 'fit' | 'fill' | 'stretch' = 'fill';
  let fullscreen = false;
  let landscapeMode = false;
  let landscapeToggleInFlight = false;
  // MAVP-5 (Issue 5) — LANDSCAPE PRESENTATION-INTENT PRESERVATION.
  //
  // A source switch REMOUNTS the provider iframe ({#key iframeKey}); when
  // the provider iframe holds document focus (the normal post-Play state —
  // the MAVP-3 recurring-reveal contract relies on it), removing the
  // focused element inside the fullscreen element makes mobile browsers
  // fire a fullscreen-exit. The fullscreenchange handler treated EVERY
  // fullscreen loss as a user exit — unlocking the orientation and
  // reverting the shell to portrait mid-source-switch.
  //
  // The presentation is now intent-preserving:
  //   * entering the landscape presentation records `landscapePresentationIntent`;
  //   * a fullscreen loss WHILE the intent is active AND within a bounded
  //     window after the last source switch (lastSourceSwitchAt — both the
  //     new-source and same-source-URL remount watchers stamp it) is treated
  //     as a switch-triggered loss: the shell re-acquires the Mavero
  //     fullscreen + re-issues the landscape orientation lock ONCE
  //     (bounded, no duplicate lock requests — landscapeRestoreInFlight)
  //     and KEEPS the CSS landscape presentation (`.landscape-mode` works
  //     without fullscreen) if the platform declines the re-acquisition;
  //   * explicit user exits (toggleLandscape exit branch,
  //     exitMaveroFullscreen) clear the intent and behave exactly as before;
  //   * portrait sessions are untouched — nothing in the switch path ever
  //     SETS landscapeMode, so switching sources in portrait stays portrait;
  //   * the intent clears on destroy (no stale state across navigation).
  // The window is a documented policy bound (like the 18 s load timeout and
  // the 5 s auto-hide) — it can never capture a deliberate user exit more
  // than LANDSCAPE_RESTORE_WINDOW_MS after a source switch.
  let landscapePresentationIntent = false;
  let landscapeRestoreInFlight = false;
  let lastSourceSwitchAt = 0;
  const LANDSCAPE_RESTORE_WINDOW_MS = 2000;
  // MAVP-2 Phase 5: the position PROFILES follow the REAL viewport orientation
  // (not the Mavero landscape presentation toggle) so a physically rotated
  // device — even when the orientation LOCK was declined — immediately uses
  // the matching saved profile. Tracked via matchMedia in onMount; the SSR
  // default mirrors the previous behaviour (landscapeMode=false → portrait).
  let playerOrientation: 'portrait' | 'landscape' = 'portrait';
  let orientationMediaQuery: MediaQueryList | undefined;
  let pictureInPicture = false;
  let pictureInPictureSupported = false;
  // Focused fixes (Issue 1): the custom subtitle overlay yields to the OS
  // painter while the video surface alone is visible (PiP window, native
  // VIDEO fullscreen — iOS path). Mavero fullscreen (playerRoot) keeps the
  // overlay (it is part of the shell surface).
  let nativeVideoFullscreen = false;
  $: subtitleOverlaySuppressed = pictureInPicture || nativeVideoFullscreen;
  // Player startup redesign: the shell mounts BEFORE the source resolves —
  // the initial state is 'preparing' (single lightweight loading card), never
  // 'source-unavailable'. Real unavailability still arrives through explicit
  // state mutations (togglePlay fallback, resolutionKind, adapter errors), so
  // no error path is lost — only the mount-time flash of the error card is.
  // 2026-12-30 — PERF TELEMETRY (one summary per playback session).
  // Time-to-first-frame + rebuffer count + source type → POST
  // /api/playback/perf on unmount (sendBeacon, numbers only). The endpoint
  // aggregates and sends a throttled Telegram digest, so a performance fix
  // can actually be verified instead of guessed.
  let perfStartAt = 0;
  let perfFirstFrameMs: number | null = null;
  let perfRebufferCount = 0;
  let perfWasBuffering = false;
  let perfReported = false;
  function reportPlaybackPerf(): void {
    if (perfReported || perfFirstFrameMs === null) return;
    perfReported = true;
    try {
      const payload = JSON.stringify({
        ttffMs: Math.round(perfFirstFrameMs),
        rebuffers: perfRebufferCount,
        sourceType: source?.type === 'direct' ? 'direct' : source?.type === 'embed' ? 'embed' : 'unknown',
      });
      if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
        navigator.sendBeacon('/api/playback/perf', new Blob([payload], { type: 'application/json' }));
      }
    } catch { /* telemetry must never break playback */ }
  }
  onDestroy(reportPlaybackPerf);
  $: if (perfStartAt === 0 && typeof performance !== 'undefined') perfStartAt = performance.now();
  $: if (perfFirstFrameMs === null && state === 'playing' && perfStartAt > 0) perfFirstFrameMs = performance.now() - perfStartAt;
  $: if (perfFirstFrameMs !== null) {
    const bufferingNow = state === 'buffering';
    if (bufferingNow && !perfWasBuffering) perfRebufferCount += 1;
    perfWasBuffering = bufferingNow;
  }

  let state: PlayerPlaybackState = 'preparing';
  // Part A — THREE ERROR CLASSES (replaces the single errorMessage string):
  //   castHint    — transient, non-blocking (cast cancel, feature unavailable).
  //                Auto-hides in ~3s. The video keeps playing / stays paused.
  //   sourceError — recoverable, scoped to the current source. Compact banner.
  //   fatalError  — the player itself cannot work. Full-screen overlay only.
  let castHint = '';
  let sourceError = '';
  let fatalError = '';
  // Backward-compat alias: the overlay and resolutionError paths still check
  // `errorMessage` — now it's a computed combination of fatalError only.
  // NOTE: this is intentionally NOT a reactive `$:` binding — fatalError is
  // set imperatively in timer callbacks and error handlers. A reactive
  // binding creates a cyclical dependency through mediaUrl → selectedServer
  // → state → mediaUrl. Instead, every place that sets `fatalError` also
  // sets `errorMessage` directly.
  let errorMessage = '';
  let selectedQuality = '';
  // 2026-10 round 32 (VidCore Multi Stream): the selected SERVER URL (from
  // source.metadata.servers). '' = the resolver's primary stream (source.url)
  // — every legacy source keeps playing exactly as before. serverFallbackTried
  // records the servers a fatal error already fell back through (reset on
  // 'playing' and on source change) so the fallback walk is finite.
  let selectedServer = '';
  // Round 36 D — per-server-entry qualities (for Vidstream language entries).
  // Round 42 — optional per-entry protocol: 'dash' for DASH rows, absent
  // ('hls') for every pre-existing group. Round 50 — 'mp4' added for VidMovies
  // rows (direct MP4 — the NATIVE playback path; never hls.js, never the VOD DASH engine).
  let selectedServerEntry: { url: string; label: string; server?: string; language?: string; qualities?: Array<{ label: string; url: string }>; protocol?: 'hls' | 'dash' | 'mp4' } | undefined;
  let serverQualities: Array<{ label: string; url: string }> = [];
  let serverFallbackTried: string[] = [];
  // A) SMART AUTO-SWITCH — per-server health ledger. A server that fails for
  // real is marked RED for the rest of this title's session and never
  // retried. The ledger resets on a new title (content.id change) or a manual
  // source switch.
  // 2026-12-25 (owner-reported error-timing bug) — the FIXED 6s start budget
  // (SERVER_START_BUDGET_MS) was replaced by a PROGRESS-BASED watchdog: while
  // the engine is genuinely LOADING (manifest fetched/parsed, fragment
  // requests succeeding, buffered advance — every real progress signal RESETS
  // the timer) the player stays in the loading state, NEVER shows the error
  // card and never marks the server red. The error path fires only on a REAL
  // failure: a fatal engine error (the viewport error path, unchanged) or a
  // genuine stall — NO progress signal at all for NO_PROGRESS_STALL_MS (25s).
  // The old 12s DIRECT_LOAD_TIMEOUT backstop and the direct-branch 10s safety
  // net folded into the same watchdog (they fired on fixed clocks too and
  // errored healthy-but-slow loads the same way).
  const NO_PROGRESS_STALL_MS = 25_000;
  type ServerHealth = 'untried' | 'green' | 'red';
  let serverHealthLedger: Record<string, 'untried' | 'green' | 'red'> = {};
  let noProgressTimer: ReturnType<typeof setTimeout> | undefined;
  // The (sourceId:url) session the armed watchdog belongs to — a stale timer
  // from a departed source/server can never act (FIX 2a contract).
  let noProgressKey = '';
  let noProgressSourceId = '';

  function resetServerHealthLedger() {
    serverHealthLedger = {};
    clearNoProgressWatchdog();
  }

  function clearNoProgressWatchdog() {
    if (noProgressTimer) { clearTimeout(noProgressTimer); noProgressTimer = undefined; }
    noProgressKey = '';
    noProgressSourceId = '';
  }

  function markServerGreen() {
    const key = selectedServer || source?.url || '';
    if (key && serverHealthLedger[key] !== 'green') {
      serverHealthLedger[key] = 'green';
    }
    clearNoProgressWatchdog();
  }

  function markServerRed(url: string) {
    if (url && serverHealthLedger[url] !== 'red') {
      const label = servers.find((s) => s.url === url)?.label ?? 'unknown';
      console.warn(`[PlayerShell] marking server RED: ${label} (${url.slice(0, 60)}…)`);
      serverHealthLedger[url] = 'red';
    }
  }

  /** (Re)arms the no-progress window. Called by start + every progress reset. */
  function armNoProgressTimer() {
    if (noProgressTimer) clearTimeout(noProgressTimer);
    // FIX 2a — capture (sourceId, url) at ARM time; a timer whose session
    // has changed by FIRE time is stale and must do nothing.
    const armedSourceId = noProgressSourceId;
    const armedKey = noProgressKey;
    noProgressTimer = setTimeout(() => {
      noProgressTimer = undefined;
      // Stale guards — the key (sourceId:url) must be unchanged: a reset
      // keeps the key, a clear/switch empties it, so only a genuinely
      // silent session reaches past this point.
      if (!armedKey || noProgressKey !== armedKey) return;
      if ((source?.sourceId ?? '') !== armedSourceId) return;
      if (state === 'playing' || state === 'paused' || state === 'error' || state === 'completed') return;
      // NOTE: state === 'switching-source' is the NORMAL state of a
      // mid-playback server walk (tryServerFallbackWalk sets it and re-arms
      // this watchdog) — it must NOT early-return here or the walk chain
      // would hang. Only playing/paused (success) stops the walk.
      continueAfterStall(armedSourceId);
    }, NO_PROGRESS_STALL_MS);
  }

  /** TASK C — the post-stall continuation (the old watchdog body, verbatim:
   *  report the real evidence, mark RED, walk the fallback chain). */
  function continueAfterStall(armedSourceId: string) {
    console.warn(`[PlayerShell] no media progress for ${NO_PROGRESS_STALL_MS / 1000}s on "${servers.find((s) => s.url === (selectedServer || source?.url || ''))?.label ?? 'source'}" — marking RED and walking`);
    reportPlayerFailure('timeout', `No media progress for ${NO_PROGRESS_STALL_MS / 1000}s (genuine stall)`, armedSourceId);
    // A) Mark this server RED and try the next one.
    markServerRed(selectedServer || source?.url || '');
    if (tryServerFallbackWalk()) return;
    // All direct servers exhausted → fall back to an embed source.
    // REAL evidence: 25s of ZERO progress on the active direct source —
    // 'direct-exhausted'.
    if (tryEmbedFallback('direct-exhausted')) return;
    // Everything failed → show error.
    state = 'error';
    fatalError = 'The video is not loading. Try again or choose another source.'; errorMessage = fatalError;
    revealControls();
  }

  /** Arms the watchdog for one (sourceId:url) prepare session. */
  function startNoProgressWatchdog(key: string) {
    clearNoProgressWatchdog();
    noProgressKey = key;
    noProgressSourceId = source?.sourceId ?? '';
    armNoProgressTimer();
  }

  /**
   * PROGRESS SINK — every real progress signal calls this. It RESETS the
   * no-progress window; while signals keep arriving the error path can
   * never fire. A no-op when the watchdog is not armed (playing/paused/
   * embed sessions — disarmServerStartTimer already cleared it).
   */
  function resetNoProgressWatchdog() {
    if (!noProgressTimer) return; // not armed — success/teardown session
    // Belt-and-braces state gate: only a still-loading session resets.
    if (state !== 'preparing' && state !== 'switching-source' && state !== 'buffering' && state !== 'seeking') return;
    armNoProgressTimer();
  }

  // A) Embed fallback — when every DirectStream server is RED, automatically
  // switch to an embed source (Plutonium → Vibranium → others).
  //
  // 2026-12-21 (embed auto-fallback fix) — EVIDENCE-GATED (FIX 3):
  //   * `reason` is REQUIRED and documents the real evidence that justifies
  //     the switch. Allowed reasons (FIX 3a):
  //       - 'direct-exhausted'  — every DirectStream server confirmed RED
  //         (real media error / real timeout), OR a real server-start/
  //         direct-load budget expiry on the active direct source;
  //       - 'embed-never-loaded' — the ACTIVE embed's iframe never fired
  //         `load` within the 8s EMBED_LOAD_TIMEOUT (real evidence);
  //       - 'provider-error' — the ACTIVE provider sent an explicit error
  //         event, or (VidVault only) violated its DOCUMENTED always-on
  //         postMessage contract (expects_postmessage — the only
  //         silence-based evidence permitted, gated per FIX 1c).
  //   * Silence from any other provider, a stale timer, or a source that is
  //     no longer active must NEVER reach this function — every caller
  //     stale-guards (sourceId, serverUrl) captured at ARM time (FIX 2a)
  //     and FIX 4's active-source guard covers the alert path.
  //   * Before switching, cancelPendingSourceAutomation() disarms every
  //     timer/watchdog belonging to the source being left (FIX 3c/3d) so no
  //     other timer can fight the new source — on ANY path that lands here
  //     (user pick, embed fallback, server fallback, episode change, route
  //     change — the automation is cancelled by the caller or here).
  type EmbedFallbackReason = 'direct-exhausted' | 'embed-never-loaded' | 'provider-error';
  function tryEmbedFallback(reason: EmbedFallbackReason): boolean {
    if (!sourceOptions || sourceOptions.length === 0) return false;
    const currentSourceId = source?.sourceId ?? '';
    // FIX 3b — never switch away from a source that is not actually active.
    if (!currentSourceId) return false;
    // Find embed sources that haven't been tried yet (not the current one).
    const embedSources = sourceOptions.filter(
      (s) => s.id !== currentSourceId && s.status !== 'embed-unavailable',
    );
    // Prefer Plutonium, then Vibranium, then others.
    const preferred = ['plutonium', 'vibranium', 'vidvault', 'neon'];
    const sorted = [...embedSources].sort((a, b) => {
      const aPref = preferred.findIndex((p) => a.id.toLowerCase().includes(p) || (a.name ?? '').toLowerCase().includes(p));
      const bPref = preferred.findIndex((p) => b.id.toLowerCase().includes(p) || (b.name ?? '').toLowerCase().includes(p));
      if (aPref !== -1 && bPref !== -1) return aPref - bPref;
      if (aPref !== -1) return -1;
      if (bPref !== -1) return 1;
      return 0;
    });
    const next = sorted[0];
    if (!next) return false;
    console.warn(`[PlayerShell] embed fallback (${reason}) — switching "${source?.sourceId}" → "${next.name ?? next.id}"`);
    // FIX 3c/3d — disarm EVERY timer/watchdog belonging to the source being
    // left BEFORE the switch fires, so no other automation can fight the
    // new source (the user-pick path does the same via chooseSource).
    cancelPendingSourceAutomation();
    showServerFallbackNotice('DirectStream', next.name ?? next.id);
    state = 'switching-source';
    castHint = ''; sourceError = ''; fatalError = ''; errorMessage = fatalError;
    playbackEstablished = false;
    onSourceChange(next.id);
    return true;
  }
  // Round 58 (J1) — the non-blocking SERVER-FALLBACK NOTICE ("<server>
  // unavailable — switched to <server>"): a small inline pill under the top
  // chrome that lingers ~3.6 s then fades out over ~400 ms. It never blocks
  // the pointer, never joins the focus order, and is cleared on source change
  // and teardown.
  let serverFallbackNotice = '';
  let serverFallbackNoticeFading = false;
  let serverFallbackNoticeFadeTimer: ReturnType<typeof setTimeout> | undefined;
  let serverFallbackNoticeHideTimer: ReturnType<typeof setTimeout> | undefined;
  const SERVER_FALLBACK_NOTICE_LINGER_MS = 3600;
  const SERVER_FALLBACK_NOTICE_FADE_MS = 400;

  // Part A — castHint auto-hide (3s linger, then clear). Non-blocking.
  let castHintTimer: ReturnType<typeof setTimeout> | undefined;
  const CAST_HINT_LINGER_MS = 3_000;
  function showCastHint() {
    if (castHintTimer) clearTimeout(castHintTimer);
    castHintTimer = setTimeout(() => {
      castHintTimer = undefined;
      castHint = '';
    }, CAST_HINT_LINGER_MS);
  }
  function clearCastHint() {
    if (castHintTimer) { clearTimeout(castHintTimer); castHintTimer = undefined; }
    castHint = '';
  }

  function showServerFallbackNotice(failedLabel: string, nextLabel: string) {
    serverFallbackNotice = `${failedLabel} unavailable — switched to ${nextLabel}`;
    serverFallbackNoticeFading = false;
    if (serverFallbackNoticeFadeTimer) clearTimeout(serverFallbackNoticeFadeTimer);
    if (serverFallbackNoticeHideTimer) clearTimeout(serverFallbackNoticeHideTimer);
    serverFallbackNoticeFadeTimer = setTimeout(() => {
      serverFallbackNoticeFadeTimer = undefined;
      serverFallbackNoticeFading = true;
      serverFallbackNoticeHideTimer = setTimeout(() => {
        serverFallbackNoticeHideTimer = undefined;
        serverFallbackNotice = '';
        serverFallbackNoticeFading = false;
      }, SERVER_FALLBACK_NOTICE_FADE_MS);
    }, SERVER_FALLBACK_NOTICE_LINGER_MS);
  }

  function clearServerFallbackNotice() {
    if (serverFallbackNoticeFadeTimer) { clearTimeout(serverFallbackNoticeFadeTimer); serverFallbackNoticeFadeTimer = undefined; }
    if (serverFallbackNoticeHideTimer) { clearTimeout(serverFallbackNoticeHideTimer); serverFallbackNoticeHideTimer = undefined; }
    serverFallbackNotice = '';
    serverFallbackNoticeFading = false;
  }
  // Round 45 — has the CURRENT prepare session reached real playback? Set by
  // the first media arrival (loadedmetadata / play / playing) after a
  // server/quality/source switch; reset by every switch that re-prepares the
  // stream (setServer / setQuality / chooseSource / a new source session / a
  // cleared source). A viewport error BEFORE any playback (a failed switch —
  // e.g. a DASH row whose MPD never starts, reported by the 12s DASH
  // watchdog) goes STRAIGHT to the terminal error card instead of entering
  // the server-fallback / auto-retry walk, which kept the switching overlay
  // up for minutes across a DASH-heavy server list (and forever when a wired
  // URL delivered no events at all). Mid-playback failures (playback
  // established) keep the existing fallback/auto-retry walk — the hls engine
  // path is unchanged.
  let playbackEstablished = false;
  // Part B — tracks whether the user was playing before a source/quality/server
  // switch, so handleLoadedMetadata can resume playback on the new stream.
  let wasPlayingBeforeSwitch = false;
  let selectedSubtitle = '';
  // Focused fixes (Issues 1+2): subtitle appearance + sync preferences.
  // Loaded once on mount from the versioned local store; every change is
  // sanitized and persisted (safe on SSR/private mode — session values only).
  let subtitlePrefs: SubtitlePreferences = DEFAULT_SUBTITLE_PREFERENCES;
  let sourceMenuOpen = false;
  let episodeMenuOpen = false;
  // Focused fixes (Issue 3): true while ANY PlayerControls selection sheet is
  // open — the shell stands its keyboard shortcuts and touch gestures down
  // (the sheets own Escape/Tab and every tap inside them).
  let controlsSheetsOpen = false;
  let controlsVisible = true;
  let hideTimer: ReturnType<typeof setTimeout> | undefined;
  // Round 50 (approved concept) — header + paused metadata card: the meta
  // line joins ONLY the parts of the ALREADY-AVAILABLE content metadata
  // (year · genres · runtime) — nothing is invented, no new fetching. The
  // Resume label carries the LIVE position; the pill itself reuses the
  // EXISTING resume path (togglePlay resumes from the playhead, which the
  // shell's existing auto-resume machinery already drove to the saved
  // position — in an error state togglePlay retries, the existing semantics).
  // Round 51 (approved concept, Phase 3 — series context): for SERIES the
  // meta line becomes the EPISODE line — "S<n> · E<m> · <episode title>"
  // (the episode title drops when it does not exist; NEVER invented). A
  // series' episode line replaces the movie line; movies keep the existing
  // year · genres · runtime line untouched.
  $: playerMetaLine = (content.type === 'series' || content.type === 'anime') && currentEpisode
    ? [
        `S${currentEpisode.season} · E${String(currentEpisode.episode).padStart(2, '0')}`,
        currentEpisode.title?.trim() ?? ''
      ].filter(Boolean).join(' · ')
    : [
        // Part 4 — ★ rating first (TMDB vote average, one decimal), then
        // runtime · year · genres (dot-separated, mono numerals).
        typeof content.rating === 'number' && content.rating > 0 ? `★ ${content.rating.toFixed(1)}` : '',
        typeof content.runtime === 'string' ? content.runtime.trim() : '',
        content.year ? String(content.year) : '',
        Array.isArray(content.genres) ? content.genres.filter((genre) => typeof genre === 'string' && genre.trim()).join(' · ') : ''
      ].filter(Boolean).join(' · ');
  $: playerResumeLabel = currentTime > 1 ? `Resume ${formatPlayerTime(currentTime)}` : 'Resume';
  /** Part 5 — format an ISO air date (YYYY-MM-DD) as "Jun 26, 2026" for the
   *  episode image-card meta row. Returns '' for invalid/missing dates. */
  function formatAirDate(iso: string | undefined): string {
    if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return '';
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  }
  function findNextEpisode(): PlayerEpisode | null {
    const current = currentEpisode;
    if (!current) return null;
    const index = episodes.findIndex((episode) => episode.season === current.season && episode.number === current.episode);
    return index >= 0 && index + 1 < episodes.length ? episodes[index + 1] ?? null : null;
  }
  $: nextEpisode = source?.type === 'direct' && (content.type === 'series' || content.type === 'anime') ? findNextEpisode() : null;
  $: upNextCard = nextEpisode ? { still: nextEpisode.still ?? '', title: nextEpisode.title, season: nextEpisode.season, episode: nextEpisode.number } : null;
  function playNextEpisode(): void {
    if (!nextEpisode) return;
    chooseEpisode({ season: nextEpisode.season, episode: nextEpisode.number, title: nextEpisode.title });
  }
  // Player UI V2 (Part 1, Phase 2C): touch lock. When locked, taps and swipes
  // are ignored (the gesture controller's enabled() gate + the reveal gate
  // below), the control row stays hidden, and ONE persistent unlock FAB stays
  // visible (top-right, safe-area aware) so the player can never strand the
  // user. The Back FAB remains reachable while locked (essential navigation is
  // never blocked); deliberate keyboard shortcuts are disabled while locked.
  let touchLocked = false;
  // Player v3 concept port — the settings sheet's BEHAVIOUR group state.
  // The shell owns both flags because BOTH gate shell behaviour (not mere
  // presentation): `autoplayNext` drives handleEnded's next-episode advance,
  // `skipIntroEnabled` gates the Skip Intro button. Session-only local state
  // (never persisted — same class as the reveal timers); defaults preserve
  // the pre-v3 behaviour (skip intro button visible; autoplay next ON per
  // the concept's default, overridable by the toggle).
  let autoplayNext = true;
  let skipIntroEnabled = true;
  // v3 — the settings sheet's Aspect ratio cycle (Original / 16:9 / 4:3 /
  // 2.39:1). Session-only local state; applied as a CSS class on the player
  // root that letterboxes the direct video to the chosen aspect (CSS-only;
  // embeds are untouched). Default 'original' = native aspect, no letterbox.
  let aspectOverride: 'original' | '16/9' | '4/3' | '2.39/1' = 'original';
  // FIX 1: Play UI theme — 'dark' (default) or 'light' (= today's appearance).
  // Persisted to localStorage (same convention as subtitle prefs). Default
  // when nothing is stored = 'dark'. Applied via a class on the player root.
  const PLAYER_THEME_KEY = 'mavero:player:theme:v1';
  let playerTheme: 'dark' | 'light' = 'dark';
  if (browser) {
    try {
      const stored = localStorage.getItem(PLAYER_THEME_KEY);
      if (stored === 'light' || stored === 'dark') playerTheme = stored;
    } catch { /* must never throw */ }
  }
  function setPlayerTheme(value: 'dark' | 'light') {
    playerTheme = value;
    if (browser) { try { localStorage.setItem(PLAYER_THEME_KEY, value); } catch { /* */ } }
  }
  // Part 4 — the TMDB title logo URL (transparent PNG), fetched client-side
  // from the cached backend route on mount. null until the fetch resolves
  // (or when no logo exists). Passed to PlayerControls for the paused card.
  let titleLogoUrl: string | null = null;
  // Player v3 — the bound PlayerControls instance: the S-key and the error
  // banner's "Switch source" action open the v3 SERVER SHEET, which lives
  // inside the direct-source chrome (PlayerControls).
  let controlsComponent: PlayerControls | undefined;
  // Player UI V2 (Part 1, Phase 2A): simulated player-video brightness
  // (Mavero-rendered black overlay — never a system/display brightness API).
  let brightness = 1;
  // Player UI V2 (Part 1, Phase 2A/2B): the transient gesture indicator.
  // Round 53 (F1a) — the HUD now FADES OUT: `gestureIndicatorFading` flips on
  // ~600 ms after the gesture ends (GESTURE_HUD_LINGER_MS) and the element
  // unmounts after the short opacity transition (GESTURE_HUD_FADE_MS). A new
  // gesture (or the next wheel notch) clears the flag instantly.
  let gestureIndicator: GestureKind | null = null;
  let gestureIndicatorFading = false;
  let gestureIndicatorHideTimer: ReturnType<typeof setTimeout> | undefined;
  const GESTURE_HUD_LINGER_MS = 600;
  const GESTURE_HUD_FADE_MS = 180;
  // The polite live announcement fired ONCE per completed gesture.
  let gestureAnnouncement = '';
  // Player UI V2 (Part 1, Phase 3A): external (VDRK) subtitle tracks for the
  // CURRENT media — same-origin proxy URLs, validated, media-scoped (they
  // survive source switches and reload per title/episode).
  let externalSubtitles: ExternalSubtitleTrack[] = [];
  let externalSubtitlesKey = '';
  // Player V2 corrections (Phase 2C): honest subtitle feature-state — the
  // menu ALWAYS renders and these drive its empty/error notice (the reported
  // "no subtitle controls" confusion) plus the safe diagnostic log. States:
  // loading (request in flight) → ready (tracks attached) / empty (API
  // answered with no usable tracks) / failed (network, timeout or invalid
  // response — typed by externalSubtitleError).
  let externalSubtitleStatus: 'loading' | 'ready' | 'empty' | 'failed' = 'loading';
  let externalSubtitleNotice = 'Checking subtitles…';
  let externalSubtitleError: 'network' | 'timeout' | 'invalid-response' | null = null;
  // Player UI V2 (Part 1, Phase 3B): validated intro segments (SECONDS) for
  // the current media + the active Skip Intro target derived from the playhead.
  let introSegments: IntroSegment[] = [];
  // FIX 2: validated outro/credits segments (SECONDS) from TheIntroDB's
  // `credits` array — fetched + cached ALONGSIDE the intro segments (same
  // lookup, same gating). When the playhead is inside an outro window the
  // skip control labels itself "Skip Outro" and seeks to the END of the media
  // so the episode finishes and the next-episode flow takes over.
  let outroSegments: IntroSegment[] = [];
  /** FIX 2: heuristic outro window length (seconds from the media end) used
   *  when TheIntroDB returns NO credits marker for a title. Named, not magic. */
  const OUTRO_TAIL_SECONDS = 90;
  let introKey = '';
  // Player V2 corrections (Phase 2C): Skip Intro feature-state distinction —
  // 'waiting-duration' until the ACTUAL media duration is known (the lookup
  // gate never uses the catalog runtime), then loading → available /
  // no-data (the API answered; this title has no intro) / unavailable (the
  // request failed or the response was invalid — typed by introErrorKind).
  // A missing button must be explainable, never mistaken for a working
  // feature — and never rendered as a fake control either.
  let introStatus: 'waiting-duration' | 'loading' | 'available' | 'no-data' | 'unavailable' = 'waiting-duration';
  let introErrorKind: 'api' | 'timeout' | 'invalid' | 'network' | null = null;
  // The attached gesture controllers (created in onMount; destroyed in
  // cleanup): the swipe controller (brightness/volume), the tap
  // controller (double-tap seek + press-and-hold 2× + single-tap toggle,
  // touch and mouse clicks) and — round 53 (F1b), pointer-fine devices
  // only — the wheel controller (desktop wheel brightness/volume).
  let gestureController: PlayerGestureController | null = null;
  let tapGestureController: PlayerTapGestureController | null = null;
  let wheelGestureController: PlayerGestureController | null = null;
  // Player V2 corrections: transient double-tap seek feedback (direction
  // pill near the tapped side) + press-and-hold 2× state. The exact speed
  // active before the hold is restored on release, cancel, lock, cast,
  // source/episode switch and destroy — 2× can never leak.
  let seekFeedback: TapSeekDirection | null = null;
  let seekFeedbackTimer: ReturnType<typeof setTimeout> | undefined;
  let holdSpeedActive = false;
  let savedPlaybackRate = 1;
  // Player UI V2 (Part 2, Phase 4): Google Cast state. The controller is
  // created lazily (browser only) and destroyed in cleanup. `castReady` is
  // true only when the ACTIVE source passed every eligibility gate (direct,
  // no header binding, known receiver-compatible format, unexpired) AND the
  // CORS probe verified the media URL is receiver-accessible AND the CAF SDK
  // reported availability. While connected, remote media state is mirrored
  // into the shell's normal timeline/progress pipeline.
  let castController: ReturnType<typeof createCastController> | null = null;
  let castEligibility: CastEligibility | null = null;
  let castState: CastControllerState | null = null;
  let castProbeDoneFor = '';
  let castConnected = false;
  let castReady = false;
  // Progress throttling while casting (mirrors the local 5 s gate).
  let castLastProgressReport = 0;
  let castEndedEmitted = false;
  // Player controls redesign: the menu FAB was replaced by dedicated controls
  // (bottom-right Landscape FAB, Episodes pill, right-edge source chip) — no
  // menu state remains.
  // Responsive viewport detection: compact (portrait mobile) → bottom sheet;
  // wide (landscape/desktop/TV) → right drawer. Based on actual viewport,
  // NOT on landscapeMode toggle.
  let isWideViewport = false;
  let viewportMediaQuery: MediaQueryList | undefined;
  // Phase 9: the pending seek is a STATE MACHINE, not a bare number. It is
  // retained until the media has a usable seekable range/duration (adaptive VOD
  // readiness), retried from bounded media lifecycle events, and stamped
  // with a monotonic token so a stale seek from a previous source can never
  // land on a newly selected stream. See `pending-seek.ts`.
  let pendingSeekState: PendingSeekState = createPendingSeek(initialProgress, Date.now());
  let lastProgressReport = 0;
  let sourceIdentity = '';
  // Phase 11 (GOAL D): the EFFECTIVE sandbox policy the viewport renders is
  // resolved SERVER-side (source override → provider default → system default)
  // and carried on the resolved source (`sandboxRuntime`). The player-redesign
  // phase removed the user-facing Sandbox menu item AND its client-side
  // override state — the runtime now applies the server-resolved policy
  // verbatim and can never contradict the admin configuration.
  // Phase 6: episode identity tracker for the episode-switch reactive block.
  let episodeIdentity = '';
  // Phase 6 audit fix: sequence counter for embed playback events. Used by
  // the reactive watcher to detect new events even when the type is the same.
  let lastEmbedPlaybackSeq = 0;
  // Phase 9 fix: removed landscape controls hide timer — landscape header is always visible.
  // B) 2026-12-26 — PROGRESS-AWARE EMBED LOAD WINDOW (replaces the fixed 8s
  // RED transition). A slow embed is NOT a dead embed: the previous fixed 8s
  // clock errored healthy-but-slow providers (cold CDN, slow SPA boot) and
  // switched the user away from a source that was about to work. The window
  // now has TWO stages:
  //   * EMBED_LOAD_SLOW_MS (8s) without an iframe `load` → the loading card
  //     shows the "source slow — still loading" hint. NEVER an error, never
  //     RED, never a switch — the embed keeps loading as long as it needs.
  //   * EMBED_LOAD_GIVEUP_MS (~28s, owner-approved 25-30s window) without ANY
  //     `load` event → the ONLY genuine never-loaded failure. That is the
  //     single timer allowed to mark RED + run the fallback chain.
  // Timings are recorded for the real error taxonomy (E): ms until iframe
  // `load`, whether it loaded at all, and whether a provider playback event
  // arrived afterwards (embedEverPlayed / embedFirstPlayAt).
  const EMBED_LOAD_SLOW_MS = 8000;
  const EMBED_LOAD_GIVEUP_MS = 28000;
  let embedLoadTimer: ReturnType<typeof setTimeout> | undefined;
  let embedSlowHintTimer: ReturnType<typeof setTimeout> | undefined;
  // Phase 8: identity guard for the embed load timeout. A stale timeout from
  // source A must NOT affect source B. This is checked in the timeout
  // callback — if the source identity has changed, the timeout is a no-op.
  let embedLoadTimeoutSourceId = '';
  // B/E) REAL load measurements for the CURRENT embed surface: perf clock at
  // mount (startEmbedLoadTimeout), perf clock of the iframe `load` event
  // (0 = never loaded), and whether the >8s slow hint is showing.
  let embedLoadStartedAt = 0;
  let embedLoadedAt = 0;
  let embedSlowHintShown = false;
  // E) Real error taxonomy: when the provider's FIRST play event arrived
  // (0 = playback never started) — lets every failure report say whether the
  // stream eventually ran.
  let embedFirstPlayAt = 0;

  // Phase 6: Wake Lock state — shell-local, never exposed as a provider capability.
  let wakeLockSupported = false;
  let wakeLockSentinel: WakeLockSentinelHandle | null = null;
  let wasPlayingBeforeHidden = false;
  // Phase 6 audit fix: request-generation mechanism. Each acquireWakeLock()
  // call increments wakeLockRequestId and captures the new value. After the
  // async request resolves, we verify the current request id still matches.
  // If releaseWakeLock() or any other invalidating event fired during the
  // await, the id will have changed (or destroyed will be true), and the
  // resolved sentinel is released immediately rather than installed.
  let wakeLockRequestId = 0;
  let wakeLockDestroyed = false;
  // Phase 6 audit fix 2: separate embed playback state. Driven ONLY by
  // normalized provider play/pause/ended events (NOT by iframe DOM load).
  // Used by the visibility handler to decide whether to re-acquire the wake
  // lock when the document becomes visible again. The direct `playing` flag
  // cannot be reused for embed sources because handleEmbedLoad sets state to
  // 'playing' but that does not reflect actual provider playback.
  let embedPlaying = false;
  // MAVP-2 Phase 3: true once the ACTIVE embed source has posted at least one
  // normalized 'play' event. Distinguishes event-posting providers (whose
  // pause state is real) from black-box providers (whose playback state is
  // unobservable — the shell-visible session state drives auto-hide).
  let embedEverPlayed = false;
  // 2026-12-21 (embed auto-fallback fix): REAL load evidence. True only when
  // the CURRENT embed session's iframe actually fired `load` — reset on every
  // source switch / same-source remount / episode switch / automation cancel.
  // The 10s safety net consults this: an embed whose iframe DID load is alive
  // (the presentation fail-open will reveal it) and must never be switched
  // away from by a timer; only an iframe that never fired load is real
  // "embed-never-loaded" evidence (FIX 3a).
  let embedIframeLoaded = false;
  // Phase 6 audit fix 2: the sourceId that the current embedPlaybackEvent
  // was emitted for. Used to reject stale events from an old source after a
  // source switch. Set in the source-switch reactive block, checked in
  // handleEmbedPlaybackEvent.
  let embedPlaybackSourceId = '';

  // MAVP-4 Issue 1: EMBED PRESENTATION GATE. The iframe's document `load`
  // event means the provider document finished loading — NOT that the
  // provider's player is ready to be presented. The previous behaviour
  // flipped the shell to 'playing' at `load`, which unmounted the loading
  // card and exposed the provider's own boot surface (green/brand-coloured
  // on several providers) for another 1–2 s. The presentation is now gated:
  // the loading card + an opaque veil stay mounted until the embed is
  // genuinely presenting (first provider playback signal / user tap into
  // the embed), with a bounded fail-open for silent black-box embeds.
  // The fail-open is a documented policy bound (like the 18 s load timeout
  // and the 5 s auto-hide) — the LAST resort for embeds that never signal;
  // signal-capable providers always reveal earlier, event-driven.
  const EMBED_PRESENT_FAIL_OPEN_MS = 3000;
  let embedPresentFailOpenTimer: ReturnType<typeof setTimeout> | undefined;
  // True once the CURRENT embed surface is presenting (revealed). Reset on
  // every embed surface identity change (source switch OR same-source URL
  // change — e.g. an episode switch remounts the iframe with a new URL).
  let embedSurfacePresenting = false;
  // Composite identity of the embed surface currently being waited on:
  // `${sourceId}:${url}` — the iframe remounts exactly when this changes.
  let embedSurfaceIdentity = '';

  // Phase 6: Media Session state — direct playback only.
  let mediaSessionSupported = false;
  let mediaSessionActive = false;

  // Phase 8: focus management for source/episode/streams sheets. When a
  // sheet opens, we save the trigger element so we can restore focus when it
  // closes.
  let sourceSheetTrigger: HTMLElement | null = null;
  let episodeSheetTrigger: HTMLElement | null = null;
  // Phase 6: internal quality state of the ACTIVE engine-driven streaming source
  // (AUTO + manifest levels). Populated ONLY by the viewport's generic
  // `enginequality` events — the shell never sees engine-library types. `null` when the
  // current playback is not engine-driven (MP4, native streaming, embeds) —
  // the quality UI then falls back to the existing per-stream select.
  // Phase 10 (GOAL 18): the payload also carries the manifest's audio tracks
  // (empty unless the stream REALLY has alternates) + the active index.
  let engineQuality: { options: PlayerInternalQualityOption[]; selected: string | null; audioTracks: AudioTrackHandle[]; selectedAudioTrack: number | null } | null = null;

  /** Safe audio-track label: manifest-provided name/lang verbatim — never invented. */
  function audioTrackLabel(track: AudioTrackHandle): string {
    const name = typeof track.name === 'string' ? track.name.trim() : '';
    if (name) return name;
    const lang = typeof track.lang === 'string' ? track.lang.trim() : '';
    return lang || `Track ${track.id + 1}`;
  }

  // Phase 6: local WakeLockSentinel type. lib.dom.d.ts may not include this on
  // older TS versions, so we declare the minimal shape we use, matching the
  // existing OrientationController optional-method pattern.
  type WakeLockSentinelHandle = {
    released?: boolean;
    addEventListener?: (type: 'release', listener: () => void) => void;
    removeEventListener?: (type: 'release', listener: () => void) => void;
    release?: () => Promise<void>;
  };
  type WakeLockNavigator = Navigator & { wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelHandle> } };
  type MediaSessionNavigator = Navigator & { mediaSession?: { playbackState?: string; metadata?: MediaMetadata | null; setActionHandler?: (action: string, handler: (() => void) | null) => void; setPositionState?: (state: { duration?: number; playbackRate?: number; position?: number }) => void } };

  $: qualities = serverQualities.length > 0 ? serverQualities.map((q) => ({ url: q.url, label: q.label })) : (source?.qualities ?? []);
  // Round 32: servers live on the source metadata (direct sources only).
  $: servers = source?.type === 'direct' ? source?.metadata?.servers ?? [] : [];
  // Round 36 D — derive the selected server entry + its per-language qualities
  // from `selectedServer` + `servers`. Without this, `serverQualities` stayed
  // at its empty initial value forever and the quality menu could never show
  // a Vidstream language's qualities (720p + 480p for Korean, only 720p for
  // Hindi, etc.). Selecting a quality loads that quality's URL via the
  // existing `mediaUrl` derivation below — no re-resolve.
  $: selectedServerEntry = servers.find((s) => s.url === selectedServer) ?? undefined;
  $: serverQualities = selectedServerEntry?.qualities ?? [];
  // Round 42 — the playback protocol of the CURRENT mediaUrl, threaded into
  // the viewport so an hls → dash (or dash → hls) SERVER SWITCH swaps the
  // engine (VOD DASH vs hls.js) and seeks to the captured position:
  //   * a server row is selected → the row's own protocol wins ('hls' when
  //     the entry carries none — every pre-existing group);
  //   * no row selected → the source-level metadata.protocol (the primary
  //     URL's group), forwarded ONLY for hls/dash/mp4 so file/unknown keep
  //     the viewport's existing derivation (native path, unchanged).
  // Round 50 — 'mp4' added so VidMovies rows route to the NATIVE playback
  // path (isHlsMediaSource returns false on `metadata.protocol === 'mp4'`).
  $: playerMediaProtocol = selectedServer
    ? (selectedServerEntry?.protocol === 'dash' ? 'dash'
       : selectedServerEntry?.protocol === 'mp4' ? 'mp4'
       : 'hls')
    : (source?.metadata?.protocol === 'hls' || source?.metadata?.protocol === 'dash' || source?.metadata?.protocol === 'mp4'
       ? source.metadata.protocol : null);
  $: subtitles = source?.subtitles ?? [];
  $: selectedQualityOption = qualities.find((quality) => quality.url === selectedQuality) as PlayerQualityOption | undefined;
  // Phase 10: compat override — when a compatibility session succeeds, the
  // player plays the WORKER-PROVIDED streaming url instead of the addon’s direct URL
  // (which the browser cannot decode). Cleared on any source/stream switch.
  // Round 32: an explicitly selected SERVER wins over the default chain —
  // switching servers re-prepares the stream without a re-resolve.
  $: mediaUrl = selectedServer || selectedQualityOption?.url || source?.url || null;
  // Round 36 D — when switching quality within a server entry, the quality
  // URL overrides the server URL (no re-resolve).
  // statusNote (Phase 10 GOAL 14) removed with the duplicate viewport status
  // label — see PlayerViewport. The shell surfaces loading/errors via its
  // single loading/error card.
  // Stale-guard: a source object that no longer contains the selected
  // stream (e.g. after an episode switch clears the source) invalidates
  // any pending quality selection so it cannot ride into the new source.
  $: if (source && source.sourceId === sourceIdentity && selectedQuality && !source.qualities?.some((quality) => quality.url === selectedQuality)) {
    
    
    selectedQuality = '';
  }
  // Round 32 stale-guard: a selected server that is no longer on the source
  // (episode switch, re-resolve returned different servers) is cleared so a
  // dead URL can never ride into a new session.
  // BUG 1 FIX: the guard previously matched on `url === selectedServer`, which
  // fired when a phase-2 enrich UNION'd the servers array (the enrich adds new
  // entries with fresh tokens but keeps the old ones — the old url is still
  // present, so the guard did NOT fire on enrich. HOWEVER, the OLD code
  // REPLACED the array, removing the active url — which DID fire this guard).
  // The union fix above prevents the removal. This guard is kept as a defense-
  // in-depth: it only clears selectedServer when the URL is genuinely gone,
  // which now only happens on a real source change (different sourceId).
  // The sourceId === sourceIdentity check ensures this never fires on a
  // same-source metadata refresh (the enrich case).
  $: if (source && source.sourceId === sourceIdentity && selectedServer && !source.metadata?.servers?.some((server) => server.url === selectedServer)) {
    // Only reset if the media element is NOT currently playing — a playing
    // element must never be reloaded because the servers list was refreshed.
    if (state !== 'playing' && state !== 'buffering' && !playbackEstablished) {
      selectedServer = '';
      serverFallbackTried = [];
    }
  }
  // Preselect the first resolved server (servers[0]) — the player plays the
  // first source that resolves; the user can switch from the sheet.
  $: if (source && source.sourceId === sourceIdentity && !selectedServer && servers.length > 1) {
    selectedServer = servers[0].url;
  }
  // 2026-12-29 — the Categories feature was removed. The source sheet is
  // ONE flat list in the exact order of `sourceOptions` (the admin's global
  // source ordering — the same order the admin Embed page shows and can
  // reposition). Kept as a single group so the sheet markup is unchanged and
  // no group header is rendered (name '' → no label).
  $: groupedSourceOptions = [{ name: '', options: sourceOptions }];
  // Phase 9: per-stream subtitle tracks — the SELECTED stream's addon-
  // provided tracks win, the aggregate source's tracks are the fallback.
  $: effectiveSubtitles = selectedQualityOption?.subtitles?.length ? selectedQualityOption.subtitles : source?.subtitles ?? [];
  // Player UI V2 (Part 1, Phase 3A): the subtitle menu + <track> list = the
  // source's NATIVE tracks (unchanged, first) + the validated external VDRK
  // tracks (same-origin proxy URLs), deduped by URL. Distinct variants stay
  // individually selectable (keyed by their own file URL).
  $: mergedSubtitles = mergeSubtitleTracks(effectiveSubtitles, externalSubtitles);
  // Selection cleanup: a selected track that is no longer in the merged list
  // (episode change rebuilt the native list, external list superseded, source
  // switch) is cleared so no stale/dangling selection can survive.
  $: if (selectedSubtitle && mergedSubtitles.length && !mergedSubtitles.some((track) => track.url === selectedSubtitle)) {
    selectedSubtitle = '';
  }
  $: sourceReady = Boolean(source && isPlayablePlayerSource(source) && !sourceIsExpired(source));
  $: sourceIndex = source ? sourceOptions.findIndex((option) => option.id === source.sourceId) : -1;
  $: previousSourceId = adjacentSource(sourceOptions, source?.sourceId, -1);
  $: nextSourceId = adjacentSource(sourceOptions, source?.sourceId, 1);
  $: hasPreviousSource = Boolean(previousSourceId);
  $: hasNextSource = Boolean(nextSourceId);
  // Player redesign: the ACTIVE source's Admin-configured floating-control
  // placements (parsed + bounded; null/legacy axes keep the stylesheet
  // defaults — back = top-left, landscape control = bottom-right). Derived
  // from the source option for the CURRENT sourceId only — one source's
  // config can never leak into another's, and the portrait/landscape
  // profiles resolve independently per control per orientation.
  $: activeSourceOption = source ? sourceOptions.find((option) => option.id === source.sourceId) ?? null : null;
  // MAVP-3 Issue 5: per-control SIZE overrides resolve independently of the
  // placement axes — a size change can never move a control, and a placement
  // change can never resize one. The size rides the SAME inline style as the
  // placement (disjoint CSS keys: anchors/offsets vs a custom-property var)
  // so the element still gets ONE style write per orientation/profile change.
  $: backSizePx = resolveControlSize(activeSourceOption?.controlsPosition ?? null, 'back');
  $: landscapeSizePx = resolveControlSize(activeSourceOption?.controlsPosition ?? null, 'landscape');
  // MAVP-6 (Issues 2+3): the EPISODES CHIP IS FIXED — it consumes NO
  // per-source position/size. The source chip (right edge) is anchored to
  // the vertical centre by the player stylesheet; the episode chip (left
  // edge) follows the SAME fixed vertical reference (identical selectors'
  // mechanics: top:50% + translateY(-50%), 64px hit area, 56px bar), so the
  // two edge chips are vertically aligned BY CONSTRUCTION in both
  // orientations and for every source. Legacy stored `episodes` /
  // `sizes.episodes` capability keys are dropped by the total parser (see
  // player-controls-position.ts) and can never move the chip.
  // The chip's hover label mirrors the source chip's content-aware label:
  // it shows the CURRENT episode ("S2 · E08"), or simply "Episodes" when no
  // specific episode is active.
  $: episodeChipLabel = currentEpisode ? `S${currentEpisode.season} · E${String(currentEpisode.episode).padStart(2, '0')}` : 'Episodes';
  // 3x3 grid placement takes priority; legacy percentage configs still work.
  $: backGridCell = resolveGridCell(activeSourceOption?.controlsPosition ?? null, 'back');
  $: backControlStyle = [
    backGridCell ? gridCellInlineStyle(backGridCell) : controlsPlacementInlineStyle(resolveControlPlacement(activeSourceOption?.controlsPosition ?? null, 'back', playerOrientation)),
    controlsSizeInlineStyle(activeSourceOption?.controlsPosition ?? null, 'back', '--back-fab-size'),
  ].filter(Boolean).join(';');
  $: landscapeGridCell = resolveGridCell(activeSourceOption?.controlsPosition ?? null, 'landscape');
  $: landscapeControlStyle = [
    landscapeGridCell ? gridCellInlineStyle(landscapeGridCell) : landscapeControlInlineStyle(resolveLandscapeControlPlacement(activeSourceOption?.controlsPosition ?? null, playerOrientation)),
    controlsSizeInlineStyle(activeSourceOption?.controlsPosition ?? null, 'landscape', '--landscape-fab-size'),
  ].filter(Boolean).join(';');
  // 2026-11 first-load loading-label fix: the route's `resolving` flag is
  // true during the FIRST resolver roundtrip too — the previous unconditional
  // mapping showed "Switching source…" on a fresh player open, a state that
  // never happened (nothing was playing before it). The shell now tracks
  // whether ANY source has resolved in this mount: a first resolve shows the
  // honest "Loading player…", while a re-resolve WITH a live source (manual
  // switch, provider fallback walk) genuinely IS a source switch and keeps
  // "Switching source…". Removes the misleading intermediate loading state
  // from the reported Black Screen → Loading → Switching Source → Starting
  // sequence.
  let everResolvedSource = false;
  $: if (source) everResolvedSource = true;
  $: effectiveState = resolving ? (everResolvedSource ? 'switching-source' : 'resolving') : resolutionError ? resolutionKind : state;
  // Part 3 — the error overlay names the adapter/provider that stopped
  // responding: the adapter of the currently-selected server URL (direct),
  // else the active provider name, else a generic "This source".
  $: errorServerName = (servers.find((entry) => entry.url === selectedServer)?.server) || activeSourceOption?.name || 'This source';
  // Part 9 — true while a CENTRE overlay/card is on screen (loading, buffering,
  // error, ended). The centre transport (play + skip-10) yields to it.
  $: centreOverlayActive = effectiveState === 'preparing' || effectiveState === 'resolving' || effectiveState === 'switching-source' || effectiveState === 'embed-loading' || state === 'buffering' || state === 'completed' || effectiveState === 'error' || effectiveState === 'provider-error' || effectiveState === 'source-unavailable' || effectiveState === 'unsupported-format' || effectiveState === 'embed-unavailable' || effectiveState === 'title-unavailable' || Boolean(resolutionError) || Boolean(fatalError);
  // Round 52 (F1) — the shell's EXISTING source/quality/audio/server switching
  // flag: exactly the condition that drives the single loading card (the
  // markup below). Passed to PlayerControls as its `switching` prop so the
  // SETTLED-pause derivation can stand down while a switch re-prepares the
  // stream — the same flag, no second state machine. A transient engine
  // reload pause can then never flash the paused card or strip the chrome.
  $: switchingSource = effectiveState === 'preparing' || effectiveState === 'resolving' || effectiveState === 'switching-source' || effectiveState === 'embed-loading';
  // Player UI V2 (Part 1, Phase 1B) — SUPERSEDED by the approved Player V2
  // corrections layout: the Blue Velvet provider-slug detection and its
  // in-row Back/Fullscreen + hidden-FAB exceptions are RETIRED. The approved
  // layout is EXACT for every provider: Back = the shell's top-left FAB,
  // Lock/PiP/Cast = the top-right utility zone, ±10s/Play/Pause = the center
  // cluster, fullscreen = the bottom secondary row (embeds keep the floating
  // Landscape FAB because they have no Mavero control surface).
  // Player UI V2 (Part 1, Phase 3A/3B): the media identity both optional
  // lookups key on — content type + TMDB id + season/episode. Source switches
  // do NOT change it (subtitles/intro belong to the MEDIA); episode switches
  // reload both.
  $: mediaLookupKey = `${content.type}:${content.id}:${currentEpisode?.season ?? ''}:${currentEpisode?.episode ?? ''}`;
  // Player UI V2 (Part 1, Phase 3B): the Skip Intro action targets the
  // verified segment containing the playhead (position-based, playing or
  // paused); the button renders only for it.
  $: activeSkipSegment = introSegments.find((segment) => currentTime >= segment.startSec && currentTime < segment.endSec - 0.25) ?? null;
  // FIX 2: the outro/credits action. A real TheIntroDB credits segment
  // containing the playhead wins; when TheIntroDB has NO outro marker for the
  // title (outroSegments.length === 0) the final OUTRO_TAIL_SECONDS of the
  // media are the outro window (heuristic fallback). The skip control then
  // labels itself "Skip Outro" and seeks to the END of the media.
  $: activeOutroSegment = outroSegments.find((segment) => currentTime >= segment.startSec && currentTime < segment.endSec - 0.25) ?? null;
  $: heuristicOutroActive = outroSegments.length === 0 && duration > 0 && duration - currentTime <= OUTRO_TAIL_SECONDS && duration - currentTime > 0;
  // The single skip action rendered at bottom-right: intro takes precedence
  // (intro + outro windows never overlap — opposite ends of the media), then
  // outro. Hidden when neither window matches (as before). Same gates as the
  // pre-fix Skip Intro button: direct source, skipIntroEnabled, no open sheets.
  $: skipAction = !skipIntroEnabled || source?.type !== 'direct'
    ? null
    : activeSkipSegment
      ? { kind: 'intro' as const, label: 'Skip Intro', targetSec: activeSkipSegment.endSec }
      : (activeOutroSegment || heuristicOutroActive)
        ? { kind: 'outro' as const, label: 'Skip Outro', targetSec: duration }
        : null;
  // Player UI V2 (Part 1, Phase 2A/2B): live indicator percentage for the
  // active gesture (effective volume shows 0 while muted).
  $: gesturePercent = gestureIndicator === 'brightness'
    ? gestureIndicatorPercent(brightness)
    : gestureIndicator === 'volume'
      ? gestureIndicatorPercent(muted ? 0 : volume)
      : 0;
  // MAVP-4 Issue 1: the veil covers the stage (below the message/loading
  // cards, above the iframe) while an embed is mounted but not yet
  // presenting. It unmounts together with the loading card at the reveal —
  // ONE coherent loading→player transition, no second loading state.
  $: embedVeilActive = Boolean(
    source?.type === 'embed' && source.url
    && !embedSurfacePresenting
    && !resolutionError && !errorMessage
    && state !== 'completed'
  );
  // 2026-12-29 — hdplay4u.net (Mercury) renders its own SHARE icon in the
  // top-right of its page (inside the cross-origin iframe — CSS/JS cannot
  // reach it) but NO back button (the provider drops it for embeds; our own
  // Back FAB is the only back control). A small opaque mask over that corner
  // hides the share icon and swallows its taps. Scoped to the hdplay4u host.
  $: hdplay4uShareMask = Boolean(source?.type === 'embed' && isHDPlay4uUrl(source.url));
  $: embedReady = Boolean(source?.type === 'embed' && isEmbedOriginAllowed(source) && !sourceIsExpired(source));
  // Phase 11 (GOAL D): the runtime applies the EFFECTIVE policy resolved
  // SERVER-side (source override → provider default → system default) and
  // carried on the resolved source (`sandboxRuntime`) — the client never
  // guesses. An intentionally unrestricted embed therefore renders NO
  // sandbox attribute, and the provider's own "sandbox" warning can no
  // longer contradict the admin configuration. (The former client-side
  // sandbox toggle + override were removed with the player control redesign.)
  $: sourceEffectiveSandboxPolicy = source ? source.sandboxRuntime?.effectiveSandboxPolicy ?? source.sandboxPolicy ?? 'required' : 'required';
  $: effectiveSandboxPolicy = source?.type === 'embed' ? sourceEffectiveSandboxPolicy : 'required';
  $: effectiveSandboxEnabled = effectiveSandboxPolicy !== 'unrestricted';
  // Phase 6 audit fix: reactive watcher for embed playback events. The watch
  // route pushes { type, _seq } into the embedPlaybackEvent prop whenever the
  // PlaybackManager receives a normalized provider play/pause/ended event.
  // The _seq counter forces Svelte to re-trigger the reactive block even if
  // the same event type fires twice in a row. PlayerShell acquires/releases
  // the Wake Lock conservatively — only when a reliable provider event arrives.
  $: if (embedPlaybackEvent?._seq && embedPlaybackEvent._seq !== lastEmbedPlaybackSeq) {
    lastEmbedPlaybackSeq = embedPlaybackEvent._seq;
    handleEmbedPlaybackEvent(embedPlaybackEvent);
  }
  $: if (source?.sourceId && source.sourceId !== sourceIdentity) {
    sourceIdentity = source.sourceId;
    // Round 32: a new source session starts unselected-server + clean
    // fallback ledger — servers from the OLD session can never leak in.
    selectedServer = '';
    serverFallbackTried = [];
    // Round 58 (J1): a stale fallback notice belongs to the old session.
    clearServerFallbackNotice();
    // MAVP-5 (Issue 5): stamp the source-switch window — a fullscreen loss
    // within LANDSCAPE_RESTORE_WINDOW_MS of this stamp while the landscape
    // intent is active is the switch-triggered loss (see handleFullscreen).
    lastSourceSwitchAt = Date.now();
    // Phase 9: capture (re-stamp) the pending seek for the NEW source —
    // position-preserving switches keep working, and the new token makes
    // any older capture inapplicable.
    capturePendingSeek(pendingSeekState, currentTime, Date.now());
    castHint = ''; sourceError = ''; fatalError = ''; errorMessage = fatalError;
    playing = false;
    // Round 45 — a new source session has no established playback yet.
    playbackEstablished = false;
    state = source.type === 'embed' ? 'embed-loading' : 'preparing';
    // BUG 1 FIX: arm the server-start timer on source switch.
    armServerStartTimer();
    // Phase 10: any pending compatibility override belongs to the previous
    // source session — the new session starts direct.
    
    
    // Phase 11 (GOAL B7): a pending compat POLL from the old session is
    // invalidated too — its result can never touch the new session.
    
    // Phase 6: a genuinely new source session starts with the engine's
    // internal quality state cleared (the viewport re-dispatches fresh
    // levels once the new manifest is parsed). The AUTO default never
    // leaks a manual selection across sources.
    engineQuality = null;
    // Player V2 corrections: an in-flight tap gesture belongs to the OLD
    // source session — cancel it (restores 2× if a hold was active).
    tapGestureController?.cancel();
    // Phase 8: clear any previous embed load timeout, then start a new one
    // for embed sources. Direct sources don't need this — the <video> element
    // fires `error` on failure.
    clearEmbedLoadTimeout();
    // MAVP-4 Issue 1: every new embed source session restarts the
    // presentation gate (the new provider surface has not presented yet).
    clearEmbedPresentFailOpen();
    // Item 6: the new source's embed arms a fresh silence watchdog — the old
    // one must never fire against the new source.
    disarmEmbedSilenceWatchdog();
    embedSurfacePresenting = false;
    // Watch/player fixes (topic 3.2): a new embed session starts the silent-
    // embed diagnostic from zero (fresh counters, no armed timer).
    clearVidvaultSilentDiagnostic();
    resetVidvaultDiagnosticState();
    embedSurfaceIdentity = source.type === 'embed' ? `${source.sourceId}:${source.url ?? ''}` : '';
    if (source.type === 'embed') startEmbedLoadTimeout(source.sourceId);
    // Phase 6 audit fix 2: reset embed playback state on source switch. The
    // new source's embedPlaying will be set only if a reliable normalized
    // 'play' event arrives. Also stamp the sourceId so stale events from
    // the old source can be rejected in handleEmbedPlaybackEvent.
    embedPlaying = false;
    embedEverPlayed = false;
    // E) the new session has not played yet — reset the first-play stamp.
    embedFirstPlayAt = 0;
    // 2026-12-21: the new embed session has NOT loaded yet — real-load
    // evidence resets with the session.
    embedIframeLoaded = false;
    embedPlaybackSourceId = source.sourceId;
    // Phase 6: release wake lock + clear Media Session on source switch.
    // Wake lock is re-acquired when the new source starts playing (handlePlay
    // for direct, handleEmbedPlaybackEvent for embeds). Media Session metadata
    // is re-set in handleLoadedMetadata.
    void releaseWakeLock();
    clearMediaSession();
    // Phase 6: exit PiP if the active PiP element was Mavero's video. This
    // prevents the PiP window from showing stale video after a source switch.
    // Phase 5 fix: guard document access during SSR. The `document`
    // global is only available in the browser — accessing it during SSR
    // (which happens for series/anime watch pages) throws ReferenceError.
    // The `browser` import from $app/environment is the canonical guard.
    if (browser && document.pictureInPictureElement === videoElement) exitPipQuietly();
  }
  // Round 45 — a cleared source (the parent nulls resolvedSource on an
  // episode switch before the re-resolve lands) also ends the session's
  // established-playback state — the next source's failures are switch
  // failures, not mid-playback ones.
  $: if (!source) playbackEstablished = false;
  // MAVP-4 Issue 1: same-source URL change (episode switch — the resolver
  // rebuilds the embed URL for the new episode while sourceId stays equal).
  // The sourceId watcher above does NOT fire in this case, but the iframe
  // REMOUNTS (PlayerViewport's iframeKey includes the URL), so the shell
  // must restart the presentation gate exactly like a fresh source session:
  // back to 'embed-loading', veiled, with a fresh load timeout.
  $: if (source?.type === 'embed' && source.url && source.sourceId && source.sourceId === sourceIdentity) {
    const identity = `${source.sourceId}:${source.url}`;
    if (identity !== embedSurfaceIdentity) {
      embedSurfaceIdentity = identity;
      // MAVP-5 (Issue 5): same-source URL change (episode switch) remounts
      // the iframe too — stamp the switch window identically.
      lastSourceSwitchAt = Date.now();
      // Phase 9: re-stamp the pending seek for the NEW surface — the old
      // capture can never land on the remounted iframe.
      capturePendingSeek(pendingSeekState, currentTime, Date.now());
      castHint = ''; sourceError = ''; fatalError = ''; errorMessage = fatalError;
      playing = false;
      state = 'embed-loading';
      embedPlaying = false;
      embedEverPlayed = false;
      embedFirstPlayAt = 0; // E) fresh surface — no provider play yet
      embedIframeLoaded = false;
      embedPlaybackSourceId = source.sourceId;
      // Player V2 corrections: same-source URL remount — kill the old
      // session's tap gesture (restores 2×) exactly like a source switch.
      tapGestureController?.cancel();
      void releaseWakeLock();
      clearMediaSession();
      clearEmbedLoadTimeout();
      clearEmbedPresentFailOpen();
      // Item 6: the remounted iframe arms a fresh silence watchdog.
      disarmEmbedSilenceWatchdog();
      // Watch/player fixes (topic 3.2): same for the silent-embed diagnostic
      // — a remounted VidVault surface restarts from zero.
      clearVidvaultSilentDiagnostic();
      resetVidvaultDiagnosticState();
      embedSurfacePresenting = false;
      startEmbedLoadTimeout(source.sourceId);
    }
  }
  // Phase 6: episode switch cleanup. PlayerShell stays mounted across episode
  // changes (only props change), so we must release wake lock + clear Media
  // Session + exit PiP here. The new episode's source will re-acquire them.
  $: if (currentEpisode && `${currentEpisode.season}:${currentEpisode.episode}` !== episodeIdentity) {
    episodeIdentity = `${currentEpisode.season}:${currentEpisode.episode}`;
    // Player V2 final remediation (Issue 5): the PREVIOUS episode's media
    // duration must not survive the switch. The intro lookup is gated on
    // `duration > 0` + a changed mediaLookupKey — with the stale duration
    // still set, the NEW episode's lookup fired immediately against the OLD
    // episode's duration (wrong durationMs hint to TheIntroDB + wrong
    // validation bound) and, because introKey then equaled mediaLookupKey,
    // NEVER re-ran when the real duration arrived (permanently suppressing
    // or corrupting Skip Intro for the new episode). Resetting the duration
    // makes the lookup wait for the NEW episode's actual metadata. The
    // buffered watermark resets with it (the old buffer is meaningless for
    // the new timeline).
    duration = 0;
    buffered = 0;
    // Player V2 final remediation (Issue 3): the new episode gets a fresh
    // auto-resume window (a user seek in the PREVIOUS episode must not
    // cancel the new episode's resume) and a fresh user-seek marker.
    resumeDecidedForKey = '';
    userSeekedBeforeResume = false;
    // Phase 8: clear embed load timeout on episode switch — the new episode
    // will start its own timeout when its source loads.
    clearEmbedLoadTimeout();
    // Item 6: the new episode's embed arms a fresh silence watchdog.
    disarmEmbedSilenceWatchdog();
    // Watch/player fixes (topic 3.2): the new episode's embed session also
    // restarts the silent-embed diagnostic from zero.
    clearVidvaultSilentDiagnostic();
    resetVidvaultDiagnosticState();
    // MAVP-4 Issue 1: a pending presentation fail-open belongs to the
    // previous embed surface — it must never fire across an episode switch.
    clearEmbedPresentFailOpen();
    // Phase 6 audit fix 2: reset embed playback state on episode switch.
    embedPlaying = false;
    embedEverPlayed = false;
    embedFirstPlayAt = 0; // E) fresh episode — no provider play yet
    embedIframeLoaded = false;
    if (source?.sourceId) embedPlaybackSourceId = source.sourceId;
    // Player V2 corrections: an episode switch ends the previous session's
    // tap gesture (restores 2×).
    tapGestureController?.cancel();
    void releaseWakeLock();
    clearMediaSession();
    // Phase 5 fix: guard document access during SSR. The `document`
    // global is only available in the browser — accessing it during SSR
    // (which happens for series/anime watch pages) throws ReferenceError.
    // The `browser` import from $app/environment is the canonical guard.
    if (browser && document.pictureInPictureElement === videoElement) exitPipQuietly();
  }

  // ----- Player V2 final remediation (Issue 3): DELAYED RESUME APPLICATION -----
  //
  // The watch route renders this shell IMMEDIATELY (player startup redesign)
  // while the saved progress record is still loading asynchronously
  // (IndexedDB + cloud sync in setupProgressContext). The `initialProgress`
  // prop therefore arrives as 0 and is updated to the saved position AFTER
  // mount — but both consumers of that value were one-time initializations
  // (`let currentTime = initialProgress` and
  // `createPendingSeek(initialProgress)`), so the updated prop reached
  // NOTHING and every direct playback session started at 00:00 (the
  // reported regression; the empty pending seek also let the new session's
  // near-zero timeupdate events overwrite the saved record through the
  // progress writer).
  //
  // This reactive gate propagates the LATE prop value through the exact
  // existing resume machinery (no new seek path):
  //   * ONE decision per media identity (mediaLookupKey = type:id:s:e) —
  //     no reactive loop (the block depends on initialProgress, writes
  //     only currentTime/pendingSeekState), and a title/episode switch
  //     reopens the gate for the NEW media (the route resets resumeTime to
  //     0 on episode change, so the block stays dormant until the new
  //     episode's real position arrives).
  //   * `0` never captures (createPendingSeek/capturePendingSeek contract)
  //     — mounting with initialProgress=0 cannot seek to zero.
  //   * User-safety guard: if the playhead has ALREADY moved past the saved
  //     position by the time a late response lands, the saved position is
  //     stale for this session — it is marked decided WITHOUT seeking (no
  //     yanking the user backwards). A position still ahead of the playhead
  //     applies normally (the user cannot have legitimately passed a
  //     position they have not reached).
  //   * The pending-seek state machine retains the target until the media
  //     is actually seekable (HLS VOD readiness) and applies it through the
  //     bounded retry chain (applyPendingSeekToElement below) — the same
  //     proven Phase 9 path used by source switches.
  let resumeDecidedForKey = '';
  // Any deliberate user position change (timeline, ±10 s, keyboard,
  // double-tap) cancels the pending auto-resume for the CURRENT media —
  // once the user has chosen a position themselves, a late-arriving saved
  // position must never yank them elsewhere. Reset per media (episode
  // switch block) so the next episode's resume still applies.
  let userSeekedBeforeResume = false;

  function applyDelayedResume(saved: number) {
    if (!Number.isFinite(saved) || saved <= 0) return; // 0 = no record yet — never seek
    const key = mediaLookupKey;
    if (resumeDecidedForKey === key) return; // one resume decision per media
    resumeDecidedForKey = key;
    // The user already picked a position themselves → their choice wins.
    if (userSeekedBeforeResume) return;
    // The playhead already moved meaningfully past the saved position →
    // the record is stale for this session; never seek back over the user.
    if (currentTime > 30 && currentTime >= saved - 1) return;
    capturePendingSeek(pendingSeekState, saved, Date.now());
    currentTime = saved;
    // The element may already be ready (progress raced the metadata): apply
    // immediately; otherwise the lifecycle retry chain applies it as soon
    // as the stream is seekable.
    applyPendingSeekToElement();
  }
  $: if (initialProgress > 0) applyDelayedResume(initialProgress);

  // Phase 6 audit fix: PiP events fire on the HTMLVideoElement, NOT on
  // document. The handler and listener attachment are at the top level of the
  // instance script (NOT inside onMount) so that the reactive block
  // `$: attachPipListeners(videoElement)` can track the actual videoElement
  // lifecycle. This correctly handles:
  //   - embed → direct (videoElement goes from undefined → <video>)
  //   - direct → embed (videoElement goes from <video> → undefined)
  //   - embed → direct → embed → direct (no duplicate listeners)
  // The reactive block detaches from the old element and attaches to the
  // new element whenever the identity of videoElement changes.
  let lastPipVideoElement: HTMLVideoElement | undefined = undefined;
  function handlePictureInPicture() { pictureInPicture = document.pictureInPictureElement === videoElement; }
  /**
   * Player redesign QA hardening: fire-and-forget PiP/fullscreen exit. The DOM
   * methods return PROMISES that REJECT when there is nothing to exit (no
   * active PiP element / no active fullscreen — e.g. a source switch racing
   * an already-exited session). That is an expected no-op: the synchronous
   * try/catch alone cannot stop an unhandled rejection.
   */
  function exitPipQuietly() {
    try { Promise.resolve(document.exitPictureInPicture?.()).catch(() => { /* already exited */ }); } catch { /* already exited */ }
  }
  function exitFullscreenQuietly() {
    try { Promise.resolve(document.exitFullscreen?.()).catch(() => { /* already exited */ }); } catch { /* already exited */ }
  }
  function attachPipListeners(current: HTMLVideoElement | undefined) {
    if (current === lastPipVideoElement) return; // no change — avoid duplicates
    // Detach from the previous video element (if any).
    if (lastPipVideoElement) {
      try {
        lastPipVideoElement.removeEventListener('enterpictureinpicture', handlePictureInPicture);
        lastPipVideoElement.removeEventListener('leavepictureinpicture', handlePictureInPicture);
      } catch { /* already removed */ }
    }
    // Attach to the new video element (if any).
    if (current) {
      current.addEventListener('enterpictureinpicture', handlePictureInPicture);
      current.addEventListener('leavepictureinpicture', handlePictureInPicture);
      // Sync active state immediately — the new video might already be in PiP.
      pictureInPicture = document.pictureInPictureElement === current;
    } else {
      pictureInPicture = false;
    }
    lastPipVideoElement = current;
  }
  // Reactive attachment: runs whenever videoElement identity changes.
  $: attachPipListeners(videoElement);
  function detachPictureInPictureListeners() {
    if (lastPipVideoElement) {
      try {
        lastPipVideoElement.removeEventListener('enterpictureinpicture', handlePictureInPicture);
        lastPipVideoElement.removeEventListener('leavepictureinpicture', handlePictureInPicture);
      } catch { /* already removed */ }
      lastPipVideoElement = undefined;
    }
  }

  const handleFullscreen = () => {
    // Fullscreen ownership (Step C fallback): if the PROVIDER iframe grabbed
    // fullscreen via its native button, evict it and hand fullscreen to Mavero's
    // playerRoot so the browser toast names Mavero, not the provider. (Step A —
    // removing the iframe's fullscreen permission — prevents this up front; this
    // is the safety net if a provider/browser still allows it.)
    const fsElement = document.fullscreenElement;
    if (fsElement && fsElement instanceof HTMLIFrameElement) {
      try { void document.exitFullscreen?.(); } catch { /* already exited */ }
      void Promise.resolve(playerRoot?.requestFullscreen?.()).catch(() => { /* needs a gesture; CSS landscape remains */ });
      return;
    }
    fullscreen = document.fullscreenElement === playerRoot;
    // Focused fixes (Issue 1): native VIDEO fullscreen hands the surface to
    // the OS — subtitles flip back to the native painter there (the overlay
    // could never paint over a fullscreened <video> element).
    nativeVideoFullscreen = document.fullscreenElement === videoElement;
    if (!fullscreen && landscapeMode) {
      // MAVP-5 (Issue 5): a fullscreen loss WITHIN the source-switch window
      // while the user's landscape intent is active is the switch-triggered
      // loss (the iframe remount dropped the focused element inside the
      // fullscreen element). Restore the presentation ONCE instead of
      // reverting to portrait: re-acquire Mavero fullscreen + re-issue the
      // landscape lock (bounded by landscapeRestoreInFlight — never a
      // duplicate lock request loop); if the platform declines, the CSS
      // landscape presentation remains (`.landscape-mode` does not require
      // fullscreen). The intent stays active until an explicit user exit.
      if (landscapePresentationIntent && lastSourceSwitchAt > 0 && Date.now() - lastSourceSwitchAt <= LANDSCAPE_RESTORE_WINDOW_MS) {
        void restoreLandscapePresentationOnce();
        return;
      }
      // Phase 6: browser-initiated fullscreen exit (Esc / F11 / navigation)
      // must release the orientation lock explicitly. The Screen Orientation
      // API spec says the browser auto-releases the lock when the document
      // exits fullscreen, but some browsers leave a stale lock — calling
      // unlock() is safe (it's a no-op if the lock was already released).
      try { orientationController()?.unlock?.(); } catch { /* unsupported */ }
      landscapeMode = false;
      revealControls();
    }
  };

  /** MAVP-5 (Issue 5): ONE bounded re-acquisition attempt per fullscreen loss. */
  async function restoreLandscapePresentationOnce() {
    if (landscapeRestoreInFlight) return;
    landscapeRestoreInFlight = true;
    try {
      if (document.fullscreenElement !== playerRoot) {
        try { await playerRoot?.requestFullscreen?.(); } catch { /* declined — the CSS landscape presentation remains */ }
      }
      try { await orientationController()?.lock?.('landscape'); } catch { /* device/browser declined; CSS presentation remains */ }
      revealControls();
    } finally {
      landscapeRestoreInFlight = false;
    }
  }

  // ----- Player UI V2 (Part 1): optional lookups + touch gestures -----
  //
  // External subtitles (3A) and intro timestamps (3B) are strictly OPTIONAL
  // lookups: both are fire-and-forget (playback never awaits them), both
  // discard stale results by media key, and both degrade to "feature off"
  // without any user-visible error. The gesture controller (2A/2B/2C) owns
  // the left/right vertical swipes and is gated per-touch by enabled() so the
  // touch lock, embed ownership and open sheets always take effect instantly.

  const externalSubtitleController = createExternalSubtitleController();
  const introLookup = createIntroLookup();

  /** TMDB ids: the same canonical shape the server-side adapters validate. */
  const TMDB_ID_PATTERN = /^[1-9][0-9]{0,15}$/;

  /**
   * Player V2 remaining fixes (2026-10): resolves the item's NUMERIC TMDB id
   * for the optional external lookups (VDRK subtitles / TheIntroDB).
   *
   * ROOT CAUSE FIXED HERE: production catalog ids are PREFIXED
   * (`movie-24428`, `series-236235` — the TMDB adapter's normalized shape),
   * so the previous bare-numeric gate rejected EVERY production title and
   * both lookups died silently ("No subtitles available" with no request
   * ever issued; no Skip Intro). Resolution order:
   *   1. `content.tmdbId` — the authoritative external id the watch route
   *      forwards from `item.externalIds.tmdb`;
   *   2. a BARE numeric catalog id (legacy fixtures) — unchanged behavior;
   *   3. the codebase-standard prefix strip (`^(movie|series)-`) — the same
   *      defensive shape the TMDB adapter itself uses for its own lookups.
   * Returns null when no trustworthy TMDB id exists (fixture/non-TMDB
   * content) — the lookups then honestly report "no data" (never a
   * fabricated request).
   */
  function resolveContentTmdbId(): number | null {
    const explicit = String(content.tmdbId ?? '').trim();
    if (TMDB_ID_PATTERN.test(explicit)) return Number.parseInt(explicit, 10);
    const raw = String(content.id ?? '');
    if (TMDB_ID_PATTERN.test(raw)) return Number.parseInt(raw, 10);
    const stripped = raw.replace(/^(movie|series|anime)-/, '');
    if (stripped !== raw && TMDB_ID_PATTERN.test(stripped)) return Number.parseInt(stripped, 10);
    return null;
  }

  async function loadExternalSubtitles(key: string) {
    // The TMDB id is the content id on the TMDB pipeline; a non-TMDB id (or a
    // movie context for a series route) silently disables the feature.
    const tmdbId = resolveContentTmdbId();
    if (tmdbId === null) {
      externalSubtitleStatus = 'empty';
      externalSubtitleNotice = 'No subtitles available';
      externalSubtitleError = null;
      return;
    }
    const kind: 'movie' | 'tv' = content.type === 'movie' ? 'movie' : 'tv';
    const request: ExternalSubtitleRequest = kind === 'tv'
      ? { kind, tmdbId, season: currentEpisode?.season, episode: currentEpisode?.episode }
      : { kind, tmdbId };
    externalSubtitleStatus = 'loading';
    externalSubtitleNotice = 'Checking subtitles…';
    // Player V2 remaining fixes (2026-10): the stale guard must compare in
    // the CONTROLLER's key space. The shell previously passed its
    // `mediaLookupKey` (`movie:24428::` / `series:236235:2:1`) while the
    // controller computes `movie:24428` / `tv:236235:2:1` — the two never
    // matched, so `result.superseded` was TRUE for every response and every
    // validated track list was dropped before it could attach (the menu
    // stayed on "Checking subtitles…" forever). The controller key for the
    // CURRENT request is now the caller key; staleness across title/episode
    // switches stays owned by the shell's own mediaLookupKey guard below.
    const requestKey = externalSubtitleRequestKey(request);
    const result = await externalSubtitleController.load(request, requestKey);
    // Stale-response guard: only the CURRENT media's result may attach.
    if (key !== externalSubtitlesKey || result.key !== requestKey || result.superseded) return;
    externalSubtitles = result.tracks;
    externalSubtitleError = result.error;
    if (result.error === null) {
      externalSubtitleStatus = result.tracks.length ? 'ready' : 'empty';
      externalSubtitleNotice = result.tracks.length ? '' : 'No subtitles available';
    } else {
      externalSubtitleStatus = 'failed';
      externalSubtitleNotice = 'Subtitles unavailable';
    }
    // 2026-11 production sweep: the console.info diagnostic line was removed
    // (unnecessary production logging — the typed status already surfaces in
    // the subtitle UI state).
  }

  async function loadIntro(key: string) {
    // Same TMDB-id resolution as the subtitle lookup (see resolveContentTmdbId
    // — the prefixed production catalog id previously killed this lookup at
    // the gate for every title).
    const tmdbId = resolveContentTmdbId();
    if (tmdbId === null) {
      introStatus = 'no-data';
      introErrorKind = null;
      return;
    }
    const kind: 'movie' | 'tv' = content.type === 'movie' ? 'movie' : 'tv';
    const durationSec = duration > 0 ? duration : null;
    const request: IntroMediaRequest = kind === 'tv'
      ? { kind, tmdbId, season: currentEpisode?.season, episode: currentEpisode?.episode, durationSec }
      : { kind, tmdbId, durationSec };
    introStatus = 'loading';
    // Player V2 remaining fixes (2026-10): stale guard in the CONTROLLER's
    // key space (see loadExternalSubtitles) — the shell's mediaLookupKey
    // (`series:236235:2:1`) could never equal the controller's `tv:…` key,
    // so every intro result was superseded+dropped and Skip Intro could
    // never render. Staleness across episode switches stays with the
    // shell's own mediaLookupKey guard.
    const requestKey = introRequestKey(request);
    const result = await introLookup.getIntroSegments(request, requestKey);
    if (key !== introKey || result.key !== requestKey || result.superseded) return;
    introSegments = result.segments;
    outroSegments = result.outroSegments;
    introErrorKind = result.errorKind;
    introStatus = result.segments.length ? 'available' : result.errorKind ? 'unavailable' : 'no-data';
    // 2026-11 production sweep: the console.info diagnostic line was removed
    // (unnecessary production logging — the typed failure kind already
    // surfaces through the Skip-Intro availability state).
  }

  $: if (browser && mediaLookupKey !== externalSubtitlesKey) {
    externalSubtitlesKey = mediaLookupKey;
    externalSubtitles = [];
    void loadExternalSubtitles(mediaLookupKey);
  }
  // Intro lookup waits for a trustworthy ACTUAL playback duration (the media
  // element's duration — the catalog runtime is never substituted).
  $: if (browser && duration > 0 && mediaLookupKey !== introKey) {
    introKey = mediaLookupKey;
    introSegments = [];
    outroSegments = [];
    void loadIntro(mediaLookupKey);
  }

  // ----- Player UI V2 (Part 2, Phase 4): Google Cast wiring -----
  //
  // The Cast action appears ONLY when every gate passes for the ACTIVE
  // source: static eligibility (direct, no header binding, known
  // receiver-compatible format, unexpired URL) + a CORS probe of the actual
  // media URL (the receiver fetches the media itself — CORS is required for
  // adaptive streaming per the official docs) + SDK availability. Anything
  // that fails any gate simply never shows a Cast button — playback and
  // source selection are untouched (Cast unavailable = current behavior).

  function ensureCastController() {
    if (!browser || castController) return castController;
    castController = createCastController({
      onStateChange: (next) => {
        castState = next;
        castConnected = next.connection === 'connected';
        if (next.connection === 'connected' && next.media) mirrorRemoteMedia(next.media);
        if ((next.connection === 'disconnected' || next.connection === 'error') && castWasConnected) handleCastSessionEnded();
        if (next.connection === 'connected') castWasConnected = true;
      },
    });
    return castController;
  }

  // Handles the connected→disconnected transition exactly once.
  let castWasConnected = false;

  /** Mirrors remote media state into the shell's existing timeline/progress pipeline. */
  function mirrorRemoteMedia(media: { currentTime: number; duration: number; playing: boolean; playerState: string }) {
    currentTime = media.currentTime;
    // Phase 5: remote duration must be finite+positive too (live receivers
    // report Infinity — never adopt it as a VOD duration).
    if (Number.isFinite(media.duration) && media.duration > 0) duration = media.duration;
    playing = media.playing;
    if (media.playing) state = 'playing';
    else if (state === 'playing') state = 'paused';
    // Remote 'ended' detection: the receiver reports IDLE once the media
    // finished (currentTime reached the duration). Emit ONE completion.
    if (media.playerState === 'IDLE' && media.duration > 0 && media.currentTime >= media.duration - 0.5 && !castEndedEmitted) {
      castEndedEmitted = true;
      playing = false;
      state = 'completed';
      emitProgress('ended');
    } else if (media.playing && currentTime - castLastProgressReport >= 5) {
      castLastProgressReport = currentTime;
      emitProgress('progress');
    }
  }

  /** Local teardown of the cast mirror when the session goes away. */
  function handleCastSessionEnded() {
    castWasConnected = false;
    castConnected = false;
    castEndedEmitted = false;
    castLastProgressReport = 0;
    playing = false;
    if (state === 'playing') state = 'paused';
    // Return the local timeline to the last position the receiver reported
    // (already mirrored into `currentTime`). Apply it to the paused local
    // element so resuming locally continues where casting left off.
    if (videoElement && Number.isFinite(currentTime) && currentTime > 0) {
      try { videoElement.currentTime = clampSeek(currentTime, videoElement.duration || duration); } catch { /* teardown race — pending-seek machinery still applies */ }
    }
    emitProgress('pause');
    revealControls();
  }

  /** The Cast button: starts a session (device picker) or stops casting. */
  async function handleCastAction() {
    const controller = ensureCastController();
    if (!controller) return;
    if (castConnected) {
      controller.stopCasting();
      return;
    }
    if (!castEligibility?.eligible || !sourceReady) return;
    // No duplicate local+remote playback: pause the local element first.
    // (Also ends any active 2× hold — the hold is a LOCAL surface gesture.)
    handleHoldEnd();
    if (videoElement && !videoElement.paused) {
      videoElement.pause();
      playing = false;
    }
    releaseWakeLock();
    // Part B — save the pre-cast playing state so a CANCEL can restore it.
    // The pause above is intentional (no duplicate local+remote playback), but
    // a cancel must resume IF the video was playing, and stay paused IF it was
    // already paused. Never leave the user on a dead screen.
    const wasPlayingBeforeCast = playing;
    try {
      await controller.initialize();
      await controller.requestCast({
        url: castEligibility.url,
        contentType: castEligibility.contentType,
        title: content.title,
        currentTime,
      });
    } catch {
      // Part B — CANCEL IS NOT AN ERROR. The picker was dismissed or no device
      // was chosen. This is a normal user action, NOT a playback failure.
      // Restore the pre-cast state and show a transient non-blocking hint.
      castConnected = false;
      // Restore the pre-cast paused/playing state (Part B2).
      if (wasPlayingBeforeCast && videoElement) {
        try { await videoElement.play(); playing = true; state = 'playing'; }
        catch { /* autoplay policy — stay paused, user taps Play */ state = 'paused'; }
      } else {
        state = 'paused';
      }
      // Part B3 — NEVER set the fatal overlay for any cast outcome.
      castHint = 'Casting cancelled.';
      showCastHint();
    }
  }

  // Reactive: re-evaluate eligibility + probe + SDK whenever the ACTIVE
  // source changes. Any gate failure keeps castReady false (button hidden).
  $: if (browser) {
    const evaluation = evaluateCastEligibility(source);
    castEligibility = evaluation;
    if (!evaluation.eligible) {
      castReady = false;
      castProbeDoneFor = '';
    } else if (castProbeDoneFor !== evaluation.url) {
      castProbeDoneFor = evaluation.url;
      castReady = false;
      const controller = ensureCastController();
      void (async () => {
        if (!controller) return;
        const [probeOk] = await Promise.all([probeMediaCastability(evaluation.url), controller.initialize()]);
        // Guard: the source may have changed while probing.
        if (castEligibility?.eligible && castEligibility.url === evaluation.url) castReady = probeOk;
      })();
    }
    if (!evaluation.eligible && castConnected) castController?.stopCasting();
  }

  // A source or episode switch while casting would leave the receiver playing
  // the OLD media with no controlling session — end the session immediately
  // (the media keeps playing on the TV until the session ends; the local
  // player then resumes normal control). First run is ignored.
  let castSwitchKey = '';
  $: {
    const switchKey = `${source?.sourceId ?? ''}|${mediaLookupKey}`;
    if (castSwitchKey === '') {
      castSwitchKey = switchKey;
    } else if (castSwitchKey !== switchKey) {
      castSwitchKey = switchKey;
      if (castConnected && castController) castController.stopCasting();
    }
  }

  function handleGestureStart(gesture: GestureKind) {
    if (gestureIndicatorHideTimer) clearTimeout(gestureIndicatorHideTimer);
    gestureIndicatorHideTimer = undefined;
    // Round 53 (F1a) — a new gesture (touch swipe or the next wheel notch)
    // cancels any pending fade and re-shows the HUD at full opacity.
    gestureIndicatorFading = false;
    gestureIndicator = gesture;
  }

  function handleGestureEnd(gesture: GestureKind, _totalDelta: number) {
    // One polite announcement per completed gesture (visual indicator hides
    // shortly after; the visual itself is aria-hidden).
    gestureAnnouncement = gesture === 'brightness' ? `Brightness ${gestureIndicatorPercent(brightness)}%` : `Volume ${gestureIndicatorPercent(muted ? 0 : volume)}%`;
    if (gestureIndicatorHideTimer) clearTimeout(gestureIndicatorHideTimer);
    // Round 53 (F1a) — the HUD lingers ~600 ms after the gesture ends, then
    // FADES OUT over GESTURE_HUD_FADE_MS before unmounting (a new gesture
    // cancels the whole chain and re-shows it instantly).
    gestureIndicatorHideTimer = setTimeout(() => {
      gestureIndicatorFading = true;
      gestureIndicatorHideTimer = setTimeout(() => {
        gestureIndicatorHideTimer = undefined;
        gestureIndicator = null;
        gestureIndicatorFading = false;
      }, GESTURE_HUD_FADE_MS);
    }, GESTURE_HUD_LINGER_MS);
  }

  // ----- Player V2 corrections: tap gestures (double-tap seek + hold 2×) -----
  //
  // The controller enforces target/lock/sheet eligibility per touch; the
  // shell owns the actions: double-tap → clamped ±10 s seek + transient
  // direction feedback; hold → 2× with EXACT restore of the previous speed.

  function showSeekFeedback(direction: TapSeekDirection) {
    seekFeedback = direction;
    gestureAnnouncement = direction === 'backward' ? 'Rewound 10 seconds' : 'Skipped forward 10 seconds';
    if (seekFeedbackTimer) clearTimeout(seekFeedbackTimer);
    seekFeedbackTimer = setTimeout(() => {
      seekFeedbackTimer = undefined;
      seekFeedback = null;
    }, 650);
  }

  function handleDoubleTap(direction: TapSeekDirection) {
    if (!sourceReady || source?.type !== 'direct') return;
    seekBy(direction === 'backward' ? -10 : 10);
    showSeekFeedback(direction);
  }

  // Round 52 (F5) — single tap on the video surface toggles play/pause:
  // pausing shows the settled paused card (after the 400 ms settle);
  // resuming hides it immediately (play clears pausedSettled with no delay).
  // The controller only fires this AFTER the double-tap window (a double-tap
  // seeks without toggling), and its interactive-target exclusion keeps
  // every button, chip, sheet and the up-next card inert here. While the
  // touch lock is engaged the controller's `enabled` gate stays false —
  // locked taps NEVER toggle playback (the unlock FAB stays the only
  // affordance).
  function handleSingleTap() {
    if (!sourceReady || source?.type !== 'direct') return;
    // Round 54 (E) — pause is the bottom Play/Pause button's job. A surface
    // tap only RESUMES (when paused); while playing it just reveals/hides the
    // chrome, which the reveal listeners already handle on this same touch.
    if (!playing) void togglePlay();
  }

  function handleHoldStart() {
    if (holdSpeedActive || !sourceReady || source?.type !== 'direct') return;
    holdSpeedActive = true;
    savedPlaybackRate = playbackRate;
    setPlaybackRate(2);
    gestureAnnouncement = 'Playback speed 2×';
  }

  /** Exact restore of the pre-hold speed — every exit path routes here. */
  function handleHoldEnd() {
    if (!holdSpeedActive) return;
    holdSpeedActive = false;
    setPlaybackRate(savedPlaybackRate);
    gestureAnnouncement = `Playback speed ${savedPlaybackRate}×`;
  }

  function toggleTouchLock() {
    touchLocked = !touchLocked;
    if (touchLocked) {
      // Locked: controls stay hidden; taps/swipes are inert (the gesture
      // controllers' enabled() gates + the reveal gate below). An in-flight
      // tap gesture (pending double-tap / active hold) dies immediately —
      // the 2× speed can never survive a lock engagement.
      tapGestureController?.cancel();
      controlsVisible = false;
      if (hideTimer) clearTimeout(hideTimer);
    } else {
      revealControls();
    }
  }

  // Watch/player fixes (topic 2) — LIVE VIEWPORT HEIGHT. The shell's height
  // was a STATIC viewport unit (100vh/100dvh + a min-height chain); nothing
  // ever re-measured the viewport, so a portrait phone whose visible height
  // changed under the player (browser chrome transitions, rotation without a
  // relayout) kept the shell taller than the screen — the bottom chrome was
  // cut off until a fullscreen enter/exit forced the browser to re-lay out.
  // The shell's real height now comes from the --player-vh custom property,
  // set from the LIVE visible viewport and refreshed on every resize /
  // orientationchange / visualViewport resize / fullscreenchange (rAF-
  // throttled; every listener is removed in the mount cleanup).
  let playerVhRaf = 0;
  function applyPlayerViewportHeight(): void {
    if (!browser || !playerRoot) return;
    const px = window.visualViewport?.height ?? window.innerHeight;
    if (!Number.isFinite(px) || px <= 0) return;
    playerRoot.style.setProperty('--player-vh', `${Math.round(px)}px`);
  }
  function schedulePlayerViewportHeightUpdate(): void {
    if (playerVhRaf) return;
    playerVhRaf = requestAnimationFrame(() => {
      playerVhRaf = 0;
      applyPlayerViewportHeight();
    });
  }

  onMount(() => {
    // Player startup instrumentation: the shell is visible. Measured spans
    // are DEV-only logged; marks remain inspectable in production.
    markPlayerMilestone('mavero:shell');
    // TASK B — start the session diagnostics capture (window errors, failed
    // player fetch/XHR). Stopped + hooks uninstalled on teardown below.
    startPlayerDiagnostics();
    // Part 4 — fetch the TMDB title logo (transparent PNG) from the cached
    // backend route. The paused metadata card renders it as the title; a null
    // response falls back to the styled text title. Fail-open: a network
    // error leaves titleLogoUrl null (text fallback).
    if (browser && content.tmdbId) {
      const type = content.type === 'series' || content.type === 'anime' ? 'tv' : 'movie';
      fetch(`/api/content/logo?tmdb=${encodeURIComponent(content.tmdbId)}&type=${type}`, { headers: { accept: 'application/json' } })
        .then((response) => (response.ok ? response.json() : { url: null }))
        .then((payload: { url?: string | null }) => { if (payload?.url) titleLogoUrl = payload.url; })
        .catch(() => { /* fail open — text fallback */ });
    }
    measurePlayerStartup();
    // Round 53 (F4) — autoplay-on-open bookkeeping: the open timestamp arms
    // the "user pause within the first second" window, and an explicit
    // BACK/FORWARD document navigation (NavigationTiming 'back_forward' —
    // the fresh-document case of "navigated back to a paused state")
    // suppresses autoplay entirely. NavigationTiming unavailable → autoplay
    // proceeds.
    shellOpenedAt = Date.now();
    try {
      const navEntry = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
      if (navEntry && navEntry.type === 'back_forward') autoplaySuppressed = true;
    } catch { /* NavigationTiming unavailable — autoplay proceeds */ }
    // Embed message defense-in-depth: register the resolver that lets every
    // PostMessageAdapterBase listener verify event.source against THIS
    // shell's active iframe. The closure reads the LIVE iframeElement binding
    // on every message (source switches rebind it via the keyed remount);
    // no iframe bound (direct sources, teardown) → the check is skipped and
    // event.origin remains the authoritative gate. Cleared on destroy.
    setActiveIframeWindowResolver(() => iframeElement?.contentWindow ?? null);
    // Watch/player fixes (topic 3.2) — the diagnostic message PROBE. The
    // adapter's own gates drop a mismatched origin/source SILENTLY (by
    // design), so the shell keeps its own read-only counter: every window
    // message from a vidvault origin is counted, checked against the live
    // iframe binding and shape-matched against the three documented type
    // names — the 'vidvault-silent' report reads these counters. Strings are
    // JSON-probed before the shape check so a stringified documented payload
    // is never miscounted as unknown. Removed in the cleanup below.
    const handleVidvaultProbeMessage = (event: MessageEvent) => {
      try {
        const host = new URL(event.origin).hostname.toLowerCase();
        if (host !== 'vidvault.tech' && !host.endsWith('.vidvault.tech')) return;
        vidvaultProbe.seen += 1;
        if (host === 'vidvault.tech') vidvaultProbe.exact += 1;
        if (iframeElement && event.source === iframeElement.contentWindow) vidvaultProbe.sourceMatched += 1;
        if (vidvaultProbe.unknownKeys === null) {
          let payload: unknown = event.data;
          if (typeof payload === 'string') {
            try { payload = JSON.parse(payload); } catch { /* keep the raw string */ }
          }
          const type = payload && typeof payload === 'object' && !Array.isArray(payload)
            ? (payload as Record<string, unknown>).type
            : undefined;
          if (type !== 'VIDVAULT_PLAYER_EVENT' && type !== 'SYNC_HISTORY' && type !== 'VIDVAULT_EXIT') {
            vidvaultProbe.unknownKeys = payload && typeof payload === 'object' && !Array.isArray(payload)
              ? Object.keys(payload as Record<string, unknown>).slice(0, 10)
              : [`<${typeof event.data}>`];
          }
        }
        recordEmbedMessageProbe({ seenFromOrigin: vidvaultProbe.seen, exactOrigin: vidvaultProbe.exact, sourceMatched: vidvaultProbe.sourceMatched, firstUnknownKeys: vidvaultProbe.unknownKeys ? [...vidvaultProbe.unknownKeys] : null });
      } catch { /* the probe must never throw */ }
    };
    window.addEventListener('message', handleVidvaultProbeMessage);
    // Focused fixes (Issues 1+2): load the saved subtitle preferences once
    // (safe defaults on SSR/private mode/corrupt payloads — never throws).
    subtitlePrefs = loadSubtitlePreferences();
    // MAVP-4 Issue 2: explicit document scroll lock for the player route —
    // the watch page renders bare (no AppShell) and the shell is exactly
    // 100dvh, but the document kept its default scroll behaviour, so browser
    // UI transitions and overscroll could scroll the page behind the player.
    // The project's established convention is an html data-attribute
    // (html[data-admin-sheet-open], html[data-a2-sheet-open] → body
    // overflow: hidden in app.css); the player follows the same pattern.
    // Set on mount, removed on destroy — never a global change.
    document.documentElement.setAttribute('data-player-open', '');
    // Watch/player fixes (topic 2) — measure the REAL visible viewport once
    // at mount, then keep --player-vh in sync with every viewport change
    // (window resize, rotation, browser-UI transitions via visualViewport,
    // fullscreen enter/exit). A leftover document scroll offset from the
    // previous page must never offset the 100dvh shell — the watch route
    // renders bare, so the document starts at the top.
    applyPlayerViewportHeight();
    window.scrollTo(0, 0);
    const handleViewportResize = () => schedulePlayerViewportHeightUpdate();
    const handlePlayerFullscreenChange = () => schedulePlayerViewportHeightUpdate();
    window.addEventListener('resize', handleViewportResize);
    window.addEventListener('orientationchange', handleViewportResize);
    window.visualViewport?.addEventListener('resize', handleViewportResize);
    document.addEventListener('fullscreenchange', handlePlayerFullscreenChange);
    // Watch/player fixes (topic 4c) — read the episode-sheet watch state
    // once on mount and again on every cloud sync (the same
    // 'mavero:sync-status' window event the cloud module dispatches);
    // removed in the cleanup below.
    refreshEpisodeSheetProgress();
    const handleSheetSyncStatus = () => refreshEpisodeSheetProgress();
    window.addEventListener('mavero:sync-status', handleSheetSyncStatus);
    // Player UI V2 (Part 1, Phase 2): touch gestures over the player surface.
    // The controller is created ONCE per mount and destroyed in cleanup (no
    // duplicate listeners across mount cycles); per-touch gating below makes
    // the lock, embed ownership and sheets take effect without re-attaching.
    gestureController = createPlayerGestureController({
      surface: playerRoot,
      // Phase 4: while casting, the local surface is a paused mirror of the
      // receiver — swipes would adjust local-only brightness/volume, so the
      // gestures gate off entirely until the session ends.
      // Focused fixes (Issue 3): an open controls selection sheet also gates
      // the gestures off (the sheet owns every tap inside it).
      enabled: () => !touchLocked && source?.type === 'direct' && !sourceMenuOpen && !episodeMenuOpen && !controlsSheetsOpen && sourceReady && !castConnected,
      onBrightnessDelta: (delta) => { brightness = clampBrightness(brightness + delta); },
      onVolumeDelta: (delta) => { setVolume(volume + delta); },
      onGestureStart: handleGestureStart,
      onGestureEnd: handleGestureEnd,
    });
    // Player V2 corrections: double-tap seek + press-and-hold 2×. Same
    // per-touch eligibility gate as the swipe controller (touch lock, direct
    // ownership, sheets, cast) plus the interactive-target exclusion inside
    // the controller — buttons, the seekbar, selects, sheets, the up-next
    // card and every chip never trigger a tap action.
    // Round 52 (F5): single tap TOGGLES play/pause through onSingleTap —
    // fired by the controller only after the double-tap window (260 ms)
    // elapses without a second tap, so a double-tap never both seeks AND
    // toggles; the shell's reveal listeners still fire on the same touch.
    tapGestureController = createPlayerTapGestureController({
      surface: playerRoot,
      enabled: () => !touchLocked && source?.type === 'direct' && !sourceMenuOpen && !episodeMenuOpen && !controlsSheetsOpen && sourceReady && !castConnected,
      onDoubleTap: handleDoubleTap,
      onSingleTap: handleSingleTap,
      onHoldStart: handleHoldStart,
      onHoldEnd: handleHoldEnd,
    });
    // Round 53 (F1b) — desktop WHEEL gestures: the SAME brightness/volume
    // handlers and the SAME HUD the touch swipe drives, fed by the mouse
    // wheel (left half = brightness, right half = volume, ≈2% per notch,
    // preventDefault so the page never scrolls under the pointer). Bound
    // ONLY on pointer-fine devices (matchMedia gate at creation — never on
    // touch devices) and gated per notch by the same eligibility flag as the
    // swipe controller, so open sheets keep scrolling normally.
    if (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(pointer: fine)').matches) {
      wheelGestureController = createPlayerWheelController({
        surface: playerRoot,
        enabled: () => !touchLocked && source?.type === 'direct' && !sourceMenuOpen && !episodeMenuOpen && !controlsSheetsOpen && sourceReady && !castConnected,
        onBrightnessDelta: (delta) => { brightness = clampBrightness(brightness + delta); },
        onVolumeDelta: (delta) => { setVolume(volume + delta); },
        onGestureStart: handleGestureStart,
        onGestureEnd: handleGestureEnd,
      });
    }
    pictureInPictureSupported = Boolean(document.pictureInPictureEnabled && videoElement && 'requestPictureInPicture' in videoElement);
    // Immersive redesign: responsive viewport detection for source sheet placement.
    // compact (portrait) → bottom sheet; wide (landscape/desktop/TV) → right drawer.
    // Based on actual viewport width, NOT on landscapeMode toggle.
    //
    // Phase 2-I (PLR-02): the previous implementation registered a
    // `change` listener on viewportMediaQuery but NEVER removed it in the
    // onMount cleanup. Over a long-lived session with many PlayerShell
    // mount/unmount cycles (e.g. navigating between watch pages), this
    // leaked listeners on the MediaQueryList — each new mount added a new
    // listener, none were removed, and the old listeners kept firing
    // handleViewportChange on viewport changes, calling setState on a
    // destroyed component. Now we hoist the handler into the onMount
    // scope so the cleanup can remove it, matching the existing pattern
    // used for handleFullscreen / handleKeydown / showControls.
    let handleViewportChange: ((e: MediaQueryListEvent) => void) | undefined;
    if (typeof window !== 'undefined' && window.matchMedia) {
      viewportMediaQuery = window.matchMedia('(min-width: 769px)');
      isWideViewport = viewportMediaQuery.matches;
      handleViewportChange = (e: MediaQueryListEvent) => { isWideViewport = e.matches; };
      viewportMediaQuery.addEventListener('change', handleViewportChange);
    }
    // Phase 6: detect Wake Lock + Media Session support at mount, matching the
    // existing pictureInPictureSupported pattern (Boolean coercion, no try/catch,
    // optional chaining on every API call).
    wakeLockSupported = Boolean('wakeLock' in navigator && (navigator as WakeLockNavigator).wakeLock?.request);
    mediaSessionSupported = Boolean('mediaSession' in navigator && (navigator as MediaSessionNavigator).mediaSession);
    // Phase 6: register Media Session action handlers for DIRECT playback only.
    // Embed sources cannot be commanded reliably (the
    // postMessage round-trip makes Media Session state updates unreliable).
    if (mediaSessionSupported) registerMediaSessionHandlers();
    // MAVP-2 Phase 5: track the REAL viewport orientation so per-orientation
    // position profiles switch the moment the device rotates — including when
    // the orientation LOCK was declined and the OS auto-rotated on its own.
    let handleOrientationChange: ((e: MediaQueryListEvent) => void) | undefined;
    if (typeof window !== 'undefined' && window.matchMedia) {
      orientationMediaQuery = window.matchMedia('(orientation: landscape)');
      playerOrientation = orientationMediaQuery.matches ? 'landscape' : 'portrait';
      handleOrientationChange = (e: MediaQueryListEvent) => { playerOrientation = e.matches ? 'landscape' : 'portrait'; };
      orientationMediaQuery.addEventListener('change', handleOrientationChange);
    }
    // MAVP-3 Issue 1: the automatic landscape-first attempt that previously
    // ran here (ONE best-effort playerRoot fullscreen + orientation lock on
    // portrait mobile/tablet-class mounts) was REMOVED — playback must open
    // in the device's existing orientation on every entry path (card, detail
    // page, Continue Watching, episode links, programmatic navigations). The
    // manual Landscape control and the F-key fullscreen remain the only
    // fullscreen/orientation entry points; no hidden fallback re-introduces
    // automatic rotation after navigation or iframe mounting.
    const handleKeydown = (event: KeyboardEvent) => {
      // Phase 8: sheet focus trap + Escape takes priority over player shortcuts.
      if (sourceMenuOpen || episodeMenuOpen) {
        handleSheetKeydown(event);
        return;
      }
      // Focused fixes (Issue 3): while a controls selection sheet is open, the
      // sheet's own handler owns Escape/Tab (PlayerOptionSheet); Mavero player
      // shortcuts and fullscreen keys stand down entirely.
      if (controlsSheetsOpen) return;
      const target = event.target as HTMLElement | null;
      // Never intercept shortcuts while typing in form fields or editable
      // surfaces (input/textarea/select/contenteditable).
      if (target?.matches('input, select, textarea, [contenteditable="true"]')) return;
      // Player UI V2 (Part 1, Phase 2C): the touch lock disables Mavero's
      // keyboard shortcuts as well — the lock means "no further input into
      // the player". v3: Escape UNLOCKS first (the concept's rule — never a
      // stranded user); a second Escape exits fullscreen. The unlock FAB
      // stays visible/clickable, and the Back FAB is never blocked (essential
      // navigation is never trapped).
      if (touchLocked) {
        if (event.key === 'Escape') {
          event.preventDefault();
          toggleTouchLock();
          return;
        }
        return;
      }
      // MAVP-2 Phase 3: ANY key press outside editable surfaces is user
      // activity — TV remotes and keyboard users navigate with keys that are
      // NOT Mavero shortcuts (channel/volume/scroll keys); all of them must
      // reveal the controls and reset the inactivity deadline.
      revealControls();
      // Player redesign shortcuts — available for BOTH direct and embed
      // sources (Mavero owns these surfaces; they do not command the video
      // element or the provider):
      //   Escape → close an open sheet (above); otherwise exit Mavero
      //     fullscreen when the SHELL owns fullscreen; otherwise the browser's
      //     expected navigation behaviour is preserved (no preventDefault).
      //   F      → toggle Mavero fullscreen (playerRoot), all sources.
      //   S      → open the source selector sheet, all sources.
      if (event.key === 'Escape') {
        if (document.fullscreenElement === playerRoot) {
          event.preventDefault();
          void exitMaveroFullscreen();
        }
        return;
      }
      if (event.repeat) return; // toggles must not machine-gun on key repeat
      if (event.key === 'f' || event.key === 'F') {
        event.preventDefault();
        void toggleFullscreen();
        return;
      }
      if (event.key === 's' || event.key === 'S') {
        if (sourceOptions.length) {
          event.preventDefault();
          // v3: direct sources open the SERVER SHEET (the pill's sheet lives
          // inside the chrome); embeds keep the shell's source sheet.
          if (source?.type === 'direct') controlsComponent?.openServerSheet();
          else openSourceSheet(playerRoot ?? (document.activeElement instanceof HTMLElement ? document.activeElement : playerRoot));
        }
        return;
      }
      // v3: L toggles the control lock (concept rule).
      if (event.key === 'l' || event.key === 'L') {
        event.preventDefault();
        toggleTouchLock();
        return;
      }
      // Direct-playback-only shortcuts — they command the <video> element.
      if (source?.type !== 'direct') return;
      // Don't hijack Space on a focused button (double activation).
      if (target?.matches('button')) return;
      if (event.key === ' ' || event.key.toLowerCase() === 'k') { event.preventDefault(); void togglePlay(); }
      else if (event.key === 'ArrowLeft') { event.preventDefault(); seekBy(-10); }
      else if (event.key === 'ArrowRight') { event.preventDefault(); seekBy(10); }
      else if (event.key.toLowerCase() === 'm') { event.preventDefault(); toggleMute(); }
    };
    // Player redesign: ONE authoritative inactivity timer. All interaction
    // signals (pointer move, pointer down, touch, focus) route through
    // `revealControls` — there is no duplicate timer body here.
    // `revealControls` clears any pending hideTimer and starts a fresh
    // 5-second countdown, gated by the sheet-open and focus-in-controls
    // guards so an open sheet or a focused control is never auto-hidden.
    // A pointerdown/touchstart on the shell reveals the controls so that the
    // control the user is about to hit is visible. It must NOT fight the click
    // toggle: without the flag below a single tap did
    //   pointerdown → reveal  →  click → sees "visible" → hide immediately
    // which made the controls flash and disappear on finger-up.
    let gestureRevealedControls = false;
    // A real PRESS (pointerdown / touchstart) that reveals hidden controls
    // must not let the following click/tap immediately hide them again —
    // that press is the "show" gesture, the next one is the "hide" gesture.
    const showControls = () => {
      if (!controlsVisible) gestureRevealedControls = true;
      revealControls();
    };
    // 2026-12-29 — DESKTOP POINTER REVEAL (reported: "mouse hilta hai to
    // controls show nahi hote"). The reveal listener used to sit on
    // playerRoot only, so a mouse moving over any layer that is not a
    // bubbling descendant of the shell (and over anything the browser
    // retargets) never reached it. A capture-phase window pointermove now
    // reveals the controls wherever the mouse moves in the page.
    // It deliberately does NOT set gestureRevealedControls — a plain move is
    // not a press, so the next click on empty space still toggles them
    // (visible → hide, hidden → show). rAF-throttled, and the hide deadline
    // is only re-armed about once a second while the pointer keeps moving.
    let pointerRevealRaf = 0;
    let lastPointerRevealAt = 0;
    const handleWindowPointerMove = (event: PointerEvent) => {
      if (event.pointerType === 'touch') return;
      if (pointerRevealRaf) return;
      pointerRevealRaf = requestAnimationFrame(() => {
        pointerRevealRaf = 0;
        const nowMs = Date.now();
        if (!controlsVisible || nowMs - lastPointerRevealAt > 1000) {
          lastPointerRevealAt = nowMs;
          revealControls();
        }
      });
    };
    // FIX 4: tap on empty space hides controls IMMEDIATELY (no timer wait).
    // Taps that land on any control (buttons, sliders, chips, sheets) never
    // hide — the controls stay visible + re-arm the auto-hide timer.
    const handleTapToToggle = (event: PointerEvent | MouseEvent) => {
      // Only act on the empty video surface — not on controls.
      const target = event.target as Element | null;
      if (target && (target.closest('button') || target.closest('.control-bar') || target.closest('.glass-sheet') || target.closest('.source-sheet') || target.closest('.episode-sheet') || target.closest('.player-option-sheet') || target.closest('.direct-controls-overlay') || target.closest('.skip-intro-button') || target.closest('.upnext-card') || target.closest('.back-fab') || target.closest('.unlock-pill') || target.closest('.landscape-fab') || target.closest('[role="switch"]') || target.closest('[role="button"]'))) {
        // Tapped a control — reveal + re-arm timer (don't hide).
        revealControls();
        return;
      }
      // Tapped empty space — toggle controls immediately.
      if (gestureRevealedControls) {
        // This gesture only REVEALED them (pointerdown ran first). Swallow the
        // click so the controls stay visible — the next tap hides them.
        gestureRevealedControls = false;
        return;
      }
      if (controlsVisible) {
        // FIX 4a: hide IMMEDIATELY (no timer wait).
        controlsVisible = false;
        if (hideTimer) clearTimeout(hideTimer);
      } else {
        // FIX 4b: show them + re-arm the auto-hide timer.
        revealControls();
      }
    };
    const handleFocusIn = (event: FocusEvent) => {
      // Keyboard/tv-navigation activity: focusing any Mavero-owned surface
      // inside the shell counts as user activity and keeps controls visible.
      if (event.target instanceof Node && playerRoot?.contains(event.target)) revealControls();
    };
    // MAVP-2 Phase 3: reveal on iframe-tap. When the user taps/clicks INSIDE
    // a provider embed, the iframe takes focus and the PARENT window fires
    // `blur` with document.activeElement === the iframe — the only honest,
    // cross-origin-safe signal that touch activity happened inside the
    // embed. Without it, controls that auto-hid during embed playback could
    // never be revealed again on touch-only devices (pointer/touch events
    // inside a cross-origin iframe are unobservable — documented limitation).
    // Non-iframe blurs (tab switches, address bar) are filtered out; the
    // listener never touches the iframe's DOM or contentWindow.
    // MAVP-4 Issue 1: the same signal is a presentation reveal — a tap into
    // the embed (e.g. pressing the provider's play button) proves the
    // provider surface is interactive, so the loading card + veil unmount.
    const handleWindowBlur = () => {
      const active = document.activeElement;
      if (active instanceof HTMLIFrameElement && playerRoot?.contains(active)) {
        revealEmbedSurface();
        revealControls();
      }
    };
    // MAVP-3 Issue 2: reveal when the user RETURNS to this document while the
    // embed holds focus (tab/app switch back). Returning to a playing embed
    // is genuine user activity and the controls must not stay stuck hidden —
    // this is the "returning from an iframe" recovery path.
    // MAVP-4 Issue 1: also a presentation reveal (same reasoning as blur).
    const handleWindowFocus = () => {
      const active = document.activeElement;
      if (active instanceof HTMLIFrameElement && playerRoot?.contains(active)) {
        revealEmbedSurface();
        revealControls();
      }
    };
    document.addEventListener('fullscreenchange', handleFullscreen);
    window.addEventListener('keydown', handleKeydown);
    window.addEventListener('blur', handleWindowBlur);
    window.addEventListener('focus', handleWindowFocus);
    document.addEventListener('focusin', handleFocusIn);
    window.addEventListener('pointermove', handleWindowPointerMove, { passive: true, capture: true });
    playerRoot?.addEventListener('pointerdown', showControls, { passive: true });
    playerRoot?.addEventListener('touchstart', showControls, { passive: true });
    // FIX 4: click on empty space toggles controls IMMEDIATELY (no timer).
    // A click on a control reveals + re-arms (handled inside handleTapToToggle).
    playerRoot?.addEventListener('click', handleTapToToggle, { passive: true });
    return () => {
      if (hideTimer) clearTimeout(hideTimer);
      if (pointerRevealRaf) cancelAnimationFrame(pointerRevealRaf);
      window.removeEventListener('pointermove', handleWindowPointerMove, true);
      if (reconciliationTimer) clearTimeout(reconciliationTimer);
      // TASK B — stop the diagnostics capture and uninstall the window/
      // fetch/XHR hooks (they exist ONLY while a player session is open).
      stopPlayerDiagnostics();
      // MAVP-4 Issue 2: release the document scroll lock with the shell.
      document.documentElement.removeAttribute('data-player-open');
      // Player V2 corrections: restore the exact pre-hold speed BEFORE the
      // tap controller dies (a release event missed during teardown can
      // never leave the player at 2×), then clear the seek feedback timer.
      handleHoldEnd();
      if (seekFeedbackTimer) clearTimeout(seekFeedbackTimer);
      seekFeedback = null;
      // Phase 8: clear embed load timeout on destroy.
      clearEmbedLoadTimeout();
      // Focused fixes (Issue 4): clear the no-progress watchdog on destroy
      // (it subsumed the old direct-load timeout).
      clearNoProgressWatchdog();
      // Player UI V2 (Phase 2) teardown:
      gestureController?.destroy();
      gestureController = null;
      tapGestureController?.destroy();
      tapGestureController = null;
      // Round 53 (F1b) — the wheel controller dies with the shell (its
      // in-flight HUD burst ends through the shared end path).
      wheelGestureController?.destroy();
      wheelGestureController = null;
      if (gestureIndicatorHideTimer) clearTimeout(gestureIndicatorHideTimer);
      // Round 58 (J1): the server-fallback notice dies with the shell.
      clearServerFallbackNotice();
      // MAVP-4 Issue 1: clear the presentation fail-open timer on destroy.
      clearEmbedPresentFailOpen();
      // Watch/player fixes (topic 3.2): the silent-embed diagnostic dies with
      // the shell (a session flag keeps the one-report rule; the timer and
      // the probe listener do not outlive the component).
      clearVidvaultSilentDiagnostic();
      window.removeEventListener('message', handleVidvaultProbeMessage);
      // Watch/player fixes (topic 4c): the episode-sheet sync listener dies
      // with the shell.
      window.removeEventListener('mavero:sync-status', handleSheetSyncStatus);
      // Phase 2-I (PLR-02): remove the viewport MediaQueryList listener —
      // matches the addEventListener call above. Without this, each
      // mount cycle leaked a listener on the MediaQueryList.
      if (viewportMediaQuery && handleViewportChange) {
        try { viewportMediaQuery.removeEventListener('change', handleViewportChange); } catch { /* already removed */ }
      }
      // MAVP-2 Phase 5: remove the orientation MediaQueryList listener
      // (same leak class as PLR-02 — one listener per mount, never removed).
      if (orientationMediaQuery && handleOrientationChange) {
        try { orientationMediaQuery.removeEventListener('change', handleOrientationChange); } catch { /* already removed */ }
      }
      document.removeEventListener('fullscreenchange', handleFullscreen);
      // Watch/player fixes (topic 2) — every viewport-tracking listener dies
      // with the shell (plus any pending rAF callback).
      window.removeEventListener('resize', handleViewportResize);
      window.removeEventListener('orientationchange', handleViewportResize);
      window.visualViewport?.removeEventListener('resize', handleViewportResize);
      document.removeEventListener('fullscreenchange', handlePlayerFullscreenChange);
      if (playerVhRaf) { cancelAnimationFrame(playerVhRaf); playerVhRaf = 0; }
      detachPictureInPictureListeners();
      window.removeEventListener('keydown', handleKeydown);
      window.removeEventListener('blur', handleWindowBlur);
      window.removeEventListener('focus', handleWindowFocus);
      document.removeEventListener('focusin', handleFocusIn);
      playerRoot?.removeEventListener('pointerdown', showControls);
      playerRoot?.removeEventListener('touchstart', showControls);
      playerRoot?.removeEventListener('click', showControls);
      // Phase 4: release the Cast controller (removes its SDK listeners; the
      // receiver session itself is intentionally left running — documented).
      castController?.destroy();
      castController = null;
      // Phase 6: explicit teardown of shell-level playback features. The browser
      // auto-exits fullscreen/PiP when playerRoot leaves the DOM, but explicit
      // calls are deterministic and prevent stale state across SPA navigation.
      // Phase 5 fix: guard document access during SSR. The `document`
    // global is only available in the browser — accessing it during SSR
    // (which happens for series/anime watch pages) throws ReferenceError.
    // The `browser` import from $app/environment is the canonical guard.
    if (browser && document.pictureInPictureElement === videoElement) exitPipQuietly();
      if (document.fullscreenElement === playerRoot) exitFullscreenQuietly();
      // Player V2 corrections (real-device feedback — the reported "audio
      // keeps playing after pressing Back" and "PiP close leaves audio"):
      // removing the shell from the DOM does NOT stop a detached <video> —
      // the browser keeps playing the element's resource, and a PiP window
      // keeps the detached element alive across SPA navigation. The media
      // session must actually STOP when the player exits:
      //   1. exit PiP first (done above — the window would hold the element),
      //   2. pause the element (fires the final progress 'pause' emission),
      //   3. release the resource (removeAttribute('src') + load()).
      // hls.js teardown (MediaSource detach) already ran in PlayerViewport's
      // onDestroy; embed adapters are disposed by the watch route's
      // manager.dispose(). No duplicate media instance can survive a route
      // transition — the next playback session starts from a stopped element.
      if (videoElement) {
        try { videoElement.pause(); } catch { /* already stopped */ }
        try {
          videoElement.removeAttribute('src');
          videoElement.load();
        } catch { /* element already reset */ }
      }
      // Phase 6 audit fix: set the destroyed flag BEFORE releaseWakeLock() so
      // any in-flight acquireWakeLock() request that resolves after this
      // cleanup will see wakeLockDestroyed === true and release its sentinel
      // immediately instead of installing a stale wake lock.
      wakeLockDestroyed = true;
      releaseWakeLock();
      clearMediaSession();
      // MAVP-5 (Issue 5): the presentation intent dies with the shell — no
      // stale landscape intent can leak into the next playback session.
      landscapePresentationIntent = false;
      // Embed message defense-in-depth: clear the resolver with the shell —
      // after teardown no adapter may validate against a dead iframe binding.
      setActiveIframeWindowResolver(null);
    };
  });

  async function togglePlay() {
    // 2026-10 round 21 — if the player is in an error state, clicking Play
    // triggers a retry (re-resolve the source) instead of trying to play.
    if (state === 'error' || state === 'provider-error' || state === 'unavailable' || state === 'source-unavailable') {
      retry();
      return;
    }
    if (!sourceReady || source?.type !== 'direct' || !videoElement) {
      sourceError = source?.type === 'embed' ? 'This source uses its own provider controls.' : 'Choose an available source to begin playback.';
      // 2026-12-28 — an embed has its own provider controls: tapping the
      // shell's play/pause must NOT push the state back to 'embed-loading'.
      // That flip made the 10s safety net see a healthy, already-presented
      // embed as "stuck in loading state" (the owner-reported false timeout
      // alerts). Only a non-embed source falls back to the unavailable state.
      if (source?.type !== 'embed') state = 'source-unavailable';
      return;
    }
    // Phase 4: while casting, play/pause targets the RECEIVER (RemotePlayer
    // contract) — the local element stays paused to avoid duplicate playback.
    if (castConnected && castController) {
      castController.toggleRemotePlay();
      return;
    }
    try {
      if (videoElement.paused) await videoElement.play();
      else {
        // Round 53 (F4): a user pause within the first second after open is
        // a deliberate playback choice — autoplay stands down for good.
        if (Date.now() - shellOpenedAt < AUTOPLAY_USER_PAUSE_WINDOW_MS) autoplaySuppressed = true;
        videoElement.pause();
      }
    } catch {
      playing = false;
      state = 'paused';
      // 2026-10 round 21 — the error states (error, source-unavailable) are
      // already handled by the early return at the top of togglePlay, so
      // this catch only fires for non-error play() rejections. The "Playback
      // is ready" message is safe here.
      castHint = 'Playback is ready. Tap Play to start it.';
      showCastHint();
    }
  }

  // ----- Round 53 (F4): AUTOPLAY ON OPEN -----
  //
  // When the player opens and a playable direct source is resolved, playback
  // starts on its own instead of sitting paused on the metadata card:
  //   * ONE attempt per shell mount, fired at the FIRST playable source's
  //     loadedmetadata (a failed resolve never consumes it — a later retry
  //     still autoplays);
  //   * a normal play() first; if the browser rejects it (autoplay policy),
  //     ONE retry muted; if that also rejects, playback stays paused and the
  //     metadata card stays — never a throw, never a loop;
  //   * the attempt NEVER fights the user: a pause the user pressed within
  //     the first second after open suppresses it permanently, and a mount
  //     reached through an explicit BACK/FORWARD navigation (the detectable
  //     "navigated back to a paused state" — a fresh document with
  //     NavigationTiming type 'back_forward') skips autoplay entirely.
  //     (SPA-internal back navigation re-mounts as a plain navigate and
  //     cannot be told apart honestly — documented policy bound.)
  let shellOpenedAt = 0;
  let autoplayAttempted = false;
  let autoplaySuppressed = false;
  const AUTOPLAY_USER_PAUSE_WINDOW_MS = 1000;

  async function attemptOpenAutoplay(): Promise<void> {
    if (autoplayAttempted) return;
    autoplayAttempted = true;
    if (!videoElement || !sourceReady || source?.type !== 'direct' || castConnected) return;
    // The user already chose a state themselves — their intent wins.
    if (autoplaySuppressed || !videoElement.paused) return;
    const wasMuted = videoElement.muted;
    try {
      await videoElement.play();
      return;
    } catch {
      // Autoplay policy rejection — retry ONCE muted.
    }
    if (autoplaySuppressed || !videoElement.paused) return;
    try {
      videoElement.muted = true;
      muted = true;
      await videoElement.play();
      return;
    } catch {
      // Also rejected — stay paused on the metadata card. Restore the mute
      // state the user had; never throw, never loop.
      videoElement.muted = wasMuted;
      muted = wasMuted;
    }
  }

  function handleLoadedMetadata() {
    // 2026-12-25 — REAL PROGRESS: the manifest parsed and media metadata is
    // ready. Reset the no-progress watchdog so a slow-but-alive load is never
    // errored (the fixed 6s/12s budgets used to kill exactly this case).
    resetNoProgressWatchdog();
    if (!videoElement) return;
    pictureInPictureSupported = Boolean(document.pictureInPictureEnabled && 'requestPictureInPicture' in videoElement);
    duration = Number.isFinite(videoElement.duration) ? videoElement.duration : duration;
    videoElement.volume = volume;
    videoElement.muted = muted;
    videoElement.playbackRate = playbackRate;
    // Part B — derive the real state from the element instead of unconditionally
    // setting 'paused'. After a source switch the new element may already be
    // playing (browser autoplay after user interaction). If it's paused and the
    // user was playing before the switch, resume playback.
    if (!videoElement.paused) {
      playing = true;
      state = 'playing';
    } else {
      state = 'paused';
      // Part B — after a source/quality/server switch, resume if the user was
      // playing before. attemptOpenAutoplay only fires on INITIAL mount (its
      // flag is set once), so source switches need their own play attempt.
      if (wasPlayingBeforeSwitch) {
        wasPlayingBeforeSwitch = false;
        void videoElement.play().then(() => {
          // handlePlay will set playing=true, state='playing'.
        }).catch(() => {
          // Autoplay rejected — stay paused. The user can press Play.
        });
      }
    }
    // Round 45 — the media genuinely arrived: this prepare session has
    // playback, so a LATER failure may use the fallback/auto-retry walk.
    playbackEstablished = true;
    // Phase 9: attempt the pending seek, but NEVER discard it here. For streaming
    // VOD the seekable range/duration may not be final at loadedmetadata —
    // the controller retains the target until a range actually covers it,
    // and the durationchange/loadeddata/canplay/progress handlers retry.
    applyPendingSeekToElement();
    // Phase 6: set Media Session metadata + initial position state once the
    // direct source has loaded. Safe to call for embed sources too —
    // setupMediaSession is a no-op when mediaSessionSupported is false.
    setupMediaSession();
    syncMediaSessionPositionState();
    // Round 53 (F4): the playable source resolved — start playback on open
    // (once per mount; suppressed by any user pause intent / explicit back
    // navigation — see attemptOpenAutoplay).
    void attemptOpenAutoplay();
  }

  // ----- Phase 9: reliable pending-seek application -----
  //
  // The pending seek survives `loadedmetadata` and is retried from the
  // media lifecycle events the viewport now forwards (durationchange,
  // loadeddata, canplay, progress) — event-driven, no timers, bounded by
  // the controller's attempt cap + wall-clock window (no infinite loops).
  // The DOM write happens ONLY in this shell (the controller is pure).

  function applyPendingSeekToElement() {
    if (!videoElement) return;
    const applied = applyPendingSeek(
      pendingSeekState,
      { readyState: videoElement.readyState, duration: videoElement.duration, seekable: videoElement.seekable },
      Date.now(),
    );
    if (applied === null) return;
    try {
      videoElement.currentTime = applied;
      currentTime = applied;
    } catch {
      // The element rejected the write (rare teardown race) — the target is
      // already cleared; a user seek remains fully functional.
    }
  }

  /** Retry sink for durationchange/loadeddata/canplay/progress. */
  function handleSeekOpportunity() {
    // 2026-12-25 — REAL PROGRESS: durationchange/loadeddata/canplay/progress
    // all mean the engine fetched and appended media (manifest parsed, buffer
    // advancing). Reset the no-progress watchdog BEFORE the pending-seek
    // early return — the reset must run for every signal, not only while a
    // seek is pending.
    resetNoProgressWatchdog();
    if (!pendingSeekState.token) return;
    applyPendingSeekToElement();
  }

  function handleTimeUpdate(event: CustomEvent<{ currentTime: number; duration: number }>) {
    // 2026-12-25 — REAL PROGRESS: the playhead moved. Reset the no-progress
    // watchdog (a no-op once 'playing' disarmed it).
    resetNoProgressWatchdog();
    currentTime = event.detail.currentTime;
    // Player UI V2 (Part 2, Phase 5): the shell duration is the ACTUAL media
    // duration only — finite and positive. A 0/NaN/Infinity report (source
    // still probing, live/unbounded media) must NOT overwrite a previously
    // received valid duration (and Infinity is never treated as a VOD
    // duration — the timeline stays on the last known finite value).
    if (Number.isFinite(event.detail.duration) && event.detail.duration > 0) duration = event.detail.duration;
    if (videoElement?.buffered.length) buffered = videoElement.buffered.end(videoElement.buffered.length - 1);
    if (currentTime - lastProgressReport >= 5) {
      lastProgressReport = currentTime;
      emitProgress('progress');
    }
    // Phase 6: keep Media Session position state in sync. setPositionState is
    // only called for direct sources (mediaSessionActive gate) and only when
    // values are finite/positive. Called on every timeupdate (throttled by the
    // 5-second progress gate above is too coarse for position state — the OS
    // media controls should update more frequently).
    syncMediaSessionPositionState();
  }

  function handlePlay() {
    // FIX 3b: ALWAYS set state to 'playing' — idempotent so a duplicate event
    // cannot flip it back.
    playing = true;
    state = 'playing';
    playbackEstablished = true;
    castHint = ''; sourceError = ''; fatalError = ''; errorMessage = fatalError;
    revealControls();
    acquireWakeLock();
    syncMediaSessionPlaybackState('playing');
    // A) Mark the current server GREEN + disarm the start timer.
    markServerGreen();
    disarmServerStartTimer();
    // Stall recovery: playback genuinely resumed — clear the reconnecting flag
    // and disarm the stall timer (a re-resolve that succeeds ends the loop).
    stallReconnecting = false;
    disarmStallRecovery();
  }

  function handlePause() {
    playing = false;
    if (state !== 'completed') state = 'paused';
    emitProgress('pause');
    revealControls();
    releaseWakeLock();
    syncMediaSessionPlaybackState('paused');
    // A paused stream is not stalling — disarm the stall recovery timer.
    disarmStallRecovery();
  }

  // handleWaiting arms the STALL RECOVERY timer when playback was already
  // established (mid-playback buffering). The initial-load buffering (before
  // playbackEstablished) is owned by the no-progress watchdog (2026-12-25 —
  // the fixed 6s/12s budgets were replaced by a progress-based window).
  function handleWaiting() { state = 'buffering'; armStallRecovery(); }
  // FIX 3b: handlePlaying ALWAYS sets state to 'playing' — idempotent.
  function handlePlaying() { state = 'playing'; playing = true; castHint = ''; sourceError = ''; fatalError = ''; errorMessage = fatalError; playbackEstablished = true; hlsAutoRetryCount = 0; serverFallbackTried = []; markServerGreen(); disarmServerStartTimer(); stallReconnecting = false; disarmStallRecovery(); }
  function handleSeeking() { state = 'seeking'; }
  function handleSeeked() { state = playing ? 'playing' : 'paused'; disarmStallRecovery(); }
  function handleEnded() {
    playing = false;
    state = 'completed';
    emitProgress('ended');
    revealControls();
    // Phase 6: release wake lock on end.
    releaseWakeLock();
    syncMediaSessionPlaybackState('paused');
    // Player v3 (settings sheet · Behaviour): when AUTOPLAY NEXT is on and a
    // next episode exists (series/anime, direct source), the player advances
    // on its own after a short beat so the completed card is still readable.
    // Movies / last episodes keep the completed card exactly as before.
    if (autoplayNext && nextEpisode) {
      window.setTimeout(() => {
        // Re-validate at fire time: the user may have started replay or
        // switched episodes within the beat.
        if (state === 'completed' && autoplayNext) playNextEpisode();
      }, NEXT_EPISODE_AUTO_ADVANCE_MS);
    }
  }

  // 2026-10 round 22 — auto-retry on HLS fatal error (token expiry / CDN death).
  // vidsrc.party tokens expire after ~30s and CDNs sometimes 404. When the
  // HLS engine fires a fatal error, re-resolve the source (get a fresh token
  // + potentially a different CDN) and restart playback from the current
  // position. Bounded to 3 auto-retries with a 1s delay between them.
  let hlsAutoRetryCount = 0;
  // Item 4 fix — the delayed auto-retry is stored so a user-initiated source
  // switch can CANCEL it before it fires (the fire-time sourceId re-check is
  // the second guard).
  let hlsAutoRetryTimer: ReturnType<typeof setTimeout> | undefined;
  const HLS_AUTO_RETRY_MAX = 5;
  const HLS_AUTO_RETRY_DELAY_MS = 1500;
  // Player v3 — the beat before an autoplay-next advance (the completed
  // state stays readable; the user can interrupt with replay/episode picks).
  const NEXT_EPISODE_AUTO_ADVANCE_MS = 2500;

  // Round 44 — the viewport's generic 'error' event may carry a short
  // detail message (the DASH failure paths attach one: the engine's error
  // code and, when present, the offending request URL). The wrapper
  // captures it BEFORE delegating to the SAME zero-argument handler, so
  // the terminal error card can show WHICH request failed instead of the
  // generic message. The plain media-element / hls fatal dispatches carry
  // no detail and keep the generic message.
  let viewportErrorDetailMessage = '';
  function handleViewportError(event: CustomEvent<{ message?: string } | void>) {
    const detail = event?.detail;
    viewportErrorDetailMessage = detail && typeof detail === 'object' && typeof detail.message === 'string' && detail.message.trim() ? detail.message.trim() : '';
    handleMediaError();
  }

  /**
   * Round 58 (J1) — ONE server-fallback step: move to the next untried entry
   * in `servers` order, show the non-blocking notice, and keep the prepare
   * session alive ('preparing' before playback was established — the
   * autoplay/loading card stays; 'switching-source' mid-playback, exactly
   * like the round 32 walk). True when the walk moved to a new entry. The
   * ledger (serverFallbackTried) keeps it finite: a URL is tried at most
   * once per failure streak, and the ledger resets only when EVERY exposed
   * entry failed (falling back to the existing re-resolve path) — or on a
   * manual pick / source change / successful playback, as before.
   */
  function tryServerFallbackWalk(): boolean {
    if (source?.type !== 'direct' || servers.length <= 1) return false;
    const failedUrl = selectedServer || source.url || '';
    if (!serverFallbackTried.includes(failedUrl)) serverFallbackTried.push(failedUrl);
    // A) Mark the failed server RED in the health ledger.
    markServerRed(failedUrl);
    // A) Skip servers that are already RED in the ledger.
    // The walk is GROUP-AWARE: it first tries the next untried row of the
    // FAILED row's own server group (a Vidstream 'English' row falls to the
    // other-language Vidstream rows BEFORE any other group is touched), then
    // any other untried non-red row. Rows key on their URL — every group row
    // is a distinct url, so the ledger and the tried-list never collapse rows.
    const failedGroup = servers.find((server) => server.url === failedUrl)?.server ?? '';
    const isCandidate = (server: { url: string }) =>
      !!server.url && !serverFallbackTried.includes(server.url) && serverHealthLedger[server.url] !== 'red';
    const nextServer =
      servers.find((server) => isCandidate(server) && !!failedGroup && (server.server ?? '') === failedGroup) ??
      servers.find(isCandidate);
    if (!nextServer) {
      // Every exposed server failed — reset the ledger and fall through to
      // the existing error / re-resolve paths (a fresh token may revive them).
      serverFallbackTried = [];
      return false;
    }
    const failedLabel = servers.find((server) => server.url === failedUrl)?.label ?? 'This source';
    console.warn(`[PlayerShell] playback failed on "${failedLabel}" — switching to server "${nextServer.label}" (${serverFallbackTried.length}/${servers.length} tried)`);
    showServerFallbackNotice(failedLabel, nextServer.label);
    state = playbackEstablished ? 'switching-source' : 'preparing';
    castHint = ''; sourceError = ''; fatalError = ''; errorMessage = fatalError;
    // Preserve the playhead only when one exists (a pre-establishment walk
    // keeps the session's initial pending seek — capturing 0 would drop it).
    if (currentTime > 0) capturePendingSeek(pendingSeekState, currentTime, Date.now());
    selectedServer = nextServer.url;
    // BUG 1 FIX: re-arm the timer for the NEW server immediately.
    armServerStartTimer();
    return true;
  }

  function handleMediaError() {
    // 2026-12-26 (FIX 2b) — the one-shot fresh-recovery branch was REMOVED
    // together with the group it served (that group is gone entirely now).
    // The original body runs directly: server walk → embed fallback → error.
    // Round 58 (J1) — the SERVER WALK runs FIRST for EVERY failure (a fatal
    // engine error, STREAM_NOT_FOUND / expired-token manifests, a failed
    // resolve of the active entry): while untried entries remain in `servers`
    // order (Vidstream → VidMovies as merged), playback
    // moves to the next one and NO terminal error renders — this now covers
    // pre-establishment failures too (round 45 previously went straight to
    // the error card there, dead-ending a player whose other groups were
    // fine). The ledger keeps the walk finite and a URL is never re-tried
    // within a streak; single-server sources never enter it.
    if (tryServerFallbackWalk()) return;
    // Round 45 — a failed SWITCH never enters the fallback/auto-retry walk:
    // the viewport reported an error while the overlay still holds the
    // loading/switching card and NO playback was established in this
    // prepare session. Show the terminal error card NOW (with the
    // viewport's detail message when present) — never leave the overlay
    // spinning on a source that already failed.
    if (!playbackEstablished) {
      console.error('[PlayerShell] playback failed before it started — showing error');
      reportPlayerFailure('media-error', viewportErrorDetailMessage || 'Playback failed before it started');
      hlsAutoRetryCount = 0; // reset for the next manual retry
      playing = false;
      state = 'error';
      fatalError = viewportErrorDetailMessage || 'Playback could not be started. Try again or choose another source.'; errorMessage = fatalError;
      viewportErrorDetailMessage = '';
      revealControls();
      releaseWakeLock();
      syncMediaSessionPlaybackState('paused');
      return;
    }
    // 2026-10 round 21 — if this is a direct HLS source and we haven't
    // exhausted the auto-retry budget, re-resolve the source automatically
    // (the token likely expired or the CDN died). A 1s delay gives the
    // upstream a moment to recover and avoids hammering the API.
    // Item 4 fix: the delay timer is CANCELLABLE (hlsAutoRetryTimer) and
    // captures the sourceId at SCHEDULE time — the old closure read
    // `source` at FIRE time, so a user source switch during the delay made
    // the stale timer re-resolve the NEW source (double resolve → the
    // "picked Vibranium, DirectStream came back" race).
    if (source?.type === 'direct' && source.sourceId && hlsAutoRetryCount < HLS_AUTO_RETRY_MAX) {
      hlsAutoRetryCount += 1;
      console.warn(`[PlayerShell] HLS fatal error — auto-retry ${hlsAutoRetryCount}/${HLS_AUTO_RETRY_MAX} in ${HLS_AUTO_RETRY_DELAY_MS}ms (re-resolving source for a fresh token + CDN)`);
      state = 'switching-source';
      castHint = ''; sourceError = ''; fatalError = ''; errorMessage = fatalError;
      const retrySourceId = source.sourceId;
      // FIX 2a — also capture the SERVER: a retry scheduled for server A
      // must never re-resolve over a server the user (or a walk) switched to
      // during the delay window.
      const retryServerUrl = selectedServer || source.url || '';
      if (hlsAutoRetryTimer) clearTimeout(hlsAutoRetryTimer);
      hlsAutoRetryTimer = setTimeout(() => {
        hlsAutoRetryTimer = undefined;
        // Re-check the source is still the one this retry was scheduled for
        // (the user may have switched sources during the delay).
        if (source?.sourceId !== retrySourceId) return;
        // FIX 2a — stale-server guard: same source, different server → the
        // retry belongs to the departed server and must not clobber the
        // current one.
        if ((selectedServer || source?.url || '') !== retryServerUrl) return;
        onSourceChange(retrySourceId);
      }, HLS_AUTO_RETRY_DELAY_MS);
      return;
    }
    // Exhausted auto-retries (or not a direct HLS source) — show the error.
    console.error('[PlayerShell] HLS fatal error — no more auto-retries, showing error');
    hlsAutoRetryCount = 0; // reset for the next manual retry
    playing = false;
    state = 'error';
    // Round 44 — prefer the viewport's detail message (DASH failures name
    // the failing request) over the generic copy; consume it either way so
    // a later unrelated failure never shows a stale one.
    fatalError = viewportErrorDetailMessage || 'Playback could not be started. Try again or choose another source.'; errorMessage = fatalError;
    viewportErrorDetailMessage = '';
    revealControls();
    releaseWakeLock();
    syncMediaSessionPlaybackState('paused');
  }
  // ----- MAVP-4 Issue 1: embed presentation gate -----
  //
  // The iframe `load` event is NOT the presentation moment: it says the
  // provider document finished loading, while the provider's player usually
  // boots for another 1–2 s (several providers render a green/brand-coloured
  // boot surface during that window). The shell therefore keeps the loading
  // card + veil mounted until the embed is genuinely presenting.
  //
  // Reveal conditions (whichever arrives first):
  //   1. First provider playback signal — normalized 'play' (VidRift,
  //      VidSrc) or 'timeupdate'/'ready' (the
  //      timeupdate-only adapters: Viduki, VidApiQzz). Fully event-driven; no timer decides the reveal.
  //   2. An observable tap into the embed (the cross-origin-safe window
  //      blur/focus signal) — the user interacting with the provider UI
  //      (e.g. pressing its play button when autoplay is blocked).
  //   3. A bounded fail-open (EMBED_PRESENT_FAIL_OPEN_MS after `load`) —
  //      the documented last resort for silent black-box embeds, so the
  //      loading card can never conceal a live provider surface.
  // The reveal keeps ONE loading owner (the shell's single card) and does
  // not delay the iframe: the veil is pointer-transparent and the iframe
  // mounts and loads eagerly exactly as before.
  function revealEmbedSurface() {
    if (embedSurfacePresenting) return;
    if (source?.type !== 'embed' || !source.url) return;
    clearEmbedPresentFailOpen();
    embedSurfacePresenting = true;
    state = 'playing';
    castHint = ''; sourceError = ''; fatalError = ''; errorMessage = fatalError;
    // The 5s auto-hide countdown arms at the PRESENTATION reveal (the same
    // gate lives inside revealControls) — provider activity inside the
    // cross-origin iframe remains unobservable (documented limitation) and
    // does NOT reset the deadline.
    revealControls();
    // Media Session sync moved here from the old load-time transition: it
    // now reflects the embed surface being presented, not merely loaded.
    syncMediaSessionPlaybackState('playing');
    // Watch/player fixes (topic 3.2) — stamp the presentation moment and arm
    // the VidVault silent-embed diagnostic (≥60s presented + zero adapter
    // events → one report). Bookkeeping only: the gate behaviour above is
    // untouched, and non-VidVault embeds never arm anything.
    if (isVidVaultEmbedSource(source)) {
      vidvaultPresentedAt = Date.now();
      armVidvaultSilentDiagnostic();
    }
  }

  function startEmbedPresentFailOpen() {
    clearEmbedPresentFailOpen();
    embedPresentFailOpenTimer = setTimeout(() => {
      embedPresentFailOpenTimer = undefined;
      revealEmbedSurface();
    }, EMBED_PRESENT_FAIL_OPEN_MS);
  }

  function clearEmbedPresentFailOpen() {
    if (embedPresentFailOpenTimer) {
      clearTimeout(embedPresentFailOpenTimer);
      embedPresentFailOpenTimer = undefined;
    }
  }

  // ─── Watch/player fixes (topic 3.2) — VIDVAULT SILENT-EMBED DIAGNOSTIC ────
  //
  // Owner report: a VidVault episode played for 37 minutes and saved ZERO
  // progress — while direct sources save fine, so the progress WRITER is not
  // the problem. Every drop point in the embed→adapter→manager chain is
  // SILENT (origin gate, event.source gate, shape gate, numeric-string
  // fields), invisible on a phone. This diagnostic makes the silence
  // observable: when the ACTIVE source is a VidVault embed, the surface has
  // been PRESENTED for ≥60s and the adapter has emitted ZERO events, ONE
  // report goes out through the EXISTING reportPlayerFailure →
  // trackPlaybackFailure → Telegram path carrying (no PII, no token URLs):
  //   * how many window messages arrived from a vidvault origin (or zero),
  //   * whether event.origin matched (exact documented origin vs subdomain),
  //   * how many of those matched the ACTIVE embed iframe (event.source),
  //   * the FIRST unknown payload's top-level KEYS only,
  //   * the measured presented seconds.
  // SAFETY: it fires once per session, is stale-guarded to the armed
  // (sourceId), NEVER marks the source red (no markServerRed) and NEVER
  // switches away (no tryEmbedFallback) — diagnostics only. The same
  // counters ride collectPlayerDiagnostics() via recordEmbedMessageProbe.
  // NOTE: the origin/source gate relaxation (topic 3.3) is deliberately
  // DEFERRED until such a report shows the gate itself is the blocker.
  const VIDVAULT_DIAGNOSTIC_MS = 60_000;
  let vidvaultAdapterEventCount = 0;
  let vidvaultPresentedAt = 0;
  let vidvaultSilentTimer: ReturnType<typeof setTimeout> | undefined;
  let vidvaultSilentArmedFor = '';
  let vidvaultProbe = { seen: 0, exact: 0, sourceMatched: 0, unknownKeys: null as string[] | null };

  /** Type predicate — narrows the checked source to a non-null PlayerSource. */
  function isVidVaultEmbedSource(candidate: PlayerSource | null | undefined): candidate is PlayerSource {
    if (!candidate || candidate.type !== 'embed' || typeof candidate.url !== 'string' || !candidate.url) return false;
    try {
      const host = new URL(candidate.url).hostname.toLowerCase();
      return host === 'vidvault.tech' || host.endsWith('.vidvault.tech');
    } catch {
      return false;
    }
  }

  function resetVidvaultDiagnosticState(): void {
    vidvaultAdapterEventCount = 0;
    vidvaultPresentedAt = 0;
    vidvaultProbe = { seen: 0, exact: 0, sourceMatched: 0, unknownKeys: null };
    recordEmbedMessageProbe(null);
  }

  function clearVidvaultSilentDiagnostic(): void {
    if (vidvaultSilentTimer) {
      clearTimeout(vidvaultSilentTimer);
      vidvaultSilentTimer = undefined;
    }
    vidvaultSilentArmedFor = '';
  }

  function armVidvaultSilentDiagnostic(): void {
    clearVidvaultSilentDiagnostic();
    if (vidvaultSilentReportedThisSession) return;
    if (!isVidVaultEmbedSource(source)) return;
    vidvaultSilentArmedFor = source.sourceId;
    vidvaultSilentTimer = setTimeout(() => {
      vidvaultSilentTimer = undefined;
      // Stale guard: only the embed this was armed for may report.
      if (!isVidVaultEmbedSource(source) || source.sourceId !== vidvaultSilentArmedFor) return;
      // Any adapter event proves the bridge works — healthy, never report.
      if (vidvaultAdapterEventCount > 0) return;
      if (vidvaultSilentReportedThisSession) return;
      vidvaultSilentReportedThisSession = true;
      const presentedMs = vidvaultPresentedAt ? Math.max(VIDVAULT_DIAGNOSTIC_MS, Date.now() - vidvaultPresentedAt) : VIDVAULT_DIAGNOSTIC_MS;
      const probe = vidvaultProbe;
      const originGate = probe.seen === 0
        ? 'no messages reached the vidvault origin gate'
        : probe.exact === probe.seen
          ? `origin matched exact (${probe.seen} msg)`
          : `origin matched via subdomain (${probe.exact}/${probe.seen} exact)`;
      const sourceGate = probe.seen === 0 ? 'source gate untested' : `${probe.sourceMatched}/${probe.seen} matched the active iframe`;
      const keys = probe.unknownKeys ? `first unknown payload keys [${probe.unknownKeys.join(', ')}]` : 'no unknown payload captured';
      const message = `vidvault-silent: VidVault embed presented ${(presentedMs / 1000).toFixed(0)}s with ZERO adapter events — ${originGate}, ${sourceGate}, ${keys}`;
      // eslint-disable-next-line no-console
      console.warn(`[PlayerShell] ${message} — diagnostics ONLY: the source is never marked red and never switched`);
      recordEmbedMessageProbe({ seenFromOrigin: probe.seen, exactOrigin: probe.exact, sourceMatched: probe.sourceMatched, firstUnknownKeys: probe.unknownKeys });
      reportPlayerFailure('embed-load', message, source.sourceId, { kind: 'vidvault-silent', elapsedMs: presentedMs });
    }, VIDVAULT_DIAGNOSTIC_MS);
  }

  // ─── Item 6 / 2026-12-21 — EMBED SILENCE WATCHDOG (per-provider gated) ────
  //
  // FIX 1 — SILENCE IS NOT EVIDENCE OF FAILURE. The blanket watchdog (armed
  // for EVERY embed after iframe load) is DELETED: a cross-origin iframe that
  // renders a working player is indistinguishable from a crashed one, so
  // silence must never mark a source RED or trigger a fallback. Most
  // providers (VidRift, Neon, Plutonium, …) never postMessage — the old
  // watchdog flagged perfectly working embeds and tryEmbedFallback() switched
  // the user away (the Dec-21 owner report: "Neon played fine, then switched
  // itself to Plutonium saying not responding").
  //
  // FIX 1c — the only crash signal KEPT is per-provider gated:
  //   * It arms ONLY when the active provider's embed URL has a DOCUMENTED
  //     always-on postMessage event contract — `expects_postmessage` === true
  //     (player-capabilities.ts; currently ONLY VidVault / vidvault.tech,
  //     verified via providerExpectsPostMessage). For those providers the
  //     docs promise events as soon as the player boots, so total silence is
  //     evidence of a crash (the vidvault.tech "Application error" SPA case).
  //   * Only that provider's OWN normalized events count as life signals
  //     (handleEmbedPlaybackEvent disarms on play/timeupdate/ready — and
  //     stale events are already rejected by embedPlaybackSourceId).
  //   * The timer is stale-guarded: it captures (sourceId, url) at ARM time
  //     and returns immediately at FIRE time if either no longer matches the
  //     active source (FIX 2a) — a watchdog from a departed embed can never
  //     mark or switch the CURRENT source, and its alert is suppressed by the
  //     active-source guard in reportPlayerFailure (FIX 4).
  //
  // C) 2026-12-26 — PROGRESS-AWARE SILENCE WINDOW (replaces the fixed 15s
  // "provider crash suspected"). Silence at 15s is SLOW, not dead — the old
  // fixed clock produced false "crash" verdicts (a cold VidVault boot can
  // easily take longer). The watchdog now has TWO stages, both stale-guarded:
  //   * EMBED_SILENCE_SLOW_MS (15s) with zero provider events → a log-only
  //     "slow — no provider events yet" note. NEVER RED, never a switch.
  //   * EMBED_SILENCE_ESCALATE_MS (45s) STILL with zero events (and the
  //     iframe DID load, presentation already failed open at ~3s, playback
  //     never started) → the long, evidence-based escalation: the documented
  //     always-on contract is genuinely violated ('no-events' taxonomy, E).
  const EMBED_SILENCE_SLOW_MS = 15_000;
  const EMBED_SILENCE_ESCALATE_MS = 45_000;
  let embedSilenceTimer: ReturnType<typeof setTimeout> | undefined;
  let embedSilenceSlowTimer: ReturnType<typeof setTimeout> | undefined;

  function armEmbedSilenceWatchdog() {
    if (source?.type !== 'embed' || !source.url) return;
    // FIX 1c — provider gate: without a documented postMessage contract,
    // silence is NOT evidence and NO watchdog is armed.
    if (!providerExpectsPostMessage(source.url)) return;
    if (embedSilenceTimer) clearTimeout(embedSilenceTimer);
    if (embedSilenceSlowTimer) clearTimeout(embedSilenceSlowTimer);
    // FIX 2a — capture the exact (sourceId, url) this watchdog was armed for.
    const armedSourceId = source.sourceId;
    const armedUrl = source.url;
    // C) Stage 1 — 15s of silence is a SLOW marker (log only; never an error).
    embedSilenceSlowTimer = setTimeout(() => {
      embedSilenceSlowTimer = undefined;
      if (source?.type !== 'embed') return;
      if (source.sourceId !== armedSourceId || source.url !== armedUrl) return;
      if (embedEverPlayed || embedPlaying) return;
      console.info(`[PlayerShell] embed silence (slow, not an error) — "${armedSourceId}" loaded ${((Date.now() - (embedLoadedAt || embedLoadStartedAt)) / 1000).toFixed(1)}s ago, no provider events yet — continuing to wait`);
    }, EMBED_SILENCE_SLOW_MS);
    // C) Stage 2 — the long evidence-based escalation: loaded + zero events
    // after the full window = the documented contract is violated.
    embedSilenceTimer = setTimeout(() => {
      embedSilenceTimer = undefined;
      // FIX 2a — stale guard: only the (sourceId, url) this watchdog was
      // armed for may act. A user pick, a fallback, an episode switch or a
      // route change makes this timer a no-op.
      if (source?.type !== 'embed') return;
      if (source.sourceId !== armedSourceId || source.url !== armedUrl) return;
      if (embedEverPlayed || embedPlaying) return;
      const loadMs = embedLoadedAt ? Math.max(0, embedLoadedAt - embedLoadStartedAt) : 0;
      const silenceMs = embedLoadedAt ? Math.max(0, Date.now() - embedLoadedAt) : EMBED_SILENCE_ESCALATE_MS;
      const failedLabel = sourceOptions.find((option) => option.id === armedSourceId)?.name ?? armedSourceId;
      console.warn(`[PlayerShell] embed contract watchdog — "${failedLabel}" (${armedSourceId}) loaded in ${(loadMs / 1000).toFixed(1)}s but sent none of its documented postMessage events within ${(silenceMs / 1000).toFixed(0)}s; treating as a contract violation (no-events)`);
      markServerRed(armedUrl);
      // Evidence type: the provider violated its DOCUMENTED event contract →
      // 'no-events' taxonomy (E) with the measured numbers, reported under
      // 'provider-error' with the active-source guard.
      reportPlayerFailure('embed-load', `no-events: Embed "${failedLabel}" loaded in ${(loadMs / 1000).toFixed(1)}s but sent none of its documented postMessage events within ${(silenceMs / 1000).toFixed(0)}s — the provider's always-on event contract is violated and no playback started`, armedSourceId, { kind: 'no-events', elapsedMs: silenceMs });
      // Offer the switch: run the SAME embed-fallback chain the dead-direct
      // path uses (it shows the "X unavailable — switched to Y" notice).
      if (tryEmbedFallback('provider-error')) return;
      // No alternate embed exists — keep the surface but tell the user.
      showServerFallbackNotice(failedLabel, 'another source');
    }, EMBED_SILENCE_ESCALATE_MS);
  }

  function disarmEmbedSilenceWatchdog() {
    if (embedSilenceTimer) { clearTimeout(embedSilenceTimer); embedSilenceTimer = undefined; }
    if (embedSilenceSlowTimer) { clearTimeout(embedSilenceSlowTimer); embedSilenceSlowTimer = undefined; }
  }

  function handleEmbedLoad() {
    castHint = ''; sourceError = ''; fatalError = ''; errorMessage = fatalError;
    // MAVP-4 Issue 1: `load` no longer flips the shell to 'playing' — the
    // presentation gate decides when the loading card unmounts (see
    // revealEmbedSurface). The rest of the load bookkeeping is unchanged.
    // B/E) REAL timing recorded FIRST: the current surface's iframe fired
    // `load` — the slow-hint + giveup timers are now dead evidence-wise.
    embedLoadedAt = Date.now();
    const embedLoadTookMs = embedLoadStartedAt ? Math.max(0, embedLoadedAt - embedLoadStartedAt) : 0;
    // Phase 8: the iframe loaded successfully — clear the load timeout so
    // it cannot fire and override the state.
    clearEmbedLoadTimeout();
    // 2026-12-21 (embed auto-fallback fix): REAL evidence recorded — the
    // active embed's iframe DID fire `load`. From here on no timer may treat
    // this embed as "never loaded" (FIX 3a: the safety net consults this).
    embedIframeLoaded = true;
    // B) SLOW-LOAD is information, never a failure: when `load` took longer
    // than the 8s slow window, record it (structured console timing — feeds
    // the taxonomy when a LATER real failure asks how the surface behaved) —
    // no RED, no error card, no fallback. The stream ran; it was just slow.
    if (embedLoadStartedAt && embedLoadTookMs > EMBED_LOAD_SLOW_MS) {
      console.info(`[PlayerShell] embed slow-load — iframe loaded after ${(embedLoadTookMs / 1000).toFixed(1)}s (> ${EMBED_LOAD_SLOW_MS / 1000}s slow window); this is a slow source, NOT an error — playback continues`);
    }
    // Bounded fail-open: if no provider signal and no user tap revealed the
    // embed within the policy window, reveal it anyway (silent black-box
    // embeds must never be hidden behind the loading card indefinitely).
    if (!embedSurfacePresenting) startEmbedPresentFailOpen();
    // Item 6 — EMBED SILENCE WATCHDOG: the iframe loaded, but a CRASHED
    // provider SPA (VidVault: "Application error: a client-side exception
    // has occurred") renders its own error page and sends NO postMessage
    // ever. The watchdog is progress-aware (C): 15s silence is a slow note;
    // only the 45s zero-event escalation treats the documented contract as
    // violated — mark RED, report telemetry, fall back to the next embed.
    armEmbedSilenceWatchdog();
    // Phase 3 fix: forward the iframe element ref to the watch route so
    // provider adapters can post commands to
    // iframe.contentWindow.postMessage(payload, origin) — the documented
    // provider API target. Without this ref, commands cannot reach the
    // provider's player.
    if (iframeElement) onIframeReady(iframeElement);
    // Phase 6 audit fix: do NOT acquire the wake lock here. iframe load only
    // means the provider's player UI is displayed — it does NOT mean the
    // user has pressed Play or that actual playback has started. Wake Lock
    // is acquired only when a reliable 'play' event arrives from the provider
    // via the onEmbedPlaybackEvent callback (wired by the watch route to
    // manager.onEvent). For black-box embed providers that never post
    // play/pause events, the wake lock is never acquired — which is the
    // correct conservative behavior.
    // Media Session playbackState is synced here only to reflect the
    // shell-level 'embed-loading → playing' state transition; this does not
    // claim the provider is actually playing audio/video.
    syncMediaSessionPlaybackState('playing');
  }

  // Phase 6 audit fix: handle normalized embed playback events forwarded by
  // the watch route from the PlaybackManager. Only these events (not iframe
  // load) indicate actual provider playback state. Used to acquire/release
  // the wake lock conservatively — if the provider never posts these events,
  // no wake lock is acquired. Also maintains the `embedPlaying` state which
  // the visibility handler uses to decide whether to re-acquire the wake lock
  // when the document becomes visible again.
  // Phase 6 audit fix: handle normalized embed playback events forwarded by
  // the watch route from the PlaybackManager. 'play'/'pause'/'ended' drive
  // the wake lock + completion mirroring as before. MAVP-4 Issue 1: the
  // forward now also carries 'timeupdate'/'ready' (emitted by the
  // timeupdate-only adapters — Viduki, VidApiQzz),
  // which are presentation signals for the embed presentation gate.
  function handleEmbedPlaybackEvent(event: { type: 'play' | 'pause' | 'ended' | 'timeupdate' | 'ready' | 'error'; sourceId?: string; code?: string }) {
    if (source?.type !== 'embed') return;
    // Phase 6 audit fix 2: reject stale events from an old source. The watch
    // route stamps the sourceId at emit time. If a source switch happened
    // between emit and this reactive handler firing, the event's sourceId
    // will not match the current embedPlaybackSourceId. This is a safety net
    // — the PlaybackManager already has session guards — but it prevents a
    // stale postMessage from activating the wake lock for the wrong source.
    if (event.sourceId && embedPlaybackSourceId && event.sourceId !== embedPlaybackSourceId) return;
    // Item 6: ANY provider signal proves the embed is alive — disarm the
    // silence watchdog (play / timeupdate / ready; pause/ended imply earlier
    // signals already disarmed it, but disarm again for safety).
    if (event.type === 'play' || event.type === 'timeupdate' || event.type === 'ready' || event.type === 'pause' || event.type === 'ended') {
      disarmEmbedSilenceWatchdog();
    }
    // MAVP-4 Issue 1: any provider playback signal proves the embed surface
    // is presenting — reveal it (no-op once presenting). Runs for 'play' AND
    // for the timeupdate/ready-only adapters.
    if (event.type === 'play' || event.type === 'timeupdate' || event.type === 'ready') revealEmbedSurface();
    // Watch/player fixes (topic 3.2) — every non-stale normalized provider
    // event counts as an adapter life signal (the VidVault silent-embed
    // diagnostic fires only when this count stays at zero).
    vidvaultAdapterEventCount += 1;
    if (event.type === 'play') {
      embedPlaying = true;
      embedEverPlayed = true;
      // E) taxonomy: stamp the FIRST provider play — later failure reports
      // can then say whether the stream eventually ran (and it feeds the
      // provider-error "playback had run Xs" measurement).
      if (!embedFirstPlayAt) embedFirstPlayAt = Date.now();
      acquireWakeLock();
    } else if (event.type === 'pause' || event.type === 'ended') {
      embedPlaying = false;
      releaseWakeLock();
      // Embed completion truthfulness (VidRift integration): mirror the
      // provider's ended signal into the shell state so (a) the completion
      // card reflects the finished playback and (b) the close/visibility
      // progress emission carries completed=true — a page close after the
      // provider ended must not regress the completed progress record.
      if (event.type === 'ended' && state !== 'completed') state = 'completed';
    } else if (event.type === 'error') {
      // 2026-12-21 (embed auto-fallback fix) — FIX 3a evidence type 3: the
      // ACTIVE provider sent an EXPLICIT error event (normalized manager
      // 'error' / 'provider-error'; the watch route forwards it via the
      // embedPlaybackEvent prop). This is REAL crash evidence — the ONLY
      // provider-reported failure signal besides the iframe never firing
      // load. Stale events were already rejected above (sourceId match).
      const failedLabel = sourceOptions.find((option) => option.id === source.sourceId)?.name ?? source.sourceId;
      // E) 'provider-error' taxonomy — the provider's OWN error, with the
      // measured context: how long playback had run before it (or that
      // playback never started + the real load time when it did load).
      const playedMs = embedFirstPlayAt ? Math.max(0, Date.now() - embedFirstPlayAt) : 0;
      const loadedMs = embedLoadedAt && embedLoadStartedAt ? Math.max(0, embedLoadedAt - embedLoadStartedAt) : 0;
      const ranInfo = embedFirstPlayAt
        ? `playback had run ${(playedMs / 1000).toFixed(1)}s before the error`
        : `no provider playback had started${loadedMs ? ` (iframe loaded in ${(loadedMs / 1000).toFixed(1)}s)` : ''}`;
      console.warn(`[PlayerShell] embed provider error — "${failedLabel}" reported an explicit playback error (${ranInfo}); marking RED`);
      disarmEmbedSilenceWatchdog();
      markServerRed(source.url ?? '');
      reportPlayerFailure('media-error', `provider-error: Provider "${failedLabel}" reported an explicit playback error — ${ranInfo}`, source.sourceId, { kind: 'provider-error', elapsedMs: playedMs || loadedMs });
      // Viduki special case: the watch route owns the V1→V2 failover for
      // 'viduki:all-servers-failed' (its raw window-message listener) — the
      // shell must NOT race it with a second switch. Marking RED + telemetry
      // above is the correct shell-side action there.
      const isVidukiFailover = event.code === 'viduki:all-servers-failed';
      if (isVidukiFailover) return;
      if (tryEmbedFallback('provider-error')) return;
      // No alternate source — show the error card (real evidence, unlike the
      // contract watchdog which keeps the surface when nothing better exists).
      playing = false;
      state = 'error';
      fatalError = 'The provider reported a playback error. Try another source.'; errorMessage = fatalError;
      revealControls();
      releaseWakeLock();
      syncMediaSessionPlaybackState('paused');
    }
  }

  // REMOVED (player controls redesign — supersedes the Phase 2-I (PLR-05)
  // sandbox-remount fix): the user-facing Sandbox menu item and its client-side
  // override state are gone. The iframe sandbox attribute is applied from the
  // SERVER-resolved effective policy (`resolveSandboxRuntime` →
  // option.sandboxPolicy → source.sandboxRuntime → PlayerViewport
  // `iframeSandboxAttribute`) — no runtime mutation path exists anymore. The
  // Admin provider form remains the single place where sandbox policy changes.

  function seek(time: number) {
    // Player V2 final remediation (Issue 3): a deliberate user seek closes
    // the pending auto-resume window for the current media (their choice of
    // position always wins over the late-arriving saved position).
    userSeekedBeforeResume = true;
    // Phase 4: while casting, the timeline and ±10 s controls seek the
    // RECEIVER (RemotePlayer.currentTime + RemotePlayerController.seek).
    if (castConnected && castController) {
      castController.remoteSeek(Number.isFinite(time) ? clampSeek(time, duration) : 0);
      currentTime = clampSeek(time, duration);
      emitProgress('progress');
      return;
    }
    if (!videoElement || !Number.isFinite(time)) return;
    currentTime = clampSeek(time, duration);
    videoElement.currentTime = currentTime;
    emitProgress('progress');
  }

  function seekBy(delta: number) { seek(currentTime + delta); }
  function toggleMute() { muted = !muted; if (videoElement) videoElement.muted = muted; }
  function setVolume(value: number) { volume = Math.min(1, Math.max(0, value)); muted = volume === 0; if (videoElement) { videoElement.volume = volume; videoElement.muted = muted; } }
  function setPlaybackRate(value: number) {
    playbackRate = value;
    if (videoElement) videoElement.playbackRate = value;
    // Phase 6: position state includes playbackRate — re-sync on change.
    syncMediaSessionPositionState();
  }

  /**
   * Player V2 corrections: display mode (Fit/Fill/Stretch). CSS-only — the
   * class swap changes the video's object-fit; the stream, the engine and
   * the playhead are untouched (no restart, no reset).
   */
  function setDisplayMode(mode: 'fit' | 'fill' | 'stretch') {
    displayMode = mode;
  }

  /**
   * FIX 3c: after a source/server/quality switch, schedule a reconciliation
   * that reads the ACTUAL videoElement.paused + ended state after ~1s and
   * forces the UI to match reality. This makes the UI follow the media, not
   * the other way round — if the stream is playing but no `playing` event
   * fired (e.g. it started before listeners were attached), the UI still
   * shows the pause icon (correctly).
   */
  let reconciliationTimer: ReturnType<typeof setTimeout> | null = null;
  function scheduleStateReconciliation(): void {
    if (reconciliationTimer) clearTimeout(reconciliationTimer);
    reconciliationTimer = setTimeout(() => {
      reconciliationTimer = null;
      if (!videoElement || state === 'completed' || state === 'error') return;
      const actuallyPaused = videoElement.paused;
      const actuallyEnded = videoElement.ended;
      if (!actuallyPaused && !actuallyEnded) {
        // The media is genuinely playing — force the UI to match.
        if (state !== 'playing') {
          state = 'playing';
          playing = true;
        }
      } else if (actuallyPaused && state === 'playing') {
        // The media is paused but the UI says playing — fix it.
        state = 'paused';
        playing = false;
      }
    }, 1000);
  }

  function setSubtitle(url: string) {
    // Focused fixes (Issues 1+2): the selection is URL state ONLY. The
    // viewport owns the TextTrack modes ('hidden' → the custom overlay
    // paints; 'showing' while the OS surface owns painting). The old
    // shell-side mode loop is GONE — it would fight the viewport's sync.
    selectedSubtitle = url;
  }

  /**
   * Focused fixes (Issues 1+2): the single writer of subtitle preferences
   * from the settings sheet. Sanitizes (bounded ranges, allowlisted
   * colours/styles) and persists to the versioned local store — the custom
   * overlay reflects the change on its very next animation frame.
   */
  function setSubtitlePreferences(next: SubtitlePreferences) {
    subtitlePrefs = sanitizeSubtitlePreferences(next);
    if (browser) saveSubtitlePreferences(subtitlePrefs);
  }

  function setQuality(url: string) {
    if (url === selectedQuality) return;
    // Phase 9: capture (re-stamp) the position for the next stream — the
    // token invalidates any earlier pending capture.
    capturePendingSeek(pendingSeekState, currentTime, Date.now());
    // Part B — capture the playing state before the switch.
    wasPlayingBeforeSwitch = playing;
    selectedQuality = url;
    state = 'preparing';
    playing = false;
    playbackEstablished = false;
    // FIX 3c: schedule a reconciliation — after ~1s, read the ACTUAL
    // videoElement.paused/ended and force the UI to match reality.
    scheduleStateReconciliation();
    // BUG 1 FIX: re-arm the timer for the new quality.
    armServerStartTimer();
  }

  /**
   * Round 32 (VidCore Multi Stream): switch to another exposed SERVER.
   * Same contract as the quality switch — capture the position, swap the
   * effective URL (mediaUrl derives from selectedServer), re-prepare. NO
   * re-resolve: the servers list came with the current resolution.
   * The manual pick also resets the auto-fallback ledger (the user made an
   * explicit choice; the next fatal error walks the remaining servers).
   */
  function setServer(url: string) {
    if (!url || url === selectedServer) return;
    if (source?.type !== 'direct') return;
    if (!source.metadata?.servers?.some((server) => server.url === url)) return;
    capturePendingSeek(pendingSeekState, currentTime, Date.now());
    // Part B — capture the playing state before the switch so the new stream
    // can resume if the user was watching.
    wasPlayingBeforeSwitch = playing;
    selectedServer = url;
    serverFallbackTried = [];
    // FIX 3a: keep state as 'preparing' (the valid PlayerPlaybackState for a
    // source switch). The reconciliation step (scheduleStateReconciliation)
    // will read the ACTUAL videoElement state after ~1s and force the UI
    // to match reality, so the stale paused state never persists.
    state = 'preparing';
    playing = false;
    playbackEstablished = false;
    scheduleStateReconciliation();
    // BUG 1 FIX: re-arm the timer for the new server.
    armServerStartTimer();
    // Stall recovery: a manual server pick resets the attempt context (fresh
    // URL) and disarms any pending stall timer.
    stallRecoveryAttempts = 0; stallReconnecting = false; disarmStallRecovery();
  }

  // ----- Phase 6: engine internal-quality selection -----

  /**
   * Viewport `enginequality` event sink: the ONLY writer of `engineQuality`.
   * An empty options list with no selectable audio tracks means the engine is
   * gone (source switch to MP4/native, teardown) — the quality UI falls back
   * to the stream list. Audio tracks alone keep the state alive (GOAL 18).
   */
  function handleEngineQuality(event: CustomEvent<{ options: PlayerInternalQualityOption[]; selected: string | null; audioTracks: AudioTrackHandle[]; selectedAudioTrack: number | null }>) {
    // 2026-12-25 — REAL PROGRESS: an engine event fired (manifest parsed,
    // level switch, audio tracks discovered) — the stream is alive. Reset the
    // no-progress watchdog.
    resetNoProgressWatchdog();
    engineQuality = event.detail.options.length || event.detail.audioTracks.length > 1 ? event.detail : null;
  }

  // FIX 7 (2026-12-26) — REAL PROGRESS AT THE CDN LEVEL: the engine
  // successfully fetched a playlist (LEVEL_LOADED) or a media segment
  // (FRAG_LOADED / FRAG_BUFFERED). Bytes ARE flowing from the CDN — the
  // no-progress watchdog resets exactly like it does for element-level
  // progress, so a slow-starting CDN that is actually delivering data can
  // never be called "stalled". Only 25s of ZERO signals anywhere (element,
  // engine AND CDN) is a genuine stall.
  function handleNetworkActivity() {
    resetNoProgressWatchdog();
  }

  /** Phase 10 (GOAL 18): audio track selection through the viewport controller. */
  function setAudioTrack(index: number) {
    viewport?.selectEngineAudioTrack(index);
  }

  /**
   * Internal quality selection (AUTO or one manifest level). Delegates to
   * the viewport's generic controller — the engine is NOT recreated, the
   * switch is seamless, and playback position is untouched.
   */
  function setInternalQuality(id: string) {
    viewport?.selectEngineQuality(id);
  }

  type OrientationController = ScreenOrientation & { lock?: (value: 'landscape' | 'portrait' | 'any' | 'natural' | 'landscape-primary' | 'landscape-secondary' | 'portrait-primary' | 'portrait-secondary') => Promise<void>; unlock?: () => void };

  function orientationController() {
    return screen.orientation as OrientationController;
  }

  /**
   * MAVP-3 Issue 1: `enterLandscapePresentation()` was REMOVED together with
   * the automatic landscape-first presentation. No code path requests
   * fullscreen or an orientation lock without an explicit user action:
   *   * toggleLandscape()     — the manual Landscape control (all sources);
   *   * toggleFullscreen()    — the F-key fullscreen (all sources);
   *   * exitMaveroFullscreen — keyboard/manual exit (unlock only).
   * Playback startup never rotates or locks the device.
   */
  async function toggleLandscape() {
    if (landscapeToggleInFlight) return;
    const entering = !landscapeMode;
    revealControls();
    landscapeToggleInFlight = true;
    try {
      const orientation = orientationController();
      if (entering) {
        // MAVP-5 (Issue 5): record the user's landscape presentation intent.
        landscapePresentationIntent = true;
        // Fullscreen belongs to MAVERO's shell. The provider iframe is never invoked or manipulated.
        await playerRoot?.requestFullscreen?.();
        try { await orientation?.lock?.('landscape'); } catch { /* device/browser declined; fullscreen layout remains active */ }
        landscapeMode = true;
        // FAB auto-hide: portrait↔landscape must NOT break the inactivity
        // timer. Restart the 5s countdown cleanly via revealControls() so
        // the FABs remain visible now and auto-hide after 5s of inactivity.
        revealControls();
      } else {
        // MAVP-5 (Issue 5): an explicit user exit clears the presentation
        // intent — a later fullscreen loss must behave exactly as before.
        landscapePresentationIntent = false;
        try { orientation?.unlock?.(); } catch { /* unsupported */ }
        landscapeMode = false;
        if (document.fullscreenElement === playerRoot) await document.exitFullscreen?.();
        revealControls();
      }
    } catch {
      landscapeMode = false;
      landscapePresentationIntent = false;
      castHint = 'Landscape mode is not available in this browser.';
      showCastHint();
    } finally {
      landscapeToggleInFlight = false;
    }
  }

  async function toggleFullscreen() {
    try {
      if (!document.fullscreenElement) {
        await playerRoot?.requestFullscreen?.();
        try { await orientationController()?.lock?.('landscape'); } catch { /* device/browser declined */ }
      } else if (document.fullscreenElement === playerRoot) {
        await document.exitFullscreen?.();
        try { orientationController()?.unlock?.(); } catch { /* unsupported */ }
      }
    } catch {
      castHint = 'Fullscreen is not available in this browser.';
      showCastHint();
    }
  }

  /**
   * Player redesign keyboard contract: exit the MAVERO-owned fullscreen
   * (entered by either toggleFullscreen or toggleLandscape). Used by the
   * Escape branch AFTER sheets; state sync + orientation release mirror the
   * browser-initiated-exit path in the fullscreenchange handler.
   */
  async function exitMaveroFullscreen() {
    // MAVP-5 (Issue 5): an explicit keyboard exit clears the presentation intent.
    landscapePresentationIntent = false;
    try { orientationController()?.unlock?.(); } catch { /* unsupported */ }
    landscapeMode = false;
    if (document.fullscreenElement === playerRoot) exitFullscreenQuietly();
    revealControls();
  }

  async function togglePictureInPicture() {
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture?.();
      else await viewport.requestPictureInPicture();
    } catch {
      castHint = 'Picture-in-Picture is not available for this source.';
      showCastHint();
    }
  }

  function chooseSource(sourceId: string, variant?: string) {
    // Phase 8: closeSourceSheet restores focus to the trigger.
    closeSourceSheet();
    // Phase 7F (MegaPlay): only fire onSourceChange when the source
    // OR the variant actually changed. Clicking the active variant
    // button should be a no-op (no re-resolution).
    const sourceChanged = sourceId !== source?.sourceId;
    const variantChanged = variant !== undefined && variant !== source?.metadata?.selectedVariant;
    if (sourceChanged || variantChanged) {
      // Item 4 fix: the user's pick is authoritative — cancel every pending
      // DirectStream automation (retry timer, budgets, safety net, stall
      // recovery, fallback bookkeeping) BEFORE switching. The embed-fallback
      // chain must never run for a user-initiated embed switch.
      cancelPendingSourceAutomation();
      state = 'switching-source';
      castHint = ''; sourceError = ''; fatalError = ''; errorMessage = fatalError;
      // Round 45 — the next source's prepare session starts unestablished.
      playbackEstablished = false;
      // Stall recovery: a manual source switch resets the attempt context.
      disarmStallRecovery();
      onSourceChange(sourceId, variant);
    }
  }

  function chooseAdjacentSource(delta: -1 | 1) {
    const nextId = adjacentSource(sourceOptions, source?.sourceId, delta);
    if (nextId) chooseSource(nextId);
  }

  function chooseEpisode(target: PlayerEpisodeTarget) {
    // Phase 8: closeEpisodeSheet restores focus to the trigger.
    closeEpisodeSheet();
    // Item 4 fix: an episode change re-resolves through the parent — cancel
    // the same pending DirectStream automation a source switch cancels.
    cancelPendingSourceAutomation();
    onEpisodeChange(target);
  }

  function emitProgress(reason: PlayerProgressEvent['reason']) {
    // BUG #8 fix: completion is ONLY from the explicit 'ended' state.
    // The previous 0.9 (90%) threshold marked titles completed too early.
    onProgress({ currentTime, duration, completed: state === 'completed', reason });
  }

  function revealControls() {
    // Player UI V2 (Part 1, Phase 2C): while touch-locked, activity cannot
    // reveal the controls — the persistent unlock FAB (and the Back FAB) stay
    // the only reachable surfaces. Unlocking calls revealControls() itself.
    if (touchLocked) return;
    controlsVisible = true;
    if (hideTimer) clearTimeout(hideTimer);
    // Player redesign: FIVE-second auto-hide, applies in all modes (portrait +
    // landscape). Source/episode sheets being open prevents auto-hide (checked
    // again in the timer callback), as does keyboard focus resting on a
    // Mavero-owned control (focused controls are never hidden — a11y guard).
    //
    // Phase 2-I (PLR-04): embed playback must ALSO participate in auto-hide.
    // The previous condition checked only `playing` (set for direct sources),
    // so an embed source that was actively playing never auto-hid the
    // controls. We now OR with `embedPlaying` so the same 5s countdown
    // applies to embed playback too. The provider iframe content itself is
    // NOT hidden — only the Mavero control overlay (which is irrelevant
    // while the embed is playing).
    //
    // MAVP-2 Phase 3 ROOT-CAUSE FIX: `(playing || embedPlaying)` alone was
    // never true for a typical embed session — `playing` is the DIRECT-video
    // flag and `embedPlaying` is only set when a provider posts normalized
    // play/pause postMessage events, which most black-box providers never do.
    // Combined with the missing revealControls() call at embed load (fixed in
    // handleEmbedLoad), NO timer was ever armed → the floating controls never
    // auto-hid on real devices. The shell-visible embed session state
    // (`source.type === 'embed' && state === 'playing'`) now participates:
    //   * black-box embeds (embedEverPlayed=false): armed from iframe load —
    //     honest, since the provider controls playback inside the iframe and
    //     Mavero cannot observe pause events;
    //   * event-posting embeds (embedEverPlayed=true): armed on the provider's
    //     OWN play state — a provider-reported pause keeps the controls up.
    // Media progress events (timeupdate etc.) never call revealControls —
    // background playback cannot reset the deadline (spec requirement).
    //
    // Cross-origin honesty (documented limitation): pointer/touch activity
    // INSIDE a provider iframe is unobservable from the parent page, so while
    // an embed is playing the countdown reflects page-level activity only.
    const embedSessionArms = source?.type === 'embed'
      && state === 'playing'
      && (!embedEverPlayed || embedPlaying);
    // MAVP-3 Issue 4: a calibration session holds the controls visible — the
    // hide timer is simply never armed while `calibrationMode` is set, so
    // admin calibration/inspection cannot be interrupted by the 5s auto-hide.
    // Normal playback (no calibration session) arms exactly as before.
    if ((playing || embedPlaying || embedSessionArms) && !sourceMenuOpen && !episodeMenuOpen && !controlsSheetsOpen && !calibrationMode) {
      hideTimer = setTimeout(() => {
        if (!sourceMenuOpen && !episodeMenuOpen && !controlsSheetsOpen && !focusWithinMaveroControls()) {
          controlsVisible = false;
          // MAVP-3 Issue 2 (the reported "controls permanently hidden" bug):
          // the ONLY parent-observable signal for activity inside a
          // cross-origin embed is the focus TRANSITION into the iframe
          // (window `blur` + `focusin` with the iframe as activeElement).
          // Once the iframe HOLDS focus — the normal state after the user
          // presses Play inside the provider, which happens while the
          // controls are still visible — later taps inside the embed emit NO
          // parent-observable events, so the one-shot signal could never fire
          // again and touch/mouse users had no way to reveal hidden controls
          // (the full-viewport iframe swallows every tap; keyboard input goes
          // to the iframe too). Releasing focus back to the parent at hide
          // time makes the signal RECURRING: the user's NEXT tap inside the
          // embed re-enters focus → handleWindowBlur/handleFocusIn →
          // revealControls. blur() acts on the parent-owned iframe ELEMENT —
          // the provider's DOM is never touched; playback is unaffected
          // (focus is not required for video playback). The bounded trade-off
          // (an in-iframe text field loses focus at hide time) is strictly
          // better than permanently inaccessible controls.
          releaseEmbedFocusForRecovery();
        }
      }, 3_000);
    }
  }

  /**
   * MAVP-3 Issue 2: make the iframe-focus reveal signal recurring. See the
   * hide-timer comment above for the full root-cause analysis. No-op unless
   * the provider iframe currently holds document focus.
   */
  function releaseEmbedFocusForRecovery() {
    if (!iframeElement || document.activeElement !== iframeElement) return;
    try { iframeElement.blur(); } catch { /* focus already gone */ }
  }

  /**
   * Player redesign a11y guard: true while KEYBOARD focus rests inside a
   * Mavero-owned control surface (FABs, source chip, direct controls,
   * sheets). Focused controls must never auto-hide — keyboard/TV users
   * would lose the element they are interacting with.
   *
   * 2026-11 auto-hide stickiness fix: the guard is now KEYBOARD-ONLY via
   * `:focus-visible`. Previously a TOUCH tap on a FAB/chip also satisfied
   * the guard — touch devices leave the tapped button as
   * `document.activeElement` indefinitely (Android Chrome focuses buttons
   * on tap; the sheet-close focus-restore makes it persistent) — so the
   * hide-timer callback bailed FOREVER and the FABs + side chips "stuck"
   * visible until the user happened to tap something that moved focus away
   * (the reported "never auto-hides; only hides after multiple taps").
   * `:focus-visible` is true for keyboard/TV navigation only, so the
   * a11y guarantee is preserved exactly; pointer/touch focus no longer
   * pins the controls.
   */
  function focusWithinMaveroControls(): boolean {
    if (!playerRoot) return false;
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || !playerRoot.contains(active)) return false;
    // Keyboard-focus check with an old-engine fallback: engines without
    // :focus-visible support (legacy TV/embedded webviews) throw on the
    // selector — fall back to TRUE (the previous never-hide guarantee)
    // rather than silently breaking keyboard a11y there.
    let keyboardFocus = true;
    try { keyboardFocus = active.matches(':focus-visible'); } catch { keyboardFocus = true; }
    if (!keyboardFocus) return false;
    return Boolean(active.closest('.back-fab, .control-fab-group, .source-chip, .episode-chip, .direct-controls-overlay, .source-sheet, .episode-sheet, .player-option-sheet, .glass-sheet, .unlock-pill, .skip-intro-button, .upnext-card'));
  }

  // Player UI V2 (Part 1, Phase 1A): the former in-row source-sheet opener
  // helper was removed together with the redundant control-row source button —
  // the persistent right-edge source chip is the single opener (it passes
  // itself as the focus-restore trigger) and source switching is unchanged.

  // MAVP-5 (Issue 4): the old openEpisodeSheetFromControl helper was removed
  // together with the bottom-right Episodes pill — the dedicated left-edge
  // episode chip opens the sheet directly with itself as the focus-restore
  // trigger (openEpisodeSheet(event.currentTarget)).

  function retry() {
    castHint = ''; sourceError = ''; fatalError = ''; errorMessage = fatalError;
    hlsAutoRetryCount = 0; // reset auto-retry budget for the manual retry
    // Phase 8: clear any pending embed load timeout before retrying.
    clearEmbedLoadTimeout();
    // Round 33 — a manual retry is a FRESH FETCH: the failed attempt's whole
    // state clears (embed gates + the server-fallback ledger + the manual
    // server selection — a deliberate retry starts over from the resolver's
    // primary server), then the parent's fresh resolve runs. `onRetry` (the
    // watch route re-running prepareSource) is the ONLY path that can
    // recover a resolution failure (source = null: nothing to reload) — the
    // old internal-only paths left the parent's resolutionError set and the
    // error card never cleared. Optional prop: other consumers keep the
    // legacy self-contained behavior below.
    clearEmbedPresentFailOpen();
    embedSurfacePresenting = false;
    serverFallbackTried = [];
    selectedServer = '';
    if (onRetry) {
      state = 'switching-source';
      onRetry();
      return;
    }
    // Legacy self-contained fallback (no parent retry hook): re-resolve the
    // current source through the source-change contract, or reload the
    // element when not even that is possible.
    if (source?.sourceId) {
      state = 'switching-source';
      onSourceChange(source.sourceId);
      return;
    }
    if (videoElement) { videoElement.load(); capturePendingSeek(pendingSeekState, currentTime, Date.now()); }
    state = source?.type === 'embed' ? 'embed-loading' : 'preparing';
    // Phase 8: if retrying an embed, start the timeout again.
    if (state === 'embed-loading' && source?.sourceId) startEmbedLoadTimeout(source.sourceId);
  }

  // ----- Phase 8 → 2026-12-26: EMBED LOAD WINDOW (progress-aware) -----
  //
  // B) The old fixed EMBED_LOAD_TIMEOUT_MS (8s) RED transition is GONE. An
  // embed whose iframe has not fired `load` yet is SLOW — never an error.
  // Two timers now own the window:
  //   * EMBED_LOAD_SLOW_MS (8s) — flips the loading card to the
  //     "source slow — still loading" hint. No RED, no error, no switch.
  //   * EMBED_LOAD_GIVEUP_MS (28s) — the ONLY genuine never-loaded failure
  //     (owner-approved 25-30s). Fires the same fallback chain the old 8s
  //     timeout ran, but only when the iframe genuinely never responded.
  //
  // Stale-source protection: both timers capture (sourceId, url) at start
  // time. When they fire, they check that the identity still matches. If the
  // user switched sources while a timer was pending, the timer is a no-op —
  // the new source's window is managed by its own startEmbedLoadTimeout call.

  function startEmbedLoadTimeout(sourceId: string) {
    clearEmbedLoadTimeout();
    // Phase 8 bug fix: capture the sourceId in a local const so the timeout
    // callback validates against the identity that belonged to THIS PARTICULAR
    // timer invocation — NOT the mutable `embedLoadTimeoutSourceId` which
    // may have been overwritten by a newer source's startEmbedLoadTimeout call.
    // Without this capture, a stale queued callback from source A could read
    // the current mutable value ('B') after source B started, and incorrectly
    // transition source B to error.
    const timeoutSourceId = sourceId;
    // FIX 2a — also capture the embed URL: (sourceId, serverUrl) must BOTH
    // still match at fire time (a same-sourceId episode/URL remount restarts
    // this timer, so the url check makes the guard airtight).
    const timeoutSourceUrl = source?.url ?? '';
    embedLoadTimeoutSourceId = timeoutSourceId;
    // B/E) start the REAL measurement clock for this embed surface.
    embedLoadStartedAt = Date.now();
    embedLoadedAt = 0;
    embedSlowHintShown = false;
    // Stage 1 — the slow hint. Informational only: the loading card says the
    // source is slow instead of silently spinning; the embed keeps loading.
    embedSlowHintTimer = setTimeout(() => {
      embedSlowHintTimer = undefined;
      if (sourceIdentity !== timeoutSourceId) return;
      if (source?.sourceId !== timeoutSourceId || (source?.url ?? '') !== timeoutSourceUrl) return;
      if (state !== 'embed-loading') return;
      if (embedLoadedAt) return; // loaded in the meantime — hint obsolete
      embedSlowHintShown = true;
      console.warn(`[PlayerShell] embed still loading after ${EMBED_LOAD_SLOW_MS / 1000}s (slow source — showing the loading hint, NOT an error; waiting up to ${EMBED_LOAD_GIVEUP_MS / 1000}s)`);
    }, EMBED_LOAD_SLOW_MS);
    // Stage 2 — the giveup. The only real never-loaded verdict.
    const embedLoadGiveupCheck = () => {
      embedLoadTimer = undefined;
      // 2026-12-30 — BACKGROUND / OFFLINE GUARD (the false "never-loaded"
      // Telegram alerts). The 28s window was WALL-CLOCK: a backgrounded tab
      // (app switch, screen off) or an offline phone does not load the
      // iframe at all — Chrome freezes/throttles the page — yet the timer
      // still judged the provider. That is exactly the reported pair: two
      // alerts two minutes apart for the same title, each at 28.0s, while
      // the SAME two sources loaded fine on a fresh play. While the page is
      // hidden or offline the check RE-ARMS instead of judging, so the
      // window only ever counts visible, online time.
      if (typeof document !== 'undefined' && (document.hidden || (typeof navigator !== 'undefined' && navigator.onLine === false))) {
        embedLoadTimer = setTimeout(embedLoadGiveupCheck, 5_000);
        return;
      }
      // Stale-source guard: compare against the captured `timeoutSourceId`
      // (immutable per-timer), NOT the mutable `embedLoadTimeoutSourceId`.
      // If the user switched to a different source while this timeout was
      // pending, sourceIdentity will not match timeoutSourceId.
      if (sourceIdentity !== timeoutSourceId) return;
      // FIX 2a — stale (sourceId, url) guard: a timer armed for an earlier
      // embed (or an earlier episode URL of the same source) can never act on
      // the current one.
      if (source?.sourceId !== timeoutSourceId || (source?.url ?? '') !== timeoutSourceUrl) return;
      // Only transition to error if we're still in the embed-loading state.
      // If handleEmbedLoad already fired, state will be 'playing' and we
      // must NOT override it.
      if (state !== 'embed-loading') return;
      // Belt-and-braces: `load` landed but the presentation gate is still
      // holding — that surface is alive; never judge it from this timer.
      if (embedLoadedAt) return;
      // B/E) REAL evidence: the iframe never fired `load` after the full
      // ~28s window ('never-loaded' taxonomy — FIX 3a evidence type 2, with
      // the measured wait). Mark RED, report (active-source guarded), and
      // run the embed-fallback chain. Only when NO alternative exists does
      // the terminal error card render.
      const waitedMs = Math.max(0, Date.now() - embedLoadStartedAt);
      const failedLabel = sourceOptions.find((option) => option.id === timeoutSourceId)?.name ?? timeoutSourceId;
      markServerRed(source?.url ?? '');
      reportPlayerFailure('embed-load', `never-loaded: Embed "${failedLabel}" iframe never fired load after ${(waitedMs / 1000).toFixed(1)}s — the provider page did not respond`, timeoutSourceId, { kind: 'never-loaded', elapsedMs: waitedMs });
      if (tryEmbedFallback('embed-never-loaded')) return;
      state = 'error';
      fatalError = "This source didn't load. Try another."; errorMessage = fatalError;
      revealControls();
    };
    embedLoadTimer = setTimeout(embedLoadGiveupCheck, EMBED_LOAD_GIVEUP_MS);
  }

  function clearEmbedLoadTimeout() {
    if (embedLoadTimer) {
      clearTimeout(embedLoadTimer);
      embedLoadTimer = undefined;
    }
    if (embedSlowHintTimer) {
      clearTimeout(embedSlowHintTimer);
      embedSlowHintTimer = undefined;
    }
    embedLoadTimeoutSourceId = '';
  }

  // ----- 2026-12-25 — DIRECT-LOAD TIMEOUT FOLDED INTO THE WATCHDOG -----
  //
  // The old fixed 12s DIRECT_LOAD_TIMEOUT backstop is GONE. It raced the
  // same fixed-clock problem as the 6s budget: it errored a healthy-but-slow
  // load (progress arriving, media still buffering) at 12s flat. The
  // no-progress watchdog at the top of this file owns the whole contract now:
  // progress resets the window (25s), genuine silence fires the walk. A
  // DIRECT stream that never reaches loadedmetadata AND never errors (hung
  // origin, dead HLS publication) still lands in the SAME fallback walk —
  // just on real stall evidence instead of a fixed clock. The switching
  // state stays bounded: a failed switch surfaces through the viewport error
  // path (hls.js/the DASH engine always wire), and handleMediaError shows
  // the terminal card when no playback was established.
  // C) Error telemetry helper — fires trackPlaybackFailure with the current
  // title/source/server context. Used by the timeout + error + stall-recovery paths.
  // 2026-12-21 — the server field is a SHORT LABEL (adapter name or host),
  // NEVER a signed URL: the old `selectedServer || url.slice(0,60)` value put
  // the full /api/playback/stream/srv_… id into the Telegram alert and blew
  // the 4096-char limit (400). The endpoint sanitises too (host-only), but the
  // client sends the clean label so the alert reads "img1.hscow.com".
  function shortServerLabel(): string {
    if (selectedServer) {
      const entry = servers.find((server) => server.url === selectedServer);
      if (entry?.server) return entry.server;
    }
    const url = selectedServer || source?.url || '';
    try {
      return new URL(url).host;
    } catch {
      return source?.sourceId ?? 'unknown';
    }
  }
  // E) 2026-12-26 — REAL ERROR TAXONOMY. The failure report says WHICH of
  // these actually happened, with the measured numbers — never a guess:
  //   slow-load       (loaded, took Xs)      | never-loaded (no load after Xs)
  //   provider-error  (provider's own error) | no-events    (loaded, no events in Xs)
  // The kind travels as errorCode (the report-failure endpoint maps it to a
  // reason) and the message always carries the measured seconds + whether
  // the stream eventually ran.
  type EmbedFailureKind = 'slow-load' | 'never-loaded' | 'provider-error' | 'no-events' | 'vidvault-silent';
  function reportPlayerFailure(stage: 'resolve' | 'embed-load' | 'media-error' | 'timeout' | 'stall-recovery', message: string, failureSourceId?: string, evidence?: { kind?: EmbedFailureKind; elapsedMs?: number }) {
    // FIX 4 — ALERTS ONLY FOR THE ACTIVE SOURCE. A failure whose sourceId is
    // not the CURRENTLY ACTIVE source is a stale event (a timer armed for a
    // departed source, an event from an old session) and must be a NO-OP:
    // the owner was receiving crash alerts for Vibranium/Plutonium/Neon while
    // watching DirectStream. Callers that act on captured (sourceId, url)
    // pass that context here; the shell's current source is authoritative.
    if (failureSourceId && failureSourceId !== source?.sourceId) return;
    // E) The stream-outcome suffix: HOW the surface behaved — real load time
    // + whether playback eventually ran — so a slow-but-working source is
    // never mistaken for a dead one when reading the alert.
    let ranSuffix = '';
    if (source?.type === 'embed') {
      if (embedLoadedAt && embedLoadStartedAt) ranSuffix = ` (iframe loaded in ${((embedLoadedAt - embedLoadStartedAt) / 1000).toFixed(1)}s`;
      else if (!embedLoadedAt && embedLoadStartedAt) ranSuffix = ' (iframe never fired load';
      else ranSuffix = ' (';
      ranSuffix += embedFirstPlayAt
        ? '; playback ran afterwards)'
        : '; no provider playback event arrived)';
    }
    trackPlaybackFailure({
      stage,
      title: content.title,
      source: source?.sourceId ?? 'unknown',
      server: shortServerLabel(),
      errorCode: evidence?.kind ?? '',
      errorMessage: message + ranSuffix,
      elapsedMs: evidence?.elapsedMs ?? 0,
      // TASK B — attach the session's captured DevTools-level evidence
      // (console errors, failed player requests, engine fatals). The
      // collector dedupes + caps + strips tokens itself; an empty capture
      // sends no field at all.
      diagnostics: collectPlayerDiagnostics(),
    });
  }
  // BUG 1 FIX: the timer arming is now IMPERATIVE, not reactive. The
  // original reactive arming created a cyclical dependency when the state
  // was 'switching-source' (because tryServerFallbackWalk sets both state
  // and selectedServer, and mediaUrl depends on selectedServer). Instead,
  // the timer is armed/cleared from the imperative code paths:
  // handlePlay, handlePause, setServer, tryServerFallbackWalk, handleEmbedLoad,
  // and the source-switch reactive block.
  function armServerStartTimer() {
    if (source?.type === 'direct' && mediaUrl && (state === 'preparing' || state === 'switching-source')) {
      // 2026-12-25 — ONE progress-based watchdog per (sourceId, mediaUrl)
      // prepare session (replaces the 6s budget + 12s backstop + direct-branch
      // 10s safety net — all fixed clocks). Every real progress signal resets
      // it; 25s of genuine silence marks the server red and walks.
      startNoProgressWatchdog(`${source.sourceId}:${mediaUrl}`);
    } else if (source?.type === 'embed' && source.url && state === 'embed-loading') {
      // 2026-12-21 (embed auto-fallback fix): the start budget was a
      // DIRECT-source concept — a server that hasn't produced media frames is
      // evidence. For an EMBED, silence (the iframe may still be loading/
      // booting; most providers never postMessage) must never mark the embed
      // RED or switch it away (FIX 1a/3a). Embed sessions are bounded by:
      //   * the progress-aware LOAD WINDOW (8s slow hint, 28s never-loaded
      //     giveup — startEmbedLoadTimeout) — the ONLY never-loaded verdict;
      //   * the presentation fail-open (~3s after load) — reveals the surface;
      //   * the VidVault-only documented-contract watchdog (FIX 1c), now
      //     progress-aware too (15s slow note, 45s no-events escalation);
      //   * this 10s safety net — backstop ONLY (never acts on an embed).
      // Only the safety net is armed here, as a backstop.
      armSafetyNet();
    }
  }
  function disarmServerStartTimer() {
    clearNoProgressWatchdog();
    disarmSafetyNet();
  }
  // BUG 1e: 10s safety net — moved to imperative (called from armServerStartTimer)
  // to avoid reactive cyclical dependencies.
  let safetyNetTimer: ReturnType<typeof setTimeout> | undefined;
  const SAFETY_NET_MS = 10_000;
  function armSafetyNet() {
    if (safetyNetTimer) clearTimeout(safetyNetTimer);
    // FIX 2a — capture (sourceId, serverUrl) at ARM time. A safety net armed
    // for a departed source/server can never switch or alert the current one.
    const armedSourceId = source?.sourceId ?? '';
    const armedServer = selectedServer || source?.url || '';
    safetyNetTimer = setTimeout(() => {
      safetyNetTimer = undefined;
      // FIX 2a — stale guard: the (sourceId, serverUrl) this net was armed
      // for must BOTH still be active (server walk / user pick / episode
      // change / fallback all re-arm or disarm via armServerStartTimer).
      if ((source?.sourceId ?? '') !== armedSourceId) return;
      if ((selectedServer || source?.url || '') !== armedServer) return;
      if (state === 'playing' || state === 'paused' || state === 'error' || state === 'completed') return;
      if (state === 'switching-source') return; // a walk/fallback already owns the switch
      if (source?.type === 'embed') {
        // B) 2026-12-26 — the embed branch of the 10s safety net NO LONGER
        // ACTS. The old pairing (fixed 8s load timeout + this 10s net both
        // treating "no iframe load yet" as failure) marked healthy-but-slow
        // providers RED and switched away from a source that was about to
        // work. The progress-aware load window owns never-loaded evidence
        // now (28s giveup — startEmbedLoadTimeout). This net is a pure
        // backstop for embeds: it never marks RED and never switches.
        //
        // 2026-12-28 — and it no longer REPORTS either: the report sat above
        // this branch, so every embed that was still in a loading state at
        // the 10s mark (e.g. after a tap on the shell's play control) sent a
        // false "stuck in loading state" timeout alert to Telegram. Embeds
        // are judged by their own load window only.
        return;
      }
      console.warn('[PlayerShell] 10s safety net: stuck in loading state — forcing fallback');
      reportPlayerFailure('timeout', '10s safety net: stuck in loading state', armedSourceId);
      if (source?.type === 'direct') {
        markServerRed(selectedServer || source.url || '');
        if (tryServerFallbackWalk()) return;
        // Every direct server red (or none exposed) — real evidence.
        if (tryEmbedFallback('direct-exhausted')) return;
      }
      state = 'error';
      fatalError = 'The video is taking too long to load. Try again or choose another source.'; errorMessage = fatalError;
      revealControls();
    }, SAFETY_NET_MS);
  }
  function disarmSafetyNet() {
    if (safetyNetTimer) { clearTimeout(safetyNetTimer); safetyNetTimer = undefined; }
  }

  // ─── Item 4 — USER-INITIATED SOURCE SWITCH CANCELS EVERYTHING ───────────
  //
  // When the user explicitly picks a source in the sheet, that choice is
  // AUTHORITATIVE. Every pending DirectStream automation is cancelled BEFORE
  // the switch fires, in this order:
  //   1. the delayed HLS auto-retry re-resolve (stale-timer race — it used to
  //      re-resolve the NEW source and fight the user's pick);
  //   2. the server-start budget + direct-load timeout + 10s safety net
  //      (their fallback walks must never run for the source being left);
  //   3. the stall-recovery timer + counters;
  //   4. the fallback bookkeeping (serverFallbackTried, the health ledger's
  //      stale RED entries, the "switched to X" toast).
  // The embed-fallback chain therefore can NEVER run for a user-initiated
  // embed switch — it exists only for "all DirectStream servers are red".
  function cancelPendingSourceAutomation() {
    if (hlsAutoRetryTimer) { clearTimeout(hlsAutoRetryTimer); hlsAutoRetryTimer = undefined; }
    disarmServerStartTimer();
    disarmStallRecovery();
    stallRecoveryAttempts = 0;
    stallReconnecting = false;
    serverFallbackTried = [];
    resetServerHealthLedger();
    clearServerFallbackNotice();
    hlsAutoRetryCount = 0;
    // Item 6: an embed being left must not fire its silence watchdog
    // against the source the user just picked.
    disarmEmbedSilenceWatchdog();
    // 2026-12-21 (embed auto-fallback fix): the session being left also owns
    // the embedIframeLoaded evidence flag — reset it so the NEXT session's
    // safety net starts from a clean "not loaded yet" state.
    embedIframeLoaded = false;
  }

  // ─── STALL RECOVERY (owner report: sources stall after ~7-10 min) ───────
  //
  // Some resolved media URLs are SIGNED with a short expiry, or the CDN drops
  // the connection mid-playback. The player had no recovery path — it sat on
  // the buffering spinner forever. This path re-resolves the SAME source/server
  // (fresh URL/token) and resumes at the CURRENT playback position.
  //
  // Trigger: state === 'buffering' continuously for STALL_RECOVERY_BUDGET_MS
  // (20s) AFTER playback was established (mid-playback stall, NOT the initial
  // load — the no-progress watchdog owns that; 2026-12-25 it replaced the
  // fixed SERVER_START_BUDGET_MS / DIRECT_LOAD_TIMEOUT_MS clocks).
  //
  // Flow:
  //   1. capture currentTime → pendingSeekState (handleLoadedMetadata restores it
  //      via applyPendingSeekToElement on the fresh URL's loadedmetadata).
  //   2. set stallReconnecting = true → the spinner shows "Reconnecting…"
  //      (NOT the fatal error card — the user never sees an error on attempt 1).
  //   3. re-resolve via onSourceChange(source.sourceId) — the parent's
  //      handleSourceChange → prepareSource → manager.loadSource gets a fresh URL.
  //   4. on loadedmetadata, applyPendingSeekToElement restores the playhead;
  //      handlePlay clears stallReconnecting + disarms the stall timer.
  //
  // Caps + fallback:
  //   - stallRecoveryAttempts counts re-resolves per title (reset on content.id
  //     change). After STALL_RECOVERY_MAX_ATTEMPTS (3) the server is marked RED
  //     and the existing tryServerFallbackWalk moves to the next server.
  //   - "fresh URL fails twice" (attempts >= 2): mark RED + fallback walk FIRST
  //     so a flaky server doesn't burn all 3 retries.
  //   - Telemetry: stage 'stall-recovery' so the owner can see how often it
  //     happens in Telegram/GA4.
  const STALL_RECOVERY_BUDGET_MS = 20_000;
  const STALL_RECOVERY_MAX_ATTEMPTS = 3;
  let stallRecoveryTimer: ReturnType<typeof setTimeout> | undefined;
  let stallRecoveryAttempts = 0;
  let stallReconnecting = false;

  function armStallRecovery() {
    // Only for direct sources, only AFTER playback was established (mid-playback
    // stall — the initial load is owned by the server-start / direct-load timers).
    if (source?.type !== 'direct') return;
    if (!playbackEstablished) return;
    if (state !== 'buffering') return;
    if (stallRecoveryTimer) return; // already armed
    // FIX 2a — capture (sourceId, serverUrl) at ARM time; a stale stall timer
    // from a departed source/server must never re-resolve or switch.
    const armedSourceId = source.sourceId;
    const armedServer = selectedServer || source.url || '';
    stallRecoveryTimer = setTimeout(() => {
      stallRecoveryTimer = undefined;
      // Re-check at fire time: the user may have resumed, paused, or navigated.
      if (state !== 'buffering') return;
      if (!playbackEstablished) return;
      if (source?.type !== 'direct' || !source.sourceId) return;
      // FIX 2a — stale guard: only the (sourceId, server) this timer was
      // armed for may act (a user pick / server walk / episode change since
      // arming makes this a no-op).
      if (source.sourceId !== armedSourceId || (selectedServer || source.url || '') !== armedServer) return;
      attemptStallRecovery();
    }, STALL_RECOVERY_BUDGET_MS);
  }

  function disarmStallRecovery() {
    if (stallRecoveryTimer) { clearTimeout(stallRecoveryTimer); stallRecoveryTimer = undefined; }
  }

  function attemptStallRecovery() {
    if (!source?.sourceId) return;
    const attemptSourceId = source.sourceId;
    const attemptNumber = stallRecoveryAttempts + 1;
    console.warn(`[PlayerShell] stall recovery ${attemptNumber}/${STALL_RECOVERY_MAX_ATTEMPTS} — re-resolving source for a fresh URL (position ${currentTime.toFixed(1)}s)`);
    reportPlayerFailure('stall-recovery', `Stall recovery attempt ${attemptNumber}/${STALL_RECOVERY_MAX_ATTEMPTS} after 20s continuous buffering`, attemptSourceId);

    // Cap: after MAX attempts, mark the server RED and fall back to the next
    // server (the existing walk). If no fallback is available, show the error.
    if (stallRecoveryAttempts >= STALL_RECOVERY_MAX_ATTEMPTS) {
      console.warn('[PlayerShell] stall recovery exhausted — marking server RED + fallback walk');
      disarmStallRecovery();
      stallReconnecting = false;
      markServerRed(selectedServer || source.url || '');
      if (tryServerFallbackWalk()) {
        // The walk resets the attempt context for the new server.
        stallRecoveryAttempts = 0;
        return;
      }
      // No alternate server — show the error (playback was established, so this
      // is a mid-playback death, not a pre-establishment failure).
      reportPlayerFailure('media-error', 'Stall recovery exhausted — no alternate server available', attemptSourceId);
      playing = false;
      state = 'error';
      fatalError = 'The stream stalled and could not recover. Try again or choose another source.'; errorMessage = fatalError;
      revealControls();
      releaseWakeLock();
      syncMediaSessionPlaybackState('paused');
      return;
    }

    // "Fresh URL fails twice" — after 2 re-resolves that STILL stalled, mark the
    // server RED and try the next server BEFORE burning the 3rd retry. If the
    // walk finds a fresh server, reset attempts for it; otherwise fall through to
    // the final re-resolve of the same source.
    if (stallRecoveryAttempts >= 2) {
      markServerRed(selectedServer || source.url || '');
      if (tryServerFallbackWalk()) {
        stallRecoveryAttempts = 0;
        stallReconnecting = true; // the walk sets state='switching-source'; keep the reconnecting label
        return;
      }
    }

    // Re-resolve the SAME source: capture the playhead (handleLoadedMetadata on
    // the fresh URL restores it), mark that we were playing (so the new stream
    // auto-resumes), and fire onSourceChange. The user sees "Reconnecting…".
    stallRecoveryAttempts += 1;
    stallReconnecting = true;
    disarmStallRecovery();
    disarmServerStartTimer(); // the start budget doesn't apply to a re-resolve of an established stream
    capturePendingSeek(pendingSeekState, currentTime, Date.now());
    wasPlayingBeforeSwitch = true;
    state = 'switching-source';
    castHint = ''; sourceError = ''; fatalError = ''; errorMessage = fatalError;
    onSourceChange(source.sourceId);
  }

  // A) Reset the health ledger AND the stall-recovery attempt counter when the
  // content/title changes — a new title starts with a clean slate.
  $: if (content?.id) { resetServerHealthLedger(); stallRecoveryAttempts = 0; stallReconnecting = false; disarmStallRecovery(); }

  // ----- Phase 8: Focus management for source/episode sheets -----
  //
  // When a sheet opens, focus moves into the sheet (close button preferred).
  // When it closes (via close button, backdrop, Escape, or selection), focus
  // restores to the trigger element if it's still connected to the DOM.
  //
  // Tab/Shift+Tab is trapped within the active sheet so focus cannot escape
  // behind the modal backdrop. Only one sheet can be open at a time.

  function openSourceSheet(trigger: HTMLElement) {
    sourceSheetTrigger = trigger;
    episodeMenuOpen = false; // only one sheet at a time
    sourceMenuOpen = true;
    // Focus the close button after Svelte renders the sheet.
    setTimeout(() => focusSheetCloseButton('source'), 0);
  }

  // ---------------------------------------------------------------------
  // Task 6 — IN-SHEET SEASON SWITCHING state.
  //
  // sheetViewingSeason === null means "the sheet displays the CURRENT
  // season" (the `episodes` prop — exactly the pre-Task-6 behavior). A
  // season chip click sets it to that season and asks the watch page for
  // its episodes (onSeasonSelect → existing season API contract → the
  // seasonView prop arrives with loading/ready/error state).
  // (Legacy-mode reactivity — this component is not in runes mode.)
  // ---------------------------------------------------------------------
  let sheetViewingSeason: number | null = null;

  // The season the PLAYER is currently in (from the current episode, or
  // the loaded episode list when no episode has been selected yet).
  $: currentSheetSeason = currentEpisode?.season ?? (episodes.length > 0 ? episodes[0].season : null);

  // The season whose episodes the sheet displays right now.
  $: sheetDisplaySeason = sheetViewingSeason ?? currentSheetSeason;

  // The current season is ALWAYS served by the existing `episodes` prop
  // (same contract as before Task 6 — zero behavior change when the
  // viewer has not switched seasons). A switched season displays ONLY the
  // watch page's loaded view for THAT season — never the previous
  // season's list mislabeled.
  $: sheetEpisodes = (sheetDisplaySeason === null || sheetDisplaySeason === currentSheetSeason)
    ? episodes
    : (seasonView && seasonView.season === sheetDisplaySeason ? seasonView.episodes : []);

  // FIX 1 — release eligibility for the episode-sheet rows. Pure wrapper
  // around the shared helper, called the same way SeasonEpisodes.svelte
  // calls it ({ hasConfirmedPlayableSource: true } — the sheet only lists
  // episodes of a source the user is already playing, so the flag is true).
  // An episode with a FUTURE airDate is not released: its row renders
  // disabled (no click, dimmed, "Upcoming" badge) and can never load
  // sources. Missing/invalid airDate stays conservatively released.
  function episodeIsReleased(episode: PlayerEpisode): boolean {
    return isEpisodeReleased(episode, { hasConfirmedPlayableSource: true });
  }

  $: sheetState = (sheetDisplaySeason === null || sheetDisplaySeason === currentSheetSeason)
    ? 'ready' as const
    : ((seasonView && seasonView.season === sheetDisplaySeason ? seasonView.state : 'loading') as 'loading' | 'error' | 'ready');

  // After an episode navigation completes (the watch page swaps its
  // `episodes` prop to the newly selected season), the sheet's switch
  // state dissolves back into "current season".
  $: if (sheetViewingSeason !== null && currentSheetSeason === sheetViewingSeason) {
    sheetViewingSeason = null;
  }

  function selectSheetSeason(season: number): void {
    if (season === sheetDisplaySeason) return;
    sheetViewingSeason = season;
    // Watch/player fixes (topic 4c) — a season switch re-reads the local
    // progress records so the newly listed rows show current ticks/bars.
    refreshEpisodeSheetProgress();
    onSeasonSelect(season);
  }

  // ─── Watch/player fixes (topic 4c) — EPISODE-SHEET WATCH STATE ────────
  // The SAME read-only derivation the detail page's episode list uses
  // (getLocalProgressRecords → filter contentType/contentId → per-episode
  // lookup): completed → tick on the still + muted title; in progress → a
  // thin bar on the still's bottom edge (currentTime/duration, clamped);
  // no record → the row is byte-identical to before. Re-read on mount, on
  // every in-sheet season switch (selectSheetSeason above) and on the
  // 'mavero:sync-status' window event (listener removed on destroy).
  let episodeSheetProgress: WatchProgressRecord[] = [];

  function refreshEpisodeSheetProgress(): void {
    void getLocalProgressRecords()
      .then((records) => {
        episodeSheetProgress = records.filter((record) => record.contentType === content.type && record.contentId === content.id);
      })
      .catch(() => { episodeSheetProgress = []; });
  }

  // Keyed "season:episode" lookup — records carry their own season, so the
  // map works for ANY displayed season; when two records share a key, the
  // most recently watched one wins.
  $: episodeSheetProgressMap = (() => {
    const map = new Map<string, WatchProgressRecord>();
    for (const record of episodeSheetProgress) {
      if (typeof record.season !== 'number' || typeof record.episode !== 'number') continue;
      const key = `${record.season}:${record.episode}`;
      const existing = map.get(key);
      if (!existing || record.lastWatchedAt > existing.lastWatchedAt) map.set(key, record);
    }
    return map;
  })();

  function episodeSheetWatched(episode: PlayerEpisode): WatchProgressRecord | undefined {
    return episodeSheetProgressMap.get(`${episode.season}:${episode.number}`);
  }

  // Clamped 0-100 fill percent — null when the duration is unknown (no
  // denominator → no bar, exactly like the detail page's derivation).
  function episodeSheetProgressPercent(record: WatchProgressRecord): number | null {
    if (!(record.duration > 0)) return null;
    return Math.min(100, Math.max(0, Math.round((record.currentTime / record.duration) * 100)));
  }

  function openEpisodeSheet(trigger: HTMLElement) {
    episodeSheetTrigger = trigger;
    sourceMenuOpen = false; // only one sheet at a time
    episodeMenuOpen = true;
    // Task 6: the sheet ALWAYS opens on the CURRENT season — the episode
    // list shows the season the player is already in, with the current
    // episode highlighted (any previous in-sheet season switch is reset).
    sheetViewingSeason = null;
    setTimeout(() => focusSheetCloseButton('episode'), 0);
  }

  function closeSourceSheet() {
    sourceMenuOpen = false;
    restoreFocus(sourceSheetTrigger);
    sourceSheetTrigger = null;
    // FAB auto-hide: closing a sheet restarts the 5s inactivity countdown.
    revealControls();
  }

  // Player v3 — the error surfaces' "Switch source" action: direct sources
  // open the v3 SERVER SHEET (its SERVER column IS the source list); embed
  // sources keep the shell's source sheet. Same trigger-fallback contract.
  function openServerOrSourceSheet(trigger: HTMLElement): void {
    if (source?.type === 'direct') {
      revealControls();
      controlsComponent?.openServerSheet();
      return;
    }
    openSourceSheet(trigger);
  }

  function closeEpisodeSheet() {
    episodeMenuOpen = false;
    // Task 6: drop the in-sheet season switch with the sheet — the next
    // open starts from the current season again.
    sheetViewingSeason = null;
    restoreFocus(episodeSheetTrigger);
    episodeSheetTrigger = null;
    // FAB auto-hide: closing a sheet restarts the 5s inactivity countdown.
    revealControls();
  }

  function restoreFocus(element: HTMLElement | null) {
    if (element instanceof HTMLElement && element.isConnected) {
      try { element.focus(); } catch { /* element not focusable */ }
    }
  }

  function focusSheetCloseButton(which: 'source' | 'episode') {
    const sheetClass = which === 'source' ? '.source-sheet' : '.episode-sheet';
    const sheet = playerRoot?.querySelector(sheetClass);
    if (!sheet) return;
    const closeBtn = sheet.querySelector('.close-button');
    if (closeBtn instanceof HTMLElement) {
      closeBtn.focus();
      return;
    }
    // Fallback: focus the first focusable element in the sheet.
    const firstFocusable = sheet.querySelector('button, a, input, select, textarea, [tabindex]:not([tabindex="-1"])');
    if (firstFocusable instanceof HTMLElement) firstFocusable.focus();
  }

  function handleSheetKeydown(event: KeyboardEvent) {
    // Phase 8/9: focus trap + Escape for both sheets. Only active when
    // a sheet is open.
    if (!sourceMenuOpen && !episodeMenuOpen) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      if (sourceMenuOpen) closeSourceSheet();
      else if (episodeMenuOpen) closeEpisodeSheet();
      return;
    }
    if (event.key !== 'Tab') return;
    const activeSheet = sourceMenuOpen
      ? playerRoot?.querySelector('.source-sheet')
      : episodeMenuOpen
        ? playerRoot?.querySelector('.episode-sheet')
        : null;
    if (!activeSheet) return;
    const focusables = Array.from(activeSheet.querySelectorAll<HTMLElement>('button, a, input, select, textarea, [tabindex]:not([tabindex="-1"])')).filter((el) => el.offsetParent !== null);
    if (!focusables.length) {
      event.preventDefault();
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;
    if (event.shiftKey) {
      if (active === first || !activeSheet.contains(active)) {
        event.preventDefault();
        last.focus();
      }
    } else {
      if (active === last || !activeSheet.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    }
  }

  // ----- Phase 6: Wake Lock -----
  //
  // Shell-local screen wake lock. Acquired while Mavero considers playback
  // to be actively playing (direct video 'play' event, or embed 'embedload'
  // event). Released on pause/end/error/source-switch/episode-switch/destroy
  // and when the document becomes hidden. Re-acquired on visibility-visible
  // if playback was still active when the document hid.
  //
  // The sentinel's `release` event is observed so that a system-initiated
  // release (e.g. OS power management) updates internal state.
  //
  // Race-condition-safe: if `request('screen')` resolves after PlayerShell
  // is destroyed, the sentinel is released immediately and no destroyed
  // component state is touched.

  async function acquireWakeLock() {
    if (!wakeLockSupported) return;
    // Don't acquire if we already hold a sentinel that hasn't been released.
    if (wakeLockSentinel && !wakeLockSentinel.released) return;
    // Phase 6 audit fix: request-generation mechanism. Capture the request id
    // at call time. After the async request resolves, verify the id is still
    // current. If releaseWakeLock() or any other invalidating event fired
    // during the await (incrementing wakeLockRequestId or setting
    // wakeLockDestroyed), the resolved sentinel is released immediately
    // rather than installed as a stale wake lock.
    const requestId = ++wakeLockRequestId;
    try {
      const nav = navigator as WakeLockNavigator;
      const sentinel = await nav.wakeLock!.request('screen');
      // Validity check after await: the request must still be current, the
      // component must not be destroyed, the document must still be visible
      // (wake lock is meaningless if hidden), and playback must still require
      // a wake lock (no newer acquire superseded this one).
      if (
        wakeLockDestroyed ||
        requestId !== wakeLockRequestId ||
        document.hidden ||
        (wakeLockSentinel && !wakeLockSentinel.released)
      ) {
        try { await sentinel?.release?.(); } catch { /* already released */ }
        return;
      }
      wakeLockSentinel = sentinel;
      try { sentinel?.addEventListener?.('release', handleWakeLockSentinelRelease); } catch { /* some browsers lack addEventListener on the sentinel */ }
    } catch {
      // Spec: rejects if document not visible, or if permission denied.
      // Silently no-op — wake lock is best-effort. Do NOT install a sentinel.
    }
  }

  function handleWakeLockSentinelRelease() {
    // The sentinel fired its `release` event (system-initiated or our own
    // release() call). Clear the local ref so acquireWakeLock() can re-acquire.
    if (wakeLockSentinel) {
      try { wakeLockSentinel.removeEventListener?.('release', handleWakeLockSentinelRelease); } catch { /* already removed */ }
    }
    wakeLockSentinel = null;
  }

  async function releaseWakeLock() {
    // Phase 6 audit fix: increment the request id so any in-flight
    // acquireWakeLock() call that resolves AFTER this release will fail
    // the validity check and release its sentinel immediately instead of
    // installing a stale wake lock.
    wakeLockRequestId++;
    const sentinel = wakeLockSentinel;
    wakeLockSentinel = null;
    if (!sentinel) return;
    try { sentinel.removeEventListener?.('release', handleWakeLockSentinelRelease); } catch { /* already removed */ }
    try { await sentinel.release?.(); } catch { /* already released */ }
  }

  // ----- Phase 6: Media Session -----
  //
  // Media Session metadata + action handlers for DIRECT playback only.
  // Embed sources cannot be commanded reliably (the
  // postMessage round-trip makes Media Session state updates unreliable).
  //
  // Action handlers registered: play, pause, seekbackward, seekforward, seekto.
  // NOT registered: previoustrack/nexttrack (no existing chooseAdjacentEpisode
  // helper exists in the current architecture).
  //
  // setPositionState is called only when:
  //   - duration is finite and > 0
  //   - position is finite, >= 0, and <= duration
  //   - playbackRate is finite and > 0

  // Phase 6 audit fix: derive artwork MIME type from URL extension. Falls back
  // to 'image/jpeg' (the most common poster/backdrop format) when the extension
  // is unknown or missing. Avoids claiming every artwork is JPEG when the URL
  // might be PNG or WebP.
  function artworkMimeType(url: string): string {
    const lower = url.toLowerCase().split('?')[0].split('#')[0];
    if (lower.endsWith('.png')) return 'image/png';
    if (lower.endsWith('.webp')) return 'image/webp';
    if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
    if (lower.endsWith('.gif')) return 'image/gif';
    if (lower.endsWith('.svg')) return 'image/svg+xml';
    if (lower.endsWith('.avif')) return 'image/avif';
    return 'image/jpeg'; // conservative fallback
  }

  function setupMediaSession() {
    if (!mediaSessionSupported) return;
    const nav = navigator as MediaSessionNavigator;
    const session = nav.mediaSession;
    if (!session) return;
    // Build metadata. Artwork is only included when a valid image URL exists
    // — empty URLs would create invalid artwork entries. The MIME type is
    // derived from the URL extension when possible (avoids claiming every
    // artwork is JPEG when the URL might be PNG/WebP).
    const artworkUrl = content.backdrop ?? content.poster ?? '';
    const artwork = artworkUrl ? [{ src: artworkUrl, sizes: '512x512', type: artworkMimeType(artworkUrl) }] : undefined;
    try {
      if ('MediaMetadata' in window) {
        session.metadata = new MediaMetadata({
          title: content.title,
          artist: currentEpisode?.title ?? (content.type === 'movie' ? 'Movie' : content.type === 'series' ? 'Series' : 'Anime'),
          album: 'MAVERO',
          ...(artwork ? { artwork } : {})
        });
      }
      mediaSessionActive = true;
    } catch {
      // MediaMetadata constructor may be unavailable on older Safari.
      mediaSessionActive = false;
    }
    // Phase 2-I (PLR-03): the source-switch path calls clearMediaSession()
    // (line 345 / 366) which clears BOTH metadata AND action handlers.
    // The previous setupMediaSession restored metadata but NOT the action
    // handlers — so after the first source switch, play/pause/seek media
    // keys stopped working. We now re-register action handlers here for
    // DIRECT sources (embed sources cannot be commanded reliably — see the
    // existing comment in registerMediaSessionHandlers). For embed sources
    // we intentionally do NOT register handlers (preserves the existing
    // "no Media Session controls for unsupported embed playback" rule).
    if (source?.type === 'direct') {
      registerMediaSessionHandlers();
    }
  }

  function registerMediaSessionHandlers() {
    if (!mediaSessionSupported) return;
    const nav = navigator as MediaSessionNavigator;
    const session = nav.mediaSession;
    if (!session?.setActionHandler) return;
    // Only register handlers that can be correctly implemented for DIRECT
    // playback. Embed sources do not get action handlers (caller gates this
    // by only invoking on direct sources — see handleLoadedMetadata).
    const trySet = (action: string, handler: () => void) => {
      try { session.setActionHandler!(action, handler); } catch { /* some Safari versions throw for unsupported actions */ }
    };
    trySet('play', () => { if (source?.type === 'direct' && videoElement?.paused) void videoElement.play(); });
    trySet('pause', () => { if (source?.type === 'direct' && videoElement && !videoElement.paused) videoElement.pause(); });
    trySet('seekbackward', () => seekBy(-10));
    trySet('seekforward', () => seekBy(10));
    // seekto: MediaSessionActionDetails includes seekTime / fastSeek. The handler
    // signature accepts an optional details argument; we cast through unknown
    // to avoid relying on lib.dom typings that may not be present on older TS.
    type SeekToDetails = { seekTime?: number; fastSeek?: boolean };
    const seekToHandler = (raw: unknown) => {
      const details = raw as SeekToDetails | undefined;
      if (typeof details?.seekTime === 'number' && Number.isFinite(details.seekTime)) seek(details.seekTime);
    };
    try { session.setActionHandler('seekto', seekToHandler as () => void); } catch { /* unsupported */ }
  }

  function clearMediaSession() {
    if (!mediaSessionSupported) return;
    const nav = navigator as MediaSessionNavigator;
    const session = nav.mediaSession;
    if (!session) return;
    try { session.metadata = null; } catch { /* unsupported */ }
    try { session.playbackState = 'none'; } catch { /* unsupported */ }
    // Clear action handlers. Wrapped in try/catch because browser
    // implementations differ (Safari may throw for null handler on some actions).
    const actions = ['play', 'pause', 'seekbackward', 'seekforward', 'seekto'];
    for (const action of actions) {
      try { session.setActionHandler?.(action, null); } catch { /* unsupported */ }
    }
    mediaSessionActive = false;
  }

  function syncMediaSessionPlaybackState(value: 'playing' | 'paused' | 'none') {
    if (!mediaSessionSupported || !mediaSessionActive) return;
    const nav = navigator as MediaSessionNavigator;
    try { nav.mediaSession!.playbackState = value; } catch { /* unsupported */ }
  }

  function syncMediaSessionPositionState() {
    if (!mediaSessionSupported || !mediaSessionActive) return;
    const nav = navigator as MediaSessionNavigator;
    const session = nav.mediaSession;
    if (!session?.setPositionState) return;
    // Validate per spec — invalid values throw or are silently ignored.
    if (!Number.isFinite(duration) || duration <= 0) return;
    if (!Number.isFinite(currentTime) || currentTime < 0 || currentTime > duration) return;
    if (!Number.isFinite(playbackRate) || playbackRate <= 0) return;
    try {
      session.setPositionState({ duration, playbackRate, position: currentTime });
    } catch { /* invalid position state — silently skip */ }
  }

  // ----- Phase 6: visibility/wake-lock coordination -----
  //
  // Wake Lock spec: the sentinel auto-releases when the document becomes
  // hidden. We track whether playback was active when the document hid so we
  // can re-acquire on visibility-visible. This is invoked from the existing
  // svelte:window onvisibilitychange handler (extended below to call this).

  function handleVisibilityChangeForWakeLock() {
    if (document.hidden) {
      // Phase 6 audit fix 2: capture BOTH direct and embed playback state
      // before the auto-release. The `playing` flag tracks direct HTMLVideo
      // playback; `embedPlaying` tracks normalized provider playback events.
      // Either may be active when the document hides, and either should
      // trigger re-acquisition on visible.
      wasPlayingBeforeHidden = playing || embedPlaying;
      // Per spec, the sentinel auto-releases. But explicit release is safer
      // for cross-browser consistency — some browsers hold the lock briefly.
      void releaseWakeLock();
    } else {
      // Phase 6 audit fix 2: re-acquire only if the same playback state is
      // still active. Do NOT re-acquire if the user paused/stopped while
      // hidden, or if the source changed while hidden (which resets both
      // playing and embedPlaying). Direct playback re-acquires if `playing`
      // is still true; embed playback re-acquires if `embedPlaying` is still
      // true. Either path uses the same acquireWakeLock mechanism.
      const stillActive = wasPlayingBeforeHidden && (playing || embedPlaying);
      if (stillActive) {
        void acquireWakeLock();
      }
      wasPlayingBeforeHidden = false;
    }
  }
</script>

<svelte:window onbeforeunload={() => emitProgress('close')} onvisibilitychange={() => { if (document.hidden) emitProgress('visibility'); handleVisibilityChangeForWakeLock(); }} />

  <div bind:this={playerRoot} class="player-shell" class:theme-dark={playerTheme === 'dark'} class:landscape-mode={landscapeMode} class:controls-hidden={!controlsVisible} class:touch-locked={touchLocked} class:aspect-169={aspectOverride === '16/9'} class:aspect-43={aspectOverride === '4/3'} class:aspect-239={aspectOverride === '2.39/1'} role="application" aria-label="MAVERO video player" oncontextmenu={(event) => { event.preventDefault(); }}>

  <!-- Immersive redesign: stage fills the ENTIRE viewport — no header/footer consuming space. -->
  <section class="stage-wrap" aria-label="Player viewport">
    <PlayerViewport bind:this={viewport} bind:videoElement bind:iframeElement {source} {mediaUrl} mediaProtocol={playerMediaProtocol} sandboxEnabled={effectiveSandboxEnabled} sandboxPolicy={effectiveSandboxPolicy} poster={content.backdrop ?? content.poster ?? ''} title={content.title} state={effectiveState} subtitles={mergedSubtitles} {displayMode} selectedSubtitleUrl={selectedSubtitle} subtitlePrefs={subtitlePrefs} {subtitleOverlaySuppressed} on:loadedmetadata={handleLoadedMetadata} on:timeupdate={handleTimeUpdate} on:play={handlePlay} on:pause={handlePause} on:waiting={handleWaiting} on:playing={handlePlaying} on:seeking={handleSeeking} on:seeked={handleSeeked} on:ended={handleEnded} on:error={handleViewportError} on:embedload={handleEmbedLoad} on:enginequality={handleEngineQuality} on:networkactivity={handleNetworkActivity} on:durationchange={handleSeekOpportunity} on:loadeddata={handleSeekOpportunity} on:canplay={handleSeekOpportunity} on:progress={handleSeekOpportunity} />

    <!-- MAVP-4 Issue 1: embed presentation veil. While the provider iframe is
         mounted but not yet presenting, this opaque layer covers the stage
         (below the message/loading cards, above the iframe) so the
         provider's boot surface can never flash through. It is
         pointer-transparent (taps reach the provider — the cross-origin
         focus signal is the user-interaction reveal) and unmounts together
         with the loading card at the reveal: ONE coherent loading→player
         transition, no blank frames, no competing loading overlays. -->
    {#if embedVeilActive}
      <div class="embed-veil" aria-hidden="true"></div>
    {/if}

    <!-- Part A — castHint: transient, non-blocking banner. Auto-hides in 3s.
         The video keeps playing / stays paused. NEVER the full-screen overlay. -->
    {#if castHint}
      <div class="cast-hint-banner" role="status" aria-live="polite">
        <span>{castHint}</span>
        <button type="button" class="cast-hint-dismiss" aria-label="Dismiss" onclick={clearCastHint}>&times;</button>
      </div>
    {/if}

    <!-- Part A — sourceError: recoverable, scoped to the CURRENT source.
         Compact banner over the video. Player element stays alive. -->
    {#if sourceError && !fatalError && !resolutionError}
      <div class="source-error-banner" role="alert">
        <span>{sourceError}</span>
        <div class="source-error-actions">
          {#if source?.sourceId}<button type="button" class="small-button" onclick={() => { sourceError = ''; retry(); }}><RotateCcw size={13} /> Retry this source</button>{/if}
          {#if sourceOptions.length}<button type="button" class="small-button secondary" onclick={(event) => openServerOrSourceSheet(event.currentTarget instanceof HTMLElement ? event.currentTarget : playerRoot)}><Settings2 size={13} /> Switch source</button>{/if}
        </div>
      </div>
    {/if}

    {#if resolutionError || fatalError || effectiveState === 'error' || effectiveState === 'provider-error' || effectiveState === 'source-unavailable' || effectiveState === 'unsupported-format' || effectiveState === 'embed-unavailable' || effectiveState === 'title-unavailable'}
      <!-- Part 3 — the mockup's error overlay: a small circular mark (pink
           tint, warning glyph), "This source isn't playing", a one-line
           reason, and two buttons (primary pink "Retry this source" + outline
           "Switch source"). "Switch source" opens the TOP-LEFT SERVER SHEET
           (adapters) for direct sources, the provider sheet for embeds. Retry
           is non-destructive (no reload, position preserved). -->
      <div class="error-overlay" role="alert">
        <div class="error-card">
          <span class="error-mark" aria-hidden="true"><AlertTriangle size={21} strokeWidth={1.8} /></span>
          <h3 class="error-title">This source isn't playing</h3>
          <p class="error-reason">{resolutionKind === 'title-unavailable' ? `${resolutionSourceName || 'This source'} doesn't have this title. Your position is saved — try another source.` : `${errorServerName} stopped responding. Your position is saved — retry this source, or switch to another one.`}</p>
          <div class="error-actions">
            <button type="button" class="error-button primary" aria-label="Retry this source" onclick={retry}><RotateCcw size={14} /> Retry this source</button>
            {#if sourceOptions.length}<button type="button" class="error-button" aria-label="Switch source" onclick={(event) => openServerOrSourceSheet(event.currentTarget instanceof HTMLElement ? event.currentTarget : playerRoot)}><Settings2 size={14} /> Switch source</button>{/if}
          </div>
        </div>
      </div>
    {:else if state === 'completed'}
      <!-- Player v3 (states): ended — REPLAY + NEXT EPISODE actions on the
           completed card (the mockup's ended overlay), reusing the EXISTING
           seek/replay and episode-change paths. Position is preserved;
           autoplay-next (Behaviour setting) may advance on its own. -->
      <div class="completion-card" role="status">
        <span class="completion-copy">Episode complete</span>
        <div class="completion-actions">
          <button type="button" class="completion-button primary" aria-label="Replay from the beginning" onclick={() => { seek(0); void togglePlay(); }}><RotateCcw size={14} /> Replay</button>
          {#if upNextCard}
            <button type="button" class="completion-button" aria-label={`Play next episode: S${upNextCard.season} E${upNextCard.episode}`} onclick={() => playNextEpisode()}><Play size={14} fill="currentColor" /> Next episode</button>
          {/if}
        </div>
      </div>
    {:else if effectiveState === 'preparing' || effectiveState === 'resolving' || effectiveState === 'switching-source' || effectiveState === 'embed-loading' || state === 'buffering'}
      <!-- Part 2 — the mockup's BORDERLESS spinner: NO card box, NO border —
           just a centred two-arc spinner (one white arc, one pink arc, ~54px;
           ~38px for buffering) with a small mono, letter-spaced label
           underneath, over a soft radial darkening of the video. Same element,
           different label + slightly smaller ring for buffering. The old
           bordered loading-card / buffering-card styles are retired. -->
      <div class="spinner-layer" role="status" aria-live="polite">
        <div class="spinner-ring" class:small={state === 'buffering'} aria-hidden="true"><span></span><span></span></div>
        <span class="spinner-label">{stallReconnecting ? 'Reconnecting…' : state === 'buffering' ? 'Buffering' : effectiveState === 'switching-source' ? 'Switching source' : effectiveState === 'embed-loading' ? (embedSlowHintShown ? 'Source slow — still loading…' : 'Starting stream') : 'Preparing stream'}</span>
      </div>
    {/if}
    <!-- Player UI V2 (Part 1, Phase 2A): simulated BRIGHTNESS overlay — a
         Mavero-rendered black layer whose opacity follows the left-zone
         vertical swipe. Pointer-transparent, covers only the stage (below
         the message cards and controls), and never claims to change system
         display brightness. -->
    {#if source?.type === 'direct'}
      <div class="brightness-overlay" style={`opacity: ${brightnessDimOpacity(brightness)}`} aria-hidden="true"></div>
    {/if}

    <!-- Player UI V2 (Part 1, Phase 2A/2B): compact transient gesture
         indicator (brightness / volume). Round 53 (F1a) — the HUD is its own
         pill BELOW the top control row (top edge = top-row bottom + 12px, via
         the shared --pl-chrome-top/--pl-chip-size geometry tokens — it never
         touches a control row and never moves the chips), horizontally
         centred, ≤260px wide, 40px tall, radius 12, glass surface, icon +
         4px bar + percentage; it fades out ~600ms after the gesture ends.
         Visual layer is aria-hidden — the completed gesture announces once
         through the polite live region. -->
    {#if gestureIndicator}
      <div class:fading={gestureIndicatorFading} class="gesture-indicator" aria-hidden="true">
        {#if gestureIndicator === 'brightness'}<Sun size={14} />{:else}<Volume2 size={14} />{/if}
        <span class="gesture-indicator-bar"><span style={`width: ${gesturePercent}%`}></span></span>
        <span class="gesture-indicator-value">{gesturePercent}%</span>
      </div>
    {/if}
    <div class="gesture-announcement" role="status" aria-live="polite">{gestureAnnouncement}</div>

    <!-- Round 58 (J1) — the non-blocking server-fallback notice: playback
         moved on to the next group automatically; the pill lingers ~3.6s
         then fades (~400ms). Non-interactive, politely announced. -->
    {#if serverFallbackNotice}
      <div class="server-fallback-notice" class:fading={serverFallbackNoticeFading} role="status">{serverFallbackNotice}</div>
    {/if}

    <!-- Player V2 corrections: transient double-tap seek feedback — a brief
         direction pill on the tapped half (left = rewind, right = forward).
         Visual layer is aria-hidden; the polite announcement carries the
         state for screen readers. -->
    {#if seekFeedback}
      <div class="seek-feedback" class:backward={seekFeedback === 'backward'} class:forward={seekFeedback === 'forward'} aria-hidden="true">
        {#if seekFeedback === 'backward'}<RotateCcwSquare size={18} />{:else}<RotateCwSquare size={18} />{/if}
        <span>{seekFeedback === 'backward' ? '−10' : '+10'} s</span>
      </div>
    {/if}
    <!-- Player V2 corrections: press-and-hold 2× indicator. While the hold
         is active the pill shows the temporary speed; the exact previous
         speed returns on release/cancel (announced through the live region). -->
    {#if holdSpeedActive}
      <div class="gesture-indicator hold-indicator" aria-hidden="true">
        <span class="hold-badge">2×</span>
        <span class="hold-copy">Holding — release for normal speed</span>
      </div>
    {/if}

    <!-- Player UI V2 (Part 1, Phase 3B): Skip Intro — rendered ONLY while the
         playhead is inside a VERIFIED intro segment of the CURRENT media
         (stale/invalid/missing data never render a button). Seeking uses the
         existing shell seek() so resume/progress behavior is preserved.
         Round 37 C — hidden while ANY player sheet/overlay is open (source,
         episode, or controls sheets) so it never draws over a sheet. -->
    {#if skipAction && !touchLocked && !castConnected && !sourceMenuOpen && !episodeMenuOpen && !controlsSheetsOpen}
      <button class="skip-intro-button" type="button" aria-label={`${skipAction.label}, seek to ${Math.round(skipAction.targetSec)} seconds`} onclick={() => skipAction && seek(skipAction.targetSec)}>{skipAction.label}</button>
    {/if}

    <!-- 2026-12-29 — hdplay4u.net's own share icon mask (top-right corner of
         the provider page). Opaque (matches the player background), covers
         the icon and swallows its taps. Only for the hdplay4u host. -->
    {#if hdplay4uShareMask}
      <div class="embed-share-mask" aria-hidden="true"></div>
    {/if}
  </section>

  <!-- Immersive redesign: Back FAB — top-left overlay, translucent, safe-area aware.
       Player V2 corrections (approved layout): the Back control is the
       top-left FAB for EVERY provider — the Part 1 Blue Velvet in-row
       Back/Fullscreen exception is retired (one Back, one place). Per-source
       Admin placement/size overrides (MAVP-2 Phase 4/5) still apply to THIS
       FAB; every source without a custom profile keeps the safe-area-aware
       top-left default. While touch-locked the FAB stays reachable
       (essential navigation is never blocked). -->
  <button class="back-fab" class:native={source?.type === 'direct'} class:custom-position={Boolean(backControlStyle)} class:custom-size={backSizePx !== null} type="button" aria-label="Close player" style={backControlStyle} onclick={onClose}>
    {#if source?.type === 'direct'}<ArrowLeft size={18} strokeWidth={1.5} />{:else}<ArrowLeft size={17} />{/if}
  </button>

  <!-- Immersive redesign: Direct source playback controls as an overlay (auto-hiding).
       Player V2 corrections (approved layout): PlayerControls is the
       three-zone control surface — top-right utilities (Lock/PiP/Cast),
       dominant center cluster (±10 s / Play / Pause) and the bottom zone
       (time, timeline, subtitles, quality, display mode, speed, fullscreen).
       Subtitle menu receives native + external tracks. -->
  {#if source?.type === 'direct'}
    <div class="direct-controls-overlay" class:visible={controlsVisible}>
      <PlayerControls bind:this={controlsComponent} playing={playing} buffering={state === 'buffering'} centreOverlayActive={centreOverlayActive} {muted} {volume} {currentTime} {duration} {buffered} {playbackRate} {pictureInPictureSupported} {pictureInPicture} fullscreenActive={fullscreen} onFullscreen={() => { void toggleFullscreen(); }} locked={touchLocked} onToggleLock={toggleTouchLock} gestureActive={gestureIndicator !== null || holdSpeedActive} subtitles={mergedSubtitles} selectedSubtitle={selectedSubtitle} subtitleNotice={externalSubtitleNotice} subtitlePrefs={subtitlePrefs} onSubtitlePreferences={setSubtitlePreferences} onMenuOpenChange={(open) => { controlsSheetsOpen = open; if (!open) revealControls(); }} qualities={qualities} selectedQuality={selectedQuality} internalQualities={engineQuality?.options ?? []} selectedInternalQuality={engineQuality?.selected ?? PLAYER_AUTO_QUALITY_ID} audioTracks={engineQuality?.audioTracks ?? []} selectedAudioTrack={engineQuality?.selectedAudioTrack ?? null} onAudioTrack={setAudioTrack} {servers} {selectedServer} onServer={setServer} sourceOptions={sourceOptions} activeSourceId={source?.sourceId ?? ''} onChooseSource={chooseSource} autoplayNext={autoplayNext} onAutoplayNext={(value) => { autoplayNext = value; }} skipIntroEnabled={skipIntroEnabled} onSkipIntroToggle={(value) => { skipIntroEnabled = value; }} aspectOverride={aspectOverride} onAspectOverride={(value) => { aspectOverride = value; }} titleLogoUrl={titleLogoUrl ?? ''} {displayMode} onDisplayMode={setDisplayMode} {playerTheme} onPlayerTheme={setPlayerTheme} {serverHealthLedger} castAvailable={castReady && Boolean(castEligibility?.eligible)} castActive={castConnected} onCast={() => { void handleCastAction(); }} onTogglePlay={togglePlay} onSeek={seek} onVolume={setVolume} onToggleMute={toggleMute} onPlaybackRate={setPlaybackRate} onSubtitle={setSubtitle} onQuality={setQuality} onInternalQuality={setInternalQuality} onPictureInPicture={togglePictureInPicture} onStep={seekBy} title={content.title} metaLine={playerMetaLine} overview={content.overview ?? ''} resumeLabel={playerResumeLabel} onResume={() => { void togglePlay(); }} upNext={upNextCard} onUpNext={upNextCard ? playNextEpisode : null} switching={switchingSource} />
    </div>
  {/if}

  <!-- Player redesign: dedicated bottom-right Landscape/Portrait control.
       ~48px circular touch target, safe-area aware, distinct orientation and
       fullscreen states (fullscreen state is mirrored by the browser-synced
       `fullscreen` flag + orientation lock attempt in toggleLandscape).
       Positioning is overridable per source via the Admin
       "Player Controls Position" config (CSS vars below).
       Player V2 corrections (approved layout): direct sources now carry
       fullscreen INSIDE the bottom secondary row for EVERY provider, so this
       floating FAB renders ONLY for embed sources — their provider-owned
       surface has no Mavero control row, and losing fullscreen there would
       remove an existing feature. -->
  {#if source?.type === 'embed'}
  <div class="control-fab-group" class:visible={controlsVisible} style={landscapeControlStyle}>
    <!-- MAVP-5 (Issue 4): the Episodes entry point moved OUT of the
         Landscape control group into the dedicated left-edge episode chip
         (mirroring the right-edge source chip) with its own independent
         position contract. The group now carries only the Landscape FAB,
         whose per-source positioning/sizing is byte-unchanged. -->
    <button class="control-fab landscape-fab" class:custom-size={landscapeSizePx !== null} type="button" aria-label={landscapeMode ? 'Exit landscape player' : 'Enter landscape player'} aria-pressed={landscapeMode} onclick={() => { void toggleLandscape(); }}>
      {#if landscapeMode}<Minimize2 size={17} />{:else}<Maximize2 size={17} />{/if}
    </button>
  </div>
  {/if}

  <!-- Player v3 (lock): while locked, an "Unlock" PILL stays visible in the
       top-right corner with the open-padlock icon — ALWAYS tappable, never
       hidden by the lock state (the concept's rule: the earlier draft hid the
       lock control itself and stranded the user). Tapping it unlocks and
       immediately reveals the controls. Independent of the auto-hide cycle
       and rendered ABOVE every other chrome layer. -->
  {#if touchLocked}
    <button class="unlock-pill" type="button" aria-label="Unlock player controls" onclick={toggleTouchLock}>
      <LockOpen size={17} strokeWidth={1.8} aria-hidden="true" />
      <span>Unlock</span>
    </button>
    <!-- The concept's hint: a small mono line above the bar area. -->
    <span class="lock-hint" aria-hidden="true">Controls locked · tap Unlock</span>
  {/if}

  <!-- Player redesign: slim vertical source chip on the right edge, attached
       around the vertical centre of the viewport (Rivestream reference).
       MAVP-2 Phase 2: the CLOSED chip is only the ~6px visible bar — the
       dark translucent surface is carried by the BAR (and the hover label
       pill), NOT by a wide slab behind them; the button itself is a
       transparent ≥44×64 hit area so the touch target stays usable without
       the visual bulk. On hover/focus it reveals the ACTIVE source's name
       (content-aware) truncated with an ellipsis at a bounded max-width so
       long names can never expand the chip or push controls off-screen.
       Opens the EXISTING source sheet (the same sheet, grouping, ordering
       and state as before — no second source system). Playback keeps
       running while the sheet is open. Hides with the other Mavero
       controls; never covers provider controls (it hugs the right edge and
       expands only leftward on hover). -->
  {#if sourceOptions.length}
    <!-- Part 1: the right-side chip stays visible for EVERY source (direct +
         embed) and opens the PROVIDER sheet (sourceOptions) — that is how the
         user switches between the native DirectStream player and an embedded
         provider. The top-left SERVER pill is a SEPARATE sheet (adapters). -->
    <button class="source-chip" class:visible={controlsVisible} type="button" aria-label="Choose source" aria-haspopup="dialog" onclick={(event) => openSourceSheet(event.currentTarget instanceof HTMLElement ? event.currentTarget : playerRoot)}>
      <span class="source-chip-label" aria-hidden="true">{activeSourceOption?.name || 'Source'}</span>
      <span class="source-chip-bar" aria-hidden="true"></span>
    </button>
  {/if}

  <!-- MAVP-5 (Issue 4): dedicated LEFT-edge episode chip — the exact mirror
       of the source chip (bar + hover label + ≥44px touch target), rendered
       ONLY when the current content supports episode selection (movies never
       render it — the episodes list is empty there).
       MAVP-6 (Issues 2+3): the chip is FIXED like the source chip — no
       per-source placement/size style is applied, so both edge chips share
       the identical stylesheet vertical reference (top:50% +
       translateY(-50%)) and are vertically aligned by construction.
       Opens the EXISTING episode sheet, which slides in from the LEFT. -->
  {#if episodes.length}
    <button class="episode-chip" class:visible={controlsVisible} type="button" aria-label="Choose episode" aria-haspopup="dialog" onclick={(event) => openEpisodeSheet(event.currentTarget instanceof HTMLElement ? event.currentTarget : playerRoot)}>
      <span class="episode-chip-bar" aria-hidden="true"></span>
      <span class="episode-chip-label" aria-hidden="true">{episodeChipLabel}</span>
    </button>
  {/if}

  {#if sourceMenuOpen}
    <!-- Source sheet — Round 57 (I5): a FLOATING glass panel (portrait/tablet)
         that becomes the right-edge drawer mirroring the episode sheet at
         ≥900px. No drag handle (the episode sheet language). -->
    <div class="sheet-overlay" role="presentation" onclick={() => closeSourceSheet()}></div>
    <div class="source-sheet" role="dialog" aria-modal="true" aria-label="Available playback sources">
      <div class="sheet-head"><span class="eyebrow">Source</span><button class="close-button" type="button" aria-label="Close source list" onclick={() => closeSourceSheet()}><X size={17} /></button></div>
      <div class="sheet-list">{#each groupedSourceOptions as group}{#if group.name}<div class="sheet-group-label" aria-hidden="true">{group.name}</div>{/if}{#each group.options as option}<div class="sheet-option-row"><button class="sheet-option" class:active={option.id === source?.sourceId && (!option.variants || option.variants.length === 0 || option.variants.includes(source?.metadata?.selectedVariant ?? ''))} type="button" onclick={() => chooseSource(option.id)}><span class="option-mark" class:selected={option.id === source?.sourceId}>{#if option.id === source?.sourceId}<Check size={18} />{:else}<SourceIcon icon={option.icon} size={30} />{/if}</span><span class="option-copy"><strong class="option-title"><span class="option-name">{option.name}</span>{#each option.badges ?? [] as badgeConfig (badgeConfig.id)}<span class="source-badge" data-variant={badgeConfig.variant}>{badgeConfig.label}</span>{/each}{#if option.badge && !(option.badges ?? []).length}<span class="source-badge" data-badge={option.badge}>{sourceBadgeLabel(option.badge)}</span>{/if}</strong></span></button>{#if option.variants && option.variants.length > 0}<div class="variant-row" role="group" aria-label={`${option.name} variants`}>{#each option.variants as variant}<button class="variant-button" class:active={option.id === source?.sourceId && source?.metadata?.selectedVariant === variant} type="button" aria-pressed={option.id === source?.sourceId && source?.metadata?.selectedVariant === variant} onclick={(e) => { e.stopPropagation(); chooseSource(option.id, variant); }}>{variant === 'sub' ? 'SUB' : variant === 'dub' ? 'DUB' : variant.toUpperCase()}</button>{/each}</div>{/if}</div>{/each}{/each}
      </div>
    </div>
  {/if}

  {#if episodeMenuOpen}
    <div class="sheet-overlay" role="presentation" onclick={() => closeEpisodeSheet()}></div>
    <div class="episode-sheet" role="dialog" aria-modal="true" aria-label="Episode list">
      <div class="sheet-handle" aria-hidden="true"></div>
      <div class="sheet-head"><span class="eyebrow">{sheetDisplaySeason !== null && sheetState !== 'ready' ? `Season ${sheetDisplaySeason}` : `Episodes · ${sheetEpisodes.length}`}</span><button class="close-button" type="button" aria-label="Close episode list" onclick={() => closeEpisodeSheet()}><X size={17} /></button></div>

      <!-- Task 6 — in-sheet SEASON SELECTION row. Rendered only for
           multi-season episodic content (movies/anime movies never carry
           season UI — `seasons` stays empty for them). Horizontally
           scrollable on narrow screens; the active season is visually
           distinct and aria-current marked. -->
      {#if seasons.length > 1}
        <div class="season-row" role="tablist" aria-label="Seasons">
          {#each seasons as season (season.number)}
            <button
              type="button"
              class="season-chip"
              class:active={sheetDisplaySeason === season.number}
              role="tab"
              aria-selected={sheetDisplaySeason === season.number}
              aria-current={sheetDisplaySeason === season.number ? 'true' : undefined}
              aria-label={`Season ${season.number}${season.episodeCount ? `, ${season.episodeCount} episodes` : ''}`}
              onclick={() => selectSheetSeason(season.number)}
            >
              Season {season.number}{#if season.episodeCount} · {season.episodeCount}{/if}
            </button>
          {/each}
        </div>
      {/if}

      <!-- Episode list with loading / error / empty / ready states (Task 6).
           The PREVIOUS season's list is never shown under a new season —
           switching clears the list until the new season's data arrives. -->
      <div class="sheet-list">
        {#if sheetState === 'loading'}
          <div class="sheet-season-state" role="status" aria-live="polite">
            <Loader2 size={16} class="spin" />
            <span>Loading season {sheetDisplaySeason} episodes…</span>
          </div>
        {:else if sheetState === 'error'}
          <div class="sheet-season-state">
            <span>Episodes for season {sheetDisplaySeason} could not be loaded.</span>
            <button type="button" class="season-retry" onclick={() => onSeasonRetry()}>Retry</button>
          </div>
        {:else if sheetEpisodes.length === 0}
          <div class="sheet-season-state"><span>No episodes available for season {sheetDisplaySeason}.</span></div>
        {:else}
          {#each sheetEpisodes as episode (episode.id ?? `${episode.season}-${episode.number}`)}
            <!-- Round 54 (G1) — the episode row: 24px number badge + 15px/600
                 title + 12.5px tertiary meta, ≥64px tall, hairline dividers
                 BETWEEN rows (the current episode carries the 2px white left
                 bar + the "now playing" dot + aria-current). -->
            <!-- Part 5 — the mockup's image-card row: still image background
                 (16:9), "2. Episode 2" title, "62 min · Jun 26, 2026" meta,
                 2-line description. The ACTIVE episode is full opacity with a
                 light border; the rest are faded/dimmed. -->
            <!-- FIX 1 — an UNRELEASED episode (future airDate) is inactive:
                 disabled (no click, never loads sources), dimmed, and carries
                 the "Upcoming" badge in place of the now-playing dot. Released
                 rows are byte-identical to before. -->
            {@const released = episodeIsReleased(episode)}
            {@const sheetWatched = episodeSheetWatched(episode)}
            <button class="sheet-option episode-row" class:active={currentEpisode?.season === episode.season && currentEpisode?.episode === episode.number} class:ep-upcoming={!released} aria-current={currentEpisode?.season === episode.season && currentEpisode?.episode === episode.number ? 'true' : undefined} type="button" disabled={!released} aria-label={released ? undefined : `${episode.title} — upcoming, not yet available`} onclick={() => { if (released) chooseEpisode({ season: episode.season, episode: episode.number, title: episode.title }); }}>
              <span class="episode-still" aria-hidden="true">{#if episode.still}<img src={episode.still} alt="" loading="lazy" width="96" height="54" />{/if}{#if sheetWatched?.completionState === 'completed'}<span class="ep-sheet-tick"><Check size={11} strokeWidth={2.6} /></span>{:else if sheetWatched && sheetWatched.currentTime > 0}{@const sheetPct = episodeSheetProgressPercent(sheetWatched)}{#if sheetPct !== null}<span class="ep-sheet-progress"><span style={`width: ${sheetPct}%`}></span></span>{/if}{/if}</span>
              <span class="episode-copy">
                <strong class:muted={sheetWatched?.completionState === 'completed'}>{String(episode.number).padStart(2, '0')}. {episode.title}</strong>
                <small>{episode.runtime ?? 'Episode'}{episode.airDate ? ` · ${formatAirDate(episode.airDate)}` : ''}</small>
                {#if episode.overview}<span class="episode-overview">{episode.overview}</span>{/if}
              </span>
              {#if !released}<span class="ep-upcoming-badge">Upcoming</span>{:else if currentEpisode?.season === episode.season && currentEpisode?.episode === episode.number}<span class="now-playing-dot" title="Now playing" aria-hidden="true"></span>{/if}
            </button>
          {/each}
        {/if}
      </div>
    </div>
  {/if}

</div>

<style>
  /* Immersive redesign: player owns the ENTIRE viewport.
     No persistent header/footer — controls are overlays.
     MAVP-4 Issue 2: explicit viewport contract — 100vh first (compatible
     fallback for browsers without dynamic viewport units), then 100dvh
     (tracks mobile browser UI).
     Watch/player fixes (topic 2): the height is now the LIVE VISIBLE
     viewport (--player-vh, set in px by the shell on mount + every
     resize/orientationchange/visualViewport/fullscreenchange change) — a
     portrait shell can never again be taller than the screen with the
     bottom chrome cut off. The min-height chain is GONE: it re-forced the
     stale static height over the live measurement (the exact reported
     bug). max-height keeps the same cap; the SSR/no-JS fallbacks stay. */
  .player-shell { --pl-toast-lift: 104px; --player-bg: var(--base); --pl-s1: rgba(255, 255, 255, 0.055); --pl-s2: rgba(255, 255, 255, 0.10); --pl-line: rgba(255, 255, 255, 0.12); --pl-ink-2: rgba(255, 255, 255, 0.72); --pl-ink-3: rgba(255, 255, 255, 0.58); --pl-r1: 12px; --pl-r2: 16px; --pl-ease: cubic-bezier(0.2, 0.8, 0.2, 1); --pl-chrome-top: max(16px, env(safe-area-inset-top)); --pl-chip-size: 40px; position: relative; width: 100%; height: 100vh; height: 100dvh; height: var(--player-vh, 100dvh); max-height: 100dvh; overflow: hidden; color: var(--ink); background: var(--player-bg); }
  /* Player v3 concept port — the WHITE FROSTED-GLASS palette, scoped to the
     player ONLY (the rest of the app keeps its tokens untouched):
     surfaces rgba(255,255,255,.82)/.94, saturate(1.5) blur(26px), dark ink
     (#0e1218 / #5b6573 / #8b95a3), hairlines rgba(12,16,24,.10), the accent
     pair the concept uses for pressed/selected states, and the dark
     progress fill (#111722). */
  .player-shell {
    --pg-glass: rgba(255, 255, 255, 0.82);
    --pg-glass-strong: rgba(255, 255, 255, 0.94);
    --pg-line: rgba(12, 16, 24, 0.1);
    --pg-line-soft: rgba(12, 16, 24, 0.07);
    --pg-ink: #0e1218;
    --pg-ink-dim: #5b6573;
    --pg-ink-deep: #8b95a3;
    --pg-accent: #ff4d7d;
    --pg-accent-ink: #c81f52;
    --pg-blur: saturate(1.5) blur(26px);
    --pg-ease: cubic-bezier(0.22, 0.61, 0.36, 1);
  }
  /* FIX 1: DARK PLAY UI — overrides the light palette with dark surfaces.
     All colours come from CSS custom properties scoped to .theme-dark so the
     light path stays byte-identical to today (no selector touches the light
     values — the dark class only OVERRIDES the same variables). */
  .player-shell.theme-dark {
    --pg-glass: rgba(8, 8, 10, 0.55);
    --pg-glass-strong: rgba(8, 8, 10, 0.72);
    --pg-line: rgba(255, 255, 255, 0.08);
    --pg-line-soft: rgba(255, 255, 255, 0.05);
    --pg-ink: #f5f5f7;
    --pg-ink-dim: #a1a1a6;
    --pg-ink-deep: #86868b;
    --pg-accent: #f5f5f7;
    --pg-accent-ink: #d1d1d6;
    --pg-blur: saturate(1.2) blur(10px);
    --pl-ink-2: rgba(245, 245, 247, 0.72);
    --pl-ink-3: rgba(245, 245, 247, 0.5);
    --pl-line: rgba(255, 255, 255, 0.08);
    --pl-s1: rgba(255, 255, 255, 0.04);
    --pl-s2: rgba(255, 255, 255, 0.08);
  }
  /* Round 58 (J2) — the player SURFACE owns the pointer: no native context
     menu (the root's contextmenu handler preventDefaults it) and no iOS
     long-press callout / text selection on the video surface. Scoped to the
     player shell only — the rest of the site keeps the browser defaults. */
  .player-shell { -webkit-touch-callout: none; user-select: none; -webkit-user-select: none; }
  /* Round 52 (F3) — the shared --pl-chrome-top / --pl-chip-size GEOMETRY tokens:
     the native back chip (below) and PlayerControls' top utility chips BOTH
     derive their top offset and chip size from these custom properties, so
     the two rows share ONE vertical reference — same top offset, same
     height, optically centred in BOTH portrait and landscape. The viewport
     overrides live HERE (the single root owner), cascading into the child
     component: ≥900px grows the chips (and the back chip) to 44px; ≤640px
     portrait compacts both to 36px at the 12px top floor; the landscape
     phone block below drops the shared top offset to the 6px corner floor
     for BOTH rows at once (was: the back chip sat at 6px/40px while the
     utility chips stayed at 16px/40px — the back chip floated ~10px HIGH).
     No per-control magic numbers anywhere else. */
  .player-shell.landscape-mode { height: var(--player-vh, 100dvh); --pl-toast-lift: 84px; }
  /* portrait phones with a compact control row */
  @media (max-width: 640px) { .player-shell { --pl-toast-lift: 96px; } }
  /* Round 51 (Phase 4 — preferences): the --pl-* tokens live here, so the
     user-preference media queries override them at the ROOT and every
     descendant (chips, buttons, timeline, paused cards) follows — no
     duplicated magic numbers. Reduced transparency → the chip surfaces
     become SOLID (no translucency); more contrast → the hairline bumps and
     the secondary ink goes 100% white. (E4: --pl-ink-3 was raised from 0.50
     to 0.58 above — tertiary text over the bottom scrim clears 4.5:1
     against the scrim's dark end while the chip values stay legible.) */
  @media (prefers-reduced-transparency: reduce) {
    .player-shell { --pl-s1: rgba(24, 24, 27, 0.9); --pl-s2: rgba(36, 36, 41, 0.95); }
  }
  @media (prefers-contrast: more) {
    .player-shell { --pl-line: rgba(255, 255, 255, 0.28); --pl-ink-2: #ffffff; }
  }

  /* Stage: fills the ENTIRE shell — no header/footer space consumed.
     MAVP-4 Issue 2: the viewport inside the stage gets a DEFINITE grid
     (minmax(0,1fr) tracks) so the iframe/video `height: 100%` always
     resolves against a definite grid area — the legacy in-flow
     `aspect-ratio: 16/9` embed rule (PlayerViewport) can no longer win
     during intrinsic sizing and collapse the embed into a letterboxed box
     with shell-painted bands around it (the reported portrait black
     space). The provider keeps its OWN presentation inside the full-viewport
     iframe (no stretch, no crop, object-fit untouched). */
  .stage-wrap { position: absolute; inset: 0; display: grid; place-items: center; overflow: hidden; }
  .stage-wrap :global(.viewport) { width: 100%; height: 100%; min-height: 0; max-height: none; border-radius: 0; box-shadow: none; display: grid; grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(0, 1fr); }
  .stage-wrap :global(.viewport.embed) { width: 100%; }
  .stage-wrap :global(.viewport iframe), .stage-wrap :global(.viewport video) { width: 100%; height: 100%; }
  /* MAVP-4 Issue 2: inside the fullscreen shell the embed iframe is an
     explicit full-viewport surface — the legacy detail-page-era
     `aspect-ratio: 16/9` (PlayerViewport) is neutralized HERE so the
     sizing model is explicit and order-independent, and the provider's own
     aspect handling is preserved inside the iframe. */
  .stage-wrap :global(.viewport.embed iframe) { aspect-ratio: auto; height: 100%; min-height: 0; }
  /* MAVP-5 RC-1: the embed iframe box is EXPLICITLY bounded on both axes —
     width:100%/height:100% size it to the stage, and the max-* invariants
     guarantee the box can never exceed the stage even if a future rule
     reintroduces intrinsic sizing pressure (the provider's OWN presentation
     inside the box is untouched; no stretch, no crop — object-fit
     untouched). The unsandboxed VidRift frame renders in exactly the same
     bounded box as every other provider. */
  .stage-wrap :global(.viewport.embed iframe) { max-width: 100%; max-height: 100%; }

  /* MAVP-4 Issue 1: embed presentation veil — opaque shell-background layer
     covering the stage while the embed loads/boots. z-index sits BETWEEN the
     iframe (z-1) and the message/loading cards (z-7); pointer-events:none
     keeps the provider interactable (tap = reveal signal). */
  .embed-veil { position: absolute; z-index: 6; inset: 0; background: var(--player-bg, var(--base)); pointer-events: none; }
  /* 2026-12-29 — hdplay4u.net share-icon mask (see the markup comment). Sits
     above the iframe (z 11), below our own chips (z 12). */
  .embed-share-mask {
    position: absolute; z-index: 11;
    top: 0; right: 0;
    width: 76px; height: 76px;
    background: var(--player-bg, #000);
    border-bottom-left-radius: 20px;
    pointer-events: auto;
  }

  /* Back FAB — top-left overlay, translucent, safe-area aware.
     MAVP-2 Phase 4/5: a per-source Back-button placement (Admin "Player
     Controls Position" → Back control) is applied as an inline style and
     overrides the top/left/bottom/right defaults below; the DEFAULTS (and
     every source without a custom profile) keep the safe-area-aware
     top-left placement exactly as shipped. */
  .back-fab { position: absolute; z-index: 12; top: max(12px, env(safe-area-inset-top)); left: max(12px, env(safe-area-inset-left)); display: grid; place-items: center; width: 37px; height: 37px; border: 1px solid var(--pg-line, rgba(12, 16, 24, 0.1)); border-radius: 50%; color: var(--pg-ink, #0e1218); background: var(--pg-glass, rgba(255, 255, 255, 0.82)); cursor: pointer; backdrop-filter: var(--pg-blur, saturate(1.5) blur(26px)); -webkit-backdrop-filter: var(--pg-blur, saturate(1.5) blur(26px)); box-shadow: 0 18px 44px -26px rgba(0, 0, 0, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.6); visibility: visible; transition: opacity var(--motion-normal) var(--ease-out), transform var(--motion-normal) var(--ease-out), background var(--motion-fast) var(--ease-out), visibility 0s linear 0s; }
  .back-fab:hover { background: var(--pg-glass-strong, rgba(255, 255, 255, 0.94)); }
  .back-fab:focus-visible { outline: 2px solid var(--pg-accent-ink, #c81f52); outline-offset: 2px; }
  .back-fab:active { transform: scale(.94); }
  /* Round 51 (approved-concept fix C3) — the NATIVE player's back control
     matches the chip system: a square (radius 12) on the SAME --pl-* surface
     tokens the chips use (defined on .player-shell above so the back button
     and PlayerControls' chips share ONE set of values — no duplicated magic
     numbers), icon 18px at 1.5 stroke, hover → s2, no blur (the popover keeps
     the single blur layer). Only applied while the NATIVE player is active
     (direct type) — embed sources keep the circular translucent FAB above
     and the embed overlay is untouched. Per-source Admin size overrides
     (.custom-size, below) still win; inline placement overrides keep winning
     over everything.
     Round 52 (F3) — the TOP offset and SIZE derive from the shared
     --pl-chrome-top / --pl-chip-size geometry tokens (same values the utility
     chips consume), so the back chip's vertical centre equals the utility
     chips' vertical centre — same top offset, same height — in both portrait
     and landscape. */
  .back-fab.native { top: var(--pl-chrome-top, max(16px, env(safe-area-inset-top))); left: max(16px, env(safe-area-inset-left)); width: var(--pl-chip-size, 40px); height: var(--pl-chip-size, 40px); border-color: var(--pg-line, rgba(12, 16, 24, 0.1)); border-radius: 50%; background: var(--pg-glass, rgba(255, 255, 255, 0.82)); backdrop-filter: var(--pg-blur, saturate(1.5) blur(26px)); -webkit-backdrop-filter: var(--pg-blur, saturate(1.5) blur(26px)); }
  .back-fab.native:hover, .back-fab.native:focus-visible { background: var(--pg-glass-strong, rgba(255, 255, 255, 0.94)); }
  .back-fab.native:focus-visible { outline: 2px solid var(--pg-accent-ink, #c81f52); outline-offset: 2px; }
  /* MAVP-3 Issue 5: per-source Back-button SIZE (Admin "Player Controls
     Position" → size, px). The custom-size class is applied ONLY when the
     active source configures a size, so sources without custom sizing keep
     the stylesheet defaults byte-identically (including the compact
     landscape-phone media query below). The icon scales proportionally
     (20/44 = the shipped default ratio). */
  .back-fab.custom-size { width: var(--back-fab-size, 37px); height: var(--back-fab-size, 37px); }
  .back-fab.custom-size :global(svg) { width: calc(var(--back-fab-size, 37px) * 0.4545); height: calc(var(--back-fab-size, 37px) * 0.4545); }
  /* FAB auto-hide: hidden state is opacity:0 + visibility:hidden + pointer-events:none.
     The visibility transition has a delay matching the opacity fade so the FAB
     stays visible during the fade-out, then becomes invisible + non-interactive
     after the fade completes. When revealing, visibility flips back instantly. */
  .player-shell.controls-hidden .back-fab { opacity: 0; visibility: hidden; pointer-events: none; transition: opacity var(--motion-normal) var(--ease-out), transform var(--motion-normal) var(--ease-out), background var(--motion-fast) var(--ease-out), visibility 0s linear var(--motion-normal); }
  /* Player v3 (settings sheet · Aspect ratio): letterbox the DIRECT video to
     the chosen aspect. The override is scoped to the aspect class on the
     player root + the stage's video element ONLY (embeds own their surface —
     the iframe is untouched). Default 'original' applies none of these.
     The video keeps object-fit: contain so it never distorts; the
     aspect-ratio + width:auto + height:100% pillarbox/letterbox it within
     the full-viewport stage. */
  .player-shell.aspect-169 .stage-wrap :global(.viewport video) { width: auto; height: 100%; aspect-ratio: 16 / 9; max-width: 100%; margin: auto; }
  .player-shell.aspect-43 .stage-wrap :global(.viewport video) { width: auto; height: 100%; aspect-ratio: 4 / 3; max-width: 100%; margin: auto; }
  .player-shell.aspect-239 .stage-wrap :global(.viewport video) { width: auto; height: 100%; aspect-ratio: 2.39 / 1; max-width: 100%; margin: auto; }

  /* Direct source controls overlay — auto-hiding full-shell control surface.
     Player V2 corrections: the overlay covers the ENTIRE shell (the approved
     layout's three zones — top-right utilities, center cluster, bottom zone —
     all position against it). It is pointer-transparent; PlayerControls'
     zones re-enable pointer events for their interactive children, so taps
     that miss every control still reach the video surface (gestures, reveal). */
  .direct-controls-overlay { position: absolute; z-index: 10; inset: 0; opacity: 1; transition: opacity var(--motion-normal) var(--ease-out); pointer-events: none; }
  .direct-controls-overlay:not(.visible) { opacity: 0; pointer-events: none; }
  .direct-controls-overlay:not(.visible) :global(*) { pointer-events: none !important; }

  /* Player redesign bottom-right control group — Landscape FAB + Episodes
     pill. Bottom-right by default (safe-area aware); the Admin's per-source
     "Player Controls Position" config overrides the offset via inline style
     (viewport-relative percentages, see player-controls-position.ts). */
  .control-fab-group { position: absolute; z-index: 12; bottom: max(16px, env(safe-area-inset-bottom)); right: max(16px, env(safe-area-inset-right)); display: flex; flex-direction: column; align-items: flex-end; gap: 8px; visibility: visible; transition: opacity var(--motion-normal) var(--ease-out), visibility 0s linear 0s; }
  .control-fab-group:not(.visible) { opacity: 0; visibility: hidden; pointer-events: none; transition: opacity var(--motion-normal) var(--ease-out), visibility 0s linear var(--motion-normal); }
  .player-shell.controls-hidden .control-fab-group { opacity: 0; visibility: hidden; pointer-events: none; transition: opacity var(--motion-normal) var(--ease-out), visibility 0s linear var(--motion-normal); }

  /* Landscape/fullscreen control — the group's primary FAB (48px touch
     target, spec range 44–48). Distinct orientation states: Maximize2 when
     entering landscape, Minimize2 when returning to portrait; the fullscreen
     state itself is browser-synced via the fullscreenchange listener. */
  .control-fab { display: grid; place-items: center; width: 37px; height: 37px; border: 1px solid var(--line-strong); border-radius: 50%; color: #fff; background: #0d0d0d; cursor: pointer; backdrop-filter: blur(12px); box-shadow: 0 4px 16px rgba(0,0,0,.4); transition: background var(--motion-fast) var(--ease-out), transform var(--motion-fast) var(--ease-out); }
  .control-fab:hover, .control-fab:focus-visible { background: #1a1a1a; border-color: var(--accent); }
  .control-fab:active { transform: scale(.93); }
  /* MAVP-3 Issue 5: per-source Landscape-button SIZE (px). Same pattern as
     the Back FAB — applied only when configured (22/48 = the shipped icon
     ratio); the Episodes pill in the same group is never resized. */
  .control-fab.custom-size { width: var(--landscape-fab-size, 37px); height: var(--landscape-fab-size, 37px); }
  .control-fab.custom-size :global(svg) { width: calc(var(--landscape-fab-size, 37px) * 0.4583); height: calc(var(--landscape-fab-size, 37px) * 0.4583); }

  /* Source chip — slim vertical control attached to the right edge around the
     vertical centre (Rivestream reference). MAVP-2 Phase 2: the CLOSED chip
     paints ONLY the ~5px bar — the dark translucent surface lives on the BAR
     (and the hover label pill), not on the button, so there is no wide
     translucent slab beside the edge. The button stays a transparent ≥44×64
     hit area (touch target preserved without visual bulk). Hover/focus
     reveals the ACTIVE source's name leftward, ellipsis-truncated at a
     bounded max-width so long names can never expand the chip or push other
     controls off-screen (the chip is absolutely positioned and expands
     leftward only — no layout shift possible). z-index below sheets (20/21);
     the chip NEVER blocks provider controls — it hugs the edge and hides
     with the other Mavero controls. */
  .source-chip { position: absolute; z-index: 12; top: 50%; right: 0; transform: translateY(-50%); display: flex; align-items: center; justify-content: flex-end; min-width: 44px; min-height: 64px; padding: 0; border: 0; background: transparent; cursor: pointer; visibility: visible; transition: opacity var(--motion-normal) var(--ease-out), visibility 0s linear 0s; }
  .source-chip-bar { flex: 0 0 auto; width: 5px; height: 56px; border-radius: 999px 0 0 999px; background: var(--accent); box-shadow: inset 0 0 0 1px var(--accent-strong); backdrop-filter: blur(12px); transition: background var(--motion-fast) var(--ease-out), box-shadow var(--motion-fast) var(--ease-out); }
  .source-chip-label { overflow: hidden; max-width: 0; opacity: 0; white-space: nowrap; text-overflow: ellipsis; font: inherit; font-size: .6rem; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; color: var(--accent); background: var(--accent-soft); border: 1px solid var(--accent-soft); border-right: 0; border-radius: 10px 0 0 10px; padding: 0 0 0 0; backdrop-filter: blur(12px); transition: max-width var(--motion-fast) var(--ease-out), opacity var(--motion-fast) var(--ease-out), padding var(--motion-fast) var(--ease-out); }
  .source-chip:hover .source-chip-bar, .source-chip:focus-visible .source-chip-bar { background: var(--accent-strong); box-shadow: inset 0 0 0 1px var(--accent); }
  .source-chip:hover .source-chip-label, .source-chip:focus-visible .source-chip-label { max-width: min(42vw, 220px); opacity: 1; padding: 12px 0 12px 14px; margin-right: 6px; }
  .source-chip:active .source-chip-bar { background: var(--accent-strong); }
  .player-shell.controls-hidden .source-chip { opacity: 0; visibility: hidden; pointer-events: none; transition: opacity var(--motion-normal) var(--ease-out), visibility 0s linear var(--motion-normal); }

  /* MAVP-5 (Issue 4): LEFT-edge episode chip — the exact mirror of the
     source chip (same bar + hover-label design system, same ≥44×64 hit
     area, same auto-hide participation, same z-index layering). Attached to
     the LEFT edge at the vertical centre; the hover label expands RIGHTWARD
     (bounded max-width, ellipsis) so it can never push other controls or
     overflow the viewport.
     MAVP-6 (Issues 2+3): the chip is FIXED like the source chip — no
     per-source position config or size override exists anymore; both edge
     chips share the identical vertical reference (top:50% +
     translateY(-50%), 64px hit area, 56px bar) and are vertically aligned
     BY CONSTRUCTION in both orientations. Movies never render it (no
     episodes). */
  .episode-chip { position: absolute; z-index: 12; top: 50%; left: 0; transform: translateY(-50%); display: flex; align-items: center; justify-content: flex-start; min-width: 44px; min-height: 64px; padding: 0; border: 0; background: transparent; cursor: pointer; visibility: visible; transition: opacity var(--motion-normal) var(--ease-out), visibility 0s linear 0s; }
  .episode-chip-bar { flex: 0 0 auto; width: 5px; height: 56px; border-radius: 0 999px 999px 0; background: var(--accent); box-shadow: inset 0 0 0 1px var(--accent-strong); backdrop-filter: blur(12px); transition: background var(--motion-fast) var(--ease-out), box-shadow var(--motion-fast) var(--ease-out); }
  .episode-chip-label { overflow: hidden; max-width: 0; opacity: 0; white-space: nowrap; text-overflow: ellipsis; font: inherit; font-size: .6rem; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; color: var(--accent); background: var(--accent-soft); border: 1px solid var(--accent-soft); border-left: 0; border-radius: 0 10px 10px 0; padding: 0 0 0 0; backdrop-filter: blur(12px); transition: max-width var(--motion-fast) var(--ease-out), opacity var(--motion-fast) var(--ease-out), padding var(--motion-fast) var(--ease-out); }
  .episode-chip:hover .episode-chip-bar, .episode-chip:focus-visible .episode-chip-bar { background: var(--accent-strong); box-shadow: inset 0 0 0 1px var(--accent); }
  .episode-chip:hover .episode-chip-label, .episode-chip:focus-visible .episode-chip-label { max-width: min(42vw, 220px); opacity: 1; padding: 12px 14px 12px 0; margin-left: 6px; }
  .episode-chip:active .episode-chip-bar { background: var(--accent-strong); }
  .player-shell.controls-hidden .episode-chip { opacity: 0; visibility: hidden; pointer-events: none; transition: opacity var(--motion-normal) var(--ease-out), visibility 0s linear var(--motion-normal); }

  /* MAVP-5 (Issue 4): the staggered-unfold `.fab-item` pill styles were
     removed together with the Episodes pill (its entry point is now the
     dedicated left-edge episode chip above). */

  /* Player UI V2 (Part 1, Phase 2A): simulated brightness overlay. Covers the
     stage only (z between the viewport and the message cards), pointer-
     transparent, and its opacity is driven inline from the gesture state. */
  .brightness-overlay { position: absolute; z-index: 5; inset: 0; background: #000; pointer-events: none; transition: opacity 80ms linear; }

  /* Player UI V2 (Part 1, Phase 2A/2B): compact transient gesture indicator —
     round 53 (F1a) — the HUD is its OWN pill, horizontally CENTRED and
     positioned BELOW the top control row (its TOP edge = the top row's
     bottom + 12px, derived from the shared --pl-chrome-top +
     --pl-chip-size geometry tokens so it tracks the chips row at EVERY
     viewport and never overlaps a control), max-width 260px, height 40px,
     radius 12, glass surface, icon + 4px bar + percentage. It fades out
     (~600ms after the gesture ends) via the .fading opacity transition.
     aria-hidden (the polite announcement lives in the sr-only live region
     below). */
  /* round 60 — the transient pills sit ABOVE the bottom control bar, never over
     the title/metadata block (the reported portrait overlap). --pl-toast-lift is
     the control-bar clearance: bottom-zone padding + one control row. */
  /* Fix 4 — the gesture HUD joins the player glass language: light
     translucent pill, blurred, dark ink, thin track + solid thumb, mono
     percentage. Same radius + shadow as the control bar. Behaviour/timing
     unchanged. */
  .gesture-indicator { position: absolute; z-index: 8; top: auto; bottom: calc(env(safe-area-inset-bottom, 0px) + var(--pl-toast-lift, 104px)); left: 50%; transform: translateX(-50%); display: flex; align-items: center; gap: 8px; height: 40px; max-width: 260px; box-sizing: border-box; padding: 0 14px; border: 1px solid var(--pg-line, rgba(12, 16, 24, 0.1)); border-radius: 999px; color: var(--pg-ink, #0e1218); background: var(--pg-glass, rgba(255, 255, 255, 0.82)); box-shadow: 0 18px 44px -26px rgba(0, 0, 0, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.6); backdrop-filter: var(--pg-blur, saturate(1.5) blur(26px)); -webkit-backdrop-filter: var(--pg-blur, saturate(1.5) blur(26px)); pointer-events: none; transition: opacity 180ms var(--pg-ease, ease-out); }
  .gesture-indicator.fading { opacity: 0; }
  /* Round 58 (J1) — the server-fallback notice: the SAME top-center pill
     language (below the top control row, glass surface, pointer-transparent),
     a quiet single line that lingers ~3.6s and fades out over ~400ms. */
  .server-fallback-notice { position: absolute; z-index: 8; top: auto; bottom: calc(env(safe-area-inset-bottom, 0px) + var(--pl-toast-lift, 104px)); left: 50%; transform: translateX(-50%); display: flex; align-items: center; min-height: 34px; max-width: min(320px, calc(100vw - 32px)); box-sizing: border-box; padding: 4px 14px; border: 1px solid var(--pg-line, rgba(12, 16, 24, 0.1)); border-radius: 999px; color: var(--pg-ink, #0e1218); background: var(--pg-glass, rgba(255, 255, 255, 0.82)); box-shadow: 0 18px 44px -26px rgba(0, 0, 0, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.6); backdrop-filter: var(--pg-blur, saturate(1.5) blur(26px)); -webkit-backdrop-filter: var(--pg-blur, saturate(1.5) blur(26px)); font-size: .72rem; font-weight: 600; line-height: 1.3; text-align: center; pointer-events: none; transition: opacity 400ms var(--pg-ease, ease-out); }
  .server-fallback-notice.fading { opacity: 0; }
  /* Player V2 corrections: double-tap seek feedback — a transient direction
     pill on the tapped half of the video surface (left = rewind, right =
     forward), vertically clear of the center cluster and the bottom zone. */
  .seek-feedback { position: absolute; z-index: 8; top: 38%; display: flex; align-items: center; gap: 7px; min-height: 38px; padding: 0 14px; border: 1px solid var(--pg-line, rgba(12, 16, 24, 0.1)); border-radius: 999px; color: var(--pg-ink, #0e1218); background: var(--pg-glass, rgba(255, 255, 255, 0.82)); box-shadow: 0 18px 44px -26px rgba(0, 0, 0, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.6); backdrop-filter: var(--pg-blur, saturate(1.5) blur(26px)); -webkit-backdrop-filter: var(--pg-blur, saturate(1.5) blur(26px)); font-size: .72rem; font-weight: 700; font-variant-numeric: tabular-nums; pointer-events: none; }
  .seek-feedback.backward { left: max(20px, env(safe-area-inset-left)); }
  .seek-feedback.forward { right: max(20px, env(safe-area-inset-right)); }
  .seek-feedback :global(svg) { color: var(--accent); }
  /* Player V2 corrections: press-and-hold 2× indicator — same top-center
     pill system as the gesture indicator, with an accent speed badge. */
  .hold-indicator .hold-badge { display: grid; place-items: center; min-width: 30px; height: 24px; border-radius: 999px; color: #000; background: var(--accent-strong); font-size: .64rem; font-weight: 800; }
  .hold-indicator .hold-copy { color: var(--ink-soft); font-size: .6rem; }
  .gesture-indicator-bar { position: relative; overflow: hidden; width: 96px; height: 4px; border-radius: 999px; background: rgba(255,255,255,.18); }
  .gesture-indicator-bar > span { position: absolute; inset: 0 auto 0 0; border-radius: inherit; background: var(--accent); transition: width 60ms linear; }
  .gesture-indicator-value { min-width: 34px; color: var(--ink-soft); font-family: 'Inter', ui-sans-serif, system-ui, sans-serif; font-size: .6rem; text-align: right; font-variant-numeric: tabular-nums; }
  .gesture-announcement { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); clip-path: inset(50%); white-space: nowrap; }

  /* Player UI V2 (Part 1, Phase 3B): compact Skip Intro action — bottom-right,
     above the control row, visually quiet. Rendered only while the playhead
     is inside a verified intro segment. */
  .skip-intro-button { position: absolute; z-index: 11; right: max(18px, env(safe-area-inset-right)); bottom: 92px; min-height: 38px; padding: 0 16px; border: 1px solid var(--pg-line, rgba(12, 16, 24, 0.1)); border-radius: 999px; color: var(--pg-ink, #0e1218); background: var(--pg-glass, rgba(255, 255, 255, 0.82)); cursor: pointer; font: inherit; font-size: .66rem; font-weight: 600; letter-spacing: .02em; box-shadow: var(--shadow-lg); backdrop-filter: blur(18px); transition: border-color var(--motion-fast) var(--ease-out), background var(--motion-fast) var(--ease-out), transform var(--motion-fast) var(--ease-out); }
  .skip-intro-button:hover, .skip-intro-button:focus-visible { border-color: var(--accent); background: var(--accent-soft); }
  .skip-intro-button:active { transform: scale(.97); }

  /* Player UI V2 (Part 1, Phase 2C): persistent unlock FAB — top-right,
     safe-area aware, always visible while locked (independent of the
     auto-hide cycle). */
  /* Player v3 (lock): the ALWAYS-TAPPABLE Unlock pill — frosted glass, dark
     ink, open-padlock icon + label. Top-right, above every other chrome
     layer (z 14 — above the control surface and the back FAB; the scrim in
     the control layer is z 20 INSIDE the z 10 stacking context, so the pill
     stays clickable even while a sheet is open). Independent of the
     auto-hide cycle: locking can never strand the user. */
  .unlock-pill { position: absolute; z-index: 14; top: max(12px, env(safe-area-inset-top)); right: max(12px, env(safe-area-inset-right)); display: flex; align-items: center; gap: 8px; padding: 9px 16px 9px 12px; border: 1px solid var(--pg-line, rgba(12, 16, 24, 0.1)); border-radius: 999px; color: var(--pg-ink, #0e1218); background: var(--pg-glass-strong, rgba(255, 255, 255, 0.94)); cursor: pointer; font: inherit; font-size: 12px; font-weight: 650; backdrop-filter: var(--pg-blur, saturate(1.5) blur(26px)); -webkit-backdrop-filter: var(--pg-blur, saturate(1.5) blur(26px)); box-shadow: 0 18px 44px -26px rgba(0, 0, 0, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.6); transition: transform 0.18s var(--pg-ease, ease-out), background 0.18s var(--pg-ease, ease-out); }
  .unlock-pill:hover { background: var(--pg-glass-strong, rgba(255, 255, 255, 0.94)); transform: translateY(-1px); }
  .unlock-pill:focus-visible { outline: 2px solid var(--pg-accent-ink, #c81f52); outline-offset: 2px; }
  .unlock-pill:active { transform: scale(0.96); }
  /* The concept's lock hint — a small mono line above the bar area. */
  .lock-hint { position: absolute; z-index: 6; left: 50%; bottom: calc(env(safe-area-inset-bottom, 0px) + 76px); transform: translateX(-50%); font-family: 'Azeret Mono', ui-monospace, monospace; font-size: 10px; letter-spacing: 0.16em; text-transform: uppercase; color: rgba(255, 255, 255, 0.65); pointer-events: none; }

  /* Player UI V2 (Part 1, Phase 2C): while touch-locked the Back FAB stays
     reachable (essential navigation is never blocked) even though the rest of
     the controls are suppressed. Rule placed after the controls-hidden rule
     so it wins the cascade. */
  .player-shell.touch-locked .back-fab { opacity: 1; visibility: visible; pointer-events: auto; }

  /* Overlay cards (error/completion/loading) — all centered in the
     playback viewport (stage-wrap). Focused fixes Issue 3 (2026-10):
     the LOADING card rejoins the centered group — it is now CENTERED
     in the playback viewport (top: 50%; left: 50%; translate(-50%, -50%))
     so it is positioned relative to the ACTUAL playback viewport, not
     at an arbitrary top offset. The previous top-center placement
     produced the screenshot's "Loading player…" card near the top of
     the screen with a SEPARATE oversized dark empty-orb in the middle
     of the empty viewport — two competing loading indicators. The
     empty-orb is now retired in PlayerViewport; the loading card is
     the SINGLE coherent loading presentation.

     z-index 7 keeps the loading card ABOVE the media surface
     (z-index 1) and BELOW the actionable player controls
     (z-index 10/12 — back/lock/subtitle/quality/fullscreen). The
     loading card therefore never covers those controls — it sits
     beneath them in the cascade. */
  .message-card, .completion-card { position: absolute; z-index: 7; right: 50%; bottom: 50%; display: flex; align-items: center; gap: 12px; max-width: min(590px, calc(100% - 36px)); transform: translate(50%, 50%); border: 1px solid var(--pg-line, rgba(12, 16, 24, 0.1)); border-radius: var(--radius-md); padding: 15px 16px; color: var(--pg-ink, #0e1218); background: var(--pg-glass, rgba(255, 255, 255, 0.82)); box-shadow: 0 18px 44px -26px rgba(0, 0, 0, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.6); backdrop-filter: var(--pg-blur, saturate(1.5) blur(26px)); -webkit-backdrop-filter: var(--pg-blur, saturate(1.5) blur(26px)); }
  .message-card strong { display: block; font-size: .75rem; }
  .message-card p { margin: 5px 0 0; color: var(--muted); font-size: .66rem; line-height: 1.45; }
  /* Part A — castHint banner: transient, non-blocking, auto-hides in 3s. */
  .cast-hint-banner { position: absolute; z-index: 8; top: calc(env(safe-area-inset-top, 0px) + 12px); left: 50%; transform: translateX(-50%); display: flex; align-items: center; gap: 8px; max-width: min(360px, calc(100vw - 32px)); padding: 6px 14px; border: 1px solid var(--pg-line, rgba(12, 16, 24, 0.1)); border-radius: 999px; color: var(--pg-ink, #0e1218); background: var(--pg-glass, rgba(255, 255, 255, 0.82)); box-shadow: 0 18px 44px -26px rgba(0, 0, 0, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.6); backdrop-filter: var(--pg-blur, saturate(1.5) blur(26px)); -webkit-backdrop-filter: var(--pg-blur, saturate(1.5) blur(26px)); font-size: .72rem; font-weight: 600; pointer-events: auto; }
  .cast-hint-dismiss { background: none; border: none; color: var(--muted); font-size: 1rem; cursor: pointer; padding: 0 2px; line-height: 1; }
  .cast-hint-dismiss:hover { color: var(--ink); }
  /* Part A — sourceError banner: compact, recoverable, player stays alive. */
  .source-error-banner { position: absolute; z-index: 7; left: 50%; bottom: calc(env(safe-area-inset-bottom, 0px) + 72px); transform: translateX(-50%); display: flex; flex-direction: column; gap: 6px; max-width: min(420px, calc(100vw - 32px)); padding: 10px 14px; border: 1px solid var(--pg-line, rgba(12, 16, 24, 0.1)); border-radius: var(--radius-md); color: var(--pg-ink, #0e1218); background: var(--pg-glass, rgba(255, 255, 255, 0.82)); box-shadow: 0 18px 44px -26px rgba(0, 0, 0, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.6); backdrop-filter: var(--pg-blur, saturate(1.5) blur(26px)); -webkit-backdrop-filter: var(--pg-blur, saturate(1.5) blur(26px)); font-size: .72rem; }
  .source-error-actions { display: flex; gap: 8px; }
  .message-icon { display: grid; flex: 0 0 34px; place-items: center; width: 34px; height: 34px; border-radius: var(--radius-sm); color: var(--ink-soft); background: var(--accent-soft); }
  .message-actions { display: flex; gap: 6px; margin-left: auto; }
  .small-button { display: inline-flex; align-items: center; gap: 6px; min-height: 34px; border: 1px solid var(--line-strong); border-radius: var(--radius-sm); padding: 0 12px; color: var(--ink); background: var(--accent-soft); cursor: pointer; font: inherit; font-size: .62rem; white-space: nowrap; }
  .small-button.secondary { border-color: var(--line); background: rgba(255,255,255,.04); }
  .completion-card { color: var(--ink-soft); flex-direction: column; gap: 10px; }
  .completion-actions { display: flex; gap: 9px; flex-wrap: wrap; justify-content: center; }
  .completion-button { display: inline-flex; align-items: center; gap: 7px; min-height: 38px; padding: 0 16px; border: 1px solid rgba(255, 255, 255, 0.2); background: rgba(255, 255, 255, 0.1); color: var(--ink); border-radius: 999px; font: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer; transition: background var(--motion-fast) var(--ease-out), transform var(--motion-fast) var(--ease-out); }
  .completion-button:hover { background: rgba(255, 255, 255, 0.18); }
  .completion-button:active { transform: scale(0.97); }
  .completion-button:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
  .completion-button.primary { background: var(--pg-accent, #ff4d7d); border-color: var(--pg-accent, #ff4d7d); color: #fff; }
  .completion-button.primary:hover { background: #ff3a6e; }
  /* Focused fixes Issue 3 (2026-10): the loading indicator is the
     SINGLE coherent loading presentation — centered in the playback
     viewport (stage-wrap). It represents source resolution / player
     initialization / stream start ONLY — active buffering after
     playback already started is the viewport's corner 'Buffering…'
     note (no two overlapping loading indicators). The empty-orb that
     used to render in PlayerViewport during the no-source state is
     retired so the loading card alone owns the loading surface.
     Round 54 (G3) — the compact GLASS card: radius 16, background
     rgba(18,18,20,0.86), 1px rgba(255,255,255,0.12) border, blur 18px,
     padding 18px 22px, soft layered shadow — NO full-screen dark
     overlay, just the card. The status strings + the error state's
     copy/handlers are untouched. */
  /* Part 2 — the mockup's BORDERLESS spinner layer: NO card box, NO border —
     a centred two-arc spinner (one white arc, one pink arc, ~54px; ~38px for
     buffering) with a small mono, letter-spaced label underneath, over a soft
     radial darkening of the video. The old bordered loading-card + buffering-
     card styles are retired. */
  /* Part 2/Fix 3 — the borderless spinner layer: ONE centred flex column
     (ring + fixed 13px gap + label), dead-centre in every viewport. No
     absolute offsets, no percentage tweaks. */
  .spinner-layer { position: absolute; inset: 0; z-index: 7; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 13px; pointer-events: none; background: radial-gradient(60% 60% at 50% 50%, rgba(0, 0, 0, 0.35), rgba(0, 0, 0, 0.08)); }
  .spinner-ring { position: relative; width: 54px; height: 54px; }
  .spinner-ring span { position: absolute; inset: 0; border-radius: 50%; border: 3px solid transparent; }
  .spinner-ring span:nth-child(1) { border-top-color: #fff; animation: spin 0.85s linear infinite; }
  .spinner-ring span:nth-child(2) { inset: 8px; border-bottom-color: var(--pg-accent, #ff4d7d); animation: spin 1.15s linear infinite reverse; }
  .spinner-ring.small { width: 38px; height: 38px; }
  .spinner-ring.small span:nth-child(2) { inset: 6px; }
  .spinner-label { font-family: 'Azeret Mono', ui-monospace, monospace; font-size: 10.5px; letter-spacing: 0.16em; text-transform: uppercase; color: rgba(255, 255, 255, 0.8); }
  /* Part 3 — the mockup's error overlay: a small circular mark (pink tint,
     warning glyph), "This source isn't playing", a one-line reason, two
     buttons (primary pink Retry + outline Switch source). Centred, over a
     darkened scrim. */
  .error-overlay { position: absolute; inset: 0; z-index: 7; display: grid; place-items: center; padding: 22px; background: linear-gradient(180deg, rgba(6, 7, 10, 0.68), rgba(6, 7, 10, 0.88)); }
  .error-card { max-width: 400px; text-align: center; display: flex; flex-direction: column; align-items: center; gap: 12px; color: var(--ink, #eef1f6); }
  .error-mark { width: 44px; height: 44px; border-radius: 50%; display: grid; place-items: center; background: rgba(255, 77, 125, 0.14); border: 1px solid rgba(255, 77, 125, 0.32); color: var(--pg-accent, #ff4d7d); }
  .error-title { font-size: 17px; font-weight: 600; color: #fff; }
  .error-reason { font-size: 13px; color: rgba(255, 255, 255, 0.7); line-height: 1.55; max-width: 36ch; }
  .error-actions { display: flex; gap: 9px; margin-top: 4px; flex-wrap: wrap; justify-content: center; }
  .error-button { display: inline-flex; align-items: center; gap: 7px; min-height: 38px; padding: 0 15px; border: 1px solid rgba(255, 255, 255, 0.2); background: rgba(255, 255, 255, 0.1); color: #fff; border-radius: 999px; font: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer; transition: background 0.18s var(--pg-ease, ease-out), transform 0.18s var(--pg-ease, ease-out); }
  .error-button:hover { background: rgba(255, 255, 255, 0.18); }
  .error-button:active { transform: scale(0.97); }
  .error-button:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
  .error-button.primary { background: var(--pg-accent, #ff4d7d); border-color: var(--pg-accent, #ff4d7d); color: #fff; }
  .error-button.primary:hover { background: #ff3a6e; }
  :global(.spin) { animation: spin 1s linear infinite; }

  /* Source/episode sheets — responsive surfaces.
     Round 59 (K2): the SOURCE sheet is the exact MIRROR of the episode sheet
     — a right-side 360px glass drawer at EVERY viewport (the episode sheet
     opens from the left; the source sheet opens from the right). One rule
     for every size: the old full-width base panel AND the ≥900px override
     are replaced by this single right-drawer rule. Based on actual viewport
     width (matchMedia), NOT landscapeMode. */
  .sheet-overlay { position: absolute; z-index: 20; inset: 0; background: rgba(0,0,0,.4); backdrop-filter: blur(2px); }
  /* Round 59 (K2) — the source sheet as the episode sheet's RIGHT twin:
     top/bottom/right float max(12px, safe-area), left auto, width
     min(360px, calc(100vw - 24px)), radius 20, the same glass surface
     (rgba(16,16,18,0.92), 1px rgba(255,255,255,0.12) border, ONE 24px
     blur, layered shadow), internal list scroll, slide-in from the RIGHT
     (the slide-right keyframe below — the episode sheet's sheet-left twin). */
  .source-sheet { position: absolute; z-index: 21; top: max(12px, env(safe-area-inset-top)); bottom: max(12px, env(safe-area-inset-bottom)); right: max(12px, env(safe-area-inset-right)); left: auto; width: min(360px, calc(100vw - 24px)); max-height: none; overflow: hidden; display: flex; flex-direction: column; border: 1px solid var(--pg-line, rgba(12, 16, 24, 0.1)); border-radius: 20px; background: var(--pg-glass-strong, rgba(255, 255, 255, 0.94)); box-shadow: 0 30px 70px -30px rgba(0, 0, 0, 0.75), inset 0 1px 0 rgba(255, 255, 255, 0.7); backdrop-filter: var(--pg-blur, saturate(1.5) blur(26px)); -webkit-backdrop-filter: var(--pg-blur, saturate(1.5) blur(26px)); color: var(--pg-ink, #0e1218); padding-bottom: 0; transform: none; animation: slide-right var(--motion-normal) var(--ease-out); }
  /* Round 57 (I5) — the head holds its size; the list takes the rest and
     scrolls INSIDE the floating panel (same contract as the episode sheet). */
  .source-sheet .sheet-head { flex: 0 0 auto; }
  .source-sheet .sheet-list { flex: 1 1 auto; min-height: 0; max-height: none; overflow-y: auto; padding-bottom: max(14px, env(safe-area-inset-bottom)); }
  .sheet-handle { width: 36px; height: 4px; margin: 8px auto 4px; border-radius: 999px; background: var(--line-strong); }
  .sheet-head { display: flex; align-items: center; justify-content: space-between; padding: 4px 18px 10px; }
  .sheet-head .eyebrow { color: var(--muted); }
  .close-button { display: grid; place-items: center; width: 34px; height: 34px; border: 1px solid var(--line); border-radius: var(--radius-sm); color: var(--muted); background: rgba(255,255,255,.04); cursor: pointer; }
  .sheet-list { display: grid; gap: 4px; padding: 0 12px 14px; }
  /* Task 6 — in-sheet season switching.

     PHASE-1 SIZING FIX (2026-10-15): the chips follow a STRICT layout
     contract so every season chip renders at the SAME height and a
     width derived ONLY from its label + padding:
       - flex: 0 0 auto — chips never grow, shrink, or share the rail's
         free space (no viewport-remainder redistribution, no flex-shrink
         compression of later seasons).
       - FIXED height (36px, box-sizing border-box) + fixed vertical
         padding 0 — a chip's height can never depend on its badge or on
         the rail's track height (the old grid-template-rows: auto auto
         1fr + implicit 4th child made the season row a 1fr track whose
         height depended on the EPISODE LIST length — chips stretched to
         hundreds of px on short lists and compressed on long ones).
       - Width comes from the "Season N" text + horizontal padding only.
         The episode COUNT is deliberately NOT rendered inside the chip
         (a 3-digit count made one chip wider than its neighbours); the
         count stays available via the chip's aria-label and in the
         sheet header for the displayed season.
       - The rail scrolls horizontally (never the page), keeps a single
         8px gap, and centers chips vertically with align-items center
         so the fixed chip height cannot stretch to the rail cross
         size. */
  .season-row {
    /* BUG 3 FIX: horizontal scroll with left/right padding so the first chip
       is never cut off. The active chip stays fully visible. */
    overflow-x: auto; flex-wrap: nowrap; -webkit-overflow-scrolling: touch; scrollbar-width: none;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 18px 10px 18px;
    flex: 0 0 auto;
    scrollbar-width: none;
    -webkit-overflow-scrolling: touch;
    overscroll-behavior-x: contain;
  }
  .season-row::-webkit-scrollbar { display: none; }
  .season-chip {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 36px;
    box-sizing: border-box;
    padding: 0 14px;
    /* Round 54 (G1) — the season chip pair: the ACTIVE chip is WHITE with
       dark text (fixes the reported white-on-white invisible label — the
       active chip used the accent fill whose text vanished against the
       glassy sheet); the INACTIVE chip is a translucent white square with
       72% white text. Both 36px tall, radius 12, 13px/600 label. */
    border: 1px solid var(--pg-line, rgba(12, 16, 24, 0.1));
    border-radius: 999px;
    background: rgba(12, 16, 24, 0.04);
    color: var(--pg-ink-dim, #5b6573);
    font-size: 13px;
    font-weight: 600;
    line-height: 1;
    cursor: pointer;
    white-space: nowrap;
    transition: background var(--motion-fast) var(--ease-out), border-color var(--motion-fast) var(--ease-out), color var(--motion-fast) var(--ease-out);
  }
  .season-chip:hover { border-color: rgba(12, 16, 24, 0.18); background: rgba(12, 16, 24, 0.08); color: var(--pg-ink, #0e1218); }
  .season-chip.active { background: var(--pg-accent, #ff4d7d); border-color: var(--pg-accent, #ff4d7d); color: #fff; }
  .season-chip:focus-visible { outline: 2px solid var(--pg-accent-ink, #c81f52); outline-offset: 2px; }
  .sheet-season-state {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    padding: 28px 12px 30px;
    color: var(--ink);
    font-size: 13px;
    opacity: 0.85;
    text-align: center;
  }
  .sheet-season-state :global(svg.spin) { animation: spin 900ms linear infinite; }
  .season-retry {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 7px 14px;
    border: 1px solid var(--line-strong);
    border-radius: 999px;
    background: transparent;
    color: var(--ink);
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }
  .season-retry:hover { border-color: var(--accent); }
  .season-retry:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .sheet-group-label { color: var(--pg-ink-deep, #8b95a3); font-family: 'Azeret Mono', ui-monospace, monospace; font-size: 9.5px; font-weight: 700; letter-spacing: 0.16em; text-transform: uppercase; padding: 10px 0 4px; border-top: 1px solid var(--pg-line-soft, rgba(12, 16, 24, 0.07)); margin-top: 6px; }
  .sheet-group-label:first-child { border-top: 0; margin-top: 0; padding-top: 0; }
  /* Round 57 (I6) — the source rows join the episode rows' sizing: ≥64px
     tall, 14px gap, 10px 14px padding. Round 59 (K2) — the per-row radius/box
     look is GONE (the episode sheet's language: no border box, a quiet white
     hover wash, the active row's stronger wash) — the hairline dividers
     above separate rows instead. The episode sheet's own overrides below
     keep their exact values. */
  .sheet-option { display: flex; align-items: center; gap: 14px; min-height: 64px; border: 0; border-radius: 12px; padding: 10px 14px; color: var(--pg-ink-dim, #5b6573); background: transparent; cursor: pointer; text-align: left; }
  .sheet-option:hover, .sheet-option:focus-visible { border-color: transparent; background: rgba(12, 16, 24, 0.06); }
  .sheet-option.active { border-color: transparent; background: rgba(255, 77, 125, 0.13); }
  .sheet-option strong, .sheet-option small { display: block; }
  .sheet-option strong { color: var(--pg-ink, #0e1218); font-size: .72rem; }
  .sheet-option small { margin-top: 4px; color: var(--pg-ink-dim, #5b6573); font-family: 'Inter', ui-sans-serif, system-ui, sans-serif; font-size: .55rem; }
  .sheet-option-row { display: flex; flex-direction: column; gap: 6px; }
  /* Round 59 (K2) — ROW DIVIDERS: the episode sheet's hairline BETWEEN rows
     (a divider never splits a source row from its SUB/DUB variant buttons —
     the variant row lives INSIDE its parent .sheet-option-row). */
  .source-sheet .sheet-list .sheet-option-row + .sheet-option-row { border-top: 1px solid var(--pg-line-soft, rgba(12, 16, 24, 0.07)); }
  .variant-row { display: flex; gap: 6px; padding: 0 12px 6px; }
  .variant-button { display: inline-flex; align-items: center; justify-content: center; min-height: 36px; min-width: 56px; padding: 0 10px; border: 1px solid var(--pg-line, rgba(12, 16, 24, 0.1)); border-radius: 999px; color: var(--pg-ink-dim, #5b6573); background: rgba(12, 16, 24, 0.04); cursor: pointer; font: inherit; font-size: .58rem; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; transition: border-color var(--motion-fast) var(--ease-out), background var(--motion-fast) var(--ease-out), color var(--motion-fast) var(--ease-out); }
  .variant-button:hover, .variant-button:focus-visible { border-color: rgba(12, 16, 24, 0.18); background: rgba(12, 16, 24, 0.08); color: var(--pg-ink, #0e1218); }
  .variant-button.active { border-color: var(--pg-accent, #ff4d7d); background: rgba(255, 77, 125, 0.13); color: var(--pg-accent-ink, #c81f52); }
  /* Round 57 (I6) — the source icon tile: a 40×40 rounded square (radius 12)
     on the translucent white surface, so the 64×64 source masters render at a
     clearly visible 30px inside it; the selected state keeps the check icon
     (18px) on the same tile. */
  .option-mark { display: grid; flex: 0 0 40px; place-items: center; width: 40px; height: 40px; border: 1px solid var(--pg-line, rgba(12, 16, 24, 0.1)); border-radius: 12px; background: rgba(12, 16, 24, 0.04); color: var(--pg-ink-dim, #5b6573); }
  .option-mark.selected { border: 1px solid var(--pg-accent-ink, #c81f52); border-radius: 12px; color: var(--pg-accent, #ff4d7d); }
  /* Round 54 (C) — Source sheet: icon only — no tile, no border. The 40px
     footprint stays so rows never shift. Scoped to .source-sheet so the other
     sheets (quality/subtitle rows, which use .option-mark for the Check glyph)
     are untouched. */
  .source-sheet .option-mark { border: 0; background: transparent; border-radius: 0; }
  .source-sheet .option-mark.selected { border: 0; background: transparent; color: var(--pg-accent, #ff4d7d); }
  .option-copy { min-width: 0; flex: 1; }
  /* Round 57 (I6) — one line per row at every width: the title row never
     wraps (flex-wrap: nowrap) and the name ellipsizes; the badges keep their
     size but gain 2px of separation (gap 6 → 8). */
  .option-title { display: flex; align-items: center; gap: 8px; flex-wrap: nowrap; min-width: 0; }
  .option-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 17px; font-weight: 600; }
  /* Task 13: user-facing source badge — visually small and secondary to the
     source name. Existing design tokens only; the amber tint re-uses the
     sheet's existing failed-state tone. */
  .source-badge { flex: 0 0 auto; border: 0; border-radius: 999px; padding: 2px 8px; color: var(--pg-ink-dim, #5b6573); font-family: 'Inter', ui-sans-serif, system-ui, sans-serif; font-size: 10px; font-weight: 700; letter-spacing: 0.06em; line-height: 1.4; text-transform: uppercase; }
  .source-badge[data-badge='ads'] { color: #fff; background: #d97706; }
  .source-badge[data-badge='ad-free'] { color: #fff; background: #16a34a; }
  /* MAVP-4 Issue 4: extensible badge VARIANTS — theme tokens only (accent
     renders on the secondary accent so 4K/Ad-Free/Ads stay visually distinct;
     the legacy single-badge rules above are kept for backward compatibility). */
  .source-badge[data-variant='accent'] { color: #fff; background: var(--pg-accent, #ff4d7d); }
  .source-badge[data-variant='positive'] { color: #fff; background: #16a34a; }
  .source-badge[data-variant='warning'] { color: #fff; background: #d97706; }
  .source-badge[data-variant='neutral'] { color: var(--pg-ink, #0e1218); background: rgba(12, 16, 24, 0.08); }
  @keyframes spin { to { transform: rotate(360deg); } }
  @keyframes sheet-up { from { transform: translateY(100%); } to { transform: translateY(0); } }

  /* MAVP-5 (Issue 4): the episode sheet opens from the LEFT at every
     viewport — a full-height drawer sliding in from the left edge with a
     consistent open/close animation, mirroring the right-edge source sheet
     on wide viewports. Same surface system (z-21, blur, border, safe-area
     bottom padding); same focus trap, Escape and focus-restore contracts.

     PHASE-1 LAYOUT FIX (2026-10-15): the sheet is now a FLEX COLUMN, not a
     3-row grid. The old `grid-template-rows: auto auto 1fr` was written
     for THREE children (handle, head, list); when the Task-6 season row
     was added the sheet gained a FOURTH child, so the grid silently
     assigned the season row to the `1fr` track and pushed the episode
     list into an IMPLICIT auto track. The season row's height then
     depended on the episode-list length (chips stretched vertically on
     short lists; the list overflowed its implicit track without
     scrolling on long ones). A flex column sizes the handle/head/season
     row to content (flex: 0 0 auto) and gives the list the remaining
     space with min-height: 0 + overflow-y: auto — the correct contract
     for BOTH three- and four-child sheets.

     Round 54 (G1) — the panel becomes the glassy sidebar surface: floating
     12px-inset drawer (safe-area aware), radius 20, background
     rgba(16,16,18,0.92), ONE backdrop blur (24px — the sheet's single blur
     layer), 1px rgba(255,255,255,0.12) border, layered shadow. */
  /* Fix 1 — the episode sheet joins the player glass language: light
     translucent surface, blurred, dark ink, hairline border. Same tokens
     as the settings/server sheets. */
  .episode-sheet { position: absolute; z-index: 21; top: max(12px, env(safe-area-inset-top)); bottom: max(12px, env(safe-area-inset-bottom)); left: max(12px, env(safe-area-inset-left)); right: auto; width: min(360px, calc(100vw - 24px)); max-height: none; overflow: hidden; display: flex; flex-direction: column; border: 1px solid var(--pg-line, rgba(12, 16, 24, 0.1)); border-radius: 20px; background: var(--pg-glass-strong, rgba(255, 255, 255, 0.94)); box-shadow: 0 30px 70px -30px rgba(0, 0, 0, 0.75), inset 0 1px 0 rgba(255, 255, 255, 0.7); backdrop-filter: var(--pg-blur, saturate(1.5) blur(26px)); -webkit-backdrop-filter: var(--pg-blur, saturate(1.5) blur(26px)); color: var(--pg-ink, #0e1218); padding-bottom: 0; animation: sheet-left var(--motion-normal) var(--ease-out); }
  .episode-sheet .sheet-head { flex: 0 0 auto; padding: 8px 10px 10px 18px; }
  /* Round 54 (G1) — the EPISODES · <n> eyebrow: small-caps 10.5px/700 with
     1.6px tracking at 45% white (the same eyebrow typography the popover
     sheets carry — one visual language). */
  .episode-sheet .sheet-head .eyebrow { color: var(--pg-ink-deep, #8b95a3); font-size: 10.5px; font-weight: 700; letter-spacing: 1.6px; text-transform: uppercase; }
  /* Round 54 (G1) — the close button styled like the popover close (a 30px
     rounded square on the translucent white surface). */
  .episode-sheet .close-button { display: grid; place-items: center; width: 30px; height: 30px; border: 0; border-radius: 9px; color: var(--pg-ink, #0e1218); background: rgba(12, 16, 24, 0.06); cursor: pointer; }
  .episode-sheet .close-button:hover, .episode-sheet .close-button:focus-visible { background: rgba(12, 16, 24, 0.12); }
  .episode-sheet .close-button:focus-visible { outline: 2px solid var(--pg-accent-ink, #c81f52); outline-offset: 2px; }
  /* EPISODE-LIST OVERLAP FIX (portrait + landscape + large screens):
     the list is a FLEX COLUMN so `gap` actually applies and rows are flex
     children; rows get `flex: 0 0 auto` (below) so they NEVER shrink below
     their content — they scroll instead. `min-height: 0` lets the list
     shrink within the sheet's flex column so `overflow-y: auto` can engage.
     Portrait gap is 10px; landscape narrows to 8px (media block below). */
  .episode-sheet .sheet-list { flex: 1 1 auto; min-height: 0; max-height: none; overflow-y: auto; overflow-x: hidden; width: 100%; box-sizing: border-box; padding-bottom: max(14px, env(safe-area-inset-bottom)); display: flex; flex-direction: column; gap: 10px; }
  /* Round 54 (G1) — the episode rows: ≥64px tall, 24px number badge in a
     rounded square, 15px/600 white title + 12.5px tertiary meta, hover =
     a quiet white wash, hairline dividers BETWEEN rows (not boxes). */
  .episode-sheet .sheet-list .sheet-option { position: relative; display: flex; align-items: center; gap: 12px; min-height: 64px; border: 0; border-radius: 12px; padding: 10px 12px; color: var(--pg-ink, #0e1218); background: transparent; }
  .episode-sheet .sheet-list .sheet-option + .sheet-option { box-shadow: 0 -1px 0 var(--pg-line-soft, rgba(12, 16, 24, 0.07)); }
  .episode-sheet .sheet-list .sheet-option:hover, .episode-sheet .sheet-list .sheet-option:focus-visible { border-color: transparent; background: rgba(12, 16, 24, 0.06); }
  .episode-sheet .sheet-list .sheet-option.active { background: rgba(255, 77, 125, 0.13); }
  .episode-sheet .sheet-list .sheet-option.active::before { content: ''; position: absolute; left: 0; top: 10px; bottom: 10px; width: 2px; border-radius: 1px; background: var(--pg-accent, #ff4d7d); }
  .episode-sheet .sheet-list .sheet-option strong { display: block; color: var(--pg-ink, #0e1218); font-size: 15px; font-weight: 600; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .episode-sheet .sheet-list .sheet-option small { display: block; margin-top: 2px; color: var(--pg-ink-dim, #5b6573); font-size: 12.5px; }
  .episode-number { flex: 0 0 24px; display: grid; place-items: center; width: 24px; height: 24px; border-radius: 7px; color: var(--pg-ink-dim, #5b6573); background: rgba(12, 16, 24, 0.06); font-family: 'Inter', ui-sans-serif, system-ui, sans-serif; font-size: 12px; font-weight: 600; }
  /* BUG 3 FIX: consolidated into ONE .episode-copy rule. The row is a flex
     column of real block content with min-width:0 so the text never
     overflows into the next row. The overview is CLAMPED to 2 lines so
     it can never push into the next row. */
  .episode-copy { min-width: 0; flex: 1 1 auto; display: flex; flex-direction: column; gap: 2px; overflow: hidden; }
  .now-playing-dot { flex: 0 0 auto; width: 6px; height: 6px; border-radius: 50%; background: var(--pg-accent, #ff4d7d); box-shadow: 0 0 8px rgba(255, 77, 125, 0.65); }
  /* FIX 1 — UNRELEASED episode rows are inactive: dimmed, no hover lift, no
     click (the button is disabled). The "Upcoming" badge reuses the
     SeasonEpisodes.svelte .ep-upcoming-badge PATTERN (muted outline pill,
     informational — not actionable) rendered in place of the now-playing
     dot, with the player's own palette tokens. */
  .episode-sheet .sheet-option.episode-row.ep-upcoming, .episode-sheet .sheet-option.episode-row.ep-upcoming:hover { opacity: 0.38; cursor: default; }
  .episode-sheet .sheet-option.episode-row.ep-upcoming:disabled { border: 1px solid transparent; background: transparent; }
  .ep-upcoming-badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: 0 0 auto;
    align-self: center;
    min-height: 26px;
    padding: 0 10px;
    border: 1px solid var(--pl-line, rgba(255, 255, 255, 0.12));
    border-radius: 999px;
    color: var(--pl-ink-3, rgba(255, 255, 255, 0.58));
    background: transparent;
    font: inherit;
    font-size: 0.55rem;
    font-weight: 700;
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }
  /* EPISODE-LIST OVERLAP FIX: `flex: 0 0 auto` is the actual fix — a row
     must NEVER be compressed by the list's flex column. Content-driven
     height (height: auto, no min-height: 0) so the still + 2-line overview
     always fit inside the row. Padding 12px 14px for visible row spacing. */
  .episode-sheet .sheet-option.episode-row { flex: 0 0 auto; display: flex; align-items: flex-start; gap: 10px; padding: 12px 14px; border-radius: 12px; opacity: 0.7; transition: opacity 0.18s var(--pg-ease, ease-out); border: 1px solid transparent; height: auto; width: 100%; max-width: 100%; box-sizing: border-box; min-width: 0; overflow: visible; }
  .episode-sheet .sheet-option.episode-row.active { opacity: 1; border: 1px solid rgba(255, 77, 125, 0.35); background: rgba(255, 77, 125, 0.06); }
  .episode-sheet .sheet-option.episode-row:hover { opacity: 0.95; }
  .episode-still { flex: 0 0 96px; width: 96px; height: 54px; aspect-ratio: 16 / 9; border-radius: 8px; overflow: hidden; background: rgba(12, 16, 24, 0.06); }
  .episode-still img { width: 100%; height: 100%; object-fit: cover; display: block; }
  /* Watch/player fixes (topic 4c) — the sheet mirrors the detail page's
     episode watch state: completed → tick on the still + muted title;
     in-progress → a thin bar along the still's bottom edge (track + clamped
     fill); no record → the row renders exactly as before (no extra chrome). */
  .episode-still { position: relative; }
  .ep-sheet-tick { position: absolute; top: 4px; right: 4px; display: grid; place-items: center; width: 18px; height: 18px; border-radius: 50%; color: #050708; background: var(--sync-ok, #34d399); box-shadow: 0 2px 8px rgba(0, 0, 0, 0.35); }
  .ep-sheet-progress { position: absolute; left: 0; right: 0; bottom: 0; height: 3px; background: rgba(255, 255, 255, 0.18); }
  .ep-sheet-progress span { position: absolute; inset: 0 auto 0 0; background: var(--pg-accent, #ff4d7d); box-shadow: 0 0 8px rgba(255, 77, 125, 0.5); }
  .episode-copy strong.muted { color: var(--pg-ink-dim, #5b6573); }
  /* BUG 3 FIX: the overview is clamped to 2 lines with ellipsis so it can
     never push into the next row. */
  .episode-overview {
    display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2;
    overflow: hidden; text-overflow: ellipsis; max-width: 100%; margin-top: 0;
    font-size: 12px; line-height: 1.3; color: var(--pg-ink-dim, #5b6573);
  }
  @keyframes sheet-left { from { transform: translateX(-100%); } to { transform: translateX(0); } }
  /* Round 59 (K2) — the source sheet's RIGHT-side entry (the episode sheet's
     sheet-left twin) — global, because the source sheet is the right drawer
     at EVERY viewport now. */
  @keyframes slide-right { from { transform: translateX(100%); } to { transform: translateX(0); } }

  /* Wide viewport (landscape/desktop/TV) — Round 59 (K2): the source sheet
     is the RIGHT-side 360px drawer at EVERY viewport (the single base rule
     above); no ≥900px override remains — the episode sheet's chip-growth
     tier below is the only ≥900px rule left. */

  /* Round 52 (F3) — ≥900px comfort growth: the chip SIZE token grows to 44px
     at the ROOT so the utility chips AND the native back chip grow TOGETHER
     (one vertical reference kept; the old per-component 44px override is
     gone). */
  @media (min-width: 900px) {
    .player-shell { --pl-chip-size: 44px; }
    /* EPISODE-LIST OVERLAP FIX (large screens): cap the list with the same
       scroll behaviour so rows never stretch to fill height — row heights
       stay content-driven on desktop/tablet/TV just as on mobile. */
    .episode-sheet .sheet-list { flex: 1 1 auto; min-height: 0; overflow-y: auto; overflow-x: hidden; display: flex; flex-direction: column; gap: 10px; }
    .episode-sheet .sheet-option.episode-row { flex: 0 0 auto; }
  }

  /* Mobile: compact FAB sizing. */
  @media (max-width: 640px) {
    .message-card { bottom: 50%; flex-wrap: wrap; }
    .message-actions { width: 100%; margin-left: 46px; }
    /* Round 52 (F3) — the compact-portrait GEOMETRY override: one token pair
       on the shell root drops the shared top offset to the 12px corner floor
       and the chip size to 36px, so the native back chip AND the utility
       chips compact TOGETHER (both rows keep one vertical reference at
       360px). Only the back chip's LEFT inset stays a local rule. */
    .player-shell { --pl-chrome-top: max(12px, env(safe-area-inset-top)); --pl-chip-size: 36px; }
    .back-fab.native { left: max(12px, env(safe-area-inset-left)); }
  }

  /* Landscape phone — compact control positioning.
     Final remediation (Issue 2): the Back FAB sits closer to the landscape
     viewport's left corner (6px floor instead of 8px, still under the
     max() contract so a REAL device safe-area inset always wins). Portrait
     placement is untouched; per-source Admin overrides (inline styles)
     keep winning over both defaults.
     Round 52 (F3) — the shared TOP offset drops to the 6px corner floor
     through the root token, so the back chip AND the utility-zone chips
     drop TOGETHER (the old bug: the back chip sat at 6px while the utility
     chips stayed at 16px — the back chip floated ~10px ABOVE the chips
     row). The chip SIZE stays token-driven (40px, or 36px when the ≤640px
     width block also matches). */
  @media (orientation: landscape) and (max-height: 500px) {
    .player-shell { --pl-chrome-top: max(6px, env(safe-area-inset-top)); }
    .back-fab { width: 37px; height: 37px; top: max(6px, env(safe-area-inset-top)); left: max(8px, env(safe-area-inset-left)); }
    /* Round 59 (K3) — the native back chip keeps the tight landscape corner
       floor on the LEFT (6px → 8px, the K3 landscape top-row contract; the
       top rides the shared --pl-chrome-top token) so the header block gains
       ~8px of usable row width (the after-chip gap drops 16 → 8 in
       PlayerControls' landscape header rule). */
    .back-fab.native { left: max(8px, env(safe-area-inset-left)); }
    .control-fab { width: 37px; height: 37px; }
    .source-chip { min-height: 56px; }
    .source-chip-bar { height: 48px; }
    .episode-chip { min-height: 56px; }
    .episode-chip-bar { height: 48px; }
    /* EPISODE-LIST OVERLAP FIX (landscape): the sheet becomes a short side
       panel. It MUST scroll internally — rows never compress. Same flex
       column + flex:0 0 auto contract, with a tighter 8px gap for the
       short height. */
    .episode-sheet .sheet-list { flex: 1 1 auto; min-height: 0; overflow-y: auto; overflow-x: hidden; display: flex; flex-direction: column; gap: 8px; }
    .episode-sheet .sheet-option.episode-row { flex: 0 0 auto; padding: 10px 12px; }
  }

  @media (prefers-reduced-motion: reduce) {
    .loading-rings, :global(.spin) { animation: none; }
    .back-fab, .control-fab, .control-fab-group, .direct-controls-overlay, .source-chip, .source-chip-label, .episode-chip, .episode-chip-label { transition: none; }
    .source-sheet, .episode-sheet { animation: none; }
    /* Player UI V2 (Part 1, Phase 2/3): new gesture/skip surfaces follow the
       same reduced-motion contract. */
    .brightness-overlay, .gesture-indicator, .gesture-indicator-bar > span, .skip-intro-button, .unlock-pill { transition: none; }
    /* Player V2 corrections: seek feedback + hold indicator join the
       reduced-motion contract. */
    .seek-feedback, .hold-indicator { transition: none; }
    /* Round 58 (J1): the fallback notice hides without a fade. */
    .server-fallback-notice { transition: none; }
  }

  /* 2026-12-30 — MOBILE GPU BUDGET. backdrop-filter blur over a playing
     video is one of the most expensive compositing operations on mid/low-end
     Android (it re-blurs the frame behind every glass chip on every video
     frame). Desktop keeps the glass look; phones/tablets get the SAME
     translucent backgrounds with no blur — identical layout, no dropped
     frames. */
  @media (max-width: 768px) {
    .player-shell :global(*),
    .player-shell :global(*)::before,
    .player-shell :global(*)::after {
      backdrop-filter: none !important;
      -webkit-backdrop-filter: none !important;
    }
  }
</style>
