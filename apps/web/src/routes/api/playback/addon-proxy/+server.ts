/**
 * GET /api/playback/addon-proxy?u=<encoded mp4 url> — 2026-12-02.
 *
 * The VidBox (Stremio addon) streams are `notWebReady`: the CDN demands
 * `Referer: https://123moviesfree.club/` + an `Origin`, which a browser <video>
 * cannot send. This endpoint re-issues the request with those headers and streams
 * the bytes back, so the web player treats it like any other MP4.
 *
 * Contracts:
 *   * HOST ALLOWLIST — only the CDN hosts the addon actually uses. The `u` param
 *     can never turn this into an open proxy.
 *   * RANGE PASS-THROUGH — seeking needs 206 responses; the Range header and the
 *     upstream status/content-range are forwarded verbatim.
 *   * NO CACHE — the URLs are signed and expire.
 */

import type { RequestHandler } from './$types';

const ALLOWED_HOSTS = [/\.hakunaymatata\.com$/i, /\.nuvibox\.workers\.dev$/i];
const UPSTREAM_HEADERS: Record<string, string> = {
  'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36',
  referer: 'https://123moviesfree.club/',
  origin: 'https://123moviesfree.club',
};

function allowed(raw: string): URL | null {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    return ALLOWED_HOSTS.some((re) => re.test(url.hostname)) ? url : null;
  } catch {
    return null;
  }
}

export const GET: RequestHandler = async ({ request, url }) => {
  const target = allowed(url.searchParams.get('u') ?? '');
  if (!target) return new Response('Not allowed', { status: 403 });

  const range = request.headers.get('range');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25_000);
  try {
    const upstream = await fetch(target.toString(), {
      headers: { ...UPSTREAM_HEADERS, ...(range ? { range } : {}) },
      signal: controller.signal,
      redirect: 'follow',
    });

    const headers = new Headers({
      'content-type': upstream.headers.get('content-type') ?? 'video/mp4',
      'cache-control': 'no-store',
      'accept-ranges': upstream.headers.get('accept-ranges') ?? 'bytes',
    });
    const length = upstream.headers.get('content-length');
    if (length) headers.set('content-length', length);
    const contentRange = upstream.headers.get('content-range');
    if (contentRange) headers.set('content-range', contentRange);

    return new Response(upstream.body, { status: upstream.status, headers });
  } catch {
    return new Response('Upstream unavailable', { status: 502 });
  } finally {
    clearTimeout(timer);
  }
};
