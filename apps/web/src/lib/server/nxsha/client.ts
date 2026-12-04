/**
 * Nxsha API client (2026-12-03).
 *
 * Two endpoints, both GET with an encrypted `q` payload and a Referer that names
 * the title:
 *   /api/servers?q=…  → { _hash } → decrypt → server list
 *   /api/sources?q=…  → { _hash } → decrypt → { sources: [...] }
 *
 * Contracts:
 *   * DARK without NXSHA_KEY.
 *   * Two-level TTL cache (2h): L1 in-memory Map (per-Lambda) + L2 Upstash Redis
 *     (cross-Lambda). Empty results cached 60s; auth/decrypt failures not cached.
 *   * Retry with backoff on 429/5xx, capped at two retries.
 *   * Never throws: every failure is a typed null so a resolve cannot break.
 */

import { env } from '$env/dynamic/private';
import { decryptPayload, encryptPayload } from './crypto';
import { redisConfigured, getJson, setJson } from '$lib/server/redis';

const BASE = 'https://nxsha.space';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';
const CACHE_TTL_MS = 2 * 60 * 60 * 1000;
const TIMEOUT_MS = 6_000;

export type NxshaServer = {
  /** The API calls this field `scraper` (verified from a live sample). */
  scraper?: string;
  /** Older/alternate name — kept so either shape works. */
  provider?: string;
  name?: string;
  web_support?: boolean;
  quality?: string;
  status?: string;
};

/** The scraper id, whichever key the API used. */
export function scraperId(server: NxshaServer): string | null {
  const id = server.scraper ?? server.provider ?? null;
  return typeof id === 'string' && id.length > 0 ? id : null;
}

export type NxshaSource = {
  provider?: string;
  url: string;
  type?: string;
  quality?: string;
  label?: string;
  isEmbed?: boolean;
  headers?: Record<string, string>;
};

// Part 1 — L1 in-memory (per-Lambda) + L2 Upstash Redis (cross-Lambda).
// Redis is DARK by default: when unconfigured, only L1 is used.
const EMPTY_CACHE_TTL_S = 60;
const CACHE_TTL_S = 2 * 60 * 60;

const memCache = new Map<string, { at: number; value: unknown }>();

async function cacheGet<T>(redisKey: string): Promise<T | null> {
  // L1: in-memory (instant, same-Lambda)
  const hit = memCache.get(redisKey);
  if (hit) {
    if (Date.now() - hit.at > CACHE_TTL_MS) {
      memCache.delete(redisKey);
    } else {
      return hit.value as T;
    }
  }
  // L2: Redis (cross-Lambda, ~1ms) — fail-open: null = miss, caller proceeds
  if (redisConfigured()) {
    const redisValue = await getJson<T>(redisKey);
    if (redisValue) {
      // Backfill L1 so the next read is instant
      memCache.set(redisKey, { at: Date.now(), value: redisValue });
      return redisValue;
    }
  }
  return null;
}

function cacheSet(redisKey: string, value: unknown, isEmpty: boolean): void {
  // Part 1d: empty results get 60s TTL; non-empty get 2h.
  // Auth/decrypt failures are never cached (callers return early before reaching here).
  const ttl = isEmpty ? EMPTY_CACHE_TTL_S : CACHE_TTL_S;
  // L1: in-memory
  if (memCache.size > 500) memCache.clear();
  memCache.set(redisKey, { at: Date.now(), value });
  // L2: Redis (fire-and-forget — a Redis write failure must never block a resolve)
  if (redisConfigured()) {
    setJson(redisKey, value, ttl).catch(() => {});
  }
}

export function nxshaConfigured(): boolean {
  return (env.NXSHA_KEY ?? '').trim().length > 0 && (env.NXSHA_ENABLED ?? '1') !== '0';
}

function refererFor(type: 'movie' | 'tv', tmdbId: string, season?: number, episode?: number): string {
  return type === 'movie'
    ? `${BASE}/embed/movie/${tmdbId}`
    : `${BASE}/embed/tv/${tmdbId}/${season ?? 1}/${episode ?? 1}`;
}

/**
 * 2026-12-03 — EGRESS FALLBACK (proven: 'api servers HTTP 403').
 *
 * Nxsha refuses requests from Netlify's AWS IPs while the same call works from a
 * residential connection. Attempt 0 goes direct; attempts 1-2 go through our own
 * Cloudflare Worker (ingest.maveroweb.space/nxsha), which fetches from a
 * different network and forwards the Referer the API requires.
 */
function viaWorker(target: string, referer: string): string {
  const base = (env.NXSHA_PROXY_BASE ?? 'https://ingest.maveroweb.space/nxsha').trim();
  return `${base}${base.includes('?') ? '&' : '?'}u=${encodeURIComponent(target)}&r=${encodeURIComponent(referer)}`;
}

async function callApi<T>(
  path: 'servers' | 'sources',
  payload: Record<string, unknown>,
  referer: string,
  cookie?: string,
  postBody?: unknown,
): Promise<T | null> {
  const key = (env.NXSHA_KEY ?? '').trim();
  if (!key) return null;

  const url = `${BASE}/api/${path}?q=${encryptPayload(payload, key)}`;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    // 2026-12-04 — WORKER FIRST. Nxsha 403s Netlify's egress every single time,
    // so a direct first attempt is a wasted round trip on EVERY call (50 of them
    // in one log window) and it pushes the resolve toward its deadline.
    // NXSHA_DIRECT_FIRST=1 restores the old order for debugging.
    const directFirst = (env.NXSHA_DIRECT_FIRST ?? '0') === '1';
    const useWorker = directFirst ? attempt > 0 : attempt < 2;
    const target = useWorker ? viaWorker(url, referer) : url;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      // 2026-12-04 — Febbox (showbox-online) is the ONE endpoint that wants a
      // POST: the body carries {"data": <encrypted payload>, "cookie": <jwt>}.
      // Every other scraper keeps the GET + ?q= form.
      const response = await fetch(target, {
        method: postBody ? 'POST' : 'GET',
        headers: {
          'user-agent': UA,
          referer,
          accept: 'application/json, text/plain, */*',
          ...(cookie ? { cookie } : {}),
          ...(postBody ? { 'content-type': 'application/json' } : {}),
        },
        ...(postBody ? { body: JSON.stringify(postBody) } : {}),
        cache: 'no-store',
        signal: controller.signal,
      });
      if (response.status === 429 || response.status >= 500) {
        if (attempt < 2) {
          await new Promise((resolve) => setTimeout(resolve, 1_000 * (attempt + 1)));
          continue;
        }
        return null;
      }
      if (!response.ok) {
        // A 403 here is the IP block, NOT a dead end: the next attempt goes
        // through the worker, which egresses from Cloudflare instead.
        console.info('[nxsha] api', path, 'HTTP', response.status, 'via', useWorker ? 'worker' : 'direct');
        if (attempt < 2) {
          await new Promise((resolve) => setTimeout(resolve, 300));
          continue;
        }
        return null;
      }
      const text = await response.text();
      let body: { _hash?: string } = {};
      try {
        body = JSON.parse(text) as { _hash?: string };
      } catch {
        console.info('[nxsha] api', path, 'non-JSON body:', text.slice(0, 120));
        return null;
      }
      if (!body?._hash) {
        console.info('[nxsha] api', path, 'no _hash, body:', text.slice(0, 120));
        return null;
      }
      const decrypted = decryptPayload<T>(body._hash, key);
      if (decrypted === null) {
        console.info('[nxsha] decrypt FAILED — hash length', body._hash.length, 'prefix', body._hash.slice(0, 16));
      }
      return decrypted;
    } catch (error) {
      if (attempt === 2) {
        console.info('[nxsha] api', path, 'fetch threw:', error instanceof Error ? error.message : String(error));
      }
      if (attempt < 2) {
        await new Promise((resolve) => setTimeout(resolve, 1_000 * (attempt + 1)));
        continue;
      }
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

/** Server list for a title (cached 2h). */
export async function fetchServers(input: {
  type: 'movie' | 'tv';
  tmdbId: string;
  season?: number;
  episode?: number;
}): Promise<NxshaServer[]> {
  const key = `nxsha:servers:${input.type}:${input.tmdbId}:${input.season ?? ''}:${input.episode ?? ''}`;
  const cached = await cacheGet<NxshaServer[]>(key);
  if (cached) return cached;

  const payload: Record<string, unknown> = { tmdbId: Number(input.tmdbId), type: input.type };
  if (input.type === 'tv') {
    payload.season = Number(input.season ?? 1);
    payload.episode = Number(input.episode ?? 1);
  }
  const raw = await callApi<NxshaServer[] | { servers?: NxshaServer[] }>('servers', payload, refererFor(input.type, input.tmdbId, input.season, input.episode));
  if (raw === null) {
    console.info('[nxsha] servers: API call or decrypt FAILED for', input.type, input.tmdbId);
    return [];
  }
  const list = Array.isArray(raw) ? raw : (raw?.servers ?? []);
  if (list.length > 0) {
    // Field names come from the provider, so log one sample rather than guessing.
    console.info('[nxsha] server sample:', JSON.stringify(list[0]).slice(0, 220));
  }
  const clean = list.filter((entry) => scraperId(entry) !== null);
  cacheSet(key, clean, clean.length === 0);
  return clean;
}

/** Stream sources for ONE scraper (cached 2h). */
export async function fetchSources(input: {
  type: 'movie' | 'tv';
  tmdbId: string;
  imdbId: string | null;
  provider: string;
  season?: number;
  episode?: number;
  cookie?: string;
}): Promise<NxshaSource[]> {
  const key = `nxsha:sources:${input.type}:${input.tmdbId}:${input.season ?? ''}:${input.episode ?? ''}:${input.provider}`;
  const cached = await cacheGet<NxshaSource[]>(key);
  if (cached) return cached;

  // Part 3a — negative cache: skip scrapers that returned 0 sources recently (5 min TTL).
  const deadKey = `nxsha:dead:${input.provider}:${input.tmdbId}`;
  if (redisConfigured()) {
    const dead = await getJson<number>(deadKey);
    if (dead !== null) {
      console.info('[nxsha]', input.provider, 'skipped (negative cache)');
      return [];
    }
  }

  const payload: Record<string, unknown> = {
    lang: '',
    provider: input.provider,
    tmdbId: Number(input.tmdbId),
    imdb_id: input.imdbId ?? '',
    type: input.type,
  };
  if (input.type === 'tv') {
    payload.season = Number(input.season ?? 1);
    payload.episode = Number(input.episode ?? 1);
  }
  const referer = refererFor(input.type, input.tmdbId, input.season, input.episode);
  const cryptoKey = (env.NXSHA_KEY ?? '').trim();

  /**
   * 2026-12-04 — FEBBOX FLOW (audited by the operator).
   *
   * showbox-online is the ONE scraper that needs a POST: the body is
   *   { "data": "<AES payload>", "cookie": "<febbox jwt>" }
   * with Content-Type: application/json. The cookie travels OUTSIDE the encrypted
   * payload, in plain text, as a sibling of `data`. Every other scraper keeps the
   * GET + ?q= form. Putting the cookie in the payload or a Cookie header is what
   * produced "febbox_cookie_required" every time before.
   */
  const isFebbox = input.provider === 'showbox-online';
  const postBody = isFebbox && input.cookie && cryptoKey
    ? { data: encryptPayload(payload, cryptoKey), cookie: input.cookie }
    : undefined;
  if (isFebbox) {
    console.info('[nxsha] febbox', postBody ? 'POST with cookie' : 'no cookie — skipped');
  }

  const raw = await callApi<{ sources?: NxshaSource[] }>('sources', payload, referer, input.cookie, postBody);
  if (raw === null) return []; // Part 1d: never cache an auth/decrypt failure
  const list = (raw.sources ?? []).filter((entry) => typeof entry?.url === 'string' && entry.url.length > 0);
  // Part 3a — mark dead for 5 min if a SUCCESSFUL call returned 0 sources.
  if (list.length === 0 && redisConfigured()) {
    setJson(deadKey, 1, 300).catch(() => {});
  }
  cacheSet(key, list, list.length === 0);
  return list;
}
