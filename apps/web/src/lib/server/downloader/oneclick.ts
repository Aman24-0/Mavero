/**
 * ONE CLICK — server-side streamrip.fun scraper (native downloader).
 *
 * Replaces Streamrip's IFRAME flow: rendering streamrip.fun inside an iframe
 * shows Cloudflare's "Verify you are human" wall and downloads stall. This
 * module scrapes the SAME pages server-side (desktop Chrome UA, Accept:
 * text/html) and parses the download cards — no iframe, no captcha.
 *
 * VERIFIED UPSTREAM MARKUP (live fetch 2026-12-22, movie 693134 + tv 1396/1/1):
 *   GET https://streamrip.fun/movie/{tmdbId}              → 200, 23 cards
 *   GET https://streamrip.fun/tv/{tmdbId}/{season}/{episode} → 200, 6 cards
 *
 * The results arrive inside a Next.js streamed-SSR block (`<div hidden
 * id="S:0">…`). Each card is a real anchor:
 *
 *   <a href="/get?t=TOKEN" rel="nofollow noopener" class="group flex …">
 *     <span class="… font-display text-sm font-extrabold …">4K</span>
 *     <span class="min-w-0 flex-1">
 *       <span class="block truncate text-sm font-semibold">Vault</span>
 *       <span class="… line-clamp-2">Hindi + English</span>   ← OPTIONAL
 *       <span class="… text-xs text-white/40">64.89 GB</span> ← "Size unknown" common
 *     </span>
 *     …
 *   </a>
 *
 * The parser anchors on the STABLE class hooks (font-extrabold quality
 * badge, text-sm font-semibold source name, line-clamp-2 languages line,
 * text-white/40 size line) — NOT on the exact class string order — so minor
 * Tailwind re-ordering upstream does not break extraction.
 *
 * SECURITY BOUNDARY (mirrors fourk-service.ts):
 *   * Only the fixed HTTPS origin https://streamrip.fun is ever fetched —
 *     never derived from user input (SSRF-safe by construction).
 *   * Path parameters are validated (tmdbId digits; season/episode positive
 *     safe ints).
 *   * redirect:'manual' with a bounded loop; EVERY redirect hop is
 *     re-validated to stay on the fixed trusted origin before being followed.
 *   * Response size is capped WHILE STREAMING (2 MiB); timeout 8s.
 *   * The media files themselves are NEVER fetched or proxied server-side —
 *     /api/downloader/oneclick/resolve returns the direct URL and the
 *     browser downloads it.
 *   * Failures return an empty list + a typed reason — this module NEVER
 *     throws into the page.
 */

import type { DownloadMediaType } from '$lib/shared/downloader';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '$lib/server/supabase/database.types';

/** The fixed streamrip origin (hardcoded — never derived from user input). */
export const ONECLICK_ORIGIN = 'https://streamrip.fun';

/** Per-request timeout for the page fetch (task contract: 8s). */
export const ONECLICK_TIMEOUT_MS = 8_000;

/** Maximum response body size (2 MiB — the HTML pages are ~100 KB). */
export const ONECLICK_MAX_BYTES = 2_097_152;

/** Phase-1 hardening convention: bounded redirect hops, each re-validated. */
export const ONECLICK_MAX_REDIRECTS = 3;

/** Hard cap on parsed rows (task contract). */
export const ONECLICK_MAX_ROWS = 40;

/** Fresh cache TTL for the PARSED result (task contract: 30 minutes). */
export const ONECLICK_CACHE_FRESH_MS = 30 * 60_000;

/** Stale-while-revalidate ceiling (task contract: serve stale up to 2h). */
export const ONECLICK_CACHE_STALE_MS = 2 * 60 * 60_000;

/**
 * A failed (empty) scrape is cached briefly so a broken/unreleased title
 * does not hammer the upstream on every request (negative cache, mirrors
 * the shared scraper negative-cache convention).
 */
export const ONECLICK_CACHE_NEGATIVE_MS = 5 * 60_000;

/** Bounded in-process cache (mirrors the vod scraper caches). */
const ONECLICK_CACHE_MAX_ENTRIES = 200;

/** One parsed download card. */
export type OneClickSource = {
  /** Upstream mirror name (e.g. "Vault", "Harbor", "Summit", "Beacon"). */
  source: string;
  /** Quality label verbatim from the badge (e.g. "4K", "1080p", "480p"). */
  quality: string;
  /** Languages line (e.g. "Hindi + English") — empty string when the card has none. */
  languages: string;
  /** Size text verbatim ("64.89 GB") — "Size unknown" when upstream says so. */
  size: string;
  /** The card's relative href ("/get?t=…") — the resolve API input. */
  href: string;
  /** The absolute URL of the same href (https://streamrip.fun/get?t=…). */
  getUrl: string;
};

/** A successful (possibly empty) scrape. */
export type OneClickScrapeResult = {
  /** The media title scraped from the page's <h1> image alt ("Dune: Part Two"). */
  title: string;
  /** Parsed, deduped, capped rows. Empty on failure/no links. */
  sources: OneClickSource[];
  /** Quality labels DERIVED from the rows, sorted 4K → 1080p → 720p → 480p. */
  qualities: string[];
  /** Typed failure reason — present only when the scrape failed. */
  reason?: 'timeout' | 'upstream-error' | 'blocked' | 'no-cards';
};

/** The request shape accepted by the scraper. */
export type OneClickRequest = {
  mediaType: DownloadMediaType;
  tmdbId: string;
  season?: number;
  episode?: number;
};

/** Injectable dependencies so tests never hit the network. */
export type OneClickFetchDeps = {
  fetcher?: typeof fetch;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
};

// ============================================================
// Validation + URL construction
// ============================================================

/** Validates the request shape + constructs the page URL (throws on bad input). */
export function buildOneClickPageUrl(request: OneClickRequest): string {
  const tmdbId = request.tmdbId?.trim();
  if (!tmdbId || !/^\d{1,12}$/.test(tmdbId)) throw new Error('Invalid tmdbId.');
  if (request.mediaType !== 'movie' && request.mediaType !== 'tv') {
    throw new Error('Invalid media type.');
  }
  if (request.mediaType === 'tv') {
    const { season, episode } = request;
    if (
      !Number.isSafeInteger(season) || (season as number) < 1 ||
      !Number.isSafeInteger(episode) || (episode as number) < 1
    ) {
      throw new Error('TV requests require valid season + episode.');
    }
    return `${ONECLICK_ORIGIN}/tv/${tmdbId}/${season}/${episode}`;
  }
  return `${ONECLICK_ORIGIN}/movie/${tmdbId}`;
}

// ============================================================
// Parsing (pure — exported for tests)
// ============================================================

/** Decode the handful of HTML entities streamrip emits in text fields. */
function decodeEntities(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .trim();
}

/**
 * Extract the first text content matching a class hook inside one anchor body.
 * Anchors on a stable class fragment (not the full class string) so Tailwind
 * re-ordering upstream does not break extraction.
 */
function fieldByClass(html: string, classHook: string): string | undefined {
  const pattern = new RegExp(`class="[^"]*${classHook}[^"]*"[^>]*>\\s*([^<]*?)\\s*<`, 'i');
  const match = pattern.exec(html);
  if (!match || !match[1]) return undefined;
  return decodeEntities(match[1]);
}

/**
 * Map a quality label to a pixel height for sorting (4K → 2160). Unknown
 * labels sort after every known tier, alphabetically. The mapping is only
 * used for ORDERING — the label returned to the UI is always the verbatim
 * upstream text (qualities are DERIVED from the rows, never hardcoded).
 */
export function qualityHeight(quality: string): number {
  const q = quality.trim().toLowerCase();
  if (q === '4k' || q === 'uhd' || q === '2160p' || q === '2160') return 2160;
  const height = /^(?:2160|1080|720|480|360|240)p?$/.exec(q);
  if (height) return Number(height[0].replace(/p$/, ''));
  return -1;
}

/**
 * Parse the streamrip download cards out of a page's HTML.
 *
 * Returns rows deduplicated by href, capped at ONECLICK_MAX_ROWS, with
 * qualities derived from the rows (unique labels, best → worst). A page with
 * zero /get cards parses to an empty list (caller decides the reason).
 */
export function parseOneClickHtml(html: string): { title: string; sources: OneClickSource[]; qualities: string[] } {
  // Title: the page renders the media title as the <h1> poster image's alt
  // ("Dune: Part Two" / "Breaking Bad"). Fallback: h1 text content.
  let title = '';
  const titleAlt = /<h1[^>]*>\s*<img[^>]*\balt="([^"]*)"/i.exec(html);
  if (titleAlt) {
    title = decodeEntities(titleAlt[1]);
  } else {
    const h1Text = /<h1[^>]*>([^<]*)<\/h1>/i.exec(html);
    if (h1Text) title = decodeEntities(h1Text[1]);
  }

  // Cards: every anchor whose href is a /get?t=… link. The streamed-SSR
  // block duplicates anchors inside the visible DOM and the hidden <div
  // hidden id="S:0"> block — dedupe by href below covers that. [\s\S] (not
  // ".") so a re-formatted multi-line anchor still parses.
  const anchorPattern = /<a\s+href="(\/get\?t=[^"]+)"[^>]*>((?:(?!<\/a>)[\s\S])*)<\/a>/gi;
  const sources: OneClickSource[] = [];
  const seenHref = new Set<string>();
  let match: RegExpExecArray | null;
  while ((match = anchorPattern.exec(html)) !== null) {
    const href = match[1];
    if (seenHref.has(href)) continue;
    const inner = match[2];
    const quality = fieldByClass(inner, 'font-extrabold');
    const source = fieldByClass(inner, 'font-semibold');
    // A card without a quality badge or a source name is not a download card.
    if (!quality || !source) continue;
    const languages = fieldByClass(inner, 'line-clamp-2') ?? '';
    // Size: verbatim upstream text, except the literal "Size unknown" —
    // upstream writes that EXACT string (class text-white/40) when it has
    // no size (verified live 2026-12-23, raw card: <span class="mt-0.5
    // block text-xs text-white/40">Size unknown</span>). Normalized to ''
    // HERE so the API never emits the literal upstream string; the UI's
    // sizeText() renders empty (and, belt-and-braces, the literal too) as
    // "—". A size we cannot know is never invented.
    const sizeRaw = (fieldByClass(inner, 'text-white\\/40') ?? '').trim();
    const size = /^size unknown$/i.test(sizeRaw) ? '' : sizeRaw;
    seenHref.add(href);
    sources.push({
      source,
      quality,
      languages,
      size,
      href,
      getUrl: `${ONECLICK_ORIGIN}${href}`,
    });
    if (sources.length >= ONECLICK_MAX_ROWS) break;
  }

  const qualities = [...new Set(sources.map((s) => s.quality))].sort((a, b) => {
    const heightDiff = qualityHeight(b) - qualityHeight(a);
    if (heightDiff !== 0) return heightDiff;
    return a.localeCompare(b);
  });

  return { title, sources, qualities };
}

// ============================================================
// Fetch (bounded, trusted-origin-only)
// ============================================================

/** Desktop Chrome UA — the task contract (desktop/mobile Chrome). */
const ONECLICK_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/** Reads the body as text under the streamed byte cap (mirrors fourk-service). */
async function readBodyWithLimit(response: Response, maxBytes: number, controller: AbortController): Promise<string> {
  const contentLength = Number(response.headers.get('content-length') ?? '');
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    controller.abort();
    throw new Error('ONECLICK_TOO_LARGE');
  }
  if (!response.body) return '';
  const decoder = new TextDecoder();
  let total = 0;
  let text = '';
  try {
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      total += chunk.byteLength;
      if (total > maxBytes) {
        controller.abort();
        throw new Error('ONECLICK_TOO_LARGE');
      }
      text += decoder.decode(chunk, { stream: true });
    }
    text += decoder.decode();
  } catch (error) {
    if (error instanceof Error && error.message === 'ONECLICK_TOO_LARGE') throw error;
    if (controller.signal.aborted) throw new Error('ONECLICK_ABORTED');
    throw error;
  }
  return text;
}

/**
 * Scrape one movie/episode page. NEVER throws — every failure is a typed
 * reason with empty sources (task contract: "never throw into the page").
 */
export async function scrapeOneClick(
  request: OneClickRequest,
  deps: OneClickFetchDeps = {}
): Promise<OneClickScrapeResult> {
  const pageUrl = buildOneClickPageUrl(request);
  const fetcher = deps.fetcher ?? fetch;
  const timeoutMs = deps.timeoutMs ?? ONECLICK_TIMEOUT_MS;
  const maxBytes = deps.maxBytes ?? ONECLICK_MAX_BYTES;
  const maxRedirects = deps.maxRedirects ?? ONECLICK_MAX_REDIRECTS;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let currentUrl = new URL(pageUrl);
    let response: Response | undefined;
    for (let redirectCount = 0; ; redirectCount += 1) {
      response = await fetcher(currentUrl.toString(), {
        signal: controller.signal,
        headers: {
          // Desktop Chrome UA + Accept: text/html (task contract). A
          // browser-shaped request is what streamrip's CDN expects; a bare
          // server UA gets the interstitial/captcha treatment.
          'user-agent': ONECLICK_UA,
          accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'accept-language': 'en-US,en;q=0.9',
        },
        redirect: 'manual',
      });
      if (!response || response.status < 300 || response.status >= 400) break;
      const location = response.headers.get('location');
      if (!location) {
        console.warn('[OneClick] page returned a redirect without a destination');
        return { title: '', sources: [], qualities: [], reason: 'upstream-error' };
      }
      if (redirectCount >= maxRedirects) {
        console.warn('[OneClick] page redirected too many times');
        return { title: '', sources: [], qualities: [], reason: 'upstream-error' };
      }
      let redirectUrl: URL;
      try {
        redirectUrl = new URL(location, currentUrl);
      } catch {
        console.warn('[OneClick] page returned an invalid redirect');
        return { title: '', sources: [], qualities: [], reason: 'upstream-error' };
      }
      // Trusted-origin preservation: every hop MUST stay on the fixed
      // streamrip origin. Anything else is refused WITHOUT following it.
      if (redirectUrl.origin !== ONECLICK_ORIGIN) {
        console.warn('[OneClick] page redirect left the trusted origin — refused');
        return { title: '', sources: [], qualities: [], reason: 'blocked' };
      }
      currentUrl = redirectUrl;
    }

    const finalResponse = response as Response;
    // A captcha challenge wall (what the iframe showed users) surfaces as
    // 403/503 from the origin — report it as 'blocked' so the endpoint can
    // surface a distinguishable, non-disclosing outcome.
    if (finalResponse.status === 403 || finalResponse.status === 503) {
      console.warn(`[OneClick] origin returned HTTP ${finalResponse.status}`);
      return { title: '', sources: [], qualities: [], reason: 'blocked' };
    }
    if (!finalResponse.ok) {
      console.warn(`[OneClick] origin returned HTTP ${finalResponse.status}`);
      return { title: '', sources: [], qualities: [], reason: 'upstream-error' };
    }
    const html = await readBodyWithLimit(finalResponse, maxBytes, controller);
    const parsed = parseOneClickHtml(html);
    if (parsed.sources.length === 0) {
      console.info(`[OneClick] scrape url=${pageUrl} rows=0 (no /get cards)`);
      return { title: parsed.title, sources: [], qualities: [], reason: 'no-cards' };
    }
    console.info(
      `[OneClick] scrape url=${pageUrl} rows=${parsed.sources.length} qualities=${parsed.qualities.join(',')}`
    );
    return { title: parsed.title, sources: parsed.sources, qualities: parsed.qualities };
  } catch (error) {
    if (error instanceof Error && (error.message === 'ONECLICK_ABORTED' || error.name === 'AbortError')) {
      console.warn('[OneClick] page request timed out');
      return { title: '', sources: [], qualities: [], reason: 'timeout' };
    }
    console.warn('[OneClick] page request failed', error);
    return { title: '', sources: [], qualities: [], reason: 'upstream-error' };
  } finally {
    clearTimeout(timer);
  }
}

// ============================================================
// Parsed-result cache (30 min fresh / 2 h stale, bounded)
// ============================================================
//
// The cache stores the PARSED JSON — never the raw HTML (task contract).
// Fresh entries serve directly; entries between 30 min and 2 h serve STALE
// (still a cache hit — no rate-limit slot consumed, mirroring the shared
// reserve→refund convention where stale hits refund the slot) while a
// single background refresh is fired; entries older than 2 h are gone.

type OneClickCacheEntry = {
  result: OneClickScrapeResult;
  storedAt: number;
  /** Fresh-TTL for THIS entry: 30 min for real results, 5 min for empty/failed ones (negative cache). */
  ttlMs: number;
  /** Monotonic guard so a flood of stale serves fires at most one background refresh per minute per key. */
  refreshStartedAt: number;
};

const oneclickCache = new Map<string, OneClickCacheEntry>();

/** Cache key per (type, tmdbId[, season, episode]) — e.g. oneclick:tv:1396:s1e1. */
export function oneclickCacheKey(request: OneClickRequest): string {
  const base = `oneclick:${request.mediaType}:${request.tmdbId.trim()}`;
  if (request.mediaType !== 'tv') return base;
  return `${base}:s${request.season}e${request.episode}`;
}

export type OneClickCacheLookup =
  | { state: 'fresh'; result: OneClickScrapeResult; ageMs: number }
  | { state: 'stale'; result: OneClickScrapeResult; ageMs: number }
  | { state: 'miss' };

/** TTL for a given scrape result: real rows → 30 min; empty/failed → 5 min. */
function oneClickTtlFor(result: OneClickScrapeResult): number {
  return result.sources.length > 0 ? ONECLICK_CACHE_FRESH_MS : ONECLICK_CACHE_NEGATIVE_MS;
}

/**
 * Look up the parsed-result cache. Fresh (< ttl) and stale (ttl–2 h)
 * entries both return data; only entries older than 2 h (or absent) miss.
 * A negative (empty) entry therefore re-scrapes after 5 minutes while a
 * positive entry serves up to 30 minutes fresh + 2 h stale.
 */
export function lookupOneClickCache(key: string, now = Date.now()): OneClickCacheLookup {
  const entry = oneclickCache.get(key);
  if (!entry) return { state: 'miss' };
  const ageMs = now - entry.storedAt;
  if (ageMs > ONECLICK_CACHE_STALE_MS) {
    oneclickCache.delete(key);
    return { state: 'miss' };
  }
  if (ageMs > entry.ttlMs) return { state: 'stale', result: entry.result, ageMs };
  return { state: 'fresh', result: entry.result, ageMs };
}

/** Store a parsed result (bounded map — oldest inserted entry evicted at cap). */
export function storeOneClickCache(key: string, result: OneClickScrapeResult, now = Date.now()): void {
  if (oneclickCache.size >= ONECLICK_CACHE_MAX_ENTRIES) {
    const firstKey = oneclickCache.keys().next().value;
    if (firstKey) oneclickCache.delete(firstKey);
  }
  oneclickCache.set(key, { result, storedAt: now, ttlMs: oneClickTtlFor(result), refreshStartedAt: 0 });
}

/** Test seam — clears the parsed-result cache. */
export function clearOneClickCache(): void {
  oneclickCache.clear();
}

/**
 * Fire-and-forget background refresh for a stale entry (stale-while-
 * revalidate). Guarded per key: at most one refresh per minute, so a flood
 * of stale serves cannot translate into unbounded upstream scrapes.
 */
export function refreshOneClickInBackground(
  key: string,
  request: OneClickRequest,
  now = Date.now(),
  deps: OneClickFetchDeps = {}
): boolean {
  const entry = oneclickCache.get(key);
  if (!entry) return false;
  if (now - entry.refreshStartedAt < 60_000) return false;
  entry.refreshStartedAt = now;
  void scrapeOneClick(request, deps)
    .then((result) => {
      storeOneClickCache(key, result);
      console.info(`[OneClick] background refresh key=${key} rows=${result.sources.length}`);
    })
    .catch(() => {
      // scrapeOneClick never throws, but belt-and-braces: leave the stale entry.
    });
  return true;
}

// ============================================================
// Provider gate (registry)
// ============================================================

/**
 * Whether the 'oneclick' provider is ENABLED in download_providers.
 *
 * Reads the enabled-only public view (security_invoker + RLS) — a row is
 * returned iff the provider exists AND enabled=true, so callers get one
 * non-disclosing answer: enabled or not. The endpoints refuse to serve
 * (404) when this returns false — the scrape must never run while the
 * owner has the provider disabled.
 */
export async function isOneClickProviderEnabled(client: SupabaseClient<Database>): Promise<boolean> {
  const { data, error } = await client
    .from('download_providers_public')
    .select('slug,enabled')
    .eq('slug', 'oneclick')
    .maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

// ============================================================
// Third-party host PAGE fallback (task 6)
// ============================================================

/**
 * Some mirrors resolve to third-party FILE HOSTS whose API endpoints reject
 * hotlinking (pixeldrain answers {"value":"hotlink_detected"} on
 * /api/file/<id>) while their PAGE works fine for a normal visitor. For the
 * known hosts the resolver hands back the PAGE URL instead of the API URL —
 * exactly what a visitor would open in a tab. This is NOT a bypass: no
 * header spoofing, no cookie relay, no protection circumvention — the page
 * is served to anyone with a browser. Unknown hosts keep today's behaviour
 * (the resolved URL is returned unchanged).
 */
const ONCLICK_PAGE_FALLBACK_HOSTS: ReadonlyArray<{ suffix: string; pattern: RegExp; pageUrl: (id: string) => string }> = [
  // pixeldrain (both the .com origin and its alternate domain): /api/file/<id>
  // is the JSON API and refuses hotlinks; /u/<id> is the public file page.
  { suffix: 'pixeldrain.com', pattern: /^\/api\/file\/([A-Za-z0-9]+)\/?(?:[?#].*)?$/, pageUrl: (id) => `https://pixeldrain.com/u/${id}` },
  { suffix: 'pixeldrain.dev', pattern: /^\/api\/file\/([A-Za-z0-9]+)\/?(?:[?#].*)?$/, pageUrl: (id) => `https://pixeldrain.com/u/${id}` },
];

/**
 * If the resolved URL is a KNOWN host's hotlink-guarded API endpoint, return
 * the public PAGE url a normal visitor would use. Otherwise return the input
 * unchanged (unknown hosts keep today's behaviour).
 */
function pageFallbackForResolvedUrl(resolvedUrl: string): string {
  try {
    const parsed = new URL(resolvedUrl);
    const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
    for (const mapped of ONCLICK_PAGE_FALLBACK_HOSTS) {
      if (host !== mapped.suffix && !host.endsWith(`.${mapped.suffix}`)) continue;
      const id = mapped.pattern.exec(parsed.pathname);
      if (id) return mapped.pageUrl(id[1]);
    }
  } catch {
    // Not a URL — keep the input (unreachable: resolveOneClickHref only
    // passes validated absolute http(s) URLs).
  }
  return resolvedUrl;
}

// ============================================================
// /get?t=… resolver (redirect-only — never proxies the file)
// ============================================================

/** Resolve-cache TTL (task contract: 5 min — well under the upstream ~8h token life). */
export const ONECLICK_RESOLVE_CACHE_MS = 5 * 60_000;

/** Per-resolve timeout (redirect-only fetch is fast). */
export const ONECLICK_RESOLVE_TIMEOUT_MS = 8_000;

type OneClickResolveCacheEntry = { url: string; filename: string; storedAt: number };
const resolveCache = new Map<string, OneClickResolveCacheEntry>();
const ONECLICK_RESOLVE_CACHE_MAX = 200;

export type OneClickResolveResult =
  | { ok: true; url: string; filename: string; status: number; cache: 'hit' | 'miss' }
  | { ok: false; reason: 'invalid-href' | 'no-redirect' | 'timeout' | 'upstream-error' };

/**
 * Derive a friendly filename from a resolved Location URL.
 * Prefers the `response-content-disposition` query value (R2 signed URLs
 * carry the exact upstream filename), falls back to the last path segment
 * ("Breaking.Bad.S01E01….mkv"), both percent-decoded and entity-safe.
 */
function filenameFromUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const disposition = parsed.searchParams.get('response-content-disposition');
    if (disposition && disposition.trim()) return decodeURIComponent(disposition.trim()).slice(0, 300);
    const segment = parsed.pathname.split('/').filter(Boolean).pop();
    if (segment) return decodeURIComponent(segment).slice(0, 300);
  } catch {
    // fall through to the raw heuristic below
  }
  const heuristic = rawUrl.split('?')[0].split('/').pop() ?? '';
  return decodeURIComponent(heuristic).slice(0, 300) || 'download';
}

/**
 * Resolve one /get?t=… href to the direct download URL.
 *
 * SECURITY: the href MUST start with '/get?t=' (task contract — anything
 * else is rejected BEFORE any fetch, so this can never be used as an open
 * redirect / SSRF gadget). The absolute URL is built on the FIXED
 * https://streamrip.fun origin; the fetch is redirect:'manual' with
 * Range: bytes=0-0 (one byte — we only read the Location header, never the
 * file). The FILE ITSELF IS NEVER PROXIED through Mavero — the resolved URL
 * is returned and the browser downloads it directly.
 *
 * Expected upstream shape (verified live 2026-12-22): 302 with Location →
 * a CDN/R2 signed URL. 200 means streamrip serves the file directly (the
 * returned url is then the streamrip URL itself). Failures return a typed
 * reason — never thrown.
 */
export async function resolveOneClickHref(href: string, deps: OneClickFetchDeps = {}): Promise<OneClickResolveResult> {
  const trimmed = href.trim();
  if (!trimmed.startsWith('/get?t=') || /[\s]/.test(trimmed) || trimmed.length > 2048) {
    return { ok: false, reason: 'invalid-href' };
  }
  const key = trimmed;
  const cachedEntry = resolveCache.get(key);
  if (cachedEntry && Date.now() - cachedEntry.storedAt < ONECLICK_RESOLVE_CACHE_MS) {
    return { ok: true, url: cachedEntry.url, filename: cachedEntry.filename, status: 302, cache: 'hit' };
  }

  const target = `${ONECLICK_ORIGIN}${trimmed}`;
  const fetcher = deps.fetcher ?? fetch;
  const timeoutMs = deps.timeoutMs ?? ONECLICK_RESOLVE_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetcher(target, {
      signal: controller.signal,
      headers: {
        'user-agent': ONECLICK_UA,
        accept: '*/*',
        range: 'bytes=0-0',
        referer: `${ONECLICK_ORIGIN}/`,
      },
      redirect: 'manual',
    });
    const status = response.status;

    if (status === 301 || status === 302 || status === 303 || status === 307 || status === 308) {
      const location = response.headers.get('location');
      if (!location) return { ok: false, reason: 'no-redirect' };
      // The Location must be an absolute https URL to a THIRD-PARTY CDN
      // (that is the point — the browser downloads from there). Absolute
      // http(s) is accepted; scheme-relative/relative would mean streamrip
      // pointed back at itself and can be resolved against the target.
      let resolved: string;
      try {
        resolved = new URL(location, target).toString();
      } catch {
        return { ok: false, reason: 'no-redirect' };
      }
      if (!/^https?:\/\//i.test(resolved)) return { ok: false, reason: 'no-redirect' };
      // Task 6 — hotlink-guarded file hosts: hand back the PAGE a normal
      // visitor would open (e.g. pixeldrain /api/file/<id> → /u/<id>). The
      // filename hint still comes from the ORIGINAL resolved URL.
      const pageUrl = pageFallbackForResolvedUrl(resolved);
      const filename = filenameFromUrl(resolved);
      if (resolveCache.size >= ONECLICK_RESOLVE_CACHE_MAX) {
        const firstKey = resolveCache.keys().next().value;
        if (firstKey) resolveCache.delete(firstKey);
      }
      resolveCache.set(key, { url: pageUrl, filename, storedAt: Date.now() });
      return { ok: true, url: pageUrl, filename, status, cache: 'miss' };
    }

    if (status === 200) {
      // Direct serve: streamrip itself streams the file. Return the target
      // URL — the browser downloads it (the file is never proxied through
      // Mavero). Prefer the Content-Disposition filename when present.
      const dispositionHeader = response.headers.get('content-disposition');
      const match = dispositionHeader ? /filename\*?=(?:UTF-8''|")?([^";]+)"?/i.exec(dispositionHeader) : null;
      const filename = match ? decodeURIComponent(match[1].trim()) : filenameFromUrl(target);
      return { ok: true, url: target, filename: filename.slice(0, 300), status, cache: 'miss' };
    }

    console.warn(`[OneClick] resolve returned HTTP ${status}`);
    return { ok: false, reason: 'upstream-error' };
  } catch (error) {
    if (error instanceof Error && (error.name === 'AbortError' || error.message === 'ONECLICK_ABORTED')) {
      console.warn('[OneClick] resolve timed out');
      return { ok: false, reason: 'timeout' };
    }
    console.warn('[OneClick] resolve failed', error);
    return { ok: false, reason: 'upstream-error' };
  } finally {
    clearTimeout(timer);
  }
}

/** Test seam — clears the resolve cache. */
export function clearOneClickResolveCache(): void {
  resolveCache.clear();
}
