import type { PlayerSource } from '$lib/shared/player';
import type { PlayerProviderAdapter } from './events';
import { DirectPlayerAdapter } from './direct-adapter';
import { EmbedPlayerAdapter } from './embed-adapter';
import { VidukiPlayerAdapter } from './providers/viduki-adapter';
import { VidApiQzzPlayerAdapter } from './providers/vidapi-qzz-adapter';
import { CinemaOSPlayerAdapter } from './providers/cinemaos-adapter';
import { VidPhantomPlayerAdapter } from './providers/vidphantom-adapter';
import { VidRiftPlayerAdapter } from './providers/vidrift-adapter';
import { TgvidPlayerAdapter } from './providers/tgvid-adapter';
import { VidVaultPlayerAdapter } from './providers/vidvault-adapter';
import { HDPlay4uPlayerAdapter } from './providers/hdplay4u-adapter';
import { BingeApiPlayerAdapter } from './providers/bingeapi-adapter';

/**
 * Adapter registry.
 *
 * Holds the ordered list of `PlayerProviderAdapter` instances. The
 * PlaybackManager calls `pickAdapter(source)` to find the first adapter
 * whose `canHandle(source)` returns true.
 *
 * The registry covers: DirectPlayerAdapter (native HLS/Dash),
 * Viduki, VidApiQzz, CinemaOS, VidPhantom, VidRift, Tgvid,
 * VidVault, and the generic EmbedPlayerAdapter fallback.
 * (2026-12-24 — the three embed adapters of the providers deleted from the
 * DB in the same round were REMOVED together with them; 2026-12-25 — the
 * legacy embed adapter was REMOVED with the legacy provider.)
 *
 * Registration order:
 *   1. DirectPlayerAdapter — handles `source.type === 'direct'`.
 *   2. VidukiPlayerAdapter — handles `https://www.viduki.net`.
 *   3. VidApiQzzPlayerAdapter — handles `https://vidapi.qzz.io`.
 *   4. CinemaOSPlayerAdapter — handles `https://cinemaos.tech` (skeleton).
 *   5. VidPhantomPlayerAdapter — handles `https://vidphantom.com` (skeleton).
 *   6. VidRiftPlayerAdapter — handles `https://embed.vidrift.net`.
 *   7. TgvidPlayerAdapter — handles `https://tgvid.lovable.app`.
 *   8. VidVaultPlayerAdapter — handles `https://vidvault.tech`.
 *   9. HDPlay4uPlayerAdapter — handles `https://hdplay4u.net`.
 *  10. EmbedPlayerAdapter — generic fallback for all other embed sources.
 *
 * Provider-specific adapters are registered BEFORE the generic EmbedPlayerAdapter
 * so that `pickAdapter(source)` matches the provider-specific adapter first
 * (by URL origin). Sources whose URL origin does not match any provider-
 * specific adapter fall through to the generic EmbedPlayerAdapter (black-box
 * behavior).
 *
 * IMPORTANT: the registry is a plain array, not a service locator. There
 * is no DI container. The watch route constructs a single registry per
 * playback session and passes it to the PlaybackManager.
 */
export class PlayerAdapterRegistry {
  private adapters: PlayerProviderAdapter[] = [];

  constructor(adapters?: PlayerProviderAdapter[]) {
    if (adapters) this.adapters.push(...adapters);
  }

  register(adapter: PlayerProviderAdapter): void {
    this.adapters.push(adapter);
  }

  /**
   * Return the first adapter whose `canHandle(source)` returns true, or
   * `null` if none match. Order is registration order — provider-specific
   * adapters are registered first so they take priority over the generic
   * embed adapter.
   */
  pickAdapter(source: PlayerSource): PlayerProviderAdapter | null {
    for (const adapter of this.adapters) {
      try {
        if (adapter.canHandle(source)) return adapter;
      } catch {
        // Adapters are untrusted extensions — a thrown predicate must not
        // crash the manager. Skip the failing adapter.
      }
    }
    return null;
  }

  /** Test helper: list all registered adapters. */
  list(): PlayerProviderAdapter[] {
    return [...this.adapters];
  }
}

/**
 * Build the default registry with the direct adapter, all verified
 * provider-specific embed adapters, and the generic embed fallback.
 *
 * The registry is constructed PER PLAYBACK SESSION (per watch route mount)
 * so adapters do not share state across sessions.
 */
export function createDefaultAdapterRegistry(): PlayerAdapterRegistry {
  return new PlayerAdapterRegistry([
    new DirectPlayerAdapter(),
    // Provider-specific embed adapters (by URL origin, in priority order).
    new VidukiPlayerAdapter(),
    new VidApiQzzPlayerAdapter(),
    // Skeleton adapters (exist but conservative — pending docs verification).
    new CinemaOSPlayerAdapter(),
    new VidPhantomPlayerAdapter(),
    // Verified event-emitting adapter (2026-11-05 integration).
    new VidRiftPlayerAdapter(),
    // Verified event-emitting adapter (2026-10-16 integration).
    new TgvidPlayerAdapter(),
    // VidVault ("Vibranium", 2026-12-09): documented VIDVAULT_PLAYER_EVENT
    // stream from https://vidvault.tech (progress sync via postMessage).
    new VidVaultPlayerAdapter(),
    // HDPlay4u ("Mercury", 2026-12-29): black-box embed with the verified
    // `t=` resume parameter (no postMessage contract).
    new HDPlay4uPlayerAdapter(),
    // BingeAPI ("Boron", 2026-12-30): documented postMessage API (time/duration
    // events → progress; seek command → resume).
    new BingeApiPlayerAdapter(),
    // Generic fallback for all other embed sources (black-box).
    new EmbedPlayerAdapter(),
  ]);
}
