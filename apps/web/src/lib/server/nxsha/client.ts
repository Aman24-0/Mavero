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
 *   * In-memory TTL cache (2h) per key — the URLs stay stable for hours and the
 *     API rate-limits. No Redis dependency on the hot path.
 *   * Retry with backoff on 429/5xx, capped at two retries.
 *   * Never throws: every failure is a typed null so a resolve cannot break.
 */

import { env } from '$env/dynamic/private';
import { decryptPayload, encryptPayload } from './crypto';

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

const cache = new Map<string, { at: number; value: unknown }>();

function cacheGet<T>(key: string): T | null {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL_MS) {
    cache.delete(key);
    return null;
  }
  return hit.value as T;
}

function cacheSet(key: string, value: unknown): void {
  if (cache.size > 500) cache.clear();
  cache.set(key, { at: Date.now(), value });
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

async function callApi<T>(path: 'servers' | 'sources', payload: Record<string, unknown>, referer: string, cookie?: string, extraHeaders?: Record<string, string>): Promise<T | null> {
  const key = (env.NXSHA_KEY ?? '').trim();
  if (!key) return null;

  const url = `${BASE}/api/${path}?q=${encryptPayload(payload, key)}`;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const target = attempt === 0 ? url : viaWorker(url, referer);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await fetch(target, {
        headers: { 'user-agent': UA, referer, accept: 'application/json, text/plain, */*', ...(cookie ? { cookie } : {}), ...(extraHeaders ?? {}) },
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
        console.info('[nxsha] api', path, 'HTTP', response.status, 'via', attempt === 0 ? 'direct' : 'worker');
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
  const key = `servers:${input.type}:${input.tmdbId}:${input.season ?? ''}:${input.episode ?? ''}`;
  const cached = cacheGet<NxshaServer[]>(key);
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
  if (clean.length > 0) cacheSet(key, clean);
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
  const key = `sources:${input.type}:${input.tmdbId}:${input.season ?? ''}:${input.episode ?? ''}:${input.provider}`;
  const cached = cacheGet<NxshaSource[]>(key);
  if (cached) return cached;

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

  // No cookie → single plain call.
  if (!input.cookie) {
    const raw = await callApi<{ sources?: NxshaSource[] }>('sources', payload, referer);
    const plain = (raw?.sources ?? []).filter((entry) => typeof entry?.url === 'string' && entry.url.length > 0);
    if (plain.length > 0) cacheSet(key, plain);
    return plain;
  }

  /**
   * 2026-12-03 — COOKIE PLACEMENT PROBE.
   *
   * Nxsha answers {"sources":null,"error":"febbox_cookie_required"} for the
   * Febbox scraper unless the cookie arrives exactly where it expects, and the
   * API does not document which. Rather than guess once, try the plausible
   * placements in order and keep the first that yields sources. The cookie value
   * is NEVER logged — only the winning variant name.
   */
  const variants: Array<{ name: string; payload: Record<string, unknown>; cookieHeader?: string; extraHeaders?: Record<string, string> }> = [
    { name: 'cookie-raw', payload, cookieHeader: input.cookie },
    { name: 'cookie-febbox', payload, cookieHeader: `febbox=${input.cookie}` },
    { name: 'cookie-token', payload, cookieHeader: `token=${input.cookie}` },
    { name: 'cookie-session', payload, cookieHeader: `session=${input.cookie}` },
    { name: 'header-x-febbox-cookie', payload, extraHeaders: { 'x-febbox-cookie': input.cookie } },
    { name: 'payload-cookie', payload: { ...payload, cookie: input.cookie } },
    { name: 'payload-febbox_cookie', payload: { ...payload, febbox_cookie: input.cookie } },
    { name: 'payload-febboxCookie', payload: { ...payload, febboxCookie: input.cookie } },
  ];

  for (const variant of variants) {
    const raw = await callApi<{ sources?: NxshaSource[] }>('sources', variant.payload, referer, variant.cookieHeader, variant.extraHeaders);
    const list = (raw?.sources ?? []).filter((entry) => typeof entry?.url === 'string' && entry.url.length > 0);
    if (list.length > 0) {
      console.info('[nxsha]', input.provider, 'cookie variant worked:', variant.name, 'sources:', list.length);
      cacheSet(key, list);
      return list;
    }
  }
  console.info('[nxsha]', input.provider, 'no cookie variant produced sources');
  return [];
}
