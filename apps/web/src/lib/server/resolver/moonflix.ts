/**
 * VidFlix (Moonflix API, direct HLS) resolver adapter — round 51 (2026-11).
 *
 * MOVIE-ONLY since round 60: the CDN's series playlists are intermittent (the
 * same episode plays only on the 2nd/3rd attempt), so `resolve()` returns null
 * for anything that is not a movie BEFORE any config read / API call / probe —
 * an episode resolve costs zero requests and never shows a VidFlix row.
 *
 * SEVENTH DirectStream server group (after Vidsrc, Vidstream/Rivestream,
 * VidVelvet/ThugTV media, VidMovies/ski245raja
 * MP4). Calls the Moonflix JSON API server-side and exposes ONE server row
 * whose URL is a single HLS master playlist. That master carries every audio
 * language, every quality level and every subtitle track — the player's
 * existing Audio and Quality selectors read them from the manifest via hls.js
 * (the repo's standing rule: hls.js levels are authoritative, never invent
 * per-language or per-quality rows).
 *
 * API (server-side only):
 *   Main:    {apiDomain}/api/stream?tmdb={tmdbId}&type={movie|tv}
 *   Backup:  {backupApiDomain}/api/stream?tmdb={tmdbId}&type={movie|tv}
 *   TV only: append &s={season}&e={episode}
 *
 * `tmdbId` is a TMDB NUMERIC id (this source never uses an IMDb id). The API
 * sits behind a WAF that 403s requests without `Referer: https://embed.filmu.in/`
 * — the scraper sends that Referer (plus a browser User-Agent) on every
 * request. The Worker pins the same identity for the CDN (rousav.tech).
 *
 * `sources` always contains EXACTLY ONE entry; the adapter exposes exactly ONE
 * server row. `available: false` (or a missing/empty `sources` array) is a
 * normal miss → NO_SOURCES, not a crash.
 *
 * ROW LABELLING (product requirement):
 *   * `server` is ALWAYS the literal 'VidFlix' → it becomes the LEFT-RAIL
 *     group button in the Server sheet.
 *   * `label` is the API's quality ('1080p') when present, else 'Auto' → it
 *     becomes the ROW TITLE in the right pane.
 *
 * No new `streaming_sources` row and no new `adapter_id` collision — the
 * internal key is `moonflix`
 * and is NOT touched). The admin toggle lives in the DirectStream settings
 * section of /admin/system/api-sources.
 *
 * SECURITY: the adapter NEVER logs playback URLs or the api_key. The scrape
 * runs server-side (no CORS); the URL is wrapped through the same Worker-proxy
 * helper the DirectStream adapter uses
 * (`buildPlaybackUrl(rawHlsUrl, MOONFLIX_REFERER)`) and then
 * `validatePlaybackUrl(url, 'direct')`. On validation failure the adapter
 * throws RESOLUTION_UNAVAILABLE (non-blocking in the merge).
 */

import { ResolverError } from './errors';
import { validatePlaybackUrl } from './safe-url';
import type { AdapterResult, ProviderAdapter } from './types';
import { env as publicEnv } from '$env/dynamic/public';
import { createSupabaseAdminClient } from '$lib/server/supabase/admin';
import { getMoonflixConfig } from '$lib/server/app-config';
import { ScraperError } from '$lib/server/vod/vidsrc-scraper';
import {
  scrapeMoonflix,
  MOONFLIX_REFERER,
  type MoonflixSource,
} from '$lib/server/vod/moonflix-scraper';
import { isInAppProxyOnlyUrl } from '$lib/shared/livetv-proxy';
import { mintWorkerToken } from '$lib/server/stream/token';

export const MOONFLIX_ADAPTER_ID = 'moonflix' as const;

/** TMDB ids are positive decimal integers, no leading zeros (TMDB canonical form). */
const TMDB_ID_PATTERN = /^[1-9][0-9]{0,15}$/;

/**
 * Validates the TMDB id supplied by the resolver context. Rejects missing,
 * empty, non-numeric values (including IMDb tt-prefixed ids) — same defensive
 * pattern as vidsrc-scrape.ts.
 */
function requireTmdbId(raw: string | undefined): string {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!TMDB_ID_PATTERN.test(value)) throw new ResolverError('MISSING_IDENTIFIER');
  return value;
}

/**
 * Builds the playback URL for a VidFlix HLS master — same shape as the
 * DirectStream adapter's `buildPlaybackUrl()` (in vidsrc-scrape.ts). When the
 * Worker is configured, the URL is wrapped server-side (the Worker adds CORS +
 * the forced Referer for rousav.tech); when it is NOT, the raw URL is returned
 * and the client's wireHlsEngine routes it through the in-app
 * /api/livetv/stream-proxy via the isLivetvProxyUrl() check.
 *
 * 2026-11 round 55 — IN-APP-PROXY-ONLY CDNs: `proxy.vidbolt.xyz` (the TV
 * playlist proxy) 403s every Cloudflare Worker request AND sends no CORS
 * header for a browser fetch, while a plain server-side fetch from
 * non-Cloudflare egress returns 200 #EXTM3U (verified live). So the
 * same-origin in-app proxy is the only path that works. For in-app-proxy-only
 * hosts the RAW URL is returned BEFORE the Worker wrap; the CLIENT wraps it
 * in /api/livetv/stream-proxy (PlayerViewport.svelte's effectiveMediaUrl).
 * Movies (img.rousav.tech) still go through the Worker — only this TV CDN is
 * in-app-proxy-only.
 *
 * Local copy of the helper — kept local on purpose (mirrors the vidmovies.ts /
 * vidvelvet.ts convention) so the file has no import cycle with vidsrc-scrape.ts.
 */
function buildPlaybackUrl(rawHlsUrl: string, referer: string): string {
  // 2026-11 round 55 — in-app-proxy-only CDNs: return the raw URL untouched
  // (no Worker wrap). The client wraps it in /api/livetv/stream-proxy.
  if (isInAppProxyOnlyUrl(rawHlsUrl)) return rawHlsUrl;
  const workerBase = (publicEnv.PUBLIC_STREAM_PROXY_URL ?? '').replace(/\/+$/, '');
  if (workerBase) {
    // Phase 1 (security) — no client-supplied `&r=`; the Worker pins the CDN
    // identity itself. `&t=` is the short-lived HMAC token.
    const token = mintWorkerToken(rawHlsUrl);
    const suffix = token ? `&t=${encodeURIComponent(token)}` : '';
    return `${workerBase}/?u=${encodeURIComponent(rawHlsUrl)}${suffix}`;
  }
  return rawHlsUrl;
}

/**
 * Maps a `ScraperError` to the resolver's typed error vocabulary. Mirrors
 * `mapScraperError()` in vidsrc-scrape.ts but with a VidFlix-specific message
 * (so the player UI shows the right "try another source" wording).
 */
function mapScraperError(error: ScraperError): ResolverError {
  switch (error.code) {
    case 'INVALID_PARAMS':
      return new ResolverError('MISSING_IDENTIFIER');
    case 'UPSTREAM_TIMEOUT':
      console.error('[moonflix] scraper timed out.', error.message);
      return overrideMessage(
        new ResolverError('RESOLUTION_TIMEOUT'),
        'VidFlix unavailable. Please try another source.',
      );
    case 'CLOUDFLARE_BLOCKED':
      console.error('[moonflix] WAF blocked the scraper.', error.message);
      return overrideMessage(
        new ResolverError('RESOLUTION_UNAVAILABLE'),
        'VidFlix unavailable. Please try another source.',
      );
    case 'NO_SOURCES':
      console.error('[moonflix] no sources found.', error.message);
      return overrideMessage(
        new ResolverError('RESOLUTION_UNAVAILABLE'),
        'VidFlix unavailable. Please try another source.',
      );
    case 'SCRAPE_FAILED':
    default:
      console.error('[moonflix] scrape failed.', error.code, error.message);
      return overrideMessage(
        new ResolverError('RESOLUTION_UNAVAILABLE'),
        'VidFlix unavailable. Please try another source.',
      );
  }
}

/** Overrides the `message` on a `ResolverError` (mirrors vidsrc-scrape.ts). */
function overrideMessage(error: ResolverError, message: string): ResolverError {
  Object.defineProperty(error, 'message', { value: message, configurable: true, writable: true });
  return error;
}

/** The row label for the single HLS source: the API quality (or 'Auto'). */
function labelForSource(source: MoonflixSource): string {
  const q = source.quality?.trim();
  return q ? q : 'Auto';
}

export const moonflixAdapter: ProviderAdapter = {
  integrationType: 'api',
  adapterId: MOONFLIX_ADAPTER_ID,
  async resolve(context): Promise<AdapterResult | null> {
    // 0. MOVIE-ONLY GATE (round 60). VidFlix plays reliably for movies only —
    //    the CDN's series playlists are intermittent (the same episode plays
    //    on the 2nd/3rd attempt), so the group is intentionally hidden for
    //    series. This returns BEFORE any config read, any API call, any probe
    //    and therefore any proxy traffic: an episode resolve costs zero
    //    requests. The merge treats a null result as "this group has no rows"
    //    (it only warns on a REJECTION), so the player never sees a VidFlix
    //    row for an episode and nothing is logged as a failure.
    if (context.request.mediaType !== 'movie') {
      // PART 2 — diagnostic: log WHY VidFlix returns 0 for series.
      console.info('[moonflix] returning null: movie-only gate (mediaType=' + context.request.mediaType + ')');
      return null;
    }

    // 1. Identity: TMDB id from the resolver context (never internal DB ids,
    //    never an IMDb id — this source is TMDB-driven). Movies never carry a
    //    season/episode, so both stay undefined for the only supported type.
    const tmdbId = requireTmdbId(context.identifiers.tmdbId);
    const season: number | undefined = undefined;
    const episode: number | undefined = undefined;

    // 2. Read the config + enabled flag in ONE DB call. When disabled →
    //    SOURCE_DISABLED (the merge treats this as "group absent", not an
    //    error). A read failure fails CLOSED (the merge still does not push
    //    the group) — same defensive pattern as getVidMoviesConfig().
    let config: Awaited<ReturnType<typeof getMoonflixConfig>>['config'];
    let enabled = false;
    try {
      const client = createSupabaseAdminClient();
      const state = await getMoonflixConfig(client);
      config = state.config;
      enabled = state.enabled;
    } catch {
      // DB read failed — fail closed (group absent), never crash the
      // whole DirectStream resolve.
      throw new ResolverError('SOURCE_DISABLED');
    }
    if (!enabled) {
      throw new ResolverError('SOURCE_DISABLED');
    }

    // 5. Scrape. The scraper handles the main + backup fallback internally.
    let scraped: { source: MoonflixSource; referer: string; provider: 'moonflix' };
    try {
      scraped = await scrapeMoonflix(
        tmdbId,
        context.request.mediaType,
        config,
        season,
        episode,
      );
    } catch (error) {
      if (error instanceof ScraperError) throw mapScraperError(error);
      // Unknown error — propagate as a generic unavailable (non-blocking
      // in the merge).
      console.error(
        '[moonflix] unknown scrape failure',
        error instanceof Error ? error.message : String(error),
      );
      throw overrideMessage(
        new ResolverError('RESOLUTION_UNAVAILABLE'),
        'VidFlix unavailable. Please try another source.',
      );
    }

    // 6. Wrap the URL through the same Worker-proxy helper the DirectStream
    //    adapter uses, then validatePlaybackUrl(url, 'direct'). On failure
    //    throw RESOLUTION_UNAVAILABLE (non-blocking in the merge).
    const proxiedUrl = buildPlaybackUrl(scraped.source.url, MOONFLIX_REFERER);
    let safeUrl: string;
    try {
      safeUrl = validatePlaybackUrl(proxiedUrl, 'direct');
    } catch {
      throw overrideMessage(
        new ResolverError('RESOLUTION_UNAVAILABLE'),
        'VidFlix unavailable. Please try another source.',
      );
    }

    // 7. Return exactly ONE server row. `protocol: 'hls'` is set explicitly
    //    at both the adapter result and the server row (the Worker URL has
    //    no .m3u8 extension — protocolForUrl() would return undefined). The
    //    HLS engine owns playback; audio tracks and quality levels are
    //    discovered dynamically from the manifest.
    const label = labelForSource(scraped.source);
    return {
      type: 'direct',
      url: safeUrl,
      protocol: 'hls',
      metadata: {
        providerName: context.config.provider.name,
        sourceName: context.config.source.name,
        protocol: 'hls',
        servers: [{ url: safeUrl, label, server: 'VidFlix', protocol: 'hls' }],
      },
    };
  },
};
