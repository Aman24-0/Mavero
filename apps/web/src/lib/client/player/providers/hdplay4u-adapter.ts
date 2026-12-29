import type { PlayerSource } from '$lib/shared/player';
import { HDPLAY4U_CAPABILITIES, type ProviderPlaybackCapabilities } from '../capabilities';
import type { AdapterLoadContext, PlayerProviderAdapter } from '../events';

/**
 * HDPlay4u ("Mercury") adapter — hdplay4u.net, integrated 2026-12-29.
 *
 * NO public documentation. Everything below was verified against the live
 * site on 2026-12-29:
 *
 *   URL shapes
 *     movie   https://hdplay4u.net/{imdb_id}
 *     series  https://hdplay4u.net/series/{imdb_id}/s-{season}/ep-{episode}
 *             (the zero-padded form s-01/ep-03 also resolves, and the
 *              unpadded s-1/ep-3 resolves to the SAME episode — so the DB
 *              templates can use the plain {season}/{episode} placeholders)
 *
 *   Query parameters that WORK
 *     ?t=<seconds>   start position (resume) — confirmed
 *     ?autoplay=0|1  autoplay toggle — confirmed
 *   Parameters that do NOT work (probed): audio/lang/quality/share/back/ui
 *   toggles — the audio track (English 5.1 / English stereo / Hindi), the
 *   quality ladder (Auto · HD / FHD) and "Dialogue Boost" live in the
 *   provider's OWN in-page UI. Hindi is the default audio.
 *
 *   Events
 *     NONE documented and none observed — this is a black-box embed. The
 *     adapter registers NO postMessage listener (the generic embed path
 *     applies: no progress events, no commands). That is why the capability
 *     record keeps postMessage / progressEvents / expects_postmessage false.
 *
 *   Resume
 *     The ONLY resume mechanism is the `t` URL parameter → startAt is true
 *     and startAtParam() returns 't' (PlaybackManager appends `t=<seconds>`
 *     when a saved position exists, exactly like VidVault).
 *
 *   UI
 *     When the page runs inside an iframe it renders WITHOUT its own back
 *     arrow (the provider removes it for embeds) — confirmed on-device
 *     (2026-12-29). Mavero's own Back FAB is the only back control. No mask
 *     is applied (the earlier top-right share-icon mask was removed after
 *     the on-device check). isHDPlay4uUrl() is still exported for host
 *     checks.
 */

const HDPLAY4U_HOST = 'hdplay4u.net';

/** True for any hdplay4u.net URL (apex or subdomain). Used by the adapter's
 *  canHandle AND by PlayerShell's share-icon mask. */
export function isHDPlay4uUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === HDPLAY4U_HOST || host.endsWith(`.${HDPLAY4U_HOST}`);
  } catch {
    return false;
  }
}

export class HDPlay4uPlayerAdapter implements PlayerProviderAdapter {
  canHandle(source: PlayerSource): boolean {
    return source.type === 'embed' && isHDPlay4uUrl(source.url);
  }

  load(_context: AdapterLoadContext): void {
    // Black-box embed: nothing to listen to, no command channel.
  }

  destroy(): void {
    // No listeners/timers to release.
  }

  getCapabilities(): ProviderPlaybackCapabilities {
    return HDPLAY4U_CAPABILITIES;
  }

  /** Verified resume parameter: `t` (seconds). */
  startAtParam(): string | null {
    return 't';
  }
}
