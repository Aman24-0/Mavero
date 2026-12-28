<script lang="ts">
  import { createEventDispatcher, onDestroy, afterUpdate } from 'svelte';
  import type { PlayerInternalQualityOption, PlayerPlaybackState, PlayerSource, PlayerSubtitleTrack } from '$lib/shared/player';
  import { PLAYER_AUTO_QUALITY_ID } from '$lib/shared/player';
  import { iframeSandboxAttribute, type SandboxPolicy } from '$lib/shared/sandbox-policy';
  import { urlPathIsM3u8 } from '$lib/shared/hls-detect';
  import { HlsPlaybackEngine, resolveDirectPlaybackMode, type HlsAudioTrackLike } from '$lib/client/player/hls-engine';
  // Round 42 — DASH (.mpd) playback through shaka-player 5.2.12,
  // the SAME build the Live TV path imports. The engine mirrors the hls
  // engine's public surface exactly, so the shell/controls keep consuming
  // the same `enginequality` contract regardless of which engine is live.
  import { ShakaVodEngine } from '$lib/client/player/shaka-vod-engine';
  import { markPlayerMilestone } from '$lib/client/player/player-timing';
  // Production-hardening round — instant embed-iframe teardown: this
  // component OWNS the heavy cross-origin provider <iframe>, so it also
  // owns the teardown registry. The watch route's beforeNavigate hook
  // calls neutralizeActiveEmbedIframe() (see embed-teardown.ts) to swap
  // the live provider document for about:blank BEFORE the navigation's
  // DOM swap — the browser then tears down an empty frame instead of
  // blocking the main thread on a full browsing-context destruction.
  import { registerEmbedIframe, unregisterEmbedIframe } from '$lib/client/player/embed-teardown';
  // 2026-10 round 19 — DirectStream VOD proxy routing: when the resolver
  // returns a raw upstream CDN URL (no Worker configured), the client-side
  // HLS engine can't fetch it directly (CORS — most stream CDNs send no
  // Access-Control-Allow-Origin header). Route it through the in-app proxy
  // (same as Live TV does). The Worker case is already wrapped server-side.
  import { isLivetvProxyUrl, livetvStreamProxyUrl, isInAppProxyOnlyUrl } from '$lib/shared/livetv-proxy';
  import { env as publicEnv } from '$env/dynamic/public';
  // Focused player fixes (Issues 1+2): custom subtitle rendering — the
  // overlay renders the SELECTED track's cues (browser keeps parsing the
  // VTT through the hidden <track>) with the user's sync/appearance prefs.
  import PlayerSubtitleOverlay from './PlayerSubtitleOverlay.svelte';
  import { DEFAULT_SUBTITLE_PREFERENCES, type SubtitlePreferences } from '$lib/client/player/subtitles/subtitle-preferences';

  export let source: PlayerSource | null = null;
  export let mediaUrl: string | null = null;
  export let poster = '';
  export let title = 'MAVERO playback';
  export let sandboxEnabled = true;
  // svelte-ignore export_let_unused -- the shell's playback-state contract: kept for API compatibility (the v3 port moved the buffering presentation to the shell's card; the viewport no longer renders state text itself).
  export let state: PlayerPlaybackState = 'initial-loading';
  export let videoElement: HTMLVideoElement | undefined;
  export let iframeElement: HTMLIFrameElement | undefined;
  // Phase 10 (GOAL 14) REMOVED (player redesign): the statusNote channel fed
  // only the duplicate viewport corner label; loading/status feedback is now
  // the shell's single loading card. The shell keeps its compatibility-state
  // messaging through errorMessage instead.
  // Phase 9: the subtitle tracks for the CURRENT media. PlayerShell passes
  // the SELECTED stream's addon-provided tracks (quality-option subtitles)
  // falling back to the aggregate source's tracks — provider sources are
  // unchanged (their sources never populate per-stream subtitles).
  export let subtitles: PlayerSubtitleTrack[] = [];
  $: activeSubtitles = subtitles.length ? subtitles : source?.subtitles ?? [];
  // Focused player fixes (Issues 1+2): the shell forwards the SELECTED
  // track URL ('' = Off), the sanitized preference object and the OS-
  // suppression flag (PiP / native video fullscreen). The viewport owns
  // the TextTrack MODES: selected = 'hidden' (custom overlay paints) or
  // 'showing' while suppressed (the OS surface paints, preserving the
  // previous PiP behaviour); everything else stays 'disabled'.
  export let selectedSubtitleUrl = '';
  export let subtitlePrefs: SubtitlePreferences = DEFAULT_SUBTITLE_PREFERENCES;
  export let subtitleOverlaySuppressed = false;
  let selectedTextTrack: TextTrack | null = null;
  function syncSubtitleTrackModes() {
    if (!videoElement) {
      if (selectedTextTrack !== null) selectedTextTrack = null;
      return;
    }
    // FIX 3 (2026-12-26) — resolve the selected TextTrack by ELEMENT IDENTITY
    // (HTMLTrackElement.track), never by positional index into
    // videoElement.textTracks: an engine (hls.js) can add its own TextTracks
    // to the element, which desyncs a DOM-position index from the
    // textTracks list (the wrong track would get 'hidden' and the overlay
    // would paint an empty one). The src-attribute match is unchanged.
    const selectedEl = selectedSubtitleUrl
      ? (Array.from(videoElement.querySelectorAll('track')) as HTMLTrackElement[]).find((el) => el.getAttribute('src') === selectedSubtitleUrl)
      : null;
    const next = selectedEl?.track ?? null;
    if (next !== selectedTextTrack) selectedTextTrack = next;
    for (const track of Array.from(videoElement.textTracks)) {
      const mode = track === next ? (subtitleOverlaySuppressed ? 'showing' : 'hidden') : 'disabled';
      if (track.mode !== mode) track.mode = mode;
    }
  }
  $: {
    // Dependency markers: re-run the (argument-less, idempotent) sync when
    // any input changes — track list rebuilds (episode switches), selection,
    // video element identity and OS-suppression flips.
    void selectedSubtitleUrl; void activeSubtitles; void videoElement; void subtitleOverlaySuppressed;
    syncSubtitleTrackModes();
  }
  // Track elements render AFTER state flushes — re-sync post-update so an
  // episode switch's rebuilt <track> list never leaves stale modes.
  afterUpdate(syncSubtitleTrackModes);
  // Player V2 corrections (real-device feedback): display mode for DIRECT
  // video — Fit preserves aspect (letterbox allowed, the historical default),
  // Fill preserves aspect and crops, Stretch fills both axes (distortion
  // allowed). CSS-only object-fit on the <video>: switching modes never
  // restarts the stream, never resets the playhead, and never touches the
  // engine. Embed sources do not receive this prop — Mavero cannot control a
  // third-party iframe's internal video element, so the control is not even
  // rendered for them (honest unavailability).
  export let displayMode: 'fit' | 'fill' | 'stretch' = 'fit';
  // Round 42 — the playback protocol of the CURRENT mediaUrl, threaded by
  // the shell from the SELECTED server entry's protocol (falling back to
  // the source's metadata.protocol). 'dash' → the shaka VOD engine;
  // 'mp4' → the existing hls-engine path but with metadata.protocol forced
  // to 'mp4' so isHlsMediaSource() returns false (the NATIVE <video> path —
  // never hls.js, never Shaka); 'hls'/null → the existing hls wiring
  // (null = derive from the source metadata as before — the default for
  // every non-DirectStream caller). Round 50 — 'mp4' added for VidMovies rows.
  export let mediaProtocol: 'hls' | 'dash' | 'mp4' | null = null;
  // Phase 11 (GOAL D): the iframe sandbox attribute is rendered from the
  // EFFECTIVE policy — never from a client-side guess. The shell passes the
  // server-resolved policy (`sandboxRuntime.effectiveSandboxPolicy`, falling
  // back to the resolved source's `sandboxPolicy`):
  //   * unrestricted → NO sandbox attribute at all (an intentionally
  //     unrestricted embed must never carry the attribute);
  //   * required/optional → the attribute with MAVERO's allow tokens.
  // The legacy `sandboxEnabled` boolean remains as the fallback path when no
  // explicit policy is supplied (and feeds the iframe cache key).
  export let sandboxPolicy: SandboxPolicy | undefined = undefined;
  $: effectiveSandbox = sandboxPolicy ?? (sandboxEnabled ? 'required' : 'unrestricted');
  $: sandboxAttribute = iframeSandboxAttribute(effectiveSandbox);
  $: iframeKey = `${source?.sourceId ?? 'empty'}:${source?.url ?? ''}:${effectiveSandbox}`;

  // 2026-10 round 19 — DirectStream VOD proxy routing. When the resolver
  // returns a raw upstream CDN URL (no Worker configured), the browser
  // can't fetch it directly (CORS — most stream CDNs send no ACAO header).
  // Route it through the in-app proxy (same as Live TV). Worker URLs are
  // already wrapped server-side and pass through unchanged. This derived
  // value is used for BOTH the <video src> binding (native HLS path) AND
  // the wireHlsEngine() call (hls.js path).
  $: effectiveMediaUrl = (() => {
    if (!mediaUrl) return mediaUrl;
    const workerBase = (publicEnv.PUBLIC_STREAM_PROXY_URL ?? '').replace(/\/+$/, '');
    const origin = typeof location !== 'undefined' ? location.origin : '';
    // 2026-11 round 55 — in-app-proxy-only CDNs: ALWAYS the same-origin proxy.
    // A Worker hop is 403'd by the CDN and a direct fetch is blocked by CORS.
    if (origin && isInAppProxyOnlyUrl(mediaUrl)) {
      try { return new URL(livetvStreamProxyUrl(mediaUrl), origin).toString(); } catch { return mediaUrl; }
    }
    // existing behaviour — unchanged for every other host
    if (!workerBase && origin && isLivetvProxyUrl(mediaUrl)) {
      try { return new URL(livetvStreamProxyUrl(mediaUrl), origin).toString(); } catch { return mediaUrl; }
    }
    return mediaUrl;
  })();

  const dispatch = createEventDispatcher<{
    loadedmetadata: void;
    timeupdate: { currentTime: number; duration: number };
    play: void;
    pause: void;
    waiting: void;
    playing: void;
    seeking: void;
    seeked: void;
    ended: void;
    /** Round 44 — optional short failure detail (the DASH failure paths
     *  attach one so the error card can show WHICH request failed);
     *  absent on the plain media-element / hls fatal dispatches, which
     *  keep the shell's generic message. */
    error: { message?: string } | void;
    embedload: void;
    /** Phase 9: media lifecycle events for the pending-seek retry chain. */
    durationchange: void;
    loadeddata: void;
    canplay: void;
    progress: void;
    /** Phase 6: internal quality state of the engine-driven HLS source. */
    enginequality: { options: PlayerInternalQualityOption[]; selected: string | null; audioTracks: HlsAudioTrackLike[]; selectedAudioTrack: number | null };
    /** FIX 7 / TASK C — REAL CDN network activity (playlist or segment fetch
     *  succeeded on the hls.js engine). The shell resets its no-progress
     *  watchdog on it: bytes ARE flowing, the source is not stalled. */
    networkactivity: void;
  }>();

  export function play() {
    return videoElement?.play() ?? Promise.reject(new Error('Video playback is unavailable.'));
  }

  export function pause() {
    videoElement?.pause();
  }

  export function seek(time: number) {
    if (videoElement && Number.isFinite(time)) videoElement.currentTime = Math.max(0, time);
  }

  export function setVolume(value: number) {
    if (videoElement) videoElement.volume = Math.min(1, Math.max(0, value));
  }

  export function setMuted(value: boolean) {
    if (videoElement) videoElement.muted = value;
  }

  export function setPlaybackRate(value: number) {
    if (videoElement && Number.isFinite(value)) videoElement.playbackRate = value;
  }

  export function requestPictureInPicture() {
    if (!videoElement || !('requestPictureInPicture' in videoElement)) return Promise.reject(new Error('Picture-in-Picture is unavailable.'));
    return videoElement.requestPictureInPicture();
  }

  // ----- Phase 5: HLS playback engine wiring -----
  //
  // PlayerViewport owns the <video> element, so it also owns the ONLY hls.js
  // instance (spec §7 — the engine lifecycle stays close to the <video>
  // lifecycle). Routing decision per direct source:
  //
  //   non-HLS (MP4/WebM/file)  → 'native'  → existing <video src> path
  //                             (unchanged — hls.js is never imported)
  //   HLS + native support     → 'native'  → existing <video src> path
  //                             (Safari/iOS — video.src = hlsUrl, spec §4)
  //   HLS + no native support  → 'hls-js'  → engine drives the SAME <video>
  //                             via MediaSource; the src attribute binding
  //                             is released while the engine owns playback.
  //
  // Everything above the engine is untouched: the <video> element still
  // fires loadedmetadata/timeupdate/play/pause/… (hls.js feeds the element
  // through MediaSource), so PlayerShell's pendingSeek/position restore,
  // progress reporting, Media Session, PiP, fullscreen and Wake Lock keep
  // working unchanged. Source switching (HLS→HLS, HLS→MP4, MP4→HLS,
  // MP4→MP4) re-runs this wiring: the previous hls.js instance is destroyed
  // first, so at most ONE instance is ever attached to the video element,
  // and the shell's pendingSeek mechanism restores the captured position
  // on the next loadedmetadata. Player-level errors surface through the
  // EXISTING generic 'error' event — the UI never sees hls.js event names.

  let hlsEngine: HlsPlaybackEngine | null = null;
  let hlsEngineUrl: string | null = null;
  // When true the engine owns the media resource and the template must NOT
  // bind `src` (the binding would fight hls.js' MediaSource objectURL).
  let hlsEngineActive = false;
  // Round 42 — the DASH engine state, mirroring the hls engine state 1:1.
  // At most ONE of the two engines is ever active on the video element
  // (wirePlaybackEngine tears the other down before wiring one).
  let shakaEngine: ShakaVodEngine | null = null;
  let shakaEngineUrl: string | null = null;
  let shakaEngineActive = false;
  // Round 43/44 — DASH startup watchdog. A .mpd that never
  // reaches real playback (manifest fetch hung behind the Worker, dead
  // segments, an attach that neither resolves nor errors) must NEVER
  // leave the UI in an endless source-preparation state: 12s after the
  // shaka attach begins, the engine is destroyed and the SAME generic
  // 'error' event the hls engine's fatal path dispatches is sent (round
  // 44: with a short detail message) — the shell's existing error
  // handling (auto-retry budget, error card) takes over. Round 44 — the
  // watchdog disarms ONLY on REAL playback ('playing', or a 'timeupdate'
  // whose currentTime advanced past 0): 'loadedmetadata' alone no longer
  // disarms it, because a manifest that parses but never produces
  // segments used to hide exactly that failure. The watchdog lives in
  // the shaka wiring ONLY: the hls path never arms it and is untouched.
  const DASH_STARTUP_TIMEOUT_MS = 12_000;
  let dashStartupTimer: ReturnType<typeof setTimeout> | null = null;
  let dashWatchdogVideo: HTMLVideoElement | null = null;
  // Phase 6: signature of the last dispatched internal-quality payload. The
  // engine level events can fire frequently (every ABR switch); the
  // signature guard keeps the dispatch meaningful — the UI is only notified
  // when the options or the selected MODE actually changed.
  let engineQualitySignature: string | null = null;

  /** The engine that currently owns playback (null while engine-free). Both
   *  engines expose the identical quality/audio surface, so the controller
   *  below never branches on the engine type. */
  function activePlaybackEngine(): HlsPlaybackEngine | ShakaVodEngine | null {
    if (shakaEngineActive && shakaEngine) return shakaEngine;
    if (hlsEngineActive && hlsEngine) return hlsEngine;
    return null;
  }

  /** Build + dispatch the engine's current generic quality state (Phase 6). */
  function dispatchEngineQuality() {
    const engine = activePlaybackEngine();
    if (!engine) return;
    // Phase 10 (GOAL 18): audio tracks ride the same signature-guarded payload — the UI may offer track selection ONLY when the manifest actually carries more than one audio rendition.
    const payload = { options: engine.getQualityOptions(), selected: engine.getQualitySelection(), audioTracks: engine.getAudioTracks(), selectedAudioTrack: engine.getSelectedAudioTrack() };
    const signature = JSON.stringify(payload);
    if (signature === engineQualitySignature) return;
    engineQualitySignature = signature;
    // Round 56 (D) — URL-free diagnostic: the engine's track counts so the
    // logs can tell whether the client loses the track list after a source
    // switch (the series Audio chip appears/disappears asymmetry).
    console.info('[player] engine tracks', { levels: payload.options.length, audio: payload.audioTracks.length });
    dispatch('enginequality', payload);
  }

  function teardownHlsEngine() {
    const hadEngine = hlsEngineActive;
    if (hlsEngine) {
      hlsEngine.destroy();
      hlsEngine = null;
    }
    hlsEngineUrl = null;
    hlsEngineActive = false;
    // Phase 6: a torn-down engine has no internal quality state anymore —
    // notify the shell so the quality UI falls back to the stream list
    // (source switch to MP4/native HLS, unmount, etc.).
    if (hadEngine && engineQualitySignature !== null) {
      engineQualitySignature = null;
      dispatch('enginequality', { options: [], selected: null, audioTracks: [], selectedAudioTrack: null });
    } else {
      engineQualitySignature = null;
    }
  }

  async function wireHlsEngine(url: string | null, currentSource: PlayerSource | null, video: HTMLVideoElement | undefined) {
    // SSR / embed / no video element → plain teardown (no hls.js ever loads).
    if (!url || !video || currentSource?.type !== 'direct') {
      teardownHlsEngine();
      return;
    }

    // 2026-10 round 19 — the `url` passed in is already the effectiveMediaUrl
    // (proxy-routed by the reactive block above). No additional routing here.

    // 2026-10 round 22 — FORCE hls.js for HLS sources (bypass native HLS).
    // On Android/Chrome, video.canPlayType('application/vnd.apple.mpegurl')
    // returns 'maybe', causing the player to use the native HLS player. The
    // native player does NOT expose quality levels (hls.levels). Forcing
    // hls.js ensures the Quality menu works (1080p/720p/480p) AND gives us
    // proper error handling (fatal errors → auto-retry).
    //
    // Only force hls.js when the source's metadata.protocol is 'hls' (the
    // DirectStream adapter sets this). Non-HLS direct sources (MP4/WebM)
    // still use the native path.
    let mode: 'native' | 'hls-js';
    if (currentSource?.metadata?.protocol === 'hls') {
      // Force hls.js for HLS sources — the quality selector + error handling
      // depend on it. Native HLS (Safari/iOS) can't expose hls.levels.
      mode = 'hls-js';
    } else {
      try {
        mode = resolveDirectPlaybackMode(currentSource, url, video);
      } catch {
        teardownHlsEngine();
        return;
      }
    }
    if (mode !== 'hls-js') {
      // Native path (MP4/WebM) — the existing src binding keeps working.
      teardownHlsEngine();
      return;
    }
    // Already wired to this exact URL (reactive re-runs must not re-attach
    // and must not create duplicate hls.js listeners).
    if (hlsEngineActive && hlsEngineUrl === url) return;
    const wasEngineActive = hlsEngineActive;
    teardownHlsEngine();
    // If a native resource fetch may already have started from the initial
    // src binding (e.g. the element was created with an .m3u8 src), reset it
    // so the stale native load cannot race the engine's MediaSource attach.
    if (!wasEngineActive) {
      try {
        video.removeAttribute('src');
        video.load();
      } catch { /* element already reset */ }
    }
    const engine = new HlsPlaybackEngine();
    hlsEngine = engine;
    hlsEngineUrl = url;
    hlsEngineActive = true;
    // Phase 11 (GOAL A): an ambiguous (non-.m3u8-path) HLS URL always
    // carries the EXPLICIT HLS MIME type — Video.js' declared type takes
    // precedence over its extension inference, so signed/extensionless
    // manifests load correctly. Plain .m3u8 paths keep extension inference.
    const mimeType = urlPathIsM3u8(url) ? undefined : 'application/vnd.apple.mpegurl';
    try {
      await engine.attach(video, url, {
        onFatalError: () => {
          // Stale engines (a newer source took over) never surface errors.
          if (hlsEngine !== engine) return;
          dispatch('error');
        },
        // Phase 6: forward the engine's generic quality state to the shell.
        // Both callbacks run through the same signature-guarded dispatcher,
        // so ABR level churn in AUTO mode does not spam the UI.
        onQualityLevels: () => {
          if (hlsEngine !== engine) return;
          dispatchEngineQuality();
        },
        onQualitySelection: () => {
          if (hlsEngine !== engine) return;
          dispatchEngineQuality();
        },
        // Round 44 — audio-track set changes ALSO refresh the payload:
        // hls.js populates audioTracks slightly AFTER the level events, so
        // a multi-audio master on AUTO quality previously kept the Audio
        // control hidden until the user manually picked a quality. The
        // signature guard makes the extra dispatch cheap.
        onAudioTracksUpdated: () => {
          if (hlsEngine !== engine) return;
          dispatchEngineQuality();
        },
        // FIX 7 / TASK C — CDN data flow: every successful playlist or
        // segment fetch resets the shell's no-progress watchdog, so a
        // slow-starting CDN that IS delivering bytes is never called
        // "stalled" (25s of ZERO signals anywhere — element, engine or CDN
        // — is the only stall verdict).
        onNetworkActivity: () => {
          if (hlsEngine !== engine) return;
          dispatch('networkactivity');
        },
      }, { ...(mimeType ? { mimeType } : {}) });
      if (hlsEngine === engine) dispatchEngineQuality();
    } catch {
      if (hlsEngine === engine) {
        teardownHlsEngine();
        dispatch('error');
      }
    }
  }

  /** Round 44 — REAL playback signal on the watched element: playback
   *  actually started. Disarms the watchdog. Registered only while the
   *  shaka engine owns the element — the hls path never arms it. */
  function onDashPlaying() {
    clearDashWatchdog();
  }

  /** Round 44 — REAL playback signal: the playhead advanced past 0. An
   *  element whose manifest parsed but never receives segments keeps
   *  firing timeupdate at currentTime 0 — that is NOT playback and must
   *  NOT disarm the watchdog. */
  function onDashTimeUpdate() {
    const video = dashWatchdogVideo;
    if (video && video.currentTime > 0) clearDashWatchdog();
  }

  /** Round 43/44 — disarm the DASH startup watchdog (real playback,
   *  teardown, unmount). Safe to call when not armed. */
  function clearDashWatchdog() {
    if (dashStartupTimer !== null) {
      clearTimeout(dashStartupTimer);
      dashStartupTimer = null;
    }
    if (dashWatchdogVideo) {
      dashWatchdogVideo.removeEventListener('playing', onDashPlaying);
      dashWatchdogVideo.removeEventListener('timeupdate', onDashTimeUpdate);
      dashWatchdogVideo = null;
    }
  }

  /** Round 43/44 — arm the 12s startup ceiling for one shaka attach: if
   *  the element never reaches REAL playback ('playing', or a timeupdate
   *  with currentTime > 0) in that window, destroy the engine and
   *  dispatch the generic 'error' event with a short detail message — a
   *  source-preparation state that never ends is never left on screen. */
  function armDashWatchdog(video: HTMLVideoElement, engine: ShakaVodEngine) {
    clearDashWatchdog();
    dashWatchdogVideo = video;
    video.addEventListener('playing', onDashPlaying);
    video.addEventListener('timeupdate', onDashTimeUpdate);
    dashStartupTimer = setTimeout(() => {
      dashStartupTimer = null;
      // A newer source took over (its wiring already disarmed this
      // watchdog) — never error the current session for a stale one.
      if (shakaEngine !== engine) return;
      console.warn('[player] dash timeout');
      // Destroy the engine, then the SAME generic error the hls engine's
      // fatal path dispatches (round 44: with a short detail message) —
      // the shell's auto-retry budget / error card takes over instead of
      // an infinite spinner.
      teardownShakaEngine();
      dispatch('error', { message: 'This stream did not start in time. Try another source.' });
    }, DASH_STARTUP_TIMEOUT_MS);
  }

  /** Round 42 — tear down the DASH engine (mirror of teardownHlsEngine).
   *  Round 43 — teardown also disarms the DASH startup watchdog: the
   *  timer must never outlive the engine it guards. */
  function teardownShakaEngine() {
    clearDashWatchdog();
    const hadEngine = shakaEngineActive;
    if (shakaEngine) {
      shakaEngine.destroy();
      shakaEngine = null;
    }
    shakaEngineUrl = null;
    shakaEngineActive = false;
    // Same enginequality reset contract as the hls engine: a torn-down
    // engine has no internal quality state — the shell's quality UI falls
    // back to the stream list.
    if (hadEngine && engineQualitySignature !== null) {
      engineQualitySignature = null;
      dispatch('enginequality', { options: [], selected: null, audioTracks: [], selectedAudioTrack: null });
    } else {
      engineQualitySignature = null;
    }
  }

  /** Round 44 — extract the offending request URL from a shaka error, if
   *  one is present: shaka network/manifest failures carry the failed URI
   *  inside the error's `data` array (the first http(s) string wins). These
   *  are the Worker-wrapped URLs the browser actually requested — the raw
   *  CDN URL never appears client-side — so surfacing them is safe. */
  function shakaErrorUrl(detail: unknown): string | null {
    const data = (detail as { data?: unknown } | null | undefined)?.data;
    if (!Array.isArray(data)) return null;
    for (const entry of data) {
      if (typeof entry === 'string' && /^https?:\/\//i.test(entry.trim())) return entry.trim();
    }
    return null;
  }

  /** Round 44 — the user-visible DASH failure detail: the shaka error code
   *  AND the offending URL (when present) ride along so the user sees
   *  WHICH request failed. */
  function dashErrorDetailMessage(code: unknown, message: unknown, url: string | null): string {
    const codeText = typeof code === 'number' && Number.isFinite(code) ? String(code) : 'unknown';
    const messageText = typeof message === 'string' && message.trim() ? message.trim() : 'unrecoverable DASH failure';
    return `[player] dash error ${codeText} ${messageText}${url ? ` — ${url}` : ''}`;
  }

  /**
   * Round 42 — wire the DASH (shaka) engine to the video element for one
   * .mpd source. Same structure as wireHlsEngine: the shaka instance is
   * created, attached and destroyed by the engine (ONE owner), the src
   * binding is released while the engine owns playback, and stale engines
   * never surface errors or quality state. The <video> element keeps
   * firing its own loadedmetadata/timeupdate/… events (shaka feeds it
   * through MediaSource), so the shell's pendingSeek position restore,
   * progress reporting and Media Session keep working unchanged.
   *
   * Round 43 — failures are ALWAYS visible and bounded: a 12s startup
   * watchdog (armDashWatchdog) destroys the engine and dispatches the
   * generic 'error' event when no real playback arrives; a fatal shaka
   * error (manifest load included) logs ONE '[player] dash error' line
   * with the real code + message and ALSO drops the viewport's engine
   * references — without that, a retry of the SAME URL would trip the
   * "already wired" guard against a dead engine and spin forever.
   * Round 44 — both DASH failure dispatches carry a short detail message
   * on the SAME generic 'error' event (no new event type): the shaka
   * error code AND the offending request URL (when present on the error)
   * ride along so the error card shows WHICH request failed.
   */
  async function wireShakaEngine(url: string | null, currentSource: PlayerSource | null, video: HTMLVideoElement | undefined) {
    // SSR / embed / no video element → plain teardown (shaka never loads).
    if (!url || !video || currentSource?.type !== 'direct') {
      teardownShakaEngine();
      return;
    }
    // Already wired to this exact URL (reactive re-runs must not re-attach
    // and must not create duplicate shaka instances).
    if (shakaEngineActive && shakaEngineUrl === url) return;
    teardownShakaEngine();
    // If a native (or hls.js) resource may still be attached from the
    // previous session, reset the element so the stale load cannot race the
    // shaka MediaSource attach.
    try {
      video.removeAttribute('src');
      video.load();
    } catch { /* element already reset */ }
    const engine = new ShakaVodEngine();
    shakaEngine = engine;
    shakaEngineUrl = url;
    shakaEngineActive = true;
    // Round 43 — arm the 12s startup ceiling the moment the attach begins:
    // a manifest that never reaches real playback fails FAST with the
    // generic error event instead of an endless spinner.
    armDashWatchdog(video, engine);
    try {
      await engine.attach(video, url, {
        onFatalError: (message, detail) => {
          // Stale engines (a newer source took over) never surface errors.
          if (shakaEngine !== engine) return;
          // Round 43/44 — ONE log line with the real shaka code/message,
          // then the SAME generic error path the hls engine's fatal errors
          // take. Round 44: the dispatched detail message carries the code
          // AND the offending URL so the user sees which request failed.
          // The engine already destroyed its shaka instance (fail()); the
          // viewport ALSO drops its own references so a retry of the SAME
          // URL genuinely re-wires instead of hanging forever.
          const code = detail?.code;
          const rawMessage = detail?.message ?? message;
          const offendingUrl = shakaErrorUrl(detail);
          console.warn('[player] dash error', code, rawMessage);
          teardownShakaEngine();
          dispatch('error', { message: dashErrorDetailMessage(code, rawMessage, offendingUrl) });
        },
        // The same signature-guarded dispatcher as the hls path — the
        // manifest's real MPD levels become the Quality menu.
        onQualityLevels: () => {
          if (shakaEngine !== engine) return;
          dispatchEngineQuality();
        },
        onQualitySelection: () => {
          if (shakaEngine !== engine) return;
          dispatchEngineQuality();
        },
      });
      if (shakaEngine === engine) dispatchEngineQuality();
    } catch (error) {
      if (shakaEngine === engine) {
        // Round 43/44 — an unexpected attach failure is never swallowed:
        // log it, tear down, and surface the generic error (round 44: with
        // the code and, when present, the offending URL in the detail
        // message).
        const code = (error as { code?: unknown } | null | undefined)?.code;
        const rawMessage = error instanceof Error ? error.message : String(error);
        const offendingUrl = shakaErrorUrl(error);
        console.warn('[player] dash error', code, rawMessage);
        teardownShakaEngine();
        dispatch('error', { message: dashErrorDetailMessage(code, rawMessage, offendingUrl) });
      }
    }
  }

  /**
   * Round 42 — protocol router. The viewport owns the <video> element, so
   * it also owns picking THE engine for the current source:
   *
   *   DASH (.mpd, metadata.protocol === 'dash') → shaka engine
   *   everything else                           → the EXISTING hls wiring
   *                                              (wireHlsEngine decides
   *                                              native vs hls.js exactly
   *                                              as before — unchanged)
   *
   * Exactly ONE engine is ever live: the router tears the other one down
   * BEFORE wiring the winner, so an hls → dash (or dash → hls) server
   * switch swaps the engine on the SAME <video> element and the shell's
   * pendingSeek mechanism restores the captured position on the next
   * loadedmetadata.
   */
  async function wirePlaybackEngine(url: string | null, currentSource: PlayerSource | null, video: HTMLVideoElement | undefined, protocol: 'hls' | 'dash' | 'mp4' | null) {
    // SSR / embed / no video element → tear both engines down.
    if (!url || !video || currentSource?.type !== 'direct') {
      teardownHlsEngine();
      teardownShakaEngine();
      return;
    }
    // Round 42 — the SELECTED entry's protocol wins ('hls' when absent);
    // with no explicit protocol, fall back to the source's metadata
    // protocol (the primary URL's group).
    const dash = protocol === 'dash' || (protocol === null && currentSource?.metadata?.protocol === 'dash');
    if (dash) {
      // DASH → shaka owns the element; the hls engine must not coexist.
      teardownHlsEngine();
      await wireShakaEngine(url, currentSource, video);
      return;
    }
    // Round 50 — MP4 → route through the existing hls-engine path BUT with
    // metadata.protocol forced to 'mp4' so isHlsMediaSource() returns false
    // (the NATIVE <video> path — never hls.js). The shallow clone ONLY
    // rewrites that one field; wireHlsEngine itself stays untouched. The
    // proxy forwards Range so seeking works for files 1 GB+.
    //
    // HLS / MP4 / unknown → the existing hls-engine path (byte-for-byte
    // unchanged). The shaka engine must not coexist. The selected server
    // row's protocol is AUTHORITATIVE for the current mediaUrl: when an
    // hls row is selected while the source's PRIMARY is dash
    // first), the source-level metadata.protocol describes the primary —
    // not the selected row — so the hls row still takes the hls.js path
    // (the shallow clone ONLY rewrites that one field; wireHlsEngine
    // itself stays untouched).
    teardownShakaEngine();
    const sourceForHls =
      protocol === 'mp4' && currentSource?.metadata?.protocol !== 'mp4'
        ? { ...currentSource, metadata: { ...currentSource.metadata, protocol: 'mp4' as const } }
        : protocol === 'hls' && currentSource?.metadata?.protocol === 'dash'
          ? { ...currentSource, metadata: { ...currentSource.metadata, protocol: 'hls' as const } }
          : currentSource;
    await wireHlsEngine(url, sourceForHls, video);
  }

  $: void wirePlaybackEngine(effectiveMediaUrl, source, videoElement, mediaProtocol);

  // Player startup instrumentation: embed iframe enters the DOM. Svelte 5
  // supports onload/on:load equivalently; the milestone fires per mount
  // (iframeKey change = remount) — duplicate marks for the same key are
  // avoided by tracking the last mounted key.
  let lastMountedIframeKey = '';
  $: if (source?.type === 'embed' && source.url && iframeKey !== lastMountedIframeKey) {
    lastMountedIframeKey = iframeKey;
    markPlayerMilestone('mavero:iframe-mounted');
  }

  // Production-hardening round — teardown registry lifecycle. The embed
  // iframe element binds inside the {#key iframeKey} block: it mounts when
  // the key changes and the whole keyed block unmounts on destroy. The
  // handler diffs against the LAST registered element so every transition
  // is covered — embed remounts (episode/source switches), embed→direct
  // switches (element unbinds to undefined) and destroy — and the module
  // registry never holds a stale detached frame. With no embed mounted
  // (direct source / empty viewport) neutralizeActiveEmbedIframe() is an
  // honest no-op.
  let registeredEmbedIframe: HTMLIFrameElement | null = null;
  $: handleEmbedIframeBinding(iframeElement);
  function handleEmbedIframeBinding(element: HTMLIFrameElement | undefined) {
    if (element === registeredEmbedIframe) return;
    if (registeredEmbedIframe) unregisterEmbedIframe(registeredEmbedIframe);
    registeredEmbedIframe = element ?? null;
    if (element) registerEmbedIframe(element);
  }
  onDestroy(() => {
    handleEmbedIframeBinding(undefined);
    teardownHlsEngine();
    teardownShakaEngine();
  });

  // ----- Phase 6: generic internal-quality controller (spec §31) -----
  //
  // PlayerShell reaches the engine's quality surface ONLY through these
  // exported functions + the `enginequality` event — the shell never imports
  // hls.js or shaka, never sees engine-library types, and the engine is never
  // recreated for an internal level change (seamless switch). Round 42: the
  // controller routes to whichever engine currently owns playback.

  /** Current internal quality options (empty when not engine-driven). */
  export function engineQualityOptions(): PlayerInternalQualityOption[] {
    return activePlaybackEngine()?.getQualityOptions() ?? [];
  }

  /** Phase 10 (GOAL 18): the ACTIVE stream's audio tracks (safe display). */
  export function engineAudioTracks(): HlsAudioTrackLike[] {
    return activePlaybackEngine()?.getAudioTracks() ?? [];
  }

  /** Phase 10 (GOAL 18): select one audio track by engine index. */
  export function selectEngineAudioTrack(index: number) {
    activePlaybackEngine()?.selectAudioTrack(index);
    dispatchEngineQuality();
  }

  /** Current generic selection id (AUTO id or level index string). */
  export function engineQualitySelected(): string | null {
    return activePlaybackEngine()?.getQualitySelection() ?? null;
  }

  /**
   * Select AUTO or one level index by generic id. Echoes the requested
   * mode to the shell immediately (the engine's own events confirm the
   * actual switch as the engine completes it).
   */
  export function selectEngineQuality(id: string) {
    const engine = activePlaybackEngine();
    if (!engine) return;
    if (id === PLAYER_AUTO_QUALITY_ID) engine.setAutoQualityLevel();
    else {
      const index = Number.parseInt(id, 10);
      if (Number.isSafeInteger(index)) engine.setQualityLevel(index);
      else return;
    }
    dispatchEngineQuality();
  }
</script>

<div class="viewport" class:embed={source?.type === 'embed'} class:direct={source?.type === 'direct'}>
  {#if source?.type === 'direct' && mediaUrl}
    <video
      bind:this={videoElement}
      class:display-fill={displayMode === 'fill'}
      class:display-stretch={displayMode === 'stretch'}
      src={(hlsEngineActive || shakaEngineActive) ? undefined : effectiveMediaUrl}
      poster={poster || undefined}
      preload="metadata"
      playsinline
      aria-label={title}
      on:contextmenu|preventDefault
      on:loadedmetadata={() => dispatch('loadedmetadata')}
      on:timeupdate={() => dispatch('timeupdate', { currentTime: videoElement?.currentTime ?? 0, duration: videoElement?.duration || 0 })}
      on:play={() => dispatch('play')}
      on:pause={() => dispatch('pause')}
      on:waiting={() => dispatch('waiting')}
      on:playing={() => dispatch('playing')}
      on:seeking={() => dispatch('seeking')}
      on:seeked={() => dispatch('seeked')}
      on:ended={() => dispatch('ended')}
      on:error={() => dispatch('error')}
      on:durationchange={() => dispatch('durationchange')}
      on:loadeddata={() => dispatch('loadeddata')}
      on:canplay={() => dispatch('canplay')}
      on:progress={() => dispatch('progress')}
    >
      <!-- FIX 3 (2026-12-26) — KEYED track list. The old markup
           special-cased track[0] outside an UNKEYED {#each}, so whenever the
           subtitle list MUTATED after mount (external VDRK tracks arriving,
           episode switches), Svelte patched the EXISTING <track> elements'
           src attributes in place — and a browser NEVER reloads a <track>
           whose src attribute changed after insertion (the TextTrack keeps
           the OLD resource forever, typically the empty data: placeholder).
           The selection then mapped to that stale TextTrack and NOTHING
           rendered. The keyed each (key = the track URL) makes Svelte
           create a FRESH element for every new/changed key — a fresh
           element is inserted with its FINAL src, so its TextTrack loads
           the right file. With the FIX 3 resolver-side proxy rewrite every
           url here is same-origin, so each TextTrack actually loads. -->
      {#if (activeSubtitles ?? []).length === 0}
        <track kind="captions" src="data:text/vtt,WEBVTT" srclang="en" label="Captions unavailable" />
      {:else}
        {#each activeSubtitles as subtitle (subtitle.url)}
          <track kind="captions" src={subtitle.url} srclang={subtitle.language ?? 'und'} label={subtitle.label ?? subtitle.language ?? 'Subtitle'} />
        {/each}
      {/if}
    </video>
  {:else if source?.type === 'embed' && source.url}
    {#key iframeKey}
      <!-- Player startup instrumentation: the validated embed URL is ready and
           the iframe is mounted — no intermediate waits exist between resolver
           response and this element (the viewport renders it as soon as the
           resolved source arrives). -->
      <!-- D) 2026-12-26 — `cross-origin-isolated` added to the allow list.
           2026-12-28 — VidVault docs re-read: their recommended allow list is
           `autoplay; fullscreen; encrypted-media; picture-in-picture;
           compute-pressure` — `compute-pressure` added (both tokens kept; an
           unknown feature-policy token is ignored by browsers). -->
      <iframe
        bind:this={iframeElement}
        src={source.url}
        title={`${title} provider embed`}
        loading="eager"
        allow="autoplay; fullscreen; encrypted-media; picture-in-picture; compute-pressure; cross-origin-isolated"
        sandbox={sandboxAttribute}
        referrerpolicy="no-referrer"
        on:load={() => { markPlayerMilestone('mavero:iframe-load'); dispatch('embedload'); }}
      ></iframe>
    {/key}
  {:else}
    <!-- Focused fixes Issue 3 (2026-10): the empty-orb (a 72px dark
         ring with a low-contrast radial-gradient background) is RETIRED.
         It was the screenshot's "oversized, dark circular spinner around
         the middle of the empty black area" — a SECOND, disconnected
         loading indicator competing with the shell's loading-card.
         The shell's loading-card (now centered in the playback viewport
         with a clean Mavero-accent spinner) is the SINGLE coherent
         loading presentation; the empty-viewport div keeps its subtle
         gradient backdrop so the stage still reads as a player surface
         while the loading-card owns the loading affordance. -->
    <div class="empty-viewport" aria-hidden="true"></div>
  {/if}

  {#if source?.type !== 'embed'}<div class="viewport-shade" aria-hidden="true"></div>{/if}
  <!-- Focused player fixes (Issues 1+2): the custom subtitle overlay —
       renders the selected track's cues with the user's sync offset and
       appearance preferences (native <track> painting is disabled for
       direct sources; PiP/native-fullscreen flips back to the OS painter). -->
  {#if source?.type === 'direct'}
    <PlayerSubtitleOverlay track={selectedTextTrack} video={videoElement} suppressed={subtitleOverlaySuppressed} offsetSeconds={subtitlePrefs.offsetSeconds} sizeScale={subtitlePrefs.sizeScale} position={subtitlePrefs.position} color={subtitlePrefs.color} borderStyle={subtitlePrefs.borderStyle} />
  {/if}
  <!-- Player v3 (states): the corner label is RETIRED — the shell's v3
       buffering card (the concept's smaller ring + mono label) is the single
       coherent buffering presentation, exactly as this file's loading
       principle already required (one loading/buffering surface at a time). -->
</div>

<style>
  .viewport { position: relative; display: grid; min-height: clamp(220px, 56vw, 690px); overflow: hidden; background: var(--base); isolation: isolate; }
  .viewport video, .viewport iframe { position: relative; z-index: 1; width: 100%; height: 100%; min-height: inherit; border: 0; object-fit: contain; background: var(--base); }
  /* Player V2 corrections: display modes (direct video only). Default (no
     class) = Fit → object-fit: contain; Fill → cover (aspect preserved,
     crop allowed); Stretch → fill (both axes, distortion allowed). */
  .viewport video.display-fill { object-fit: cover; }
  .viewport video.display-stretch { object-fit: fill; }
  .viewport iframe { display: block; }
  .viewport.embed { min-height: 0; height: 100%; }
  /* B) Vibranium fix: the iframe MUST have an explicit size —
     width:100% height:100% with the parent providing the height.
     The aspect-ratio fallback is kept for when the parent has no height. */
  .viewport.embed iframe { width: 100%; height: 100%; aspect-ratio: 16 / 9; }
  .viewport-shade { position: absolute; z-index: 2; inset: auto 0 0; height: 38%; pointer-events: none; background: linear-gradient(0deg, rgba(0,0,0,.72), transparent); }
  .empty-viewport { position: absolute; inset: 0; display: grid; place-items: center; background: radial-gradient(circle at 50% 43%, rgba(255,255,255,.06), transparent 26%), linear-gradient(145deg, var(--surface), var(--base) 70%); }
  @media (max-width: 640px) { .viewport { min-height: 56.25vw; max-height: 76dvh; } }
</style>
