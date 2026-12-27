import { RATE_LIMITED_ERROR_CODE, RATE_LIMITED_MESSAGE, checkRateLimit, clientIdentity } from '$lib/server/http/rate-limit';
import { json } from '@sveltejs/kit';
import { PUBLIC_CATALOG_CACHE } from '$lib/server/http/cache-headers';
import { discoverFilter, parseDiscoverFilter } from '$lib/server/content/discover-filter';
import { toMediaItem } from '$lib/server/content/presenter';
import { contentErrorResponse } from '$lib/server/content/response';
import { canAccessAdultContent } from '$lib/server/content/adult-policy';
import type { RequestHandler } from './$types';

// MAVERO — Discover redesign P1: the filter endpoint behind the
// Discover results grid.
//
// Serves the paged TMDB Discover results for an ACTIVE filter
// combination (type / genres include-exclude / tags-tropes keywords /
// year / rating / votes / runtime / language / sort). The browser
// sends the SAME closed-union contract the filter sheet renders from
// ($lib/shared/discover-taxonomy) — every value is validated HERE
// (parseDiscoverFilter) before any TMDB call, so no invented genre
// id, language code or sort value can reach the upstream queries.
//
// Contract:
//   GET /api/discover/filter?type=all|movie|tv|anime
//        &genres=27,53 &excludeGenres=35 &keywords=12339,10714
//        &yearFrom=2015 &yearTo=2026 &minRating=7 &minVotes=500
//        &runtimeMax=120 &language=en &sort=popularity|rating|newest
//        &page=1..500
//   All params optional; at least one dimension must be set by the
//   CALLER for the grid to render (the "no filter → rails" rule
//   lives in the UI).
//
// Response: { ok, items: MediaItem[], page, totalPages, totalResults,
//             hasNextPage, applied, error? }
// `applied` echoes the normalized filter (ids) so the UI can build the
// summary line. A failed upstream returns ok:true + empty items + the
// error marker (the same "section unavailable" convention as the rail
// endpoint — never fixtures, never a 500).
//
// ADULT — evaluated per request exactly like the rail endpoint; the
// filter surface is a NORMAL surface (adult-free unconditionally, the
// Phase 6 invariant), so the decision cannot widen it.
//
// CACHE — public CDN header on SUCCESS only (the payload is
// user-state-free); error responses are never CDN-cached.
//
// RATE LIMIT — each call fans out to up to 4 TMDB discover pages
// (type=all), so the same bounded per-identity budget as the Explorer
// feed applies.

export const GET: RequestHandler = async ({ url, request, locals, cookies, setHeaders }) => {
  const rateVerdict = checkRateLimit('contentBrowse', clientIdentity(request.headers, locals.user?.id));
  if (!rateVerdict.allowed) {
    return json({ ok: false, error: { code: RATE_LIMITED_ERROR_CODE, message: RATE_LIMITED_MESSAGE } }, { status: 429, headers: { 'retry-after': String(rateVerdict.retryAfterSeconds) } });
  }

  const parsed = parseDiscoverFilter(url);
  if (!parsed.ok) {
    return json({ ok: false, error: parsed.error }, { status: 400 });
  }

  const canAccessAdult = await canAccessAdultContent(locals.supabase, locals.user, cookies);

  try {
    const result = await discoverFilter(parsed.value, canAccessAdult);
    if (!result.upstreamError) {
      setHeaders({ 'cache-control': PUBLIC_CATALOG_CACHE });
    }
    return json({
      ok: true,
      items: result.items.map(toMediaItem),
      page: result.page,
      totalPages: result.totalPages,
      totalResults: result.totalResults,
      hasNextPage: result.hasNextPage,
      applied: result.applied,
      ...(result.upstreamError ? { error: { code: 'UPSTREAM_ERROR', message: 'Content is temporarily unavailable.' } } : {})
    });
  } catch (error) {
    return contentErrorResponse(error);
  }
};
