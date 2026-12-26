/**
 * VidGrid SUBTITLE-ONLY resolver — 2026-12-26 (FIX 2a).
 *
 * VidGrid's STREAM no longer plays reliably; the owner kept the group ONLY
 * as a SUBTITLE source. This module therefore produces NO server rows, NO
 * stream URLs and NO source row — its ONLY output is the subtitle track
 * list, which the DirectStream fan-out (vidsrc-scrape.ts) merges into the
 * DirectStream result's `subtitles` (the same normalized shape vidstream /
 * vidmovies expose). The "DirectStream resolved N server(s)" count never
 * includes VidGrid any more.
 *
 * SOURCE: yapgrid.com. The 3-step cookie/token chain MUST run inside the
 * Cloudflare Worker (`/vidgrid/*` JSON route in cloudflare-stream-proxy/
 * worker.ts) because the embed origin requires a full browser profile and
 * the chain was audited/verified from the Worker profile:
 *   1. GET https://yapgrid.com/embed/{movie|tv}/{tmdbId}?autoplay=1 → cookies
 *   2. GET https://yapgrid.com/player/api/embed-session             → { token }
 *   3. GET https://play.yapgrid.com/api/stream?tmdb={tmdbId}&type={type}
 *        &src=auto&yg_t={token} [+ &season/&episode for tv]         → { url, subtitles }
 *
 * Only the SINGLE /vidgrid/{movie|tv}/... route is called (the /providers
 * sweep route usage was removed with the streaming rows — the subtitle list
 * comes from the chain's `subtitles`). The route still resolves the stream
 * URL upstream (the chain needs it) — this adapter simply ignores it and
 * keeps the VTT tracks. The route remains Worker-cached, so a warmed key
 * answers in milliseconds.
 *
 * ORIGIN TAG: every track carries `origin: 'vidgrid'` so the subtitle sheet
 * can group VidGrid tracks distinctly from the Vidstream captions.
 *
 * The API ONLY accepts a NUMERIC TMDB id (/^[1-9][0-9]{0,9}$/) — the resolver
 * context always carries tmdbId, so no IMDb conversion is needed.
 *
 * NO app_config toggle read HERE (the `direct_stream_vidgrid_enabled`
 * column is retired with the streaming rows — the subtitle chain is part of
 * DirectStream proper). The shared per-adapter budget bounds this adapter
 * like every other fan-out member.
 *
 * FAIL SOFT: any failure — Worker unreachable, non-200, ok:false, transport
 * error — returns an EMPTY list (one warn line). It NEVER throws into the
 * resolver. Only the pre-hop input validation throws (the same
 * UNSUPPORTED_MEDIA_TYPE / MISSING_IDENTIFIER contract the other adapters
 * keep).
 *
 * SECURITY: the adapter NEVER logs playback URLs or tokens.
 */

import { ResolverError } from './errors';
import type { ResolverContext, SubtitleSource } from './types';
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

/** Server-to-server fetch timeout (the fan-out budget race bounds the wall clock). */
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
function normalizeSubtitles(raw: unknown): SubtitleSource[] {
  if (!Array.isArray(raw)) return [];
  const tracks: SubtitleSource[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as Record<string, unknown>;
    const url = typeof record.url === 'string' ? record.url : '';
    if (!url) continue;
    tracks.push({
      url,
      // FIX 2d — origin tag so the subtitle sheet can group the VidGrid tracks.
      origin: 'vidgrid',
      ...(typeof record.lang === 'string' && record.lang ? { language: record.lang } : {}),
      ...(typeof record.label === 'string' && record.label ? { label: record.label } : {}),
    });
  }
  return tracks;
}

/**
 * Resolves ONLY the VidGrid subtitle tracks for the request. Returns [] on
 * any failure (fail soft) — never a server row, never a stream URL.
 */
export async function resolveVidGridSubtitles(context: ResolverContext): Promise<SubtitleSource[]> {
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
    return [];
  }

  // 5. The route path — the SINGLE route (the chain's `subtitles` ride along).
  //    The session token (`&t=`) is the same server→Worker credential every
  //    other call carries (mintWorkerToken returns null when the feature is
  //    dark — the param is then omitted and the Worker's token gate stays
  //    closed exactly as for the rest).
  const route =
    context.request.mediaType === 'movie'
      ? `/vidgrid/movie/${tmdbId}`
      : `/vidgrid/tv/${tmdbId}/${season}/${episode}`;

  // 6. ONE call — 200 → parsed JSON; anything else (401 token / 400 route /
  //    429 burst / transport failure) → empty list. Fail soft, never throw
  //    into the resolver.
  const token = mintWorkerToken(route);
  const requestUrl = `${workerBase}${route}${token ? `?t=${encodeURIComponent(token)}` : ''}`;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), VIDGRID_FETCH_TIMEOUT_MS);
    try {
      const response = await fetch(requestUrl, {
        signal: controller.signal,
        headers: { accept: 'application/json' },
      });
      if (!response.ok) {
        console.warn('[vidgrid] Worker route failed — HTTP', response.status);
        return [];
      }
      const payload = (await response.json()) as VidGridPayload;
      if (payload?.ok !== true) {
        console.warn(
          '[vidgrid] negative result —',
          typeof payload?.detail === 'string' ? payload.detail : typeof payload?.error === 'string' ? payload.error : 'no payload',
        );
        return [];
      }
      // The stream url/type in the payload are IGNORED — subtitles only.
      const tracks = normalizeSubtitles(payload.subtitles);
      if (tracks.length > 0) console.warn('[vidgrid] subtitle tracks:', tracks.length);
      return tracks;
    } finally {
      clearTimeout(timer);
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    console.warn('[vidgrid] Worker route call failed —', msg);
    return [];
  }
}
