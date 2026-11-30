/**
 * VidMovies (ski245raja MP4) resolver adapter — round 50 (2026-11).
 *
 * SIXTH DirectStream server group (after Vidsrc, Vidstream/Rivestream,
 * VidVelvet/ThugTV media). Scrapes
 * `https://ski245raja.bar/fast/{imdbId}` for direct MP4 URLs and exposes ONE
 * SERVER ROW PER AUDIO LANGUAGE in the player's Server sheet — exactly the way
 * Vidstream and VidVelvet already appear there.
 *
 * MOVIES and SERIES are scraped DIFFERENTLY (see vidmovies-scraper.ts §1):
 *   * MOVIE — one fetch (no query string), every language parsed from the
 *     embedded JSON array (the `<source>` tag is always Hindi and is NEVER
 *     read in movie mode).
 *   * SERIES — N parallel fetches (one per configured language), each carrying
 *     season/episode/lang query params. A single failed language is SKIPPED;
 *     only a total failure errors.
 *
 * Rows are MP4 / H.264 (never HLS, never DASH). They MUST take the NATIVE
 * playback path — `hls.js` and the VOD DASH engine must never touch them. `protocol: 'mp4'`
 * is set explicitly at both the adapter result and each server row (the Worker
 * URL has no .mp4 extension — `protocolForUrl()` would return `undefined`).
 *
 * ROW LABELLING (product requirement):
 *   * `server` is ALWAYS the literal 'VidMovies' → it becomes the LEFT-RAIL
 *     group button in the Server sheet.
 *   * `label` is the audio language name ('Hindi', 'English', …) → it becomes
 *     the ROW TITLE in the right pane (the sheet already prints `server` as
 *     the row's subtitle, so 'VidMovies (Hindi)' would read as "VidMovies
 *     (Hindi) / VidMovies" — never compose that).
 *   * Single-audio title → still the language name; unknown language → 'Auto'.
 *
 * No new `streaming_sources` row and no new `adapter_id` in the database —
 * VidMovies is a GROUP inside the existing DirectStream source, exactly like
 * The admin toggle lives in the DirectStream settings section of
 * /admin/system/api-sources.
 *
 * SECURITY: the adapter NEVER logs playback URLs. The scrape runs server-side
 * (no CORS); each row's URL is wrapped through the same Worker-proxy helper
 * the DirectStream adapter uses (`buildPlaybackUrl(rawMp4, VIDMOVIES_REFERER)`)
 * and then `validatePlaybackUrl(url, 'direct')`. Anything that fails validation
 * is dropped, never coerced.
 */

import { ResolverError } from './errors';
import { validatePlaybackUrl } from './safe-url';
import type { AdapterResult, ProviderAdapter } from './types';
import { env as publicEnv } from '$env/dynamic/public';
import { workerProxyUrl as buildWorkerUrl } from '$lib/server/stream/worker-url';

import { createSupabaseAdminClient } from '$lib/server/supabase/admin';
import { getVidMoviesConfig } from '$lib/server/app-config';
import {
  scrapeVidMovies,
  ScraperError,
  VIDMOVIES_REFERER,
  type VidMoviesSource,
} from '$lib/server/vod/vidmovies-scraper';

export const VIDMOVIES_ADAPTER_ID = 'vidmovies' as const;

/** IMDb id canonical form: `tt` + 7-9 digits (matches the scraper). */
const IMDB_ID_PATTERN = /^tt\d{7,9}$/;

/**
 * Validates the IMDb id supplied by the resolver context. Rejects missing,
 * empty, non-IMDb-shaped values (including bare TMDB numeric ids) — same
 * defensive pattern as vixolity.ts.
 */
function requireImdbId(raw: string | undefined): string {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!IMDB_ID_PATTERN.test(value)) throw new ResolverError('MISSING_IDENTIFIER');
  return value;
}

/** Upper bound mirrors the resolver request's own season/episode validation. */
function requirePositiveInt(raw: number | undefined): number {
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1 || raw > 10000) {
    throw new ResolverError('MISSING_IDENTIFIER');
  }
  return raw;
}

/**
 * Builds the playback URL for a VidMovies MP4 — same shape as the DirectStream
 * adapter's `buildPlaybackUrl()` (in vidsrc-scrape.ts). When the Worker is
 * configured, the URL is wrapped server-side (the Worker adds CORS + the
 * forced Referer for ski245raja.site); when it is NOT, the raw URL is returned
 * and the client's wireHlsEngine routes it through the in-app
 * /api/livetv/stream-proxy via the isLivetvProxyUrl() check.
 *
 * Local copy of the helper — kept local on purpose (mirrors the vidvelvet.ts /
 * vidvelvet.ts convention) so the file has no import cycle with vidsrc-scrape.ts.
 */
function buildPlaybackUrl(rawMp4Url: string, referer: string): string {
  const workerBase = (publicEnv.PUBLIC_STREAM_PROXY_URL ?? '').replace(/\/+$/, '');
  if (workerBase) {
    // Phase 1 (security) — token-aware; no client-supplied `&r=`.
    return buildWorkerUrl(rawMp4Url);
  }
  return rawMp4Url;
}

/**
 * Maps a `ScraperError` to the resolver's typed error vocabulary. Mirrors
 * `mapScraperError()` in vidsrc-scrape.ts but with a VidMovies-specific message
 * (so the player UI shows the right "try another source" wording).
 */
function mapScraperError(error: ScraperError): ResolverError {
  switch (error.code) {
    case 'INVALID_PARAMS':
      return new ResolverError('MISSING_IDENTIFIER');
    case 'UPSTREAM_TIMEOUT':
      console.error('[vidmovies] scraper timed out.', error.message);
      return overrideMessage(
        new ResolverError('RESOLUTION_TIMEOUT'),
        'VidMovies timed out. The video provider took too long to respond. Please try again or select another source.',
      );
    case 'CLOUDFLARE_BLOCKED':
      console.error('[vidmovies] Cloudflare blocked the scraper.', error.message);
      return overrideMessage(
        new ResolverError('RESOLUTION_UNAVAILABLE'),
        'VidMovies unavailable: the provider is blocking requests. Please try another source.',
      );
    case 'NO_SOURCES':
      console.error('[vidmovies] no sources found.', error.message);
      return overrideMessage(
        new ResolverError('RESOLUTION_UNAVAILABLE'),
        'VidMovies unavailable. Please try another source.',
      );
    case 'SCRAPE_FAILED':
    default:
      console.error('[vidmovies] scrape failed.', error.code, error.message);
      return overrideMessage(
        new ResolverError('RESOLUTION_UNAVAILABLE'),
        'VidMovies unavailable. Please try another source.',
      );
  }
}

/** Overrides the `message` on a `ResolverError` (mirrors vidsrc-scrape.ts). */
function overrideMessage(error: ResolverError, message: string): ResolverError {
  Object.defineProperty(error, 'message', { value: message, configurable: true, writable: true });
  return error;
}

/** The row label for one MP4 source: the language name (or 'Auto'). */
function labelForSource(source: VidMoviesSource): string {
  const lang = source.language?.trim();
  return lang ? lang : 'Auto';
}

export const vidmoviesAdapter: ProviderAdapter = {
  integrationType: 'api',
  adapterId: VIDMOVIES_ADAPTER_ID,
  async resolve(context): Promise<AdapterResult | null> {
    // 1. Defensive media-type gate (mirrors bluevelvet/vixolity/vidsrc).
    if (context.request.mediaType !== 'movie' && context.request.mediaType !== 'series') {
      throw new ResolverError('UNSUPPORTED_MEDIA_TYPE');
    }

    // 2. Identity: IMDb id from the resolver context (never internal DB ids,
    //    never the TMDB id — the substitution is structurally impossible:
    //    a TMDB id is numeric and IMDB_ID_PATTERN requires the tt-prefix).
    const imdbId = requireImdbId(context.identifiers.imdbId);

    // 3. Series require season + episode (positive integers).
    let season: number | undefined;
    let episode: number | undefined;
    if (context.request.mediaType === 'series') {
      season = requirePositiveInt(context.request.season);
      episode = requirePositiveInt(context.request.episode);
    }

    // 4. Read the config + enabled flag in ONE DB call. When disabled →
    //    SOURCE_DISABLED (the merge treats this as "group absent", not an
    //    error). A read failure fails CLOSED (the merge still does not push
    //    the group) — same defensive pattern as getScraperConfig().
    let config: Awaited<ReturnType<typeof getVidMoviesConfig>>['config'];
    let enabled = false;
    try {
      const client = createSupabaseAdminClient();
      const state = await getVidMoviesConfig(client);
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

    // 5. Scrape. The scraper handles the movie/series split internally
    //    (one fetch for movies, N parallel fetches for series). Rows are
    //    deduped by URL inside the scraper.
    let scraped: { sources: VidMoviesSource[]; referer: string; provider: 'ski245raja' };
    try {
      scraped = await scrapeVidMovies(
        imdbId,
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
        '[vidmovies] unknown scrape failure',
        error instanceof Error ? error.message : String(error),
      );
      throw overrideMessage(
        new ResolverError('RESOLUTION_UNAVAILABLE'),
        'VidMovies unavailable. Please try another source.',
      );
    }

    // 6. Map every row to a server entry, wrapping the URL through the
    //    same Worker-proxy helper the DirectStream adapter uses, then
    //    validatePlaybackUrl(url, 'direct'). Drop rows that fail validation.
    const rows: Array<{
      url: string;
      label: string;
      server: 'VidMovies';
      language: string;
      protocol: 'mp4';
    }> = [];
    const seenUrls = new Set<string>();
    for (const source of scraped.sources) {
      if (rows.length >= 28) break;
      const candidateUrl = buildPlaybackUrl(source.url, VIDMOVIES_REFERER);
      try {
        validatePlaybackUrl(candidateUrl, 'direct');
      } catch {
        continue;
      }
      if (seenUrls.has(candidateUrl)) continue;
      seenUrls.add(candidateUrl);
      rows.push({
        url: candidateUrl,
        label: labelForSource(source),
        server: 'VidMovies',
        language: source.language?.trim() || 'Auto',
        protocol: 'mp4',
      });
    }

    if (rows.length === 0) {
      throw overrideMessage(
        new ResolverError('RESOLUTION_UNAVAILABLE'),
        'VidMovies unavailable. Please try another source.',
      );
    }

    // 7. Return the direct MP4 result. `url` is rows[0].url (the player's
    //    Server menu uses it as the highlighted default row); `protocol`
    //    is 'mp4' explicitly (the Worker URL has no .mp4 extension —
    //    protocolForUrl() would return undefined). The metadata.protocol
    //    and each server row's protocol are both 'mp4' so the player's
    //    native path takes over (hls.js and the VOD DASH engine must never touch it).
    return {
      type: 'direct',
      url: rows[0]!.url,
      protocol: 'mp4',
      metadata: {
        providerName: context.config.provider.name,
        sourceName: context.config.source.name,
        protocol: 'mp4',
        servers: rows,
      },
    };
  },
};
