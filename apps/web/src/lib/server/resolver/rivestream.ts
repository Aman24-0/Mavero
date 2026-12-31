/**
 * Rivestream resolver adapter — "Vidstream" source (round 36).
 *
 * Calls the Rivestream scrapper API SERVER-SIDE ONLY (the API URL is never
 * exposed to the browser). Each returned stream URL is wrapped through the
 * Cloudflare Worker as ?e=<base64url(url)> so the real CDN URL never appears
 * in plain text client-side.
 *
 * Response (NESTED, the shape actually observed in production):
 *           { data: { sources: [{ quality, url, source, format }],
 *                     captions: [{ file, label, language, type: "vtt" }] } }
 *           A FLAT `{ sources, captions }` shape is also tolerated.
 *
 * Sources are grouped by language (parsed from the quality field after "|").
 * Each language group carries its qualities [{label:"720p",url},{label:"480p",url}].
 */

import type { ProviderAdapter, AdapterResult, ResolverContext } from './types';
import { env as publicEnv } from '$env/dynamic/public';
import { workerProxyUrl as buildWorkerUrl } from '$lib/server/stream/worker-url';


export const RIVESTREAM_ADAPTER_ID = 'rivestream';

const RIVESTREAM_API = 'https://scrapper.rivestream.app/api/provider';
const RIVESTREAM_PROVIDERS_API = 'https://scrapper.rivestream.app/api/providers';
const MAX_SOURCES = 28;

/**
 * 2026-12-31 — PROVIDER ROTATION.
 * The scrapper API rotates its providers: the long-standing hardcoded
 * `provider=citadel` started answering {"data":null} for every title (seen
 * live in the Netlify log), while other providers from /api/providers (e.g.
 * vaultis) still return sources. The adapter no longer pins one provider —
 * it tries the last-known-good one first, then these fallbacks, then the live
 * /api/providers list, and stops at the first provider that returns sources.
 */
const RIVESTREAM_FALLBACK_PROVIDERS = ['vaultis', 'citadel'];
const RIVESTREAM_ATTEMPT_TIMEOUT_MS = 900;
const RIVESTREAM_WAVE_SIZE = 6;
const RIVESTREAM_TOTAL_BUDGET_MS = 2000;
const RIVESTREAM_PROVIDER_LIST_TTL_MS = 10 * 60 * 1000;
const RIVESTREAM_LAST_GOOD_TTL_MS = 10 * 60 * 1000;

let lastWorkingProvider: string | null = null;
let lastWorkingAt = 0;
let cachedProviderList: string[] | null = null;
let cachedProviderListAt = 0;

/** Unwrap BOTH API shapes (`{data:{sources,captions}}` and the flat one). */
function unwrapRivestreamPayload(payload: RivestreamPayload | null): { sources: RivestreamSource[]; captions: RivestreamCaption[] } {
  if (!payload) return { sources: [], captions: [] };
  const body = payload.data ?? payload;
  return { sources: body.sources ?? [], captions: body.captions ?? [] };
}

/** One provider attempt through the Worker proxy (bounded). */
async function fetchRivestreamProvider(
  provider: string,
  rawId: string,
  season: number | undefined,
  episode: number | undefined,
  timeoutMs: number,
): Promise<RivestreamPayload | null> {
  const apiUrl = new URL(RIVESTREAM_API);
  apiUrl.searchParams.set('provider', provider);
  apiUrl.searchParams.set('id', rawId);
  if (season && episode) {
    apiUrl.searchParams.set('season', String(season));
    apiUrl.searchParams.set('episode', String(episode));
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const fetchUrl = buildWorkerUrl(apiUrl.toString(), { opaque: true });
    const response = await fetch(fetchUrl, { signal: controller.signal, headers: { accept: 'application/json' } });
    if (!response.ok) {
      console.warn('[rivestream] provider', provider, 'HTTP', response.status);
      return null;
    }
    return (await response.json()) as RivestreamPayload;
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    console.warn('[rivestream] provider', provider, 'failed —', msg);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** The live provider list (cached 10 min). Empty on failure. */
async function loadRivestreamProviders(deadline: number): Promise<string[]> {
  const now = Date.now();
  if (cachedProviderList && now - cachedProviderListAt < RIVESTREAM_PROVIDER_LIST_TTL_MS) return cachedProviderList;
  const remaining = deadline - now;
  if (remaining <= 200) return cachedProviderList ?? [];
  try {
    const res = await fetch(buildWorkerUrl(RIVESTREAM_PROVIDERS_API, { opaque: true }), {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(Math.min(700, remaining)),
    });
    if (!res.ok) return cachedProviderList ?? [];
    const body = (await res.json()) as { data?: unknown };
    const list = Array.isArray(body?.data) ? body.data.filter((v): v is string => typeof v === 'string') : [];
    if (list.length > 0) {
      cachedProviderList = list;
      cachedProviderListAt = now;
    }
    return list;
  } catch {
    return cachedProviderList ?? [];
  }
}

interface RivestreamSource {
  quality?: string;
  url?: string;
  source?: string;
  format?: string;
}

interface RivestreamCaption {
  file?: string;
  label?: string;
  language?: string;
  type?: string;
}

/**
 * The Rivestream scrapper API has been observed returning TWO response
 * shapes — the same endpoint sometimes returns a NESTED payload
 * `{ data: { sources, captions } }` and sometimes a FLAT payload
 * `{ sources, captions }`. The previous code only parsed the flat shape,
 * so whenever the API returned the nested shape both `sources` and
 * `captions` were `undefined`, the adapter hit the silent
 * `rawSources.length === 0` return, and the Vidstream group was always 0.
 *
 * `RivestreamPayload` types BOTH shapes; `body = payload.data ?? payload`
 * unwraps whichever one the API returned this time.
 */
interface RivestreamPayload {
  data?: { sources?: RivestreamSource[]; captions?: RivestreamCaption[] };
  sources?: RivestreamSource[];
  captions?: RivestreamCaption[];
}

interface ServerEntry {
  url: string;
  label: string;
  server: string;
  language: string;
  qualities: Array<{ label: string; url: string }>;
  protocol?: 'hls' | 'dash';
}

/**
 * 2026-12-31 — the API's `format` field says "hls" even when the URL is a DASH
 * proxy (e.g. https://cors.corsflix.net/dash?url=…index.mpd). The player needs
 * the REAL protocol: a DASH manifest handed to hls.js fails immediately.
 */
function protocolForSourceUrl(url: string): 'hls' | 'dash' {
  return /\.mpd(\?|#|$)/i.test(url) || /\/dash\?/i.test(url) ? 'dash' : 'hls';
}

/** Base64url-encode a UTF-8 string (for the ?e= Worker param).
 *  Matches the Worker's decodeBase64Url: base64 → replace + with -,
 *  / with _, strip = padding. Uses Node.js Buffer (server-side only). */
/** Wrap a CDN URL through the Worker proxy using the opaque ?e= param. */
function proxyUrl(rawUrl: string, workerProxyUrl: string | undefined): string {
  if (!workerProxyUrl) return rawUrl; // dev fallback — no proxy
  // Phase 1 (security) — token-aware (server-to-server fetch has no Origin).
  return buildWorkerUrl(rawUrl, { opaque: true });
}

/** Parse the language from a quality string like "720p | Hindi" → "Hindi". */
function parseLanguage(quality: string | undefined): string {
  if (!quality) return 'Unknown';
  const parts = quality.split('|');
  if (parts.length >= 2) return parts.slice(1).join('|').trim();
  return 'Unknown';
}

/** Parse the resolution label from a quality string like "720p | Hindi" → "720p". */
function parseQualityLabel(quality: string | undefined): string {
  if (!quality) return 'Auto';
  const parts = quality.split('|');
  return parts[0].trim();
}

export const rivestreamAdapter: ProviderAdapter = {
  integrationType: 'api',
  adapterId: RIVESTREAM_ADAPTER_ID,

  async resolve(context: ResolverContext): Promise<AdapterResult | null> {
    // IMPORTANT: Vite does NOT replace a dynamic `import.meta.env` OBJECT access
    // in the SSR bundle (only literal `import.meta.env.PUBLIC_FOO` lookups are
    // statically replaced). The previous `(import.meta as ...).env?.PUBLIC_STREAM_PROXY_URL`
    // pattern therefore always evaluated to `undefined` in the Netlify SSR
    // bundle, the API was fetched directly, Cloudflare blocked it, and the
    // Vidstream group silently disappeared. The `$env/dynamic/public` module
    // is the documented SvelteKit pattern for reading public env at runtime
    // and is what every other adapter in this folder uses.
    const workerProxyUrl = (publicEnv.PUBLIC_STREAM_PROXY_URL ?? '').replace(/\/+$/, '');
    if (!workerProxyUrl) {
      // Without the Worker the API call would go straight from Netlify to
      // scrapper.rivestream.app, which Cloudflare blocks — fail closed and
      // surface the misconfiguration so it shows up in the Netlify log.
      console.warn('[rivestream] PUBLIC_STREAM_PROXY_URL missing — API call would be blocked');
      return null;
    }

    // NormalizedMediaItem.id is the content ID (e.g. "movie-278" → strip prefix).
    const rawId = context.content.id.replace(/^(movie|series|anime)-/, '');
    const mediaType = context.content.type;
    const season = context.request.season;
    const episode = context.request.episode;

    // 2026-12-31 — provider rotation (see the constants block at the top).
    const deadline = Date.now() + RIVESTREAM_TOTAL_BUDGET_MS;
    const candidates: string[] = [];
    const pushCandidate = (value: string | null | undefined) => {
      const v = typeof value === 'string' ? value.trim() : '';
      if (v && !candidates.includes(v)) candidates.push(v);
    };
    if (lastWorkingProvider && Date.now() - lastWorkingAt < RIVESTREAM_LAST_GOOD_TTL_MS) pushCandidate(lastWorkingProvider);
    for (const p of RIVESTREAM_FALLBACK_PROVIDERS) pushCandidate(p);
    for (const p of await loadRivestreamProviders(deadline)) pushCandidate(p);

    let payload: RivestreamPayload | null = null;
    let usedProvider = '';
    const seriesSeason = mediaType === 'series' ? season : undefined;
    const seriesEpisode = mediaType === 'series' ? episode : undefined;
    // 2026-12-31 — providers are tried in PARALLEL waves (6 at a time): a dead
    // provider answers fast, but a working one can be any of the ~25 in the
    // list — the sequential walk ran out of budget before reaching it (seen
    // live: The Odyssey — vaultis empty, citadel aborted, budget gone).
    for (let i = 0; i < candidates.length && !payload; i += RIVESTREAM_WAVE_SIZE) {
      const remaining = deadline - Date.now();
      if (remaining <= 150) break;
      const wave = candidates.slice(i, i + RIVESTREAM_WAVE_SIZE);
      const attemptTimeout = Math.min(RIVESTREAM_ATTEMPT_TIMEOUT_MS, remaining);
      const hit = await new Promise<{ provider: string; payload: RivestreamPayload } | null>((resolve) => {
        let pending = wave.length;
        let settled = false;
        for (const provider of wave) {
          fetchRivestreamProvider(provider, rawId, seriesSeason, seriesEpisode, attemptTimeout)
            .then((attempt) => {
              if (!settled && unwrapRivestreamPayload(attempt).sources.length > 0) {
                settled = true;
                resolve({ provider, payload: attempt as RivestreamPayload });
                return;
              }
              pending -= 1;
              if (pending === 0 && !settled) resolve(null);
            })
            .catch(() => {
              pending -= 1;
              if (pending === 0 && !settled) resolve(null);
            });
        }
      });
      if (hit) {
        payload = hit.payload;
        usedProvider = hit.provider;
      }
    }
    if (!payload) {
      console.warn('[rivestream] no provider returned sources (tried:', candidates.join(',') || 'none', ')');
      return null;
    }
    lastWorkingProvider = usedProvider;
    lastWorkingAt = Date.now();
    console.info('[rivestream] provider', usedProvider, 'returned sources');

    const { sources: rawSources, captions: rawCaptions } = unwrapRivestreamPayload(payload);

    // Group by language: one entry per language.
    // PART 4 — INVESTIGATION: the label (lang) and URL (src.url) both come
    // from the SAME source object. The pairing is NOT index-based. The
    // diagnostic log below proves this: each server entry's label+URL can
    // be traced back to the source object that produced them.
    const langMap = new Map<string, { qualities: Array<{ label: string; url: string }> }>();
    for (const src of rawSources) {
      if (!src.url) continue;
      const parsedLang = parseLanguage(src.quality);
      const lang = parsedLang === 'Unknown' ? 'Auto' : parsedLang;
      const qLabel = parseQualityLabel(src.quality);
      const proxied = proxyUrl(src.url, workerProxyUrl);
      if (!langMap.has(lang)) {
        langMap.set(lang, { qualities: [] });
      }
      langMap.get(lang)!.qualities.push({ label: qLabel, url: proxied });
      // PART 4 — diagnostic: prove the label+URL pairing comes from the SAME source.
      console.info('[rivestream] PAIRED:', { lang, quality: src.quality, url: src.url.slice(0, 80) });
    }

    // Build the server entries — one per language.
    const servers: ServerEntry[] = [];
    for (const [lang, group] of langMap) {
      if (group.qualities.length === 0) continue;
      // Best quality = first entry (API returns highest first).
      const best = group.qualities[0];
      servers.push({
        url: best.url,
        label: lang,
        server: 'Vidstream',
        language: lang,
        qualities: group.qualities,
        protocol: protocolForSourceUrl(best.url),
      });
      if (servers.length >= MAX_SOURCES) break;
    }

    // TEMPORARY DIAGNOSTIC (one deploy) — pin down why only one Vidstream
    // entry appears (Hindi missing). Logs the raw source count, how each
    // source's `quality` string parsed into a language, the final langMap
    // keys, and the resulting server count. If Hindi is in rawSources but
    // not in langMap, the parseLanguage regex is the culprit; if it's in
    // langMap but not in servers, the build loop or MAX_SOURCES is.
    console.info('[rivestream] sources', rawSources.length,
      'parsed', rawSources.map((s) => `${s.quality} → ${parseLanguage(s.quality)}`),
      'langs', [...langMap.keys()], 'servers', servers.length);

    if (servers.length === 0) return null;

    // Map captions to SubtitleSource — tagged with origin: 'vidstream'
    // so the subtitle menu can group them under a "Vidstream" source.
    const subtitles = rawCaptions
      .filter((c) => c.file && c.type === 'vtt')
      .map((c) => ({
        url: c.file!,
        language: c.language ?? c.label ?? 'Unknown',
        label: c.label ?? c.language ?? 'Unknown',
        origin: 'vidstream',
      }));

    return {
      type: 'direct',
      url: servers[0].url,
      protocol: servers[0].protocol ?? 'hls',
      subtitles: subtitles.length > 0 ? subtitles : undefined,
      metadata: {
        adapterId: RIVESTREAM_ADAPTER_ID,
        servers,
      },
    };
  },
};
