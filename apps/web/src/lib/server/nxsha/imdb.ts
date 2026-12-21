/**
 * imdb_id fallback for the Nxsha /api/sources payload (Part B).
 *
 * Part B, 2026-12-22: "imdb_id is REQUIRED for /api/sources — fetch it from
 * TMDB (append_to_response=external_ids) and pass '' only if unavailable."
 *
 * The resolver normally already has the id (the content loader requests
 * external_ids in its append_to_response — lib/server/content/adapters/tmdb.ts
 * line 832 — and identifiers.ts maps it to identifiers.imdbId). This helper
 * covers the rare case where the content row carries no imdb id: one direct
 * TMDB lookup, 2s budget, cached 24h in L1 + Redis (an imdb id never changes),
 * never throws — the caller passes '' when this returns null.
 */

import { env } from '$env/dynamic/private';
import { redisConfigured, getJson, setJson } from '$lib/server/redis';

const IMDB_TTL_S = 24 * 60 * 60;
const TIMEOUT_MS = 2_000;

const memCache = new Map<string, { at: number; value: string | null }>();

function authHeadersAndUrl(type: 'movie' | 'tv', tmdbId: string): { url: string; headers: Record<string, string> } | null {
        const v4 = (env.TMDB_READ_ACCESS_TOKEN ?? '').trim();
        const v3 = (env.TMDB_API_KEY ?? '').trim();
        const base = `https://api.themoviedb.org/3/${type}/${encodeURIComponent(tmdbId)}?append_to_response=external_ids`;
        if (v4) return { url: base, headers: { authorization: `Bearer ${v4}`, accept: 'application/json' } };
        if (v3) return { url: `${base}&api_key=${encodeURIComponent(v3)}`, headers: { accept: 'application/json' } };
        return null;
}

/** imdb id (`tt…`) for a TMDB id, or null when unavailable/dark. */
export async function fetchImdbId(type: 'movie' | 'tv', tmdbId: string): Promise<string | null> {
        const endpoint = authHeadersAndUrl(type, tmdbId);
        if (!endpoint) return null; // TMDB creds absent — caller passes '' (Part B)

        const cacheKey = `nxsha:imdb:${type}:${tmdbId}`;
        const mem = memCache.get(cacheKey);
        if (mem && Date.now() - mem.at < IMDB_TTL_S * 1000) return mem.value;
        if (redisConfigured()) {
                const stored = await getJson<{ v: string | null }>(cacheKey);
                if (stored) {
                        memCache.set(cacheKey, { at: Date.now(), value: stored.v });
                        return stored.v;
                }
        }

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
        try {
                const response = await fetch(endpoint.url, { headers: endpoint.headers, cache: 'no-store', signal: controller.signal });
                if (!response.ok) return null;
                const body = (await response.json()) as { imdb_id?: string | null; external_ids?: { imdb_id?: string | null } };
                const imdb = (body.external_ids?.imdb_id ?? body.imdb_id ?? '').trim();
                const value = /^tt\d{1,12}$/.test(imdb) ? imdb : null;
                if (memCache.size > 1_000) memCache.clear();
                memCache.set(cacheKey, { at: Date.now(), value });
                if (redisConfigured()) await setJson(cacheKey, { v: value }, IMDB_TTL_S).catch(() => {});
                return value;
        } catch {
                return null;
        } finally {
                clearTimeout(timer);
        }
}
