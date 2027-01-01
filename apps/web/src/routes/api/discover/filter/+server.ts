import { RATE_LIMITED_ERROR_CODE, RATE_LIMITED_MESSAGE, checkRateLimit, clientIdentity } from '$lib/server/http/rate-limit';
import { json } from '@sveltejs/kit';
import { DISCOVER_FILTER_CACHE } from '$lib/server/http/cache-headers';
import { discoverFilterExcluding, discoverFilterRailExcluding, parseDiscoverFilter } from '$lib/server/content/discover-filter';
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
//        &maxVotes=5000 &runtimeMax=120 &language=en
//        &sort=popularity|rating|newest &page=1..500
//        &mood=<id> &collection=<id> &rail=1
//        &section=theatre|new-ott            (A3 — a batch section's TMDB
//          base applied on top of the user's filters: the explore page's
//          sheet dims the rail endpoint cannot express. Closed union —
//          anything else is a 400. Echoed in `applied`; part of the cache
//          key. theatre = the now_playing discover equivalent, movies
//          only; new-ott = the India flatrate universe, release-date
//          ordered for the default sort — the SAME base /api/discover/rail
//          serves.)
//        &exclude=movie:550,series:1399   (P4 — device-local
//          not-interested list; the SAME canonical-id shape
//          /api/discover/rail's exclude param accepts. Dropped AFTER
//          the cached TMDB merge (never a cache-key part) with bounded
//          extra-page continuation so the visible page refills. The
//          public CDN cache header is OMITTED when exclude is present —
//          the payload then depends on device state and must never be
//          shared-cached.)
//   All params optional; at least one dimension must be set by the
//   CALLER for the grid to render (the "no filter → rails" rule
//   lives in the UI).
//
// P2 presets — mood=<id> / collection=<id> expand the SHARED taxonomy
// bundles onto the explicit params (lists union, explicit scalars
// win; the mood wins when both keys are present; unknown id → 400).
// The `applied` echo carries the mood/collection id.
//
// rail=1 — the default-view collection rails + Hidden gems: the
// server's rail helper (discoverFilterRail) forces page 1 and caps
// the list to a rail-sized slice through the SAME module (no second
// TMDB pipeline, same short TTL, same public cache header).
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
// CACHE — FINAL POLISH F1: the discover-filter response carries its OWN
// longer public CDN window (DISCOVER_FILTER_CACHE — 60s browser / 15 min
// edge / 30 min SWR) on SUCCESS only, covering both the grid page and
// the rail=1 collection page-1 fetches (the payload is user-state-free
// for both). Error responses and exclude-marked (device-state) requests
// are never CDN-cached.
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

  // P2 rails: rail=1 asks for the rail-shaped slice (page 1, capped
  // item list) of the SAME pipeline — the default-view collection
  // rails + Hidden gems never fetch a full grid page.
  const railMode = url.searchParams.get('rail') === '1';
  // P4 — the device-local not-interested list (bounded post-filter,
  // never a cache-key part). With exclusions the payload is
  // device-state-dependent → no shared CDN cache.
  const excludeIds = parsed.value.excludeIds;

  try {
    const result = railMode
      ? await discoverFilterRailExcluding(parsed.value, excludeIds, canAccessAdult)
      : await discoverFilterExcluding(parsed.value, excludeIds, canAccessAdult);
    if (!result.upstreamError && excludeIds.length === 0) {
      // FINAL POLISH F1 — the dedicated filter window (the other
      // endpoints keep PUBLIC_CATALOG_CACHE).
      setHeaders({ 'cache-control': DISCOVER_FILTER_CACHE });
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
