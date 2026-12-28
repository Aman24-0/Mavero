import type { PlayerSource } from '$lib/shared/player';
import { VIDVAULT_CAPABILITIES, type ProviderPlaybackCapabilities } from '../capabilities';
import type { AdapterLoadContext, PlayerProviderAdapter } from '../events';
import { PostMessageAdapterBase, extractNumber, safeParseMessage } from './post-message-utils';

/**
 * VidVault ("Vibranium") adapter — vidvault.tech
 * (https://vidvault.tech/documentation, "Watch Progress Events" section,
 * read 2026-12-09).
 *
 * Provider contract (verified from the official documentation):
 *
 *   URL:   https://vidvault.tech/movie/{tmdbId}?lang=hindi,english&autoplay=1&exit=0
 *          https://vidvault.tech/tv/{tmdbId}/{season}/{episode}?lang=hindi,english&autoplay=1&exit=0
 *          (anime uses the TV route — the owner's decision; Mavero resolves
 *           the show's TMDB id into the series template.)
 *
 *   Static params (DB template, never overridden here):
 *     lang=hindi,english · autoplay=1 · exit=0
 *     `exit=0` is a VidVault-side URL param only (it tells the provider's
 *     player not to show its own back/exit affordance). Mavero does NOT parse
 *     or react to it — the app keeps its own Back FAB navigation.
 *
 *   postMessage (player → parent, origin https://vidvault.tech):
 *     VIDVAULT_PLAYER_EVENT — { event: 'play' | 'pause' | 'timeupdate' |
 *       'ended', currentTime, duration, tmdbId, mediaType, season, episode }
 *       timeupdate fires periodically while playing (throttled by the
 *       provider). The payload fields are carried DIRECTLY on the message
 *       object (not nested under `data`); this adapter ALSO tolerates the
 *       `{ type, data: {…} }` shape so a future docs tweak or a
 *       nested variant cannot silently break progress sync.
 *     SYNC_HISTORY — the docs' continue-watching progress message. The
 *       documented example only shows `data.media_type` / `data.media_id`
 *       (the progress field names are NOT documented), so the payload is
 *       read with the SAME strict names the PLAYER_EVENT uses —
 *       `currentTime` (or `time`) + `duration` (or `total`/`runtime`). When
 *       both are finite and sane (0 < currentTime <= duration) it is
 *       normalized into a `timeupdate` (Mavero's ProgressWriter stays the
 *       single authority for completion / next-episode rules). No guessed
 *       units: a payload without those explicit fields is ignored.
 *     VIDVAULT_EXIT — acknowledged, DROPPED. The viewer clicked the
 *       provider's back/exit arrow; Mavero's own Back FAB owns navigation
 *       (exit=0 already suppresses the provider's exit UI; this is the
 *       defensive path).
 *
 *   Parent → player messages: no command protocol is documented. RESUME is
 *     available through the documented URL parameter `t` (start position in
 *     seconds, e.g. ?t=120): `startAtParam()` returns 't' and the
 *     capabilities carry `startAt: true`, so PlaybackManager appends `t=`
 *     to the embed URL when a saved position exists (same mechanism as
 *     VidApiQzz's `startAt`).
 *
 * Defensive parsing:
 *   - Messages are accepted ONLY from origin 'https://vidvault.tech' (the
 *     base class enforces this; never '*').
 *   - The payload is read defensively: documented fields (event, currentTime,
 *     duration) are extracted; `currentTime` is also accepted as `time`
 *     (common alternate naming). Anything unknown is IGNORED, never thrown on.
 *   - The FIRST payload from the documented origin that does NOT match the
 *     expected shape is logged ONCE with its top-level keys (no values, no
 *     PII) so the owner can send the real shape if the docs drift.
 */

const VIDVAULT_ORIGIN = 'https://vidvault.tech';

/**
 * Shape guard: a message whose `type` is one of the documented VidVault
 * message names. The payload may carry the event fields directly OR nested
 * under a `data` key (tolerant of both shapes).
 */
function isVidVaultMessage(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return record.type === 'VIDVAULT_PLAYER_EVENT' || record.type === 'SYNC_HISTORY' || record.type === 'VIDVAULT_EXIT';
}

/** Read the event payload, tolerating both flat and `{ data: {…} }` shapes. */
function payloadOf(message: Record<string, unknown>): Record<string, unknown> {
  const data = message.data;
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    return data as Record<string, unknown>;
  }
  return message;
}

export class VidVaultPlayerAdapter extends PostMessageAdapterBase implements PlayerProviderAdapter {
  /** Strict origin gate: only the documented https://vidvault.tech origin. */
  protected readonly origin = VIDVAULT_ORIGIN;

  /** One-shot logger for the first unrecognised payload (keys only, no PII). */
  private loggedUnknownPayload = false;

  canHandle(source: PlayerSource): boolean {
    return this.canHandleByOrigin(source, VIDVAULT_ORIGIN);
  }

  load(_context: AdapterLoadContext): void {
    this.loggedUnknownPayload = false;
    this.startListening();
  }

  destroy(): void {
    this.stopListening();
  }

  getCapabilities(): ProviderPlaybackCapabilities {
    return VIDVAULT_CAPABILITIES;
  }

  /**
   * Documented resume parameter: `t` — start playback position in seconds
   * (https://vidvault.tech/documentation, Query Parameters, 2026-12-28).
   * PlaybackManager appends it only when a saved position exists.
   */
  startAtParam(): string | null {
    return 't';
  }

  /** No documented dynamic theming — the DB template carries all params. */
  finalizeEmbedUrl(_url: string): string | null {
    return null;
  }

  protected handleMessage(event: MessageEvent): void {
    const message = safeParseMessage(event.data, isVidVaultMessage);
    if (!message) {
      // From the correct origin but not a recognised VidVault shape. Log the
      // FIRST one's top-level keys ONCE so the owner can send the real shape
      // if the docs drift. No values, no PII — keys only.
      if (!this.loggedUnknownPayload) {
        this.loggedUnknownPayload = true;
        try {
          const raw = event.data;
          const keys = raw && typeof raw === 'object' && !Array.isArray(raw)
            ? Object.keys(raw as Record<string, unknown>)
            : typeof raw === 'string' ? [`<string:${raw.slice(0, 20)}>`] : [`<${typeof raw}>`];
          console.info('[vidvault] unrecognised payload from origin (keys only):', keys);
        } catch {
          /* must never throw */
        }
      }
      return;
    }

    // SYNC_HISTORY — the docs' continue-watching progress message. Only
    // the documented PLAYER_EVENT time field names are accepted (no guessed
    // units): currentTime (or time) + a positive duration.
    if (message.type === 'SYNC_HISTORY') {
      const historyPayload = payloadOf(message);
      const historyTime = extractNumber(historyPayload, 'currentTime') ?? extractNumber(historyPayload, 'time');
      const historyDuration = extractNumber(historyPayload, 'duration') ?? extractNumber(historyPayload, 'total') ?? extractNumber(historyPayload, 'runtime');
      if (historyTime !== null && historyDuration !== null && historyDuration > 0 && historyTime > 0 && historyTime <= historyDuration) {
        this.emit({ type: 'timeupdate', currentTime: historyTime, duration: historyDuration });
      }
      return;
    }

    // VIDVAULT_EXIT is documented but not normalized — Mavero's own
    // navigation is authoritative (see class doc).
    if (message.type !== 'VIDVAULT_PLAYER_EVENT') return;

    const payload = payloadOf(message);
    const kind = typeof payload.event === 'string' ? payload.event : null;
    if (kind === null) return;

    // Tolerant time extraction: accept `currentTime` or the common `time`.
    const duration = extractNumber(payload, 'duration');

    switch (kind) {
      case 'play':
        this.emit({ type: 'play' });
        return;
      case 'pause':
        this.emit({ type: 'pause' });
        return;
      case 'ended':
        this.emit({ type: 'ended' });
        return;
      case 'timeupdate': {
        const currentTime = extractNumber(payload, 'currentTime') ?? extractNumber(payload, 'time');
        if (currentTime === null) return;
        this.emit({ type: 'timeupdate', currentTime, duration: duration ?? undefined });
        return;
      }
      default:
        // Unknown/future event name — dropped, never trusted.
        return;
    }
  }
}
