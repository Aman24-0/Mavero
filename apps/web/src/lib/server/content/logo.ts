// Part 4 — TMDB title logo fetcher (transparent PNG), Redis-cached.
//
// The player's paused metadata card renders the show's title treatment (the
// TMDB logo image) instead of plain text when one exists. This helper calls
// TMDB's images endpoint (`/movie/{id}/images` or `/tv/{id}/images` with
// `include_image_language=en`), picks the first logo, and returns the
// image.tmdb.org URL. The result is cached in Upstash Redis (24h TTL) so the
// TMDB images endpoint is hit once per title — the player fetches the cached
// URL through the same-origin `/api/content/logo` route.
//
// DARK/FAIL-OPEN: with no TMDB credentials or no Redis, the helper returns
// null (the player falls back to the styled text title). No TMDB call is made
// without credentials; no Redis write without configuration.
import { tmdbRequest } from './adapters/tmdb';
import { redisConfigured, getJson, setJson } from '$lib/server/redis';

const IMAGE_URL = 'https://image.tmdb.org/t/p';
const LOGO_CACHE_TTL_SECONDS = 60 * 60 * 24; // 24h — TMDB logos rarely change.

type TmdbImagesResponse = {
  logos?: Array<{ file_path?: string; iso_639_1?: string | null }>;
};

type CachedLogo = { url: string | null };

function cacheKey(tmdbId: string, type: 'movie' | 'tv'): string {
  return `mavero:tmdb-logo:${type}:${tmdbId}`;
}

/** Returns the TMDB title logo URL (transparent PNG) or null when no logo
 *  exists for the title / credentials are missing. */
export async function getTmdbTitleLogo(tmdbId: string, type: 'movie' | 'tv'): Promise<string | null> {
  if (!tmdbId || !/^\d+$/.test(tmdbId)) return null;
  const key = cacheKey(tmdbId, type);
  // Redis cache first (when configured).
  if (redisConfigured()) {
    const cached = await getJson<CachedLogo>(key);
    if (cached && typeof cached === 'object' && 'url' in cached) return cached.url;
  }
  // Fetch the TMDB images endpoint (English logos first).
  let logos: Array<{ file_path?: string }> = [];
  try {
    const response = await tmdbRequest<TmdbImagesResponse>(`/${type}/${tmdbId}/images`, { include_image_language: 'en' });
    logos = response?.logos ?? [];
  } catch {
    // TMDB credentials missing / network / 404 — fail open (text fallback).
    return null;
  }
  const first = logos.find((logo) => logo.file_path);
  const url = first?.file_path ? `${IMAGE_URL}/w500${first.file_path}` : null;
  if (redisConfigured()) {
    await setJson(key, { url }, LOGO_CACHE_TTL_SECONDS);
  }
  return url;
}
