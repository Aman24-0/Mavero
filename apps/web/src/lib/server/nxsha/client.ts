/**
 * Nxsha API client — v8 (2026-12-22).
 *
 * The provider retired the old AES "Salted__" envelope and moved to a WASM
 * cipher whose key lives inside the binary. Every response now carries a
 * "v8." prefix — production proof of the old code failing:
 *   [nxsha] decrypt FAILED — hash length 8838 prefix v8.wYI8jTFgHKVrv
 * and the "Play OK" summary showing Nxsha:0 on every title (14 scrapers dark).
 *
 * ARCHITECTURE (Part A/B/C/D):
 *   * ONLY the stream Worker (cloudflare-stream-proxy, /nxsha/* routes) talks
 *     to nxsha.space. It holds the committed WASM cipher (k7v2m9qx.wasm,
 *     instantiated once per isolate), encrypts the request (f6), decrypts the
 *     response (d1), caches the DECRYPTED result in the Cache API
 *     (fresh 2h → never call upstream; stale-while-revalidate; negative 5min)
 *     and answers JSON { ok, cache: hit|miss|stale, key, data }.
 *   * The app calls the Worker with plaintext parameters (type/tmdbId/…),
 *     applies the per-user + global rate limit (./rate-limit.ts, Part D —
 *     only Worker `miss` responses count as upstream calls) and keeps its own
 *     L1/Redis cache on top so a warm Lambda skips the Worker round trip.
 *   * Legacy fallback (Part A c): if a Worker response ever carries the OLD
 *     `{ _hash }` envelope (e.g. NXSHA_WORKER_BASE pointed at the old
 *     passthrough proxy), the local AES decryptPayload still runs — the
 *     `vN.` strip stays the fallback for old payloads. The primary path is
 *     the Worker's WASM decrypt; the old AES request encryption is retired.
 *   * Failure posture (Part A d): Worker/cipher problems log loudly and yield
 *     an empty list — never an exception into the resolver, the other
 *     adapters keep playing.
 *
 * Contracts kept from 2026-12-03:
 *   * DARK without NXSHA_KEY (unchanged kill switch; the key value itself is
 *     only meaningful for the legacy AES fallback now — the v8 key lives in
 *     the WASM binary).
 *   * Two-level TTL cache (2h): L1 in-memory Map (per-Lambda) + L2 Upstash
 *     Redis (cross-Lambda). Empty results cached 60s; auth/decrypt failures
 *     not cached.
 *   * Never throws: every failure is a typed empty array.
 */

import { env } from '$env/dynamic/private';
import { decryptPayload } from './crypto';
import { redisConfigured, getJson, setJson } from '$lib/server/redis';
import { reserveNxshaCall, refundNxshaReservation, nxshaBudgetLabel } from './rate-limit';
import { workerBaseUrl } from '$lib/server/stream/worker-url';
import { mintWorkerToken } from '$lib/server/stream/token';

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

// ── Worker transport (v8) ──────────────────────────────────────────────────

type WorkerNxshaResponse<T> = {
  ok?: boolean;
  /** hit|miss|stale — the Worker's Cache API state, exposed in the resolve log. */
  cache?: 'hit' | 'miss' | 'stale';
  /** The owner-format cache key the Worker used. */
  key?: string;
  data?: T;
  error?: string;
  /** Legacy envelope (old passthrough proxy): raw encrypted blob. */
  _hash?: string;
};

function workerBase(): string {
  // NXSHA_WORKER_BASE lets ops point nxsha at a dedicated Worker deployment;
  // default is the shared stream proxy (PUBLIC_STREAM_PROXY_URL).
  return ((env.NXSHA_WORKER_BASE ?? '') || workerBaseUrl()).trim().replace(/\/+$/, '');
}

let workerMissingLogged = false;

async function callWorkerNxsha<T>(
  pathWithQuery: string,
  init: { method: 'GET' | 'POST'; body?: string },
  label: string,
): Promise<WorkerNxshaResponse<T> | null> {
  const base = workerBase();
  if (!base) {
    if (!workerMissingLogged) {
      workerMissingLogged = true;
      console.warn('[nxsha] no Worker base (PUBLIC_STREAM_PROXY_URL / NXSHA_WORKER_BASE unset) — nxsha stays dark');
    }
    return null;
  }
  const token = mintWorkerToken('nxsha');
  const url = `${base}${pathWithQuery}${token ? `${pathWithQuery.includes('?') ? '&' : '?'}t=${encodeURIComponent(token)}` : ''}`;
  const controller = new AbortController();
  const timeoutMs = Number(env.NXSHA_WORKER_TIMEOUT_MS ?? '') || TIMEOUT_MS;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: init.method,
      headers: {
        accept: 'application/json',
        ...(init.body ? { 'content-type': 'application/json' } : {}),
      },
      ...(init.body ? { body: init.body } : {}),
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!response.ok) {
      console.info('[nxsha] worker', label, 'HTTP', response.status);
      return null;
    }
    return (await response.json()) as WorkerNxshaResponse<T>;
  } catch (error) {
    console.info('[nxsha] worker', label, 'fetch failed:', error instanceof Error ? error.message : String(error));
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Legacy envelope fallback (Part A c): an OLD-format `{ _hash }` payload is
 * decrypted locally with the unchanged AES routine (its `vN.` strip included).
 * v8 payloads CANNOT be decrypted here — they must go through the Worker's
 * WASM path; a v8 blob that lands here is logged loudly and yields null. */
function legacyDecryptFallback<T>(response: WorkerNxshaResponse<T>, label: string): T | null {
  const hash = response._hash;
  if (!hash) return null;
  const key = (env.NXSHA_KEY ?? '').trim();
  if (!key) {
    console.warn(`[nxsha] ${label}: legacy _hash payload but no NXSHA_KEY — cannot decrypt`);
    return null;
  }
  return decryptPayload<T>(hash, key);
}

/** Normalize the decrypted /api/servers payload to a clean server list. */
function normalizeServers(raw: unknown): NxshaServer[] {
  const list = Array.isArray(raw) ? raw : ((raw as { servers?: NxshaServer[] } | null)?.servers ?? []);
  return list.filter((entry) => scraperId(entry) !== null);
}

/** Server list for a title (Worker-cached 2h; app-cached 2h). */
export async function fetchServers(input: {
  type: 'movie' | 'tv';
  tmdbId: string;
  season?: number;
  episode?: number;
  /** Part D a — rate-limit identity (`u:<id>` / `ip:<x>`, from the resolve route). */
  requester?: string;
}): Promise<NxshaServer[]> {
  const key = `nxsha:servers:${input.type}:${input.tmdbId}:${input.season ?? ''}:${input.episode ?? ''}`;
  const cached = await cacheGet<NxshaServer[]>(key);
  if (cached) return cached; // app cache hit → no Worker call, no upstream, no count

  // Option B a — the servers lookup is EXEMPT from the per-user budget (the
  // global 60/min guard still applies inside reserveNxshaCall); the class is
  // threaded so refunds touch the same windows the reservation incremented.
  const budget = await reserveNxshaCall(input.requester, 'servers');
  if (!budget.allowed) {
    console.info('[nxsha] rate limit', budget.reason, 'for', input.requester ?? 'unidentified', '— serving cached-or-empty');
    const fallback = await cacheGet<NxshaServer[]>(key);
    return fallback ?? []; // Part D d: cached value if present, else empty
  }

  const params = new URLSearchParams({ type: input.type, tmdbId: input.tmdbId });
  if (input.type === 'tv') {
    params.set('season', String(input.season ?? 1));
    params.set('episode', String(input.episode ?? 1));
  }
  const response = await callWorkerNxsha<unknown>(`/nxsha/servers?${params.toString()}`, { method: 'GET' }, 'servers');
  // Part D a — a Worker hit/stale (no upstream traffic) refunds the slot;
  // only `miss` means nxsha.space was really contacted and keeps it.
  if (response === null || response.cache !== 'miss') {
    void refundNxshaReservation(input.requester, budget.reserved, 'servers');
  }
  if (response === null) {
    console.info('[nxsha] servers: Worker unavailable for', input.type, input.tmdbId);
    return [];
  }
  // Part C + Option B e — the cache state AND the call class are visible in
  // the resolve log: `[nxsha] servers cache=miss key=servers:movie:693134 (exempt)`.
  console.info(`[nxsha] servers cache=${response.cache ?? 'unknown'} key=${response.key ?? '?'} ${nxshaBudgetLabel('servers', budget.userCount)}`);

  let raw = response.data;
  if (raw === undefined && response._hash) {
    raw = legacyDecryptFallback<unknown>(response, 'servers');
    if (raw === null) return []; // v8 blob through the legacy path — loud, empty
  }
  if (!response.ok || raw === undefined || raw === null) {
    console.info('[nxsha] servers: Worker error for', input.type, input.tmdbId, response.error ?? 'no data');
    return [];
  }

  const clean = normalizeServers(raw);
  if (clean.length > 0) {
    // Field names come from the provider, so log one sample rather than guessing.
    console.info('[nxsha] server sample:', JSON.stringify(clean[0]).slice(0, 220));
  }
  cacheSet(key, clean, clean.length === 0);
  return clean;
}

/** Stream sources for ONE scraper (Worker-cached 2h; app-cached 2h). */
export async function fetchSources(input: {
  type: 'movie' | 'tv';
  tmdbId: string;
  imdbId: string | null;
  provider: string;
  season?: number;
  episode?: number;
  cookie?: string;
  requester?: string;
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

  // Part D a/b (Option B b) — `sources` calls consume the per-user budget:
  // 10 per 10 min per user; the class is threaded for class-aware refunds.
  const budget = await reserveNxshaCall(input.requester, 'sources');
  if (!budget.allowed) {
    console.info('[nxsha] rate limit', budget.reason, 'for', input.requester ?? 'unidentified', '— serving cached-or-empty');
    const fallback = await cacheGet<NxshaSource[]>(key);
    return fallback ?? []; // Part D d: cached value if present, else empty
  }

  const response = await callWorkerNxsha<{ sources?: NxshaSource[] }>(
    '/nxsha/sources',
    {
      method: 'POST',
      // Part B — POST to the Worker with plaintext params; the Worker decides
      // the upstream transport (GET ?q= for regular scrapers — live-verified
      // 2026-12-22; POST {data, cookie} for the Febbox cookie flow) and
      // encrypts with the WASM cipher. The cookie stays OUTSIDE the encrypted
      // payload end to end.
      body: JSON.stringify({
        type: input.type,
        tmdbId: input.tmdbId,
        scraper: input.provider,
        imdbId: input.imdbId ?? '',
        ...(input.type === 'tv' ? { season: input.season ?? 1, episode: input.episode ?? 1 } : {}),
        cookie: input.cookie ?? '',
      }),
    },
    `sources:${input.provider}`,
  );
  if (response === null) {
    console.info('[nxsha] sources:', input.provider, 'Worker unavailable');
    void refundNxshaReservation(input.requester, budget.reserved, 'sources');
    return []; // Part 1d: never cache an auth/decrypt failure
  }
  if (response.cache !== 'miss') {
    void refundNxshaReservation(input.requester, budget.reserved, 'sources');
  }
  // Part C + Option B e — class + budget in the log:
  // `[nxsha] sources cache=miss key=sources:movie:693134:nitro (1/10 this window)`.
  console.info(
    `[nxsha] sources cache=${response.cache ?? 'unknown'} key=${response.key ?? '?'} ${nxshaBudgetLabel('sources', budget.userCount)}`,
  );

  let raw: unknown = response.data;
  if (raw === undefined && response._hash) {
    raw = legacyDecryptFallback<{ sources?: NxshaSource[] }>(response, `sources:${input.provider}`);
    if (raw === null) return [];
  }
  if (!response.ok || raw === undefined || raw === null) {
    console.info('[nxsha] sources:', input.provider, 'Worker error', response.error ?? 'no data');
    return [];
  }
  const list = (Array.isArray(raw) ? raw : ((raw as { sources?: NxshaSource[] } | null)?.sources ?? [])).filter(
    (entry) => typeof entry?.url === 'string' && entry.url.length > 0,
  );
  // Part 3a — mark dead for 5 min if a SUCCESSFUL call returned 0 sources.
  if (list.length === 0 && redisConfigured()) {
    setJson(deadKey, 1, 300).catch(() => {});
  }
  cacheSet(key, list, list.length === 0);
  return list;
}
