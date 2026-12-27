import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';

// Discover redesign P5 — /anime (LISTING page only) is a redirect-only
// route.
//
// Discover (P1-P4) owns all listing UI: the filter sheet + results grid
// carries the type tabs, mood chips, collections, the vibe box, the
// feedback loop and the personal rails. The standalone Anime Explorer
// page is gone; this route exists ONLY so bookmarks, shared links and
// the old sitemap URLs keep working (bookmarks/shared links must land
// on the Discover filter grid with the right type tab).
//
//   /anime → 308 → /discover?type=anime
//
// The /anime/[id] DETAIL route is untouched and keeps redirecting to
// /anime-series/[id] — SvelteKit allows the index page and the [id]
// child to coexist, exactly as before.
//
// `?type=anime` alone activates the Discover results grid
// (parseDiscoverFilterParams treats any filter param — `type` included —
// as the grid view, never the default rails view). The Explorer page's
// own `?genre=` / `?language=` / `?sort=` params have no Discover
// equivalent and are deliberately NOT forwarded (the redirect target is
// the plain type tab). The load always throws — no page ever renders
// here.
export const load: PageServerLoad = () => {
  throw redirect(308, `/discover?type=anime`);
};
