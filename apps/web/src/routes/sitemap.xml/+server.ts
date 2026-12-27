import { canonicalHref } from '$lib/shared/seo';
import { detailHref } from '$lib/shared/routes';
import type { RequestHandler } from './$types';
import { getTmdbPopular, getTmdbTopRated, getTmdbAnimeMerged } from '$lib/server/content/adapters/tmdb';
import type { NormalizedMediaItem } from '$lib/server/content/types';

// ============================================================
// SEO P1 — Sitemap expansion (2026-12).
//
// The sitemap now enumerates real detail URLs from the SAME cached TMDB
// loaders the app uses (popular + top_rated for movies/TV, anime merged).
// Google can index thousands of pages instead of a handful.
//
// Policy (see $lib/shared/seo.ts):
//   * One fixed production origin for every <loc> — the request can never
//     influence the emitted host.
//   * The verified static public page (the homepage) is always first.
//   * Dynamic detail URLs follow, built through the shared detailHref()
//     route helper so the sitemap matches the app's actual routes.
//   * /discover is EXCLUDED (its canonical points at /).
//   * The three former collection listing routes are NOT listed (Discover
//     redesign P5: they are redirects to /discover?type=… — redirect
//     targets never belong in a sitemap).
//   * /watch/*, /auth/*, /admin/*, /api/* are never listed.
//   * Deduplicated, capped at 5000 URLs.
//   * If TMDB fails → fall back to the static homepage URL (Google never
//     sees a broken sitemap).
//   * Aggressively cached: max-age=86400, stale-while-revalidate=604800.
// ============================================================

const escapeXml = (value: string) => value.replace(/[<>&'\"]/g, (character) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[character] ?? character);

// Pages to fetch from each TMDB source (bounded — a sitemap does not need
// every page, just a large stable set for discovery).
const PAGES_PER_SOURCE = 3;
const MAX_URLS = 5000;

/** The verified static public pages — always first, always the fallback. */
const STATIC_PATHS = ['/'];

async function enumerateDetailPaths(): Promise<Set<string>> {
  const paths = new Set<string>();
  const sources: Array<() => Promise<{ items: NormalizedMediaItem[] }>> = [
    // Movies: popular + top_rated
    ...Array.from({ length: PAGES_PER_SOURCE }, (_, i) => () => getTmdbPopular('movie', i + 1)),
    ...Array.from({ length: PAGES_PER_SOURCE }, (_, i) => () => getTmdbTopRated('movie', 'all', i + 1)),
    // TV: popular + top_rated
    ...Array.from({ length: PAGES_PER_SOURCE }, (_, i) => () => getTmdbPopular('series', i + 1)),
    ...Array.from({ length: PAGES_PER_SOURCE }, (_, i) => () => getTmdbTopRated('series', 'all', i + 1)),
    // Anime: popularity + top-rated
    ...Array.from({ length: PAGES_PER_SOURCE }, (_, i) => () => getTmdbAnimeMerged('popularity', i + 1)),
    ...Array.from({ length: PAGES_PER_SOURCE }, (_, i) => () => getTmdbAnimeMerged('top-rated', i + 1)),
  ];
  for (const source of sources) {
    if (paths.size >= MAX_URLS) break;
    try {
      const { items } = await source();
      for (const item of items) {
        if (paths.size >= MAX_URLS) break;
        // Build the canonical detail path using the shared route helper
        // (same function the app uses — the sitemap URLs match the routes).
        const path = detailHref(item.id, item.type, item.isAnime, item.animeFormat);
        if (path && path !== '/') {
          paths.add(path);
        }
      }
    } catch {
      // A single source failure is non-fatal — continue with the rest.
    }
  }
  return paths;
}

export const GET: RequestHandler = async () => {
  // Always start with the verified static pages.
  const paths = new Set(STATIC_PATHS);

  // Enumerate dynamic detail URLs from TMDB. If TMDB is down or every
  // source fails, the sitemap falls back to just the static page —
  // Google never sees a broken sitemap.
  try {
    const detailPaths = await enumerateDetailPaths();
    for (const p of detailPaths) {
      if (paths.size >= MAX_URLS) break;
      paths.add(p);
    }
  } catch {
    // Total failure — the static fallback stands.
  }

  const body = [...paths].map((path) => `  <url><loc>${escapeXml(canonicalHref(path))}</loc></url>`).join('\n');
  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>`,
    {
      headers: {
        'content-type': 'application/xml; charset=utf-8',
        'cache-control': 'public, max-age=86400, stale-while-revalidate=604800',
      },
    },
  );
};
