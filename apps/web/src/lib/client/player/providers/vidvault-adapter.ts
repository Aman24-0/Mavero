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
 *       Vidly-style `{ type, data: {…} }` shape so a future docs tweak or a
 *       nested variant cannot silently break progress sync.
 *     SYNC_HISTORY — acknowledged, DROPPED. Mavero's own ProgressWriter is
 *       authoritative (it applies the COMPLETION_TAIL_SECONDS rule, the
 *       next-episode seeding and the finale drop). The documented
 *       `watched`/`media_id` fields are not tied to a Mavero playback
 *       position and guessing their unit would risk writing a wrong position.
 *     VIDVAULT_EXIT — acknowledged, DROPPED. The viewer clicked the
 *       provider's back/exit arrow; Mavero's own Back FAB owns navigation
 *       (exit=0 already suppresses the provider's exit UI; this is the
 *       defensive path).
 *
 *   Parent → player messages: none documented (the docs describe no
 *     parent-to-player command protocol). Resume is therefore NOT available
 *     for VidVault — `startAtParam()` returns null and the capabilities
 *     carry `startAt: false`. Re-opening an episode starts from the
 *     beginning; progress SAVE (player → Mavero) works exactly like the
 *     native player via the normalized event stream.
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

  /** No documented resume parameter — VidVault has no parent→player protocol. */
  startAtParam(): string | null {
    return null;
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

    // SYNC_HISTORY and VIDVAULT_EXIT are documented but not normalized —
    // Mavero's own writer/navigation is authoritative (see class doc).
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
