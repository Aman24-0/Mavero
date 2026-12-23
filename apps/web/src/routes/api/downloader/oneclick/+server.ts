import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import {
  lookupOneClickCache,
  oneclickCacheKey,
  refreshOneClickInBackground,
  scrapeOneClick,
  storeOneClickCache,
  isOneClickProviderEnabled,
  type OneClickRequest,
  type OneClickSource,
} from '$lib/server/downloader/oneclick';
import { assertAdultDownloadAllowed, downloaderContentId } from '$lib/server/content/adult-guard';
import type { ContentType } from '$lib/server/content/types';
import { isContentType } from '$lib/server/content/types';
import { checkRateLimit, clientIdentity, RATE_LIMITED_ERROR_CODE, RATE_LIMITED_MESSAGE } from '$lib/server/http/rate-limit';
import { errorResponse } from '$lib/server/http/error-response';

/**
 * ONE CLICK — native downloader scrape endpoint.
 *
 *   GET /api/downloader/oneclick?tmdb=693134&type=movie
 *   GET /api/downloader/oneclick?tmdb=1396&type=tv&season=1&episode=1
 *
 * Scrapes https://streamrip.fun server-side (movie/{tmdbId} or
 * tv/{tmdbId}/{season}/{episode}) with a desktop Chrome UA and returns the
 * PARSED download cards — the DownloadSheet's OneClickDownload panel renders
 * this inline instead of the streamrip iframe (which Cloudflare walls with
 * "Verify you are human").
 *
 * CONTRACT (task spec):
 *   * 400 on bad/missing params (tmdb numeric, type in the enum, tv requires
 *     season+episode together).
 *   * Only serves when the 'oneclick' provider is ENABLED in
 *     download_providers (enabled-only public view — 404 otherwise).
 *   * Server-side cache of the PARSED result (never the raw HTML): 30 min
 *     fresh per (type, tmdbId[, season, episode]), key oneclick:tv:1396:s1e1;
 *     stale entries serve up to 2 h with a guarded background refresh.
 *   * Rate limit per identity (user id, else IP — clientIdentity): max 20
 *     scrape calls per 10 min; CACHE HITS ARE EXEMPT (the limiter is only
 *     consulted after a cache miss — a hit/stale serve never reaches it,
 *     mirroring the shared reserve→refund convention).
 *   * Response: { ok, title, qualities, sources } with
 *     Cache-Control: private, max-age=1800.
 *
 * SECURITY (mirrors the 4K / json downloader endpoints):
 *   * The scrape fetches ONLY the fixed https://streamrip.fun origin; path
 *     parameters are validated; redirects stay on the trusted origin.
 *   * Adult Mode enforced at the server boundary (non-disclosing 404 before
 *     any upstream fetch).
 *   * Failures surface as { ok: true, …, sources: [] } with the typed reason
 *     — the scrape never throws into the page.
 */

function validType(value: string | null): value is 'movie' | 'tv' {
  return value === 'movie' || value === 'tv';
}

/** Season/episode bounds — mirrors the 4K/json endpoint contract (1..10000). */
function validEpisodeContext(value: number | undefined): boolean {
  if (value === undefined) return true;
  return Number.isSafeInteger(value) && value >= 1 && value <= 10000;
}

export const GET: RequestHandler = async ({ url, request, locals, cookies }) => {
  const tmdbId = url.searchParams.get('tmdb')?.trim() ?? '';
  const mediaType = url.searchParams.get('type');
  const contentTypeParam = url.searchParams.get('contentType');
  const seasonRaw = url.searchParams.get('season');
  const episodeRaw = url.searchParams.get('episode');
  const season = seasonRaw === null ? undefined : Number(seasonRaw);
  const episode = episodeRaw === null ? undefined : Number(episodeRaw);

  // 1. Request validation.
  if (
    !tmdbId || !/^\d{1,12}$/.test(tmdbId) ||
    !validType(mediaType) ||
    (contentTypeParam !== null && !isContentType(contentTypeParam)) ||
    !validEpisodeContext(season) ||
    !validEpisodeContext(episode)
  ) {
    return errorResponse('INVALID_REQUEST', 'The One Click request is invalid.', { status: 400 });
  }
  if (mediaType === 'movie' && (season !== undefined || episode !== undefined)) {
    return errorResponse('INVALID_REQUEST', 'Movie requests must not include season or episode.', { status: 400 });
  }
  // TV: season + episode are both-or-neither — exactly one is a 400, and a
  // scrape requires both, so "neither" is equally rejected with the same
  // non-disclosing message.
  if (mediaType === 'tv' && (season === undefined || episode === undefined)) {
    return errorResponse('INVALID_REQUEST', 'TV requests require season and episode together.', { status: 400 });
  }

  const scrapeRequest: OneClickRequest = {
    mediaType,
    tmdbId,
    ...(season !== undefined ? { season } : {}),
    ...(episode !== undefined ? { episode } : {}),
  };
  const key = oneclickCacheKey(scrapeRequest);

  // 2. Parsed-result cache FIRST — a fresh/stale hit NEVER consumes a
  //    rate-limit slot (cache hits are exempt by contract) and never
  //    touches the network. Stale (30 min–2 h) serves immediately while a
  //    guarded background refresh runs.
  const cached = lookupOneClickCache(key);
  if (cached.state !== 'miss') {
    const ageSeconds = Math.round(cached.ageMs / 1000);
    console.info(
      `[OneClick] serve key=${key} cache=${cached.state === 'fresh' ? 'hit' : 'stale'} age=${ageSeconds}s rows=${cached.result.sources.length}`
    );
    if (cached.state === 'stale') refreshOneClickInBackground(key, scrapeRequest);
    return json(
      {
        ok: true,
        title: cached.result.title,
        qualities: cached.result.qualities,
        sources: cached.result.sources satisfies OneClickSource[],
        ...(cached.result.reason ? { reason: cached.result.reason } : {}),
      },
      { headers: { 'cache-control': 'private, max-age=1800' } },
    );
  }

  // 3. Cache miss → bounded per-identity rate limit (20 per 10 min) BEFORE
  //    any DB/upstream work (mirrors the json endpoint ordering).
  const rateVerdict = checkRateLimit('downloaderOneClick', clientIdentity(request.headers, locals.user?.id));
  if (!rateVerdict.allowed) {
    return json(
      { ok: false, error: { code: RATE_LIMITED_ERROR_CODE, message: RATE_LIMITED_MESSAGE } },
      { status: 429, headers: { 'cache-control': 'no-store', 'retry-after': String(rateVerdict.retryAfterSeconds) } },
    );
  }

  // 4. Provider gate — the scrape only runs while 'oneclick' is enabled.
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

  // 5. Adult Mode guard at the server boundary — BEFORE any upstream fetch.
  const guardType: ContentType = isContentType(contentTypeParam) ? contentTypeParam : mediaType === 'tv' ? 'series' : 'movie';
  await assertAdultDownloadAllowed(locals.supabase, locals.user, cookies, guardType, downloaderContentId(guardType, tmdbId));

  // 6. Scrape (never throws — failure is an empty list + typed reason).
  const result = await scrapeOneClick(scrapeRequest);
  storeOneClickCache(key, result);

  console.info(`[OneClick] serve key=${key} cache=miss rows=${result.sources.length}${result.reason ? ` reason=${result.reason}` : ''}`);

  return json(
    {
      ok: true,
      title: result.title,
      qualities: result.qualities,
      sources: result.sources satisfies OneClickSource[],
      ...(result.reason ? { reason: result.reason } : {}),
    },
    { headers: { 'cache-control': 'private, max-age=1800' } },
  );
};
