/**
 * VidBang (BigBang / vidrift.net) resolver adapter.
 *
 * THIRD DirectStream server group (fan-out order: Vidstream → VidMovies → VidBang).
 *
 * Scrapes the vidrift embed page (`https://embed.vidrift.net/embed/movie/{tmdbId}`
 * or `/embed/tv/{tmdbId}/{season}/{episode}`) server-side with a MOBILE user
 * agent (the site's Cloudflare gate blocks desktop UAs), reads the page's
 * `var embedMeta = { … };` JSON and exposes the BigBang HLS URL plus its
 * fallbacks as rows under the `VidBang` group in the player's Server sheet.
 *
 * Rows are HLS (h264) — `protocol: 'hls'` is set explicitly on the result and
 * on every row (the Worker-proxied URL carries no `.m3u8` extension).
 *
 * ROW LABELLING: `server` is ALWAYS the literal 'VidBang' (the sheet's left
 * rail group button); `label` is 'Auto' for the primary URL and 'Backup 1' /
 * 'Backup 2' for the fallback URLs.
 *
 * HEVC: a title whose BigBang codec is hevc/h265 is SKIPPED entirely (the
 * owner's rule: hevc is never offered — browsers cannot play it).
 *
 * Every URL is wrapped through the same Worker-proxy helper the DirectStream
 * adapter uses (`buildWorkerUrl`) and then `validatePlaybackUrl(url, 'direct')`;
 * anything that fails validation is dropped, never coerced. Subtitles come
 * from the same embedMeta (`bigbangSubtitles`, VTT) — the resolver core
 * rewrites cross-origin caption URLs through the same-origin track proxy.
 *
 * TOGGLE: app_config.direct_stream_vidbang_enabled (default true). When false
 * the adapter throws SOURCE_DISABLED — the merge treats that as "group
 * absent", not an error.
 *
 * SECURITY: the adapter NEVER logs playback URLs or tokens.
 */

import { ResolverError } from './errors';
import { validatePlaybackUrl } from './safe-url';
import type { AdapterResult, ProviderAdapter, SubtitleSource } from './types';
import { workerProxyUrl as buildWorkerUrl } from '$lib/server/stream/worker-url';
import { createSupabaseAdminClient } from '$lib/server/supabase/admin';

export const VIDBANG_ADAPTER_ID = 'vidbang' as const;

const BIGBANG_EMBED_BASE = 'https://embed.vidrift.net/embed';

/** `var embedMeta = { … };` — the embed page's inline metadata JSON. */
const EMBED_META_REGEX = /var\s+embedMeta\s*=\s*(\{[\s\S]*?\});/;

/** The fan-out gives every member a 2.5s budget — stay just under it. */
const PAGE_TIMEOUT_MS = 2_200;

const TMDB_ID_PATTERN = /^\d{1,12}$/;

type BigBangSubtitle = {
  label?: string;
  lang?: string;
  url?: string;
};

type EmbedMeta = {
  bigbangUrl?: string | null;
  bigbangFallback?: string | null;
  bigbangLast?: string | null;
  bigbangCodec?: string | null;
  bigbangSubtitles?: BigBangSubtitle[] | null;
};

function overrideMessage(error: ResolverError, message: string): ResolverError {
  Object.defineProperty(error, 'message', { value: message, configurable: true, writable: true });
  return error;
}

function requireTmdbId(raw: string | undefined): string {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!TMDB_ID_PATTERN.test(value)) throw new ResolverError('MISSING_IDENTIFIER');
  return value;
}

function requirePositiveInt(raw: number | undefined): number {
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1 || raw > 10000) {
    throw new ResolverError('MISSING_IDENTIFIER');
  }
  return raw;
}

/** Reads the per-source toggle (default true — a missing column keeps it on). */
async function readVidBangEnabled(): Promise<boolean> {
  try {
    const client = createSupabaseAdminClient();
    const { data, error } = await client
      .from('app_config')
      .select('direct_stream_vidbang_enabled')
      .eq('id', 1)
      .maybeSingle();
    if (error || !data) return true;
    const cfgAny = data as unknown as Record<string, unknown>;
    return cfgAny.direct_stream_vidbang_enabled !== false;
  } catch {
    return true;
  }
}

export const vidbangAdapter: ProviderAdapter = {
  integrationType: 'api',
  adapterId: VIDBANG_ADAPTER_ID,
  async resolve(context): Promise<AdapterResult | null> {
    if (context.request.mediaType !== 'movie' && context.request.mediaType !== 'series') {
      throw new ResolverError('UNSUPPORTED_MEDIA_TYPE');
    }

    const tmdbId = requireTmdbId(context.identifiers.tmdbId);

    let season: number | undefined;
    let episode: number | undefined;
    if (context.request.mediaType === 'series') {
      season = requirePositiveInt(context.request.season);
      episode = requirePositiveInt(context.request.episode);
    }

    if (!(await readVidBangEnabled())) {
      throw new ResolverError('SOURCE_DISABLED');
    }

    const embedUrl =
      context.request.mediaType === 'series'
        ? `${BIGBANG_EMBED_BASE}/tv/${tmdbId}/${season}/${episode}`
        : `${BIGBANG_EMBED_BASE}/movie/${tmdbId}`;

    let html: string;
    try {
      // 2026-12-31 — the embed page's Cloudflare gate answers 403 to Netlify's
      // egress IPs (verified in the Netlify function log), so the page fetch
      // goes through the Cloudflare Worker exactly like the old vidsrc scraper
      // did: the Worker sends the MOBILE user agent + the vidrift Referer for
      // this host (its UA_BY_HOST / REFERER_BY_HOST maps) and the token.
      const pageFetchUrl = buildWorkerUrl(embedUrl, { opaque: true });
      const response = await fetch(pageFetchUrl, {
        headers: { accept: 'text/html,application/xhtml+xml' },
        signal: AbortSignal.timeout(PAGE_TIMEOUT_MS),
        redirect: 'follow',
      });
      if (!response.ok) {
        // Diagnostic: the body tells us WHO blocked the fetch (Cloudflare
        // challenge page vs the origin) — sanitized, ≤160 chars.
        const bodySnippet = await response
          .text()
          .then((t) => t.replace(/[^\x20-\x7e]+/g, ' ').trim().slice(0, 160))
          .catch(() => '');
        console.warn('[vidbang] embed page returned', response.status, '|', bodySnippet);
        throw overrideMessage(
          new ResolverError('RESOLUTION_UNAVAILABLE'),
          'VidBang unavailable. Please try another source.',
        );
      }
      html = await response.text();
    } catch (error) {
      if (error instanceof ResolverError) throw error;
      const isTimeout = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
      console.warn('[vidbang] embed page fetch failed:', isTimeout ? 'timeout' : 'network');
      throw overrideMessage(
        new ResolverError(isTimeout ? 'RESOLUTION_TIMEOUT' : 'RESOLUTION_UNAVAILABLE'),
        isTimeout
          ? 'VidBang timed out. Please try again or select another source.'
          : 'VidBang unavailable. Please try another source.',
      );
    }

    const match = html.match(EMBED_META_REGEX);
    if (!match) {
      console.warn('[vidbang] embedMeta not found in page');
      throw overrideMessage(
        new ResolverError('RESOLUTION_UNAVAILABLE'),
        'VidBang unavailable. Please try another source.',
      );
    }

    let meta: EmbedMeta;
    try {
      meta = JSON.parse(match[1]) as EmbedMeta;
    } catch {
      console.warn('[vidbang] embedMeta JSON could not be parsed');
      throw overrideMessage(
        new ResolverError('RESOLUTION_UNAVAILABLE'),
        'VidBang unavailable. Please try another source.',
      );
    }

    // HEVC is never offered (browsers cannot play it).
    const codec = (meta.bigbangCodec ?? '').toLowerCase();
    if (codec.includes('hevc') || codec.includes('h265')) {
      throw overrideMessage(
        new ResolverError('RESOLUTION_UNAVAILABLE'),
        'VidBang is HEVC-only for this title. Please try another source.',
      );
    }

    const candidates: Array<{ raw: string | null | undefined; label: string }> = [
      { raw: meta.bigbangUrl, label: 'Auto' },
      { raw: meta.bigbangFallback, label: 'Backup 1' },
      { raw: meta.bigbangLast, label: 'Backup 2' },
    ];

    const rows: Array<{
      url: string;
      label: string;
      server: 'VidBang';
      language: string;
      protocol: 'hls';
    }> = [];
    const seenUrls = new Set<string>();

    for (const candidate of candidates) {
      const raw = typeof candidate.raw === 'string' ? candidate.raw.trim() : '';
      if (!raw) continue;
      const proxied = buildWorkerUrl(raw);
      try {
        validatePlaybackUrl(proxied, 'direct');
      } catch {
        continue;
      }
      if (seenUrls.has(proxied)) continue;
      seenUrls.add(proxied);
      rows.push({
        url: proxied,
        label: candidate.label,
        server: 'VidBang',
        language: 'Auto',
        protocol: 'hls',
      });
      if (rows.length >= 4) break;
    }

    if (rows.length === 0) {
      throw overrideMessage(
        new ResolverError('RESOLUTION_UNAVAILABLE'),
        'VidBang unavailable. Please try another source.',
      );
    }

    const subtitles: SubtitleSource[] = (meta.bigbangSubtitles ?? [])
      .filter((sub): sub is BigBangSubtitle => Boolean(sub && typeof sub.url === 'string' && sub.url.trim()))
      .slice(0, 40)
      .map((sub) => ({
        url: sub.url!.trim(),
        language: (sub.lang ?? 'en').trim() || 'en',
        label: (sub.label ?? sub.lang ?? 'Unknown').trim() || 'Unknown',
        origin: 'vidbang',
      }));

    console.info('[vidbang] resolved rows:', rows.length, 'subtitles:', subtitles.length);

    return {
      type: 'direct',
      url: rows[0]!.url,
      protocol: 'hls',
      ...(subtitles.length > 0 ? { subtitles } : {}),
      metadata: {
        adapterId: VIDBANG_ADAPTER_ID,
        protocol: 'hls',
        servers: rows,
      },
    };
  },
};
