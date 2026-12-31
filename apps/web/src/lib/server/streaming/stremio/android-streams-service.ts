import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '$lib/server/supabase/database.types';
import type { ContentType } from '$lib/server/content/types';
import type { DownloaderStreamEntry } from './stream-normalize-downloader';
import { loadEnabledAddons } from './stream-resolver';
import { planAddonStreamRequest, stremioStreamTypeFor } from './stream-ids';
import { fetchStremioStreamResponse, STREAM_MAX_BYTES } from './stream-fetch';
import { normalizeStremioStreamResponseForDownloader } from './stream-normalize-downloader';
import {
  buildDownloadCandidatesAll,
  selectDownloadStreamsAll,
  isNonVideoFile,
  type DownloadStreamViewAll,
} from './download-selection';
import { normalizeContentIdentifiers } from '$lib/server/resolver/identifiers';
import { validateAddonStreamPlaybackUrl } from '$lib/server/resolver/safe-url';
import type { ResolveAddonDownloadsDeps } from './addon-download-service';
import { createHash } from 'node:crypto';

/**
 * ANDROID PHASE 1 — direct-stream resolution for the native app
 * (GET /api/android/streams).
 *
 * Reuses the EXISTING Stremio addon pipeline used by the downloader —
 * the exact same building blocks `addon-download-service.ts` composes:
 *
 *   1. the canonical content identifiers (getDetail → normalizeContentIdentifiers);
 *   2. the enabled-addons list (stream-resolver.loadEnabledAddons);
 *   3. the per-addon stream request plan (stream-ids.planAddonStreamRequest);
 *   4. the hardened SSRF-guarded fetch (stream-fetch.fetchStremioStreamResponse);
 *   5. the downloader normalizer (stream-normalize-downloader) — the single
 *      source of truth for parsing quality/codec/container/audio/subtitles;
 *   6. candidate building + true-duplicate dedup (download-selection).
 *
 * OWNER DECISION — TORRENTS EXCLUDED: every stream that is not a DIRECT
 * http(s) `url` is dropped here (p2p/magnet/infoHash/externalUrl kinds, plus
 * anything the playback boundary rejects). The native player plays only
 * direct URLs in this phase.
 *
 * SECURITY BOUNDARY (unchanged from the downloader):
 *   * the Mavero server fetches ONLY the addon stream LIST endpoints; the
 *     returned MEDIA URLs are never fetched, probed or proxied — the native
 *     app sends the addon-supplied proxyHeaders itself;
 *   * addon-supplied header VALUES relay through this module to the app
 *     only — they never reach a public web response or a log line;
 *   * per-addon failure isolation: a failing addon contributes ZERO streams,
 *     never a global error.
 */

// Response bounds (the endpoint response stays small for a mobile client).
/** Addons considered per request (mirrors the downloader's MAX_GROUPS). */
const MAX_ADDONS = 20;
/** Direct streams kept per addon (already rank-ordered + deduped). */
const MAX_STREAMS_PER_ADDON = 40;
/** Absolute total across addons. */
const MAX_STREAMS_TOTAL = 200;

/** Per-attempt timeout — mirrors the downloader's 30s healthy-addon budget. */
const ANDROID_ADDON_TIMEOUT_MS = 30_000;
/** Aggregate batch budget — mirrors the downloader's 40s overall budget. */
const ANDROID_OVERALL_TIMEOUT_MS = 40_000;
/** Bounded concurrency pool — mirrors the downloader's audit fix (STM-01). */
const ANDROID_ADDON_CONCURRENCY = 4;

/** Contract-fixed quality vocabulary (AndroidStreams contract, A2). */
export type AndroidStreamQuality = '2160p' | '1080p' | '720p' | '480p' | '360p' | 'auto';
/** Contract-fixed codec vocabulary. */
export type AndroidStreamCodec = 'h264' | 'hevc' | 'av1' | 'unknown';
/** Contract-fixed container vocabulary. */
export type AndroidStreamContainer = 'mkv' | 'mp4' | 'hls' | 'dash' | 'unknown';
/** Contract-fixed kind vocabulary (hls when the URL is an HLS playlist). */
export type AndroidStreamKind = 'hls' | 'progressive';

export type AndroidStreamSubtitle = {
  url: string;
  lang: string;
  label: string;
};

/** One direct stream in the exact /api/android/streams contract shape. */
export type AndroidStream = {
  /** Stable hash of (addonId + url + title) — the app remembers the last choice. */
  id: string;
  addonId: string;
  addonName: string;
  title: string;
  quality: AndroidStreamQuality;
  codec: AndroidStreamCodec;
  container: AndroidStreamContainer;
  sizeBytes?: number;
  audio: string[];
  kind: AndroidStreamKind;
  url: string;
  headers: Record<string, string>;
  subtitles: AndroidStreamSubtitle[];
  bingeGroup: string;
};

export type AndroidAddonSummary = {
  id: string;
  name: string;
  count: number;
};

export type AndroidStreamsResult = {
  addons: AndroidAddonSummary[];
  streams: AndroidStream[];
};

export type AndroidStreamsRequest = {
  mediaType: ContentType;
  contentId: string;
  season?: number;
  episode?: number;
};

// ---------------------------------------------------------------------------
// Contract mappers — every value derives from what the existing normalizer
// already parsed (DownloaderStreamEntry / DownloadStreamViewAll). Nothing is
// re-invented here; unknowns map to the contract's explicit fallbacks.
// ---------------------------------------------------------------------------

function androidQuality(view: DownloadStreamViewAll): AndroidStreamQuality {
  const height = view.height;
  if (height !== undefined && Number.isFinite(height)) {
    if (height >= 2160) return '2160p';
    if (height >= 1080) return '1080p'; // 1440p folds into 1080p (nearest standard bucket at or below)
    if (height >= 720) return '720p';
    if (height >= 480) return '480p';
    if (height >= 360) return '360p';
    return 'auto';
  }
  if (view.quality === '4K') return '2160p';
  if (view.quality === '1080p' || view.quality === '720p' || view.quality === '480p') return view.quality;
  return 'auto';
}

function androidCodec(view: DownloadStreamViewAll): AndroidStreamCodec {
  switch (view.codec) {
    case 'H.264':
      return 'h264';
    case 'HEVC':
      return 'hevc';
    case 'AV1':
      return 'av1';
    default:
      return 'unknown';
  }
}

function androidContainer(view: DownloadStreamViewAll): AndroidStreamContainer {
  if (view.kind === 'hls') return 'hls';
  if (view.kind === 'dash') return 'dash';
  if (view.container === 'MKV') return 'mkv';
  if (view.container === 'MP4') return 'mp4';
  return 'unknown';
}

function androidKind(view: DownloadStreamViewAll): AndroidStreamKind {
  return view.kind === 'hls' ? 'hls' : 'progressive';
}

function androidTitle(view: DownloadStreamViewAll): string {
  const source = view.title ?? view.name ?? view.filename ?? view.host ?? view.url;
  return source.slice(0, 200);
}

/** Stable stream id: sha-256(addonId|url|title), hex, first 24 chars. */
function stableStreamId(addonId: string, url: string, title: string): string {
  return createHash('sha256').update(`${addonId}|${url}|${title}`).digest('hex').slice(0, 24);
}

/** Maps one deduped, rank-ordered candidate into the contract shape. */
function toAndroidStream(view: DownloadStreamViewAll, addonId: string, addonName: string): AndroidStream {
  const title = androidTitle(view);
  const quality = androidQuality(view);
  const audio = (view.audioLanguages ?? []).map((language) => language.toLowerCase());
  const headers = view.proxyHeadersRequest ?? {};
  const subtitles: AndroidStreamSubtitle[] = (view.subtitles ?? []).map((track) => ({
    url: track.url,
    lang: track.language ?? '',
    label: track.label ?? track.language ?? '',
  }));
  return {
    id: stableStreamId(addonId, view.url, title),
    addonId,
    addonName,
    title,
    quality,
    codec: androidCodec(view),
    container: androidContainer(view),
    ...(view.sizeBytes !== undefined && Number.isSafeInteger(view.sizeBytes) && view.sizeBytes > 0 ? { sizeBytes: view.sizeBytes } : {}),
    audio,
    kind: androidKind(view),
    url: view.url,
    headers,
    subtitles,
    bingeGroup: view.bingeGroup ?? `${addonId}-${quality}-${audio[0] ?? 'unknown'}`,
  };
}

/** The direct-playable filter — drops EVERYTHING that is not a direct http(s) url. */
function isDirectPlayable(view: DownloadStreamViewAll): boolean {
  // Torrents excluded by owner decision: p2p / magnet / external kinds are
  // never direct URLs (infoHash, fileIdx, ytId, externalUrl, nzbUrl, rarUrls,
  // zipUrls, 7zipUrls, tgzUrls, tarUrls, sources all surface as these kinds
  // or as structurally malformed entries the normalizer already dropped).
  if (view.kind !== 'http' && view.kind !== 'https' && view.kind !== 'hls' && view.kind !== 'dash') return false;
  if (view.transport !== 'http' && view.transport !== 'https') return false;
  // Same playback boundary the downloader applies: no credential / private
  // host URLs (the native device opens the URL, Mavero never does).
  try {
    validateAddonStreamPlaybackUrl(view.url);
  } catch {
    return false;
  }
  // A player endpoint must not offer .srt/.jpg/.zip "streams".
  if (isNonVideoFile(view.url, view.filename)) return false;
  return true;
}

/** Content identifiers through the canonical pipeline (mirrors the downloader's defaultLoadContent). */
async function loadContentLookup(mediaType: ContentType, contentId: string): Promise<{ identifiers: { imdbId?: string; tmdbId?: string } }> {
  const { getDetail } = await import('$lib/server/content/service');
  const content = await getDetail(mediaType, contentId);
  const identifiers = normalizeContentIdentifiers(content, {
    sourceId: 'mavero-android',
    contentId,
    mediaType,
  });
  return { identifiers: { imdbId: identifiers.imdbId, tmdbId: identifiers.tmdbId } };
}

/** Fetches + normalizes ONE addon's stream list. Null on ANY addon-level failure (isolated). */
async function fetchAddonEntries(
  addon: { slug: string },
  plan: Extract<ReturnType<typeof planAddonStreamRequest>, { ok: true }>['plan'],
  deps: ResolveAddonDownloadsDeps,
  overallSignal?: AbortSignal,
): Promise<DownloaderStreamEntry[] | null> {
  try {
    const body = await fetchStremioStreamResponse(plan.endpointUrl, {
      fetcher: deps.fetcher,
      dnsResolver: deps.dnsResolver,
      timeoutMs: deps.timeoutMs ?? ANDROID_ADDON_TIMEOUT_MS,
      maxBytes: STREAM_MAX_BYTES,
      ...(overallSignal ? { overallSignal } : {}),
    });
    const normalized = normalizeStremioStreamResponseForDownloader(body);
    if (!normalized.valid) {
      console.warn(`[AndroidStreams] invalid response shape addon=${addon.slug} idProperty=${plan.idProperty} videoId=${plan.videoId}`);
      return null;
    }
    return normalized.entries;
  } catch {
    // Isolated addon failure (timeout / network / shape) — contributes zero
    // streams; never rejects the whole resolution.
    return null;
  }
}

/**
 * Resolves the direct streams of EVERY enabled addon for one title.
 * Never throws for addon-level problems — only the caller's infrastructure
 * (DB outage, content lookup failure) propagates as a thrown error so the
 * endpoint can answer 503/404 honestly.
 */
export async function resolveAndroidStreams(
  client: SupabaseClient<Database>,
  request: AndroidStreamsRequest,
  deps: ResolveAddonDownloadsDeps = {},
): Promise<AndroidStreamsResult> {
  const lookup = await (deps.loadContent ?? loadContentLookup)(request.mediaType, request.contentId) as { identifiers: { imdbId?: string; tmdbId?: string } };

  let addons: Awaited<ReturnType<typeof loadEnabledAddons>>;
  try {
    addons = await (deps.loadAddons ?? loadEnabledAddons)(client);
  } catch (error) {
    console.warn('[AndroidStreams] addon catalog failed', error instanceof Error ? error.message : error);
    return { addons: [], streams: [] };
  }

  const streamType = stremioStreamTypeFor(request.mediaType);
  const considered = addons.slice(0, MAX_ADDONS);

  // Bounded pool + aggregate budget (same audit pattern as the downloader
  // batch — STM-01). Results write into their original index so the addon
  // order in the response is the configured addon order.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ANDROID_OVERALL_TIMEOUT_MS);
  try {
    type AddonOutput = { addonId: string; addonName: string; streams: AndroidStream[] };
    const outputs: Array<AddonOutput | null> = new Array(considered.length).fill(null);
    let nextIndex = 0;
    const concurrency = Math.max(1, Math.min(deps.addonConcurrency ?? ANDROID_ADDON_CONCURRENCY, considered.length || 1));
    const worker = async (): Promise<void> => {
      while (true) {
        if (controller.signal.aborted) return;
        const index = nextIndex;
        if (index >= considered.length) return;
        nextIndex += 1;
        const addon = considered[index];
        const plan = planAddonStreamRequest(addon, streamType, lookup.identifiers, request.season, request.episode);
        if (!plan.ok) {
          console.info(`[AndroidStreams] addon skipped addon=${addon.slug} reason=${plan.reason} mediaType=${streamType}`);
          continue;
        }
        const entries = await fetchAddonEntries(addon, plan.plan, deps, controller.signal);
        if (!entries || controller.signal.aborted) continue;
        const ranked = selectDownloadStreamsAll(buildDownloadCandidatesAll(entries).entries);
        const direct = ranked.filter(isDirectPlayable).slice(0, MAX_STREAMS_PER_ADDON);
        if (direct.length) {
          outputs[index] = {
            addonId: addon.id,
            addonName: addon.name,
            streams: direct.map((view) => toAndroidStream(view, addon.id, addon.name)),
          };
        }
      }
    };
    await Promise.all(Array.from({ length: concurrency }, () => worker())).catch(() => undefined);

    // Enforce the absolute total cap in addon order.
    const outputsInOrder = outputs.filter((output): output is AddonOutput => output !== null);
    const streams: AndroidStream[] = [];
    for (const output of outputsInOrder) {
      for (const stream of output.streams) {
        if (streams.length >= MAX_STREAMS_TOTAL) break;
        streams.push(stream);
      }
      if (streams.length >= MAX_STREAMS_TOTAL) break;
    }

    const addonsSummary: AndroidAddonSummary[] = outputsInOrder.map((output) => ({
      id: output.addonId,
      name: output.addonName,
      count: output.streams.length,
    }));

    return { addons: addonsSummary, streams };
  } finally {
    clearTimeout(timer);
  }
}
