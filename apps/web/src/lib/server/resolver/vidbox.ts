/**
 * VidBox — the MovieBox DirectStream source (2026-12-27).
 *
 * THIRD DirectStream server group (fan-out order: Vidstream → VidMovies →
 * VidBox). The name was previously owned by a retired Stremio-addon adapter;
 * that file is gone and this adapter owns the name now.
 *
 * PROTOCOL (2026-12-27, "VidBox LAST TRY" split): the SEARCH runs in the
 * USER'S BROWSER (`lib/client/moviebox/search.ts` — the mobile BFF blocks
 * datacenter IPs, so the server can never search). The browser hands the
 * resolved `movieboxSubjectId` to the resolve request; THIS adapter passes
 * it to the TV BFF play-info/v2 server-side (`./moviebox/client.ts`), which
 * DOES work from Netlify. A subjectId from ANY MovieBox search is a global
 * snowflake — the TV BFF accepts it. When the request arrives WITHOUT a
 * subjectId (the browser search had not finished yet, or it found nothing)
 * the adapter bails with the typed MISSING_IDENTIFIER — fail-soft, one warn
 * line, VidBox reappears on the next play (the browser caches the id).
 * The mobile BFF is NEVER called from the server.
 *
 * MAPPING (product requirement — same contract as the other groups):
 *   * `server` is ALWAYS the literal 'VidBox' → the LEFT-RAIL group button.
 *   * `label` is the quality name ('1080p', …) when the CDN reports one,
 *     else the language, else 'Auto' → the RIGHT-pane row title.
 *   * One row per accepted CDN URL (deduped by URL, capped at 28).
 *   * `protocol` follows the URL shape (.m3u8 → hls, .mpd → dash, else the
 *     direct-file mp4 path) — set explicitly because the Worker URL has no
 *     usable extension.
 *
 * PROXY PIPELINE: every raw CDN URL is wrapped through the SAME
 * `workerProxyUrl()` helper the other DirectStream groups use — the Worker
 * already allowlists the MovieBox CDN hosts and injects the MovieBoxPro
 * app identity (UA + Referer, no Origin) with Range forwarding. The adapter
 * NEVER re-implements the Worker token. The existing
 * `/api/playback/stream/[id]` (srv_ token) path handles the rest.
 *
 * DECOY SAFETY: the client's decoy filter runs BEFORE this adapter sees any
 * URL, and every row is re-validated with `validatePlaybackUrl(url,
 * 'direct')` — a candidate that fails validation is dropped, never coerced.
 *
 * TOGGLE: `direct_stream_vidbox_enabled` (app_config, default true) is read
 * by the DirectStream fan-out (vidsrc-scrape.ts) exactly like the Vidstream
 * toggle — the adapter itself stays config-free.
 *
 * FAIL SOFT + ONE LINE PER BAIL-OUT (the client logs each layer; this file
 * only logs the final mapping drops). Never throws into the resolver walk
 * beyond the typed errors the merge already tolerates.
 *
 * SECURITY: the adapter NEVER logs playback URLs or tokens.
 */

import { ResolverError } from './errors';
import { validatePlaybackUrl } from './safe-url';
import type { AdapterResult, ProviderAdapter, ResolverContext } from './types';
import { workerProxyUrl as buildWorkerUrl } from '$lib/server/stream/worker-url';
import { resolveMovieBoxStreams, MovieBoxError } from './moviebox/client';

export const VIDBOX_ADAPTER_ID = 'vidbox' as const;

const MAX_ROWS = 28;

/** Upper bound mirrors the resolver request's own season/episode validation. */
function requirePositiveInt(raw: number | undefined): number {
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1 || raw > 10000) {
    throw new ResolverError('MISSING_IDENTIFIER');
  }
  return raw;
}

/** Playback protocol from the raw CDN URL shape (set explicitly per row).
 *  The narrow union matches the shared server-row protocol field. */
function protocolForRawUrl(rawUrl: string): 'hls' | 'dash' | 'mp4' {
  const lower = rawUrl.toLowerCase();
  const path = (() => {
    try {
      return new URL(rawUrl).pathname.toLowerCase();
    } catch {
      return lower;
    }
  })();
  if (path.endsWith('.m3u8') || path.endsWith('.m3u')) return 'hls';
  if (path.endsWith('.mpd')) return 'dash';
  return 'mp4';
}

/** The row label: quality leads, language backs it up, 'Auto' last. */
function labelFor(candidate: { quality: string | null; language: string | null }): string {
  return candidate.quality?.trim() || candidate.language?.trim() || 'Auto';
}

export const vidboxAdapter: ProviderAdapter = {
  integrationType: 'api',
  adapterId: VIDBOX_ADAPTER_ID,

  async resolve(context: ResolverContext): Promise<AdapterResult | null> {
    // 1. Defensive media-type gate (mirrors vidstream / vidmovies).
    if (context.request.mediaType !== 'movie' && context.request.mediaType !== 'series') {
      throw new ResolverError('UNSUPPORTED_MEDIA_TYPE');
    }

    // 2. Identity: the CLIENT-SIDE browser search supplies the MovieBox
    //    subjectId (a 19-digit snowflake) on the resolve request. Without
    //    it there is NOTHING this adapter can do server-side (the mobile
    //    BFF 403s datacenter IPs — it must never be called) — bail with the
    //    typed code; the next play carries the id from the browser cache.
    const subjectId = context.request.movieboxSubjectId;
    if (!subjectId) {
      console.warn('[vidbox] no movieboxSubjectId on the resolve request — the browser search has not produced one yet (skipped; retried on the next play)');
      throw overrideMessage(new ResolverError('MISSING_IDENTIFIER'), 'VidBox is waiting for its MovieBox id — try again.');
    }

    // 3. Series require season + episode (positive integers).
    let season: number | undefined;
    let episode: number | undefined;
    if (context.request.mediaType === 'series') {
      season = requirePositiveInt(context.request.season);
      episode = requirePositiveInt(context.request.episode);
    }

    // 4. The TV BFF resolution (signing + auth + decoy filter live in
    //    ./moviebox/client.ts). A typed MovieBoxError is re-thrown as
    //    RESOLUTION_UNAVAILABLE (the merge treats it as "group absent", one
    //    warn line); anything unknown maps the same way.
    let streams: Awaited<ReturnType<typeof resolveMovieBoxStreams>>;
    try {
      streams = await resolveMovieBoxStreams({
        subjectId,
        mediaType: context.request.mediaType,
        season,
        episode,
      });
    } catch (error) {
      if (error instanceof MovieBoxError) {
        console.warn(`[vidbox] ${error.message}`);
        throw overrideMessage(new ResolverError('RESOLUTION_UNAVAILABLE'), 'VidBox unavailable. Please try another source.');
      }
      console.warn('[vidbox] unknown resolution failure —', error instanceof Error ? error.message : String(error));
      throw overrideMessage(new ResolverError('RESOLUTION_UNAVAILABLE'), 'VidBox unavailable. Please try another source.');
    }

    // 5. Map every accepted CDN URL to a server row — Worker-proxied through
    //    the SAME helper the other DirectStream groups use, then validated.
    //    Drop rows that fail validation; dedupe by final URL.
    const rows: Array<{ url: string; label: string; server: 'VidBox'; language: string; protocol: 'hls' | 'dash' | 'mp4' }> = [];
    const seenUrls = new Set<string>();
    for (const stream of streams) {
      if (rows.length >= MAX_ROWS) break;
      const candidateUrl = buildWorkerUrl(stream.url);
      try {
        validatePlaybackUrl(candidateUrl, 'direct');
      } catch {
        continue;
      }
      if (seenUrls.has(candidateUrl)) continue;
      seenUrls.add(candidateUrl);
      rows.push({
        url: candidateUrl,
        label: labelFor(stream),
        server: 'VidBox',
        language: stream.language?.trim() || 'Original',
        protocol: protocolForRawUrl(stream.url),
      });
    }

    if (rows.length === 0) {
      throw overrideMessage(new ResolverError('RESOLUTION_UNAVAILABLE'), 'VidBox unavailable. Please try another source.');
    }

    // 6. Return the direct result. `url` is rows[0].url (the player's Server
    //    menu uses it as the highlighted default row); `protocol` follows
    //    the primary row (the Worker URL has no reliable extension).
    return {
      type: 'direct',
      url: rows[0]!.url,
      protocol: rows[0]!.protocol,
      metadata: {
        providerName: context.config.provider.name,
        sourceName: context.config.source.name,
        protocol: rows[0]!.protocol,
        servers: rows,
      },
    };
  },
};

/** Overrides the `message` on a `ResolverError` (mirrors vidmovies.ts). */
function overrideMessage(error: ResolverError, message: string): ResolverError {
  Object.defineProperty(error, 'message', { value: message, configurable: true, writable: true });
  return error;
}
