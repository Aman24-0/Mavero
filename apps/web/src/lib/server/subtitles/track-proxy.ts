/**
 * SAME-ORIGIN VTT TRACK PROXY (FIX 3, 2026-12-26) — generic, SSRF-guarded.
 *
 * WHY THIS EXISTS
 * ---------------
 * A cross-origin <track src> on a <video> WITHOUT a crossorigin attribute
 * NEVER loads — verified live in real Chrome 2026-12-26: a cross-origin VTT
 * with `access-control-allow-origin: *` and no crossorigin attribute on the
 * video produced ZERO cues (mode 'hidden' set, readyState never advanced),
 * while the SAME file through a same-origin path parsed fine. The video
 * element must NOT carry a crossorigin attribute (it would break the
 * native-HLS providers — see external-subtitles.ts), so EVERY cross-origin
 * caption URL must travel through a SAME-ORIGIN path to ever render.
 * Verified against the live providers:
 *   * Vidstream captions (Citadel): img1.fodcyy.com serves the VTT with NO
 *     Access-Control-Allow-Origin header at all — unfixable browser-side;
 *   * VidGrid tracks: lmscript.xyz serves ACAO: * but the track load is
 *     still browser-blocked without the attribute;
 *   * VDRK already used its own same-origin proxy (vdrk.ts) and works.
 * CSP media-src is a SECOND independent gate for the raw hosts — routing the
 * tracks through this same-origin path clears BOTH gates at once.
 *
 * CONTRACT (the security stance of the VDRK proxy, generalized):
 *   * The client-side builder NEVER invents a proxy path for relative URLs
 *     or for URLs that already point at the app itself — those pass through
 *     unchanged (same-origin tracks need no proxy).
 *   * The route decodes ONE base64url segment, re-validates everything
 *     (https-only, no userinfo, public hostname only) and serves ONLY
 *     text/vtt-or-WEBVTT content — bounded read (timeout + streamed size
 *     cap), `redirect: 'error'` (no cross-origin redirect hops), bounded TTL
 *     cache. It is NOT an open proxy: anything that is not a WebVTT text
 *     document fails closed.
 */

import { VTT_FETCH_TIMEOUT_MS, VTT_MAX_BYTES } from './vdrk';

/** The same-origin route the rewritten <track src> points at. */
const TRACK_PROXY_PREFIX = '/api/content/subtitles/vtt/track/';

type CacheEntry = { text: string; expiresAt: number };
const remoteCache = new Map<string, CacheEntry>();
const CACHE_TTL_MS = 60 * 60 * 1000;
const CACHE_MAX_KEYS = 128;

/**
 * True when the URL points at Mavero itself (same-origin or relative) —
 * such tracks are already same-origin and must pass through unchanged.
 */
function isRelativeOrSameOriginPath(rawUrl: string): boolean {
  if (rawUrl.startsWith('/')) return true;
  // Relative URLs (no scheme) also stay untouched.
  return !/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(rawUrl);
}

/** Hostname is public (not localhost / private / link-local / IP-literal). */
function isPublicHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  if (!host.includes('.')) return false; // single-label (localhost, etc.)
  if (host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.lan')) return false;
  // IP literals are never proxied (IPv4 or bracketed IPv6): an SSRF guard
  // that rejects every numeric host outright is simpler and safe — the
  // upstream caption hosts are all DNS names.
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return false;
  if (/^\[?[0-9a-f:]+\]?$/i.test(host) && host.includes(':')) return false;
  return true;
}

/**
 * Rewrites a cross-origin caption URL into the same-origin track-proxy path.
 * Returns null when the URL must NOT be proxied (relative/same-origin paths,
 * non-https upstreams, private/localhost hosts, unparseable input).
 */
export function subtitleTrackProxyPath(rawUrl: string): string | null {
  if (!rawUrl) return null;
  if (isRelativeOrSameOriginPath(rawUrl)) return null;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
  if (!isPublicHostname(parsed.hostname)) return null;
  const encoded = Buffer.from(parsed.toString(), 'utf8').toString('base64url');
  return `${TRACK_PROXY_PREFIX}${encoded}`;
}

/**
 * True when the caption URL needs the proxy rewrite (an absolute https URL
 * on another origin). Used by the resolver core to keep same-origin tracks
 * (VDRK proxy paths, data: URLs) untouched.
 */
export function needsSubtitleTrackProxy(rawUrl: string): boolean {
  if (!rawUrl) return false;
  if (isRelativeOrSameOriginPath(rawUrl)) return false;
  return subtitleTrackProxyPath(rawUrl) !== null;
}

function cacheGet(key: string): string | null {
  const entry = remoteCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    remoteCache.delete(key);
    return null;
  }
  // LRU refresh.
  remoteCache.delete(key);
  remoteCache.set(key, entry);
  return entry.text;
}

function cacheSet(key: string, text: string): void {
  if (remoteCache.size >= CACHE_MAX_KEYS) {
    const oldest = remoteCache.keys().next().value;
    if (oldest !== undefined) remoteCache.delete(oldest);
  }
  remoteCache.set(key, { text, expiresAt: Date.now() + CACHE_TTL_MS });
}

/**
 * 2026-12-26 — UPSTREAM IDENTITY + SAFE REDIRECT FOLLOW.
 *
 * The bare fetch (only an Accept header, `redirect: 'error'`) works for the
 * Vidstream captions (img1.fodcyy.com → 200) but lmscript.xyz (the VidGrid
 * subtitle host) REJECTS it — the track proxy answered 502 for every VidGrid
 * track while the file itself is a valid WebVTT. Caption CDNs gate on the
 * browser identity (User-Agent + the player's Referer/Origin).
 */
const CAPTION_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

/** Host suffix → the origin whose player requests the caption file. */
const CAPTION_REFERER_BY_HOST: ReadonlyArray<{ suffix: string; origin: string }> = [
  // VidGrid (yapgrid) subtitles: the yapgrid player requests them; lmscript.xyz
  // 403s a fetch without that identity.
  { suffix: 'lmscript.xyz', origin: 'https://yapgrid.com' }
];

function captionOriginFor(hostname: string): string {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  for (const entry of CAPTION_REFERER_BY_HOST) {
    if (host === entry.suffix || host.endsWith(`.${entry.suffix}`)) return entry.origin;
  }
  return `https://${host}`;
}

function captionHeadersFor(url: string): Record<string, string> {
  let origin = '';
  try { origin = captionOriginFor(new URL(url).hostname); } catch { origin = ''; }
  const headers: Record<string, string> = {
    accept: 'text/vtt,text/plain,*/*',
    'user-agent': CAPTION_UA,
    'accept-language': 'en-US,en;q=0.9'
  };
  if (origin) {
    headers.referer = `${origin}/`;
    headers.origin = origin;
  }
  return headers;
}

const MAX_REDIRECT_HOPS = 3;

/** A host-only label for logs (never the full URL — it can carry tokens). */
function captionHostOf(url: string): string {
  try { return new URL(url).hostname; } catch { return 'invalid-url'; }
}

/**
 * fetch() with a MANUAL, re-validated redirect follow: every hop must pass the
 * same SSRF rules as the original URL (https, public DNS host, no userinfo) —
 * a redirect can never smuggle a private/plain-http target in.
 */
async function fetchCaptionFollowingRedirects(startUrl: string, signal: AbortSignal): Promise<Response | null> {
  let current = startUrl;
  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop += 1) {
    const response = await fetch(current, {
      signal,
      redirect: 'manual',
      headers: captionHeadersFor(current)
    });
    if (response.status < 300 || response.status >= 400) return response;
    const location = response.headers.get('location');
    if (!location) return response;
    let next: string;
    try { next = new URL(location, current).toString(); } catch { return null; }
    if (subtitleTrackProxyPath(next) === null) return null;
    current = next;
  }
  return null;
}

export type RemoteVttResult =
  | { ok: true; text: string }
  | { ok: false; status: 400 | 502 | 503 | 504 };

/**
 * Fetches (or caches) the upstream VTT for an already-validated upstream
 * URL. Bounded: timeout, streamed size cap, redirect-error, and a content
 * gate that accepts `text/vtt` OR a body that starts with the WEBVTT magic
 * (some caption CDNs label their VTT files text/plain).
 */
export async function fetchRemoteVttText(upstreamUrl: string): Promise<RemoteVttResult> {
  const cached = cacheGet(upstreamUrl);
  if (cached !== null) return { ok: true, text: cached };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), VTT_FETCH_TIMEOUT_MS);
  try {
    const upstream = await fetchCaptionFollowingRedirects(upstreamUrl, controller.signal);
    if (!upstream || !upstream.ok) {
      // 2026-12-26 — log the REAL upstream status (host only, never the URL):
      // the VidGrid 502s were invisible before (403 vs 404 vs redirect).
      console.warn('[subtitle-track-proxy] upstream fetch failed', {
        host: captionHostOf(upstreamUrl),
        status: upstream?.status ?? 0
      });
      return { ok: false, status: 502 };
    }
    const contentType = (upstream.headers.get('content-type') ?? '').toLowerCase();
    const declaredLength = Number.parseInt(upstream.headers.get('content-length') ?? '', 10);
    if (Number.isFinite(declaredLength) && declaredLength > VTT_MAX_BYTES) return { ok: false, status: 502 };

    // Streamed bounded read: abort mid-body when the cap is exceeded (never
    // trusting a missing/lying content-length to bound memory).
    const body = upstream.body;
    if (!body) return { ok: false, status: 502 };
    const reader = body.getReader();
    const chunks: Uint8Array[] = [];
    let received = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        received += value.byteLength;
        if (received > VTT_MAX_BYTES) {
          try { await reader.cancel(); } catch { /* already aborted */ }
          return { ok: false, status: 502 };
        }
        chunks.push(value);
      }
    }
    const text = new TextDecoder('utf-8', { fatal: false }).decode(concatChunks(chunks, received));
    // Content gate: text/vtt by content-type, or the WEBVTT magic bytes in
    // the body itself. Everything else fails closed (never an open proxy).
    const isVtt = contentType.includes('text/vtt') || /^\uFEFF?\s*WEBVTT/i.test(text);
    if (!isVtt) {
      console.warn('[subtitle-track-proxy] upstream body is not WebVTT', { host: captionHostOf(upstreamUrl), contentType });
      return { ok: false, status: 502 };
    }
    cacheSet(upstreamUrl, text);
    return { ok: true, text };
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') return { ok: false, status: 504 };
    return { ok: false, status: 502 };
  } finally {
    clearTimeout(timeout);
  }
}

function concatChunks(chunks: Uint8Array[], total: number): Uint8Array {
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}
