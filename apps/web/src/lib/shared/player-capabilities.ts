import type { PlayerSource } from './player';

/**
 * Normalized provider playback capabilities.
 *
 * Phase 1 introduces the shape; concrete capability values are populated by
 * the adapter's `getCapabilities()` method. The values MUST be derived from
 * verified documentation per the Phase 0 audit matrix — never inferred from
 * the player UI. Phase 3 populates these from per-provider verified docs.
 *
 * Phase 7: this module is the single source of truth for the
 * `ProviderPlaybackCapabilities` type and per-provider capability constants.
 * Both client code (`src/lib/client/player/capabilities.ts`) and server code
 * (admin UI) import from here so the admin capability matrix displays the
 * exact same values the player uses at runtime.
 */
export type ProviderPlaybackCapabilities = {
  progressEvents: boolean;
  currentTime: boolean;
  duration: boolean;
  seek: boolean;
  startAt: boolean;
  play: boolean;
  pause: boolean;
  volume: boolean;
  subtitles: boolean;
  quality: boolean;
  fullscreen: boolean;
  pictureInPicture: boolean;
  postMessage: boolean;
  /**
   * 2026-12-21 (embed auto-fallback fix): TRUE only for providers whose
   * DOCUMENTED contract promises an always-on postMessage event stream
   * (the provider WILL emit events as soon as its player boots — silence
   * after load is therefore evidence of a crash). FALSE for every other
   * provider: a cross-origin iframe that renders a working player is
   * indistinguishable from a crashed one, so silence must NEVER be treated
   * as failure for them. This is deliberately NARROWER than `postMessage`
   * (which only means "a postMessage protocol is documented at all") —
   * currently only VidVault qualifies.
   */
  expects_postmessage: boolean;
  nextEpisode: boolean;
};

/**
 * Conservative defaults derived from the Phase 0 audit.
 *
 * Direct HTML5 `<video>` playback is fully observable by Mavero — every
 * capability is `true` except `nextEpisode` (which is a provider-side concept,
 * not a video-element concept) and `postMessage` (direct playback does not
 * emit postMessage events).
 *
 * Generic embed playback (the fallback before any provider-specific adapter
 * is registered) is treated as a black box — Mavero cannot observe or
 * command any of the embed's internals from the parent.
 */
export const DIRECT_PLAYBACK_CAPABILITIES: ProviderPlaybackCapabilities = {
  progressEvents: true,
  currentTime: true,
  duration: true,
  seek: true,
  startAt: true,
  play: true,
  pause: true,
  volume: true,
  subtitles: true,
  quality: true,
  fullscreen: true,
  pictureInPicture: true,
  postMessage: false,
  expects_postmessage: false,
  nextEpisode: false,
};

export const EMBED_PLAYBACK_CAPABILITIES: ProviderPlaybackCapabilities = {
  progressEvents: false,
  currentTime: false,
  duration: false,
  seek: false,
  startAt: false,
  play: false,
  pause: false,
  volume: false,
  subtitles: false,
  quality: false,
  fullscreen: true,
  pictureInPicture: false,
  postMessage: false,
  expects_postmessage: false,
  nextEpisode: false,
};

/**
 * Pick the conservative default capabilities for a resolved source.
 */
export function defaultCapabilitiesForSource(source: PlayerSource | null): ProviderPlaybackCapabilities {
  if (!source) return EMBED_PLAYBACK_CAPABILITIES;
  return source.type === 'direct' ? DIRECT_PLAYBACK_CAPABILITIES : EMBED_PLAYBACK_CAPABILITIES;
}

// ----- Phase 3: per-provider VERIFIED capability sets -----
//
// Each constant below is derived from the Phase 0 provider capability
// matrix. Capabilities are marked `true` ONLY when the provider's official
// documentation explicitly confirms the integration mechanism (a documented
// postMessage event name, a documented URL parameter, or a documented
// command API). UNKNOWN capabilities default to `false`.
//
// IMPORTANT: `(e)` in the Phase 0 matrix means "documented as an event
// (player→parent) but NOT as a parent command." For the capabilities model:
//   - If a provider posts `play`/`pause` as events, `progressEvents` =
//     `true` and `currentTime`/`duration` = `true` (if the event payload
//     includes them), but `play`/`pause` (as COMMANDS) = `false` because
//     the parent cannot command the provider to play/pause — it can only
//     OBSERVE the provider's own play/pause state changes.
//   - `seek` is `true` only when a parent→player seek COMMAND is documented
//     (not just a `seeked` event). Only verified providers have this.

/**
 * Viduki — viduki.net homepage #api.
 *
 * VERIFIED: `viduki:all-servers-failed` postMessage (server-failover signal).
 * VERIFIED: MEDIA_DATA postMessage (progress.watched / progress.duration).
 * NOT VERIFIED: play/pause/ended events.
 * NOT VERIFIED: startAt URL param (resume handled via provider's localStorage).
 * NOT VERIFIED: seek, subtitles, quality, PiP, fullscreen.
 *
 * The `viduki:all-servers-failed` signal is used for V1→V2 fallback (already
 * handled in the watch route; Phase 3 moves it into this adapter).
 */
export const VIDUKI_CAPABILITIES: ProviderPlaybackCapabilities = {
  progressEvents: true,
  currentTime: true,
  duration: true,
  seek: false,
  startAt: false,
  play: false,
  pause: false,
  volume: false,
  subtitles: false,
  quality: false,
  fullscreen: false,
  pictureInPicture: false,
  postMessage: true,
  expects_postmessage: false,
  nextEpisode: false,
};

/**
 * CinemaOS — cinemaos.tech/embed.
 *
 * VERIFIED: PostMessage API exists ("Control playback and track progress
 * from your own page").
 * VERIFIED: ?autoNext= / ?autoPlay= URL params.
 * VERIFIED: fullscreen (allowfullscreen, allow="encrypted-media").
 * PARTIAL: play/pause control (docs say you CAN control playback, but
 * exact method names are in JS-rendered content that could not be extracted).
 *
 * Because the exact event payload structure is UNKNOWN (JS-rendered docs),
 * this adapter CANNOT parse specific messages. It registers a listener
 * but does not normalize events until the payload structure is verified.
 * Capabilities reflect this: postMessage = true, but currentTime/duration/
 * play/pause/seek = false (UNKNOWN → treated as false per the "unknown is
 * not supported" rule).
 */
export const CINEMAOS_CAPABILITIES: ProviderPlaybackCapabilities = {
  progressEvents: false,
  currentTime: false,
  duration: false,
  seek: false,
  startAt: false,
  play: false,
  pause: false,
  volume: false,
  subtitles: false,
  quality: false,
  fullscreen: true,
  pictureInPicture: false,
  postMessage: true,
  expects_postmessage: false,
  nextEpisode: true,
};

/**
 * VidAPI.qzz.io — vidapi.qzz.io homepage.
 *
 * VERIFIED: MEDIA_DATA postMessage (progress.watched / progress.duration /
 * progress.percentage).
 * VERIFIED: ?startAt= URL param.
 * VERIFIED: ?nextbutton= (next episode).
 * VERIFIED: ?sub_file= / ?sub_label= (subtitles via URL).
 * VERIFIED: fullscreen (allowfullscreen).
 * NOT VERIFIED: PLAYER_EVENT stream (VidAPI.qzz.io
 *   posts ONLY MEDIA_DATA, not play/pause/ended events).
 * NOT VERIFIED: seek, quality, PiP.
 *
 * play/pause = false (no play/pause events documented).
 */
export const VIDAPI_QZZ_CAPABILITIES: ProviderPlaybackCapabilities = {
  progressEvents: true,
  currentTime: true,
  duration: true,
  seek: false,
  startAt: true,
  play: false,
  pause: false,
  volume: false,
  subtitles: true,
  quality: false,
  fullscreen: true,
  pictureInPicture: false,
  postMessage: true,
  expects_postmessage: false,
  nextEpisode: true,
};

/**
 * VidPhantom — vidphantom.com (origin currently 522 / unreachable).
 *
 * PARTIAL: search-engine snippet confirms a "Player Events" postMessage
 * section with play/pause events. The full docs could not be retrieved
 * because the origin is unreachable (HTTP 522).
 *
 * Because the exact payload structure is UNKNOWN (only a search snippet),
 * this adapter CANNOT reliably parse messages. It registers a listener
 * but does not normalize events until the origin recovers and the full
 * docs are verified. All capabilities are conservative (false) except
 * `postMessage` (the snippet confirms the API exists).
 */
export const VIDPHANTOM_CAPABILITIES: ProviderPlaybackCapabilities = {
  progressEvents: false,
  currentTime: false,
  duration: false,
  seek: false,
  startAt: false,
  play: false,
  pause: false,
  volume: false,
  subtitles: false,
  quality: false,
  fullscreen: false,
  pictureInPicture: false,
  postMessage: true,
  expects_postmessage: false,
  nextEpisode: false,
};

/**
 * VidRift — embed.vidrift.net (https://vidrift.net/docs, official documentation).
 *
 * VERIFIED (official documentation):
 *   URL:   https://embed.vidrift.net/embed/movie/{tmdbId}
 *          https://embed.vidrift.net/embed/tv/{tmdbId}/{season}/{episode}
 *          (anime is TV content under the hood — the TV shape with the
 *           show's TMDB id; the legacy embed.vidrift.in host serves the
 *           same player from its own origin — Mavero uses the canonical
 *           .net origin exclusively)
 *   Params (approved config): brand=MAVERO, brandLogo (dynamic, Mavero
 *          origin favicon), brandColor (dynamic, live --color-primary
 *          token WITHOUT '#'), watermark=1 (reuses brandLogo),
 *          showTitle=1, hide=fullscreen (ONLY fullscreen — Mavero owns
 *          fullscreen). poster/exit/uiScale/controlBg/font/muted/autoplay/
 *          layout/mobileSheets are deliberately NOT set (documented
 *          defaults preserved).
 *   postMessage (player → parent, origin https://embed.vidrift.net; all
 *   player messages carry tmdbId, mediaType, season, episode):
 *     vidrift:progress {currentTime, duration} — every 5s while playing
 *     vidrift:paused {currentTime} / vidrift:unpaused {currentTime}
 *     vidrift:ended — playback reached the end
 *     vidrift:nextup — once, 30s before the end (informational)
 *     vidrift:nextup-play — Up Next countdown/click; only after the page
 *       has sent vidrift:nextup-info
 *     vidrift:episode {season, episode} — in-player episode pick (the
 *       in-player list steps aside once nextup-info is sent)
 *     vidrift:ui-visible / vidrift:ui-hidden / vidrift:exit /
 *       vidrift:mobile-panel — acknowledged, not normalized
 *   postMessage (parent → player):
 *     vidrift:resume {currentTime} — seek (NOT a URL param); "safe to
 *       send before the video is ready; it is applied once it is"
 *     vidrift:nextup-info {next: {season, episode} | null} — take over
 *       episodes (null on the last episode)
 *     vidrift:quality-preference / vidrift:mobile-option — not used
 *
 * play/pause as COMMANDS = false (VidRift posts play/pause as EVENTS; the
 * parent cannot command them). seek as a command = false (vidrift:resume
 * is a one-shot resume seek at load, not a general seek command — the
 * capability matrix models arbitrary mid-playback seeks, which VidRift
 * does not document).
 */
export const VIDRIFT_CAPABILITIES: ProviderPlaybackCapabilities = {
  progressEvents: true,
  currentTime: true,
  duration: true,
  seek: false,
  startAt: true,
  play: false,
  pause: false,
  volume: false,
  subtitles: false,
  quality: false,
  fullscreen: true,
  pictureInPicture: false,
  postMessage: true,
  expects_postmessage: false,
  nextEpisode: true,
};

/**
 * TGVID — tgvid.lovable.app (https://tgvid.lovable.app/docs, official
 * documentation, verified 2026-10-16).
 *
 * VERIFIED (official documentation):
 *   URL:   https://tgvid.lovable.app/embed/movie/{tmdbId}
 *          https://tgvid.lovable.app/embed/tv/{tmdbId}/{season}/{episode}
 *   Params: color (hex WITHOUT '#', accent of the player UI), back
 *          (default true), episodeSelector (TV, default true),
 *          autoplayNextEp (TV, default true), lang (hi|eng|jap|tam|tel —
 *          "Preferred audio language … Hindi-dub servers are listed
 *          first"), server (start with a specific server), loading (1-3),
 *          t (seconds — "Start the video at a specific time … Overrides
 *          the saved resume position" → the resume parameter).
 *   postMessage (player → parent, origin https://tgvid.lovable.app):
 *     {type:"TGFLIX_EVENT", event: ready|play|pause|timeupdate|seeked|
 *     buffering|playing|ended|error|volume|source|state, currentTime,
 *     duration, paused, tmdbId, mediaType, source}.
 *   Commands (parent → player): iframe.contentWindow.postMessage(
 *     {type:"TGFLIX_CMD", cmd, value}) with cmd: play|pause|seek(seconds)|
 *     volume(0-1)|mute|unmute|getState. The documentation posts with a
 *     wildcard target origin — Mavero deliberately targets the EXACT
 *     https://tgvid.lovable.app origin instead. Commands carry NO
 *     documented ack/response — the adapter reports a command as sent and
 *     NEVER fabricates success or local playback state from it.
 *   iframe attrs (documented snippet): allow="autoplay; encrypted-media;
 *     fullscreen; picture-in-picture" + allowfullscreen.
 * NOT VERIFIED / NOT USED: subtitles + quality as parent-facing APIs (both
 *   exist only INSIDE the provider's own player UI), PiP, nextEpisode (the
 *   Mavero integration sets episodeSelector=false + autoplayNextEp=false —
 *   Mavero's own episode navigation + progress attribution stay
 *   authoritative), app-name/custom-branding parameter (none documented —
 *   none invented).
 */
export const TGVID_CAPABILITIES: ProviderPlaybackCapabilities = {
  progressEvents: true,
  currentTime: true,
  duration: true,
  seek: true,
  startAt: true,
  play: true,
  pause: true,
  volume: true,
  subtitles: false,
  quality: false,
  fullscreen: true,
  pictureInPicture: false,
  postMessage: true,
  expects_postmessage: false,
  nextEpisode: false,
};

// VidVault ("Vibranium", 2026-12-09 integration; docs re-read 2026-12-28):
// documented VIDVAULT_PLAYER_EVENT stream (play/pause/timeupdate/ended) and
// SYNC_HISTORY from origin https://vidvault.tech. RESUME is documented as a
// URL parameter — `t` = start position in seconds (e.g. ?t=120) — so
// startAt is true and the adapter's startAtParam() returns 't' (no
// parent→player command protocol exists: seek/play/pause stay false).
// Progress SAVE works exactly like the native player via the normalized
// event stream (the COMPLETION_TAIL_SECONDS rule, next-episode seeding and
// finale drop all apply). fullscreen is true (the iframe allow carries
// fullscreen; VidVault's docs forbid sandbox, so the provider is configured
// unrestricted).
export const VIDVAULT_CAPABILITIES: ProviderPlaybackCapabilities = {
  progressEvents: true,
  currentTime: true,
  duration: true,
  seek: false,
  startAt: true,
  play: false,
  pause: false,
  volume: false,
  subtitles: true,
  quality: false,
  fullscreen: true,
  pictureInPicture: false,
  postMessage: true,
  // NOT an always-on contract: the docs promise progress events while
  // playing, they do NOT promise events the moment the player boots. The
  // earlier "fires as soon as the player boots" assumption produced false
  // 'no-events' verdicts (owner report 2026-12-28: VidVault loaded, the
  // stream played, yet the watchdog fired at 45s/142s and marked the source
  // RED). Silence is not evidence of failure — see providerExpectsPostMessage.
  expects_postmessage: false,
  nextEpisode: false,
};

// HDPlay4u ("Mercury", 2026-12-29 integration) — hdplay4u.net. NO public
// documentation: the owner supplied the iframe snippet and the URL shapes
// only (verified 2026-12-29):
//     movie  https://hdplay4u.net/{imdb_id}
//     series https://hdplay4u.net/series/{imdb_id}/s-{season}/ep-{episode}
//     ?t=<seconds>  → start position (resume) — the ONLY working query param
//     ?autoplay=0|1 → autoplay toggle (also verified)
// Everything else (audio track, quality, dialogue boost) lives in the
// provider's OWN in-page UI — no URL param, no postMessage contract.
// So: black-box embed — no progress events, no commands; startAt is TRUE
// (the `t` param, via the adapter's startAtParam) and fullscreen is TRUE.
export const HDPLAY4U_CAPABILITIES: ProviderPlaybackCapabilities = {
  progressEvents: false,
  currentTime: false,
  duration: false,
  seek: false,
  startAt: true,
  play: false,
  pause: false,
  volume: false,
  subtitles: false,
  quality: false,
  fullscreen: true,
  pictureInPicture: false,
  postMessage: false,
  expects_postmessage: false,
  nextEpisode: false,
};

// BingeAPI ("Boron", 2026-12-30 integration) — bingeapi.st, documented at
// https://bingeapi.com/docs/ (read 2026-12-30):
//   * postMessage events: play · pause · ended · time (sec, ≤1/sec) ·
//     duration · seek · buffering · serverchange · error
//   * postMessage commands: play · pause · toggle · seek(seconds) · volume ·
//     mute/unmute · fullscreen/exitfullscreen
//   * NO start-position URL parameter — resume is the `seek` command after
//     the first event (so startAt is false; seek is true).
//   * expects_postmessage stays false: the docs promise events while
//     playing, not an always-on boot contract (same rule as VidVault).
export const BINGEAPI_CAPABILITIES: ProviderPlaybackCapabilities = {
  progressEvents: true,
  currentTime: true,
  duration: true,
  seek: true,
  startAt: false,
  play: true,
  pause: true,
  volume: true,
  subtitles: true,
  quality: false,
  fullscreen: true,
  pictureInPicture: false,
  postMessage: true,
  expects_postmessage: false,
  nextEpisode: false,
};

// ----- Phase 7: adapter_id → capabilities lookup -----
//
// The admin capability matrix uses this map to display per-adapter
// capability values. Providers with no registered adapter (generic template
// providers) have no entry here — the admin UI displays "Unknown" for those.
//
// IMPORTANT: do NOT "upgrade" capabilities based on assumptions. If a
// provider's docs are partial or unreachable, preserve the conservative
// values. The admin UI must distinguish:
//   SUPPORTED  (verified true)
//   UNSUPPORTED (verified false)
//   UNKNOWN    (no adapter registered / capability not verified)
//
// For providers with a registered adapter, the values below are the
// VERIFIED truth. For providers without a registered adapter, the admin UI
// shows UNKNOWN for all 14 fields (NOT unsupported).
//
// NOTE: The DB `capabilities` JSON column on `streaming_providers` and
// `streaming_sources` is a SEPARATE concept — it stores media-type support
// (movie/series/anime), sandbox policy, allowed origins, experimental flags,
// etc. The 14-field `ProviderPlaybackCapabilities` matrix below is a
// code-level truth derived from verified provider docs, NOT stored in the
// DB. Do not confuse these two capability systems.

export const PROVIDER_CAPABILITY_MAP: Record<string, ProviderPlaybackCapabilities> = {
  'viduki': VIDUKI_CAPABILITIES,
  'cinemaos': CINEMAOS_CAPABILITIES,
  'vidapi-qzz': VIDAPI_QZZ_CAPABILITIES,
  'vidphantom': VIDPHANTOM_CAPABILITIES,
  'vidrift': VIDRIFT_CAPABILITIES,
  'tgvid': TGVID_CAPABILITIES,
  // VidVault ("Vibranium", 2026-12): documented VIDVAULT_PLAYER_EVENT stream
  // from https://vidvault.tech — see VIDVAULT_CAPABILITIES above.
  'vidvault': VIDVAULT_CAPABILITIES,
  // HDPlay4u ("Mercury", 2026-12-29): black-box embed, `t=` start param —
  // see HDPLAY4U_CAPABILITIES above.
  'hdplay4u': HDPLAY4U_CAPABILITIES,
  // BingeAPI ("Boron", 2026-12-30) — documented postMessage API.
  'bingeapi': BINGEAPI_CAPABILITIES,
};

/**
 * Look up playback capabilities for a given adapter_id. Returns `null` when
 * the adapter_id has no registered capability mapping — the admin UI should
 * display "Unknown" (NOT unsupported) in that case.
 */
export function lookupProviderCapabilities(adapterId: string | null | undefined): ProviderPlaybackCapabilities | null {
  if (!adapterId) return null;
  return PROVIDER_CAPABILITY_MAP[adapterId] ?? null;
}

/**
 * 2026-12-21 (embed auto-fallback fix): the DOCUMENTED embed origins of the
 * providers whose capabilities carry `expects_postmessage: true` — i.e. the
 * only providers for which post-load silence is evidence of a crash.
 *
 * 2026-12-28 — EMPTY: the VidVault docs (re-read 2026-12-28) promise progress
 * events while PLAYING, not events at boot, so VidVault no longer qualifies
 * (its false 'no-events' verdicts are the owner-reported 45s/142s alarms).
 * With no documented always-on contract, the embed silence watchdog arms for
 * no provider — a silent cross-origin iframe is never treated as a failure.
 */
const POSTMESSAGE_CONTRACT_HOSTS: ReadonlyArray<string> = [];

/**
 * Whether the provider behind this embed URL has a DOCUMENTED always-on
 * postMessage event contract (`expects_postmessage === true`). Only these
 * providers may arm the embed silence watchdog — for every other provider a
 * silent cross-origin iframe is indistinguishable from a working one and
 * must never be treated as a failure. Malformed URLs → false (never guess).
 */
export function providerExpectsPostMessage(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const host = new URL(url).hostname.toLowerCase();
    return POSTMESSAGE_CONTRACT_HOSTS.some((documented) => host === documented || host.endsWith(`.${documented}`));
  } catch {
    return false;
  }
}

/**
 * The ordered list of capability field keys, for display in the admin matrix.
 * Matches the order in `ProviderPlaybackCapabilities`.
 */
export const CAPABILITY_FIELDS: ReadonlyArray<keyof ProviderPlaybackCapabilities> = [
  'progressEvents',
  'currentTime',
  'duration',
  'seek',
  'startAt',
  'play',
  'pause',
  'volume',
  'subtitles',
  'quality',
  'fullscreen',
  'pictureInPicture',
  'postMessage',
  'expects_postmessage',
  'nextEpisode',
];

/**
 * Human-readable labels for each capability field, for admin display.
 */
export const CAPABILITY_LABELS: Record<keyof ProviderPlaybackCapabilities, string> = {
  progressEvents: 'Progress Events',
  currentTime: 'Current Time',
  duration: 'Duration',
  seek: 'Seek',
  startAt: 'Start At',
  play: 'Play',
  pause: 'Pause',
  volume: 'Volume',
  subtitles: 'Subtitles',
  quality: 'Quality',
  fullscreen: 'Fullscreen',
  pictureInPicture: 'PiP',
  postMessage: 'PostMessage',
  expects_postmessage: 'Expects PostMessage Stream',
  nextEpisode: 'Next Episode',
};
