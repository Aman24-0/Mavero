// Part 4 — the logo route. GET /api/content/logo?tmdb=X&type=movie|tv
// Returns { url: string | null } — the cached TMDB title logo URL (transparent
// PNG) or null when no logo exists. The player fetches this on mount and
// renders the logo as the paused-card title (text fallback when null).
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getTmdbTitleLogo } from '$lib/server/content/logo';

export const GET: RequestHandler = async ({ url }) => {
  const tmdb = url.searchParams.get('tmdb') ?? '';
  const type = url.searchParams.get('type') === 'tv' ? 'tv' : 'movie';
  if (!tmdb || !/^\d+$/.test(tmdb)) {
    return json({ url: null }, { status: 200 });
  }
  try {
    const logoUrl = await getTmdbTitleLogo(tmdb, type);
    return json({ url: logoUrl }, { status: 200 });
  } catch {
    // Fail open — the player falls back to the styled text title.
    return json({ url: null }, { status: 200 });
  }
};
