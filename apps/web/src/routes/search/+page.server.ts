import { search } from '$lib/server/content/service';
import { toMediaItem } from '$lib/server/content/presenter';
import { ContentServiceError, isContentType, type SearchSort, type SearchFilters } from '$lib/server/content/types';
import { canAccessAdultContent } from '$lib/server/content/adult-policy';
import { DISCOVER_GENRE_IDS } from '$lib/shared/discover-taxonomy';
import { ottProviders } from '$lib/shared/ott';
import { PRIVATE_SHORT_CACHE } from '$lib/server/http/cache-headers';
import type { MediaItem } from '$data/content';
import type { PageServerLoad } from './$types';

// Filter upgrade: the Search page now exposes the filters the shared
// /api/content/search endpoint already supported — genre (a TMDB numeric
// id from the ONE shared taxonomy), OTT provider (a key from ottProviders)
// and sort ('release-asc' | 'release-desc'). Deep links (?q=…&genre=28&…)
// SSR the SAME filtered page 1 the API would return, so a shared link or a
// back/forward restore lands in the exact filtered view. Every value is
// strict-validated against its closed list: unknown values fail safe to
// "no filter" (the plain query search) — never a 500, never a silent
// mismatch between SSR and the client's chip state.
function parseGenreParam(value: string | null): string | undefined {
  if (!value || !/^\d{1,4}$/.test(value)) return undefined;
  return DISCOVER_GENRE_IDS.includes(Number(value)) ? value : undefined;
}

function parseOttParam(value: string | null): string | undefined {
  if (!value) return undefined;
  return ottProviders.some((provider) => provider.key === value) ? value : undefined;
}

function parseSortParam(value: string | null): SearchSort | undefined {
  return value === 'release-asc' || value === 'release-desc' ? value : undefined;
}

export type SearchPageFilters = { genre: string; ott: string; sort: string };

export const load: PageServerLoad = async ({ url, locals, cookies, setHeaders }) => {
  // Performance pass (Phase 1.2): the Search page evaluates per-request
  // adult policy (canAccessAdultContent), so the response varies by user.
  // PRIVATE_SHORT_CACHE lets the browser cache the result for a short
  // window (Back navigation is instant) without leaking user-scoped
  // results into a shared CDN cache.
  setHeaders({ 'cache-control': PRIVATE_SHORT_CACHE });
  const query = url.searchParams.get('q')?.trim() ?? '';
  const typeValue = url.searchParams.get('type');
  const type = isContentType(typeValue) ? typeValue : undefined;

  // Filter upgrade — closed-set validated filter params (see the parsers
  // above). Empty strings are the "no filter" state the client mirrors.
  const filters: SearchFilters = {
    genre: parseGenreParam(url.searchParams.get('genre')),
    ott: parseOttParam(url.searchParams.get('ott')),
    sort: parseSortParam(url.searchParams.get('sort'))
  };
  const hasFilters = Boolean(filters.genre || filters.ott || filters.sort);

  // Search has one purpose: find something. When there is no query we
  // return an empty result list — the page renders a focused empty-search
  // state (now with the popular-suggestions row). Discovery rails live on
  // /discover and are not duplicated here.
  if (!query) {
    return {
      query, type,
      items: [] as MediaItem[],
      errorMessage: '',
      filters: { genre: filters.genre ?? '', ott: filters.ott ?? '', sort: filters.sort ?? '' } satisfies SearchPageFilters,
      hasNextPage: false,
      totalResults: undefined
    };
  }

  try {
    // Phase 4: SSR/API parity — the SSR search page evaluates the SAME
    // server-side adult policy as /api/content/search and passes the
    // decision down, so authorized users see consistent results on both
    // paths. Classification + filtering still happen server-side in the
    // content layer; the client is never trusted.
    //
    // Phase 2-A: use hook-resolved locals.user (no second auth roundtrip).
    // Production-hardening round: the policy decision is passed as a
    // PROMISE so the Supabase policy read runs CONCURRENTLY with the
    // search service's own warm-up (provider-cache) + TMDB roundtrips
    // instead of strictly before them — the search service awaits it at
    // the boundary where it is first needed. The decision is unchanged
    // (same fail-closed server-side policy); only the sequencing moved.
    //
    // Filter upgrade: the validated genre/ott/sort params ride the SAME
    // service call the client's page-2+ requests hit, so a deep link's
    // first paint matches every subsequent appended page.
    const user = locals.user;
    const result = await search(
      query, type, 1, hasFilters ? filters : {},
      canAccessAdultContent(locals.supabase, user, cookies)
    );
    return {
      query: result.query, type,
      items: result.items.map(toMediaItem),
      errorMessage: '',
      filters: { genre: filters.genre ?? '', ott: filters.ott ?? '', sort: filters.sort ?? '' } satisfies SearchPageFilters,
      hasNextPage: result.hasNextPage,
      totalResults: result.totalResults
    };
  } catch (error) {
    const errorMessage = error instanceof ContentServiceError
      ? error.message
      : 'Search is temporarily unavailable. Please try again.';
    return {
      query, type,
      items: [] as MediaItem[],
      errorMessage,
      filters: { genre: filters.genre ?? '', ott: filters.ott ?? '', sort: filters.sort ?? '' } satisfies SearchPageFilters,
      hasNextPage: false,
      totalResults: undefined
    };
  }
};
