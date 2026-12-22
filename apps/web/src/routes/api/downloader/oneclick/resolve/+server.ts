import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { isOneClickProviderEnabled, resolveOneClickHref } from '$lib/server/downloader/oneclick';
import { checkRateLimit, clientIdentity, RATE_LIMITED_ERROR_CODE, RATE_LIMITED_MESSAGE } from '$lib/server/http/rate-limit';
import { errorResponse } from '$lib/server/http/error-response';

/**
 * ONE CLICK — /get?t=… resolver.
 *
 *   GET /api/downloader/oneclick/resolve?href=/get?t=TOKEN
 *
 * SECURITY (task contract):
 *   * The href MUST start with '/get?t=' — anything else is a 400 (no open
 *     redirect: the absolute URL is built ONLY on the fixed
 *     https://streamrip.fun origin, and the href never contributes a host).
 *   * The upstream fetch is redirect:'manual' with Range: bytes=0-0 — ONE
 *     BYTE; only the Location header is read. The file is NEVER proxied
 *     through Mavero (huge files) — the resolved URL is returned and the
 *     BROWSER downloads it directly.
 *   * Only serves while the 'oneclick' provider is enabled (same registry
 *     gate as the scrape endpoint — 404 otherwise, non-disclosing).
 *   * Rate limit per identity (30/min — one bounded upstream request per
 *     row click, mirrors the downloaderAddon ceiling).
 *   * The resolved URL is cached 5 minutes keyed by href (well under the
 *     upstream ~8h token lifetime — task contract).
 *
 * Responses:
 *   * 200 { ok, url, filename } — 302/301 upstream (redirect read from
 *     Location); `status` reports which. A 200 upstream means direct serve.
 *   * 502 { ok:false, reason } — timeout / no Location / upstream error;
 *     the UI shows a retry.
 */

export const GET: RequestHandler = async ({ url, request, locals }) => {
  const href = url.searchParams.get('href') ?? '';

  // 1. href validation — ONLY '/get?t=…' relative paths are ever fetched.
  if (!href.startsWith('/get?t=') || /[\s]/.test(href) || href.length > 2048) {
    return errorResponse('INVALID_REQUEST', 'The resolve request is invalid.', { status: 400 });
  }

  // 2. Bounded per-identity rate limit BEFORE any DB/upstream work.
  const rateVerdict = checkRateLimit('downloaderOneClickResolve', clientIdentity(request.headers, locals.user?.id));
  if (!rateVerdict.allowed) {
    return json(
      { ok: false, error: { code: RATE_LIMITED_ERROR_CODE, message: RATE_LIMITED_MESSAGE } },
      { status: 429, headers: { 'cache-control': 'no-store', 'retry-after': String(rateVerdict.retryAfterSeconds) } },
    );
  }

  // 3. Provider gate — resolve only works while One Click is enabled.
  let providerEnabled: boolean;
  try {
    providerEnabled = await isOneClickProviderEnabled(locals.supabase);
  } catch (error) {
    console.warn('[OneClick] registry lookup failed', error);
    return errorResponse('DOWNLOADER_UNAVAILABLE', 'One Click is temporarily unavailable.', { status: 503 });
  }
  if (!providerEnabled) {
    return errorResponse('NOT_FOUND', 'This downloader is not available.', { status: 404 });
  }

  // 4. Resolve (never throws — typed reasons).
  const result = await resolveOneClickHref(href);
  if (!result.ok) {
    console.info(`[OneClick] resolve href=${href.slice(0, 24)}… failed reason=${result.reason}`);
    return json({ ok: false, reason: result.reason }, { status: 502, headers: { 'cache-control': 'no-store' } });
  }

  console.info(
    `[OneClick] resolve href=${href.slice(0, 24)}… cache=${result.cache} status=${result.status} filename=${result.filename.slice(0, 60)}`
  );
  return json(
    { ok: true, url: result.url, filename: result.filename, status: result.status },
    { headers: { 'cache-control': 'no-store' } },
  );
};
