// ============================================================
// MAVERO — A3 (owner audit round 5): the Discover SECTION base.
//
// The filter endpoint's new `section` dimension applies a batch section's
// TMDB base constraint ON TOP of the user's filters — the SAME base
// /api/discover/rail serves for that section. This small module is the ONE
// shared source for it, consumed by BOTH:
//   - discover-filter.ts (the param parse — the closed section union);
//   - adapters/tmdb.ts (the leg params — the section's TMDB base).
//
//   'new-ott'  = the India flatrate universe (watch_region IN +
//                with_watch_monetization_types=flatrate + a today cap on the
//                release date), release-date-ordered when the user's sort is
//                the default popularity — exactly getTmdbNewOnOtt's query;
//   'theatre'  = the /movie/now_playing discover equivalent — theatrical
//                release types (2|3) inside the last 8 weeks, region IN.
//                MOVIES ONLY (a series cannot be "in theatre" — the caller
//                skips the tv legs; type=tv is honestly empty).
// ============================================================

export type DiscoverSectionBase = 'theatre' | 'new-ott';

export const DISCOVER_SECTION_BASES: readonly DiscoverSectionBase[] = ['theatre', 'new-ott'];

/** The closed union guard — anything else is a 400 upstream. */
export function isDiscoverSectionBase(value: string): value is DiscoverSectionBase {
  return (DISCOVER_SECTION_BASES as readonly string[]).includes(value);
}

/** The theatre window: 8 weeks back from today (the A3 contract). */
export function theatreWindowStart(today: string): string {
  const todayMs = Date.parse(`${today}T00:00:00Z`);
  return new Date(todayMs - 8 * 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/**
 * The section's TMDB discover params for ONE leg. `userYearFrom`/`userYearTo`
 * are the caller's already-built date bounds (yearFrom-01-01 / yearTo-12-31):
 * the theatre window INTERSECTS them (never silently widens the user's
 * range). `defaultSort` true = the user's sort is the default popularity —
 * new-ott re-orders by release date (the rail's ordering).
 */
export function tmdbSectionBaseParams(
  section: DiscoverSectionBase,
  opts: {
    mediaType: 'movie' | 'series';
    defaultSort: boolean;
    today: string;
    userYearFrom?: string;
    userYearTo?: string;
  }
): Record<string, string | undefined> {
  if (section === 'new-ott') {
    return {
      watch_region: 'IN',
      with_watch_monetization_types: 'flatrate',
      ...(opts.mediaType === 'movie' ? { 'release_date.lte': opts.today } : { 'first_air_date.lte': opts.today }),
      ...(opts.defaultSort
        ? { sort_by: opts.mediaType === 'movie' ? 'release_date.desc' : 'first_air_date.desc' }
        : {})
    };
  }
  // theatre — movies only (the caller skips the tv legs).
  if (opts.mediaType !== 'movie') return {};
  const theatreGte = theatreWindowStart(opts.today);
  return {
    with_release_type: '2|3',
    'primary_release_date.gte': opts.userYearFrom && opts.userYearFrom > theatreGte ? opts.userYearFrom : theatreGte,
    'primary_release_date.lte': opts.userYearTo && opts.userYearTo < opts.today ? opts.userYearTo : opts.today
  };
}
