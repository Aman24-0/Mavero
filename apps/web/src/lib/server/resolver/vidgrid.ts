/**
 * VidGrid resolver adapter — the THIRD DirectStream fan-out member (2026-12-25).
 *
 * Sources yapgrid.com. The 3-step cookie/token chain MUST run inside the
 * Cloudflare Worker (`/vidgrid/*` JSON route in cloudflare-stream-proxy/worker.ts)
 * because the embed origin requires a full browser profile (the embed path
 * 403s bare-UA fetches) and the chain was audited/verified from the Worker
 * profile on 2026-12-25.
 *
 * Chain (implemented worker-side):
 *   1. GET https://yapgrid.com/embed/{movie|tv}/{tmdbId}?autoplay=1 → cookies
 *   2. GET https://yapgrid.com/player/api/embed-session             → { token }
 *   3. GET https://play.yapgrid.com/api/stream?tmdb={tmdbId}&type={type}
 *        &src=auto&yg_t={token} [+ &season/&episode for tv]         → { url }
 *
 * The API ONLY accepts a NUMERIC TMDB id (/^[1-9][0-9]{0,9}$/) — the resolver
 * context always carries tmdbId, so no IMDb conversion is needed.
 *
 * The Worker route returns JSON `{ ok, url, type: 'hls'|'dash'|'mp4', subtitles }`
 * and caches the result itself (30 min positive / 5 min negative) — this adapter
 * is a thin caller: it validates the returned URL and exposes ONE server row.
 * 2026-12-25 — the URL is NOT wrapped through the Worker media proxy: the
 * yapgrid CDN 403s Cloudflare-Worker (datacenter) egress, so the browser
 * fetches it directly (owner-approved exception).
 *   * `server` is ALWAYS the literal 'VidGrid' → the LEFT-RAIL group button in
 *     the Server sheet (same pattern as Vidstream / VidMovies).
 *   * `label` is 'Auto' (the chain exposes a single stream of unknown
 *     quality; the sheet already prints `server` as the row's subtitle).
 *   * `protocol` carries the Worker-derived type so the right engine (hls.js /
 *     shaka DASH / native MP4) owns playback — never extension-sniffed (the
 *     Worker URL has no media extension).
 *
 * SUBTITLES: when the stream API returns a subtitles list, the entries ride
 * the result's `subtitles` field (the same normalized shape the Vidstream
 * adapter exposes — { url, language, label, origin }).
 *
 * NO app_config toggle read HERE: the group is gated by
 * `direct_stream_vidgrid_enabled` in the fan-out (vidsrc-scrape.ts), exactly
 * like the other members. The Worker route rate-limits + caches upstream, so
 * an always-on member is safe; the shared per-adapter budget (2.5s, in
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
import { mintWorkerToken } from '$lib/server/stream/token';

export const VIDGRID_ADAPTER_ID = 'vidgrid' as const;

/** TMDB ids are positive decimal integers, no leading zeros (TMDB canonical form). */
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
const VIDGRID_FETCH_TIMEOUT_MS = 10_000;

type VidGridPayload = {
  ok?: boolean;
  url?: unknown;
  type?: unknown;
  subtitles?: unknown;
  error?: unknown;
  detail?: unknown;
};

/** Normalizes the Worker route's subtitles list into the shared SubtitleSource shape. */
function normalizeSubtitles(raw: unknown): Array<{ url: string; language?: string; label?: string }> {
  if (!Array.isArray(raw)) return [];
  const tracks: Array<{ url: string; language?: string; label?: string }> = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as Record<string, unknown>;
    const url = typeof record.url === 'string' ? record.url : '';
    if (!url) continue;
    tracks.push({
      url,
      ...(typeof record.lang === 'string' && record.lang ? { language: record.lang } : {}),
      ...(typeof record.label === 'string' && record.label ? { label: record.label } : {}),
    });
  }
  return tracks;
}

export const vidgridAdapter: ProviderAdapter = {
  integrationType: 'api',
  adapterId: VIDGRID_ADAPTER_ID,
  async resolve(context): Promise<AdapterResult | null> {
    // 1. Defensive media-type gate (mirrors vidstream / vidmovies).
    if (context.request.mediaType !== 'movie' && context.request.mediaType !== 'series') {
      throw new ResolverError('UNSUPPORTED_MEDIA_TYPE');
    }

    // 2. Identity: TMDB id — the yapgrid chain keys on TMDB (NOT IMDb).
    const tmdbId = requireTmdbId(context.identifiers.tmdbId);

    // 3. Series require season + episode (positive integers).
    let season: number | undefined;
    let episode: number | undefined;
    if (context.request.mediaType === 'series') {
      season = requirePositiveInt(context.request.season);
      episode = requirePositiveInt(context.request.episode);
    }

    // 4. The Worker base — the /vidgrid route lives on the same Worker the
    //    media proxy uses. Without it there is no route to call: fail soft.
    const workerBase = (publicEnv.PUBLIC_STREAM_PROXY_URL ?? '').replace(/\/+$/, '');
    if (!workerBase) {
      console.warn('[vidgrid] PUBLIC_STREAM_PROXY_URL missing — Worker route unreachable');
      return null;
    }

    // 5. Call the Worker route. The session token (`&t=`) is the same
    //    server→Worker credential every other call carries (mintWorkerToken
    //    returns null when the feature is dark — the param is then omitted
    //    and the Worker's token gate stays closed exactly as for the rest).
    const route =
      context.request.mediaType === 'movie'
        ? `/vidgrid/movie/${tmdbId}`
        : `/vidgrid/tv/${tmdbId}/${season}/${episode}`;
    const token = mintWorkerToken(route);
    const requestUrl = `${workerBase}${route}${token ? `?t=${encodeURIComponent(token)}` : ''}`;

    let payload: VidGridPayload;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), VIDGRID_FETCH_TIMEOUT_MS);
      try {
        const response = await fetch(requestUrl, {
          signal: controller.signal,
          headers: { accept: 'application/json' },
        });
        if (!response.ok) {
          // A non-200 (401 token / 400 route / 429 burst) is a negative — the
          // Worker caches 200 bodies for its own negatives, so a non-200 here
          // is transport-level. Fail soft.
          console.warn('[vidgrid] Worker route failed — HTTP', response.status);
          return null;
        }
        payload = (await response.json()) as VidGridPayload;
      } finally {
        clearTimeout(timer);
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      console.warn('[vidgrid] Worker route call failed —', msg);
      return null;
    }

    // 6. Negative / malformed payload → no sources (fail soft). The Worker
    //    caches its negatives for 5 min, so a dead upstream does not re-hit
    //    the chain on every resolve.
    if (payload?.ok !== true || typeof payload.url !== 'string' || !payload.url) {
      console.warn(
        '[vidgrid] negative result —',
        typeof payload?.detail === 'string' ? payload.detail : typeof payload?.error === 'string' ? payload.error : 'no url',
      );
      return null;
    }

    // 7. 2026-12-25 — NO WORKER MEDIA PROXY FOR VIDGRID (owner-approved
    //    exception to the "every source goes through the Worker" rule).
    //    The yapgrid CDN (srvNNN.recommet.cfd) 403s every Cloudflare-Worker
    //    fetch (datacenter egress) — verified with 15 header/cookie variants,
    //    while the same URL returns 200 from a residential IP. yapgrid's own
    //    player fetches the CDN directly from the browser for the same
    //    reason, so the RAW URL goes to hls.js. Validate and drop on failure.
    const protocol: 'hls' | 'dash' | 'mp4' =
      payload.type === 'dash' ? 'dash' : payload.type === 'mp4' ? 'mp4' : 'hls';
    const candidateUrl = payload.url;
    try {
      validatePlaybackUrl(candidateUrl, 'direct');
    } catch {
      console.warn('[vidgrid] playback URL failed validation — dropped');
      return null;
    }

    // 8. Subtitles — pass the group's VTT list through in the same shape the
    //    other adapters expose (AdapterResult.subtitles). Empty list → omit.
    const subtitles = normalizeSubtitles(payload.subtitles);

    // 9. One server row — the same normalized shape vidsrc-scrape.ts merges
    //    (metadata.servers). `url` is rows[0].url (the player's Server menu
    //    uses it as the highlighted default row).
    return {
      type: 'direct',
      url: candidateUrl,
      protocol,
      metadata: {
        adapterId: VIDGRID_ADAPTER_ID,
        providerName: context.config.provider.name,
        sourceName: context.config.source.name,
        protocol,
        servers: [
          {
            url: candidateUrl,
            label: 'Auto',
            server: 'VidGrid',
            protocol,
          },
        ],
      },
      ...(subtitles.length > 0 ? { subtitles } : {}),
    };
  },
};
