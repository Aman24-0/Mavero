/**
 * VidMov resolver adapter — the FOURTH DirectStream fan-out member (2026-12-24).
 *
 * Sources vidsrc.sh / vidsrc.mov — a DIFFERENT site from the vidsrc.party
 * adapter (which stays as-is). The 5-hop embed chain MUST run inside the
 * Cloudflare Worker (`/vidmov/*` JSON route in cloudflare-stream-proxy/worker.ts)
 * because every upstream host Cloudflare-challenges plain Node/browser TLS
 * fingerprints — the Worker's own Cloudflare egress passes.
 *
 * Chain (the owner's audit, implemented worker-side):
 *   1. GET https://vidsrc.sh/vs_src.php?type={movie|tv}&id=…   → embed URL
 *   2. GET {embedUrl}                                          → player page (window.CFG)
 *   3. GET {embedHost}{CFG.playerUrl}                          → window.CONFIG (stream API)
 *   4. GET {CONFIG.api}&api_token={CONFIG.apiToken}            → pool host + gen token + cast URLs
 *   5. GET https://{poolHost}/generate.php?api_token={genToken} → JWT
 *      → final playable URL {cast_urls[0]}?token={jwt}
 *
 * The Worker route returns JSON `{ ok, url, type: 'hls'|'dash'|'mp4' }` and
 * caches the result itself (30 min positive / 5 min negative) — this adapter
 * is a thin caller: it wraps the returned URL through the SAME Worker media
 * proxy helper the other adapters use (playback = manifest rewrite + Referer
 * + CORS), validates it, and exposes ONE server row:
 *   * `server` is ALWAYS the literal 'VidMov' → the LEFT-RAIL group button in
 *     the Server sheet (same pattern as Vidstream / VidMovies).
 *   * `label` is 'Auto' (the chain exposes a single stream of unknown
 *     quality; the sheet already prints `server` as the row's subtitle).
 *   * `protocol` carries the Worker-derived type so the right engine (hls.js /
 *     shaka DASH / native MP4) owns playback — never extension-sniffed (the
 *     Worker URL has no media extension).
 *
 * NO app_config toggle: the group has no DB column and the task does not add
 * one (DB is owner-managed). The Worker route rate-limits + caches upstream,
 * so an always-on member is safe; the shared per-adapter budget (2.5s, in
 * vidsrc-scrape.ts) bounds this adapter like every other member.
 *
 * FAIL SOFT: any failure — Worker unreachable, non-200, ok:false, validation
 * drop — returns `null` (group absent, one warn line). It NEVER throws into
 * the resolver. Only the pre-hop input validation throws (the same
 * UNSUPPORTED_MEDIA_TYPE / MISSING_IDENTIFIER contract the other adapters
 * keep).
 *
 * SECURITY: the adapter NEVER logs playback URLs or tokens.
 */

import { ResolverError } from './errors';
import { validatePlaybackUrl } from './safe-url';
import type { AdapterResult, ProviderAdapter, ResolverContext } from './types';
import { env as publicEnv } from '$env/dynamic/public';
import { workerProxyUrl as buildWorkerUrl } from '$lib/server/stream/worker-url';
import { mintWorkerToken } from '$lib/server/stream/token';

export const VIDMOV_ADAPTER_ID = 'vidmov' as const;

/** TMDB ids are positive decimal integers, no leading zeros (mirrors vidsrc-scrape). */
const TMDB_ID_PATTERN = /^[1-9][0-9]{0,15}$/;

function requireTmdbId(raw: string | undefined): string {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!TMDB_ID_PATTERN.test(value)) throw new ResolverError('MISSING_IDENTIFIER');
  return value;
}

/** Upper bound mirrors the resolver request's own season/episode validation. */
function requirePositiveInt(raw: number | undefined): number {
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1 || raw > 10000) {
    throw new ResolverError('MISSING_IDENTIFIER');
  }
  return raw;
}

/** Server-to-server fetch timeout (the fan-out's 2.5s budget decides the wall clock). */
const VIDMOV_FETCH_TIMEOUT_MS = 10_000;

type VidMovPayload = {
  ok?: boolean;
  url?: unknown;
  type?: unknown;
  error?: unknown;
  detail?: unknown;
};

export const vidmovAdapter: ProviderAdapter = {
  integrationType: 'api',
  adapterId: VIDMOV_ADAPTER_ID,
  async resolve(context): Promise<AdapterResult | null> {
    // 1. Defensive media-type gate (mirrors vidsrc / vidmovies).
    if (context.request.mediaType !== 'movie' && context.request.mediaType !== 'series') {
      throw new ResolverError('UNSUPPORTED_MEDIA_TYPE');
    }

    // 2. Identity: TMDB id — the vidsrc.sh chain keys on TMDB (NOT IMDb).
    const tmdbId = requireTmdbId(context.identifiers.tmdbId);

    // 3. Series require season + episode (positive integers).
    let season: number | undefined;
    let episode: number | undefined;
    if (context.request.mediaType === 'series') {
      season = requirePositiveInt(context.request.season);
      episode = requirePositiveInt(context.request.episode);
    }

    // 4. The Worker base — the /vidmov route lives on the same Worker the
    //    media proxy uses. Without it there is no route to call: fail soft.
    const workerBase = (publicEnv.PUBLIC_STREAM_PROXY_URL ?? '').replace(/\/+$/, '');
    if (!workerBase) {
      console.warn('[vidmov] PUBLIC_STREAM_PROXY_URL missing — Worker route unreachable');
      return null;
    }

    // 5. Call the Worker route. The session token (`&t=`) is the same
    //    server→Worker credential every other call carries (mintWorkerToken
    //    returns null when the feature is dark — the param is then omitted
    //    and the Worker's token gate stays closed exactly as for the rest).
    const route =
      context.request.mediaType === 'movie'
        ? `/vidmov/movie/${tmdbId}`
        : `/vidmov/tv/${tmdbId}/${season}/${episode}`;
    const token = mintWorkerToken(route);
    const requestUrl = `${workerBase}${route}${token ? `?t=${encodeURIComponent(token)}` : ''}`;

    let payload: VidMovPayload;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), VIDMOV_FETCH_TIMEOUT_MS);
      try {
        const response = await fetch(requestUrl, {
          signal: controller.signal,
          headers: { accept: 'application/json' },
        });
        if (!response.ok) {
          // A non-200 (401 token / 400 route / 429 burst) is a negative — the
          // Worker caches 200 bodies for its own negatives, so a non-200 here
          // is transport-level. Fail soft.
          console.warn('[vidmov] Worker route failed — HTTP', response.status);
          return null;
        }
        payload = (await response.json()) as VidMovPayload;
      } finally {
        clearTimeout(timer);
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      console.warn('[vidmov] Worker route call failed —', msg);
      return null;
    }

    // 6. Negative / malformed payload → no sources (fail soft). The Worker
    //    caches its negatives for 5 min, so a dead upstream does not re-hit
    //    the chain on every resolve.
    if (payload?.ok !== true || typeof payload.url !== 'string' || !payload.url) {
      console.warn(
        '[vidmov] negative result —',
        typeof payload?.detail === 'string' ? payload.detail : typeof payload?.error === 'string' ? payload.error : 'no url',
      );
      return null;
    }

    // 7. Wrap the raw URL through the Worker media proxy (opaque form — the
    //    same helper rivestream uses; the token mint is session-scoped) and
    //    validate. Anything that fails validation is dropped, never coerced.
    const protocol: 'hls' | 'dash' | 'mp4' =
      payload.type === 'dash' ? 'dash' : payload.type === 'mp4' ? 'mp4' : 'hls';
    const candidateUrl = buildWorkerUrl(payload.url, { opaque: true });
    try {
      validatePlaybackUrl(candidateUrl, 'direct');
    } catch {
      console.warn('[vidmov] playback URL failed validation — dropped');
      return null;
    }

    // 8. One server row — the same normalized shape vidsrc-scrape.ts merges
    //    (metadata.servers). `url` is rows[0].url (the player's Server menu
    //    uses it as the highlighted default row).
    return {
      type: 'direct',
      url: candidateUrl,
      protocol,
      metadata: {
        adapterId: VIDMOV_ADAPTER_ID,
        providerName: context.config.provider.name,
        sourceName: context.config.source.name,
        protocol,
        servers: [
          {
            url: candidateUrl,
            label: 'Auto',
            server: 'VidMov',
            protocol,
          },
        ],
      },
    };
  },
};
