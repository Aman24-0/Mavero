import type { PlayerSource } from '$lib/shared/player';
import { BINGEAPI_CAPABILITIES, type ProviderPlaybackCapabilities } from '../capabilities';
import type { AdapterLoadContext, CommandResult, PlayerProviderAdapter } from '../events';
import { PostMessageAdapterBase, safeParseMessage } from './post-message-utils';

/**
 * BingeAPI ("Boron") adapter — bingeapi.st, integrated 2026-12-30.
 *
 * DOCUMENTED contract (https://bingeapi.com/docs/, read 2026-12-30):
 *
 *   URL shapes (the DB templates carry the query string):
 *     movie   https://bingeapi.st/embed/movie/{tmdbId}
 *     series  https://bingeapi.st/embed/tv/{tmdbId}/{season}/{episode}
 *     TMDB id or IMDb id both work; Mavero uses TMDB ids.
 *
 *   postMessage — player → parent:
 *     { source: 'bingeapi_player', event, info }
 *       play · pause · ended            (info null)
 *       time                            (info = current seconds, at most 1/sec)
 *       duration                        (info = length in seconds)
 *       seek                            (info = the new time in seconds)
 *       buffering                       (info = true/false)
 *       serverchange                    (info = server name)
 *       error                           (info = message)
 *   postMessage — parent → player:
 *     { source: 'bingeapi_player_command', command, value }
 *       play · pause · toggle · seek(seconds) · volume · mute · unmute ·
 *       fullscreen · exitfullscreen
 *     Commands sent before the player has loaded are DROPPED — the docs say
 *     to wait for the first event. That is exactly when this adapter sends
 *     the resume seek (see trySendResume).
 *
 *   Resume: the API has NO `t=`-style URL parameter, so `startAtParam()`
 *   returns null and the resume is a postMessage `seek` sent once the
 *   player has proven it is alive (its first event). Progress SAVING is
 *   driven by the `time` events, which this adapter normalizes into the
 *   same `timeupdate` the direct engine emits — Mavero's ProgressWriter
 *   stays the single authority.
 *
 *   Security: origin-gated to https://bingeapi.st (the shared base class),
 *   and the postMessage target origin is the exact provider origin — never
 *   '*'. The payload is read defensively; unknown events are dropped.
 */

const BINGEAPI_ORIGIN = 'https://bingeapi.st';
const PLAYER_MESSAGE_SOURCE = 'bingeapi_player';
const COMMAND_MESSAGE_SOURCE = 'bingeapi_player_command';

/** True for any bingeapi.st URL (apex or subdomain). */
export function isBingeApiUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === 'bingeapi.st' || host.endsWith('.bingeapi.st');
  } catch {
    return false;
  }
}

function isBingeApiMessage(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return record.source === PLAYER_MESSAGE_SOURCE && typeof record.event === 'string';
}

/** Numeric reader that also accepts numeric strings (a common provider quirk). */
function toNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value.trim());
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export class BingeApiPlayerAdapter extends PostMessageAdapterBase implements PlayerProviderAdapter {
  protected readonly origin = BINGEAPI_ORIGIN;

  private iframe: HTMLIFrameElement | null = null;
  private iframeLoadListener: (() => void) | null = null;
  /** Resume position for this session (0 = start fresh). */
  private startPosition = 0;
  /** True once the resume seek was sent (or proven unnecessary). */
  private resumeSent = false;
  /** Last position the player reported (null before the first time event). */
  private lastObservedTime: number | null = null;
  private duration: number | null = null;

  canHandle(source: PlayerSource): boolean {
    return this.canHandleByOrigin(source, BINGEAPI_ORIGIN);
  }

  load(context: AdapterLoadContext): void {
    const requested = context.startPosition;
    this.startPosition = typeof requested === 'number' && Number.isFinite(requested) && requested > 0 ? requested : 0;
    this.resumeSent = false;
    this.lastObservedTime = null;
    this.duration = null;
    this.startListening();
  }

  /** The manager hands over the iframe element once it renders. */
  setIframe(iframe: HTMLIFrameElement): void {
    this.iframe = iframe;
    try {
      this.iframeLoadListener = () => {
        // The iframe finished loading — commands sent now are no longer
        // dropped, so a resume that has not been sent yet can go.
        this.trySendResume();
      };
      iframe.addEventListener('load', this.iframeLoadListener);
    } catch {
      /* must never throw */
    }
  }

  destroy(): void {
    if (this.iframe && this.iframeLoadListener) {
      try {
        this.iframe.removeEventListener('load', this.iframeLoadListener);
      } catch {
        /* must never throw */
      }
    }
    this.iframeLoadListener = null;
    this.iframe = null;
    this.stopListening();
  }

  getCapabilities(): ProviderPlaybackCapabilities {
    return BINGEAPI_CAPABILITIES;
  }

  /** No URL-param resume in this API — the resume is a postMessage seek. */
  startAtParam(): string | null {
    return null;
  }

  // ----- parent → player commands -----

  private postCommand(command: string, value?: number | boolean): boolean {
    const target = this.iframe?.contentWindow;
    if (!target) return false;
    try {
      target.postMessage(
        { source: COMMAND_MESSAGE_SOURCE, command, value: value ?? null },
        BINGEAPI_ORIGIN,
      );
      return true;
    } catch {
      return false;
    }
  }

  private sendCommand(command: string, value?: number | boolean): CommandResult {
    if (this.destroyed) return { ok: false, reason: 'not-ready' };
    return this.postCommand(command, value) ? { ok: true } : { ok: false, reason: 'not-ready' };
  }

  play(): Promise<CommandResult> {
    return Promise.resolve(this.sendCommand('play'));
  }

  pause(): Promise<CommandResult> {
    return Promise.resolve(this.sendCommand('pause'));
  }

  seek(seconds: number): Promise<CommandResult> {
    if (!Number.isFinite(seconds) || seconds < 0) return Promise.resolve({ ok: false, reason: 'unsupported' });
    return Promise.resolve(this.sendCommand('seek', Math.floor(seconds)));
  }

  /**
   * Sends the resume seek ONCE. The docs warn that commands sent before the
   * player has loaded are dropped, so this only runs after the first event
   * (or the iframe load). It also never drags playback backwards: once the
   * player has reported a position at/after the resume point, the resume is
   * considered applied.
   */
  private trySendResume(): void {
    if (this.destroyed || this.resumeSent || this.startPosition <= 0) return;
    if (this.lastObservedTime !== null && this.lastObservedTime >= this.startPosition - 1) {
      this.resumeSent = true;
      return;
    }
    if (this.postCommand('seek', Math.floor(this.startPosition))) this.resumeSent = true;
  }

  protected handleMessage(event: MessageEvent): void {
    const message = safeParseMessage(event.data, isBingeApiMessage);
    if (!message) return;

    // Any event proves the player is alive and accepting commands.
    this.trySendResume();

    const kind = String(message.event);
    const info = message.info;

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
      case 'duration': {
        const seconds = toNumber(info);
        if (seconds !== null && seconds > 0) {
          this.duration = seconds;
          this.emit({ type: 'duration', duration: seconds });
        }
        return;
      }
      case 'time': {
        const seconds = toNumber(info);
        if (seconds === null || seconds < 0) return;
        this.lastObservedTime = seconds;
        this.emit({ type: 'timeupdate', currentTime: seconds, duration: this.duration ?? undefined });
        return;
      }
      case 'seek': {
        const seconds = toNumber(info);
        if (seconds === null || seconds < 0) return;
        this.lastObservedTime = seconds;
        this.emit({ type: 'seeked', currentTime: seconds });
        return;
      }
      case 'buffering':
        this.emit({ type: 'buffering', value: info === true });
        return;
      case 'error': {
        const message = typeof info === 'string' && info.trim() ? info.trim().slice(0, 200) : 'BingeAPI player error';
        this.emit({ type: 'provider-error', message, code: 'bingeapi-error' });
        return;
      }
      default:
        // serverchange / volume / mute / unmute / fullscreen / exitfullscreen —
        // informational only; nothing for Mavero to react to.
        return;
    }
  }
}
