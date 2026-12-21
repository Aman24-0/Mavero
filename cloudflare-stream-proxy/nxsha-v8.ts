/**
 * Nxsha v8 — WASM cipher + Cache API + upstream client (Worker side).
 *
 * 2026-12-22 — the provider retired the old "Salted__" AES envelope and moved
 * to a WASM cipher (binary served at /k7v2m9qx.wasm; every response now carries
 * a "v8." prefix). Production proof of the breakage:
 *   [nxsha] decrypt FAILED — hash length 8838 prefix v8.wYI8jTFgHKVrv
 * and the "Play OK" summary showed Nxsha:0 on every title (all scrapers dark).
 *
 * The key lives INSIDE the binary — it is NOT reverse-engineered, NOT logged
 * and NOT duplicated here. The binary is committed next to this file and
 * instantiated ONCE per isolate (wireNxshaCipher, awaited at module scope in
 * worker.ts).
 *
 * Verified ABI (2026-12-22, Node probe against the live binary + live API):
 *   imports  env.z4(ptr, len)            — fill len random bytes (encrypt IV)
 *   exports  memory, k0(len) → ptr       — allocate
 *            u8() → len                  — length of the last result
 *            w3(ptr, len)                — free
 *            d1(ptr, len) → ptr          — decrypt a "v8.…" blob (0 on failure)
 *            f6(ptr, len) → ptr          — encrypt JSON bytes → "v8.…" blob
 * A live probe encrypted {tmdbId,type} with f6, sent it as ?q= to
 * /api/servers and decrypted the 8838-byte "v8." response with d1 back into
 * the server list — this module is a direct port of that probe.
 *
 * Caching (owner requirement, Part C):
 *   * the DECRYPTED result is cached — never the raw encrypted blob;
 *   * keys (exactly the owner's format):
 *       servers:<type>:<tmdbId>[:s<season>e<episode>]
 *       sources:<type>:<tmdbId>:<scraper>[:s<season>e<episode>]
 *   * fresh for 2h (hit → upstream NEVER called), stale-served + refreshed in
 *     the background between 2h and 24h (stale-while-revalidate), negative
 *     (empty) results cached 5 min so a dead title is not re-hit by every user;
 *   * the cache state (hit|miss|stale) is returned to the app so the resolve
 *     log shows it.
 *
 * Transport (Part B, evidence-based — see the probe logs from 2026-12-22):
 *   * /api/servers  — GET ?q=<f6-encrypted>            (live-verified, 200 + list)
 *   * /api/sources  — GET ?q=…                          (live-verified: nitro
 *     returned real sources; POST with an empty cookie returned sources:null
 *     for every regular scraper)
 *   * /api/sources  — POST {data, cookie}               (febbox / showbox-online
 *     only, when the user's FEBBOX cookie is available; GET without a cookie
 *     answers {"sources":null,"error":"febbox_cookie_required"})
 *
 * Failure posture (Part A d): if the WASM cannot be wired, every /nxsha route
 * answers 503 {ok:false} and the adapter returns an empty list — the other
 * adapters keep playing. Nothing here throws into the caller.
 */

// ── WASM cipher — instantiate ONCE per isolate ─────────────────────────────

type CipherExports = {
        memory: WebAssembly.Memory;
        /** Allocate `len` bytes; returns the pointer. */
        k0: (len: number) => number;
        /** Length of the last result, in bytes. */
        u8: () => number;
        /** Free `len` bytes at `ptr`. */
        w3: (ptr: number, len: number) => void;
        /** Decrypt the "v8.…" blob at (ptr, len); returns the result pointer (0 = failure). */
        d1: (ptr: number, len: number) => number;
        /** Encrypt the JSON bytes at (ptr, len); returns the result pointer (0 = failure). */
        f6: (ptr: number, len: number) => number;
};

const cipher: { exports: CipherExports | null; error: string } = { exports: null, error: 'not wired' };
let cipherLock: Promise<unknown> = Promise.resolve();

/** env.z4 — fill `len` random bytes (the encrypt path's IV randomness). */
function z4(ptr: number, len: number): void {
        const memory = cipher.exports?.memory;
        if (!memory || len <= 0) return; // init-time call: nothing to fill yet
        crypto.getRandomValues(new Uint8Array(memory.buffer, ptr, len));
}

/**
 * Instantiate the cipher exactly once. Awaited at module scope in worker.ts,
 * so every request sees a ready (or definitively failed) cipher. NEVER
 * rejects — a failure is stored in `cipher.error` and every nxsha route
 * degrades to 503 while the rest of the Worker keeps serving.
 *
 * `wasmBytes` comes from the static `import cipherWasm from './k7v2m9qx.wasm'`
 * in worker.ts (wrangler [[rules]] CompiledWasm → a pre-compiled
 * WebAssembly.Module). Kept out of this module so the verification harness
 * (plain Node) can wire raw bytes from disk instead — both shapes accepted.
 */
let wiring: Promise<void> | null = null;
export function wireNxshaCipher(wasmBytes: ArrayBuffer | Uint8Array | WebAssembly.Module): Promise<void> {
        if (wiring) return wiring;
        wiring = (async () => {
                try {
                        const bytes = wasmBytes;
                        // CompiledWasm (wrangler) hands over a Module → sync Instance;
                        // raw bytes (Node harness) → async instantiate({module, instance}).
                        const instance = bytes instanceof WebAssembly.Module
                                ? new WebAssembly.Instance(bytes, { env: { z4 } })
                                : (await WebAssembly.instantiate(bytes, { env: { z4 } })).instance;
                        const ex = instance.exports as unknown as CipherExports;
                        for (const name of ['memory', 'k0', 'u8', 'w3', 'd1', 'f6'] as const) {
                                if (!ex[name]) throw new Error(`missing export "${name}"`);
                        }
                        cipher.exports = ex;
                        cipher.error = '';
                        console.info('[nxsha-v8] cipher wired — WASM instantiated once per isolate');
                } catch (error) {
                        cipher.exports = null;
                        cipher.error = error instanceof Error ? error.message : String(error);
                        console.error('[nxsha-v8] WASM instantiate FAILED — nxsha returns empty, other adapters keep working:', cipher.error);
                }
        })();
        return wiring;
}

export function nxshaCipherStatus(): { ready: boolean; error: string } {
        return { ready: cipher.exports !== null, error: cipher.error };
}

/** Serialize every cipher call: one linear memory shared per isolate, so a
 * concurrent f6/d1 pair would race on u8(). Ops are sub-millisecond. */
function withCipher<T>(work: () => T): Promise<T | null> {
        if (!cipher.exports) return Promise.resolve(null);
        const run = cipherLock.then(work);
        cipherLock = run.catch(() => undefined);
        return run;
}

function writeToMemory(json: string): { ptr: number; len: number } | null {
        const ex = cipher.exports;
        if (!ex) return null;
        const bytes = new TextEncoder().encode(json);
        const ptr = ex.k0(bytes.length);
        // k0 may have grown the memory — build the view against the CURRENT buffer.
        new Uint8Array(ex.memory.buffer, ptr, bytes.length).set(bytes);
        return { ptr, len: bytes.length };
}

function readFromMemory(ptr: number, len: number): string {
        // fresh view: the call may have grown the memory
        return new TextDecoder().decode(new Uint8Array(cipher.exports!.memory.buffer, ptr, len));
}

/** JSON → "v8.…" encrypted request/response payload. Null when not ready. */
export function nxshaEncrypt(payload: unknown): Promise<string | null> {
        return withCipher(() => {
                const ex = cipher.exports!;
                const written = writeToMemory(JSON.stringify(payload));
                if (!written) return null;
                try {
                        const outPtr = ex.f6(written.ptr, written.len);
                        const outLen = ex.u8();
                        if (!outPtr || outLen <= 0) return null;
                        const value = readFromMemory(outPtr, outLen);
                        try { ex.w3(outPtr, outLen); } catch { /* freeing must never break the result */ }
                        return value;
                } finally {
                        try { ex.w3(written.ptr, written.len); } catch { /* input free is best-effort */ }
                }
        });
}

/** "v8.…" blob → parsed JSON. Null on any failure (bad prefix, decrypt, parse). */
export function nxshaDecrypt(hashWithPrefix: string): Promise<unknown | null> {
        return withCipher(() => {
                const ex = cipher.exports!;
                const written = writeToMemory(hashWithPrefix);
                if (!written) return null;
                try {
                        const outPtr = ex.d1(written.ptr, written.len);
                        const outLen = ex.u8();
                        if (!outPtr || outLen <= 0) return null; // legacy "Salted__" payloads land here too
                        const raw = readFromMemory(outPtr, outLen);
                        try { ex.w3(outPtr, outLen); } catch { /* freeing must never break the result */ }
                        try {
                                return JSON.parse(raw) as unknown;
                        } catch {
                                return null;
                        }
                } finally {
                        try { ex.w3(written.ptr, written.len); } catch { /* input free is best-effort */ }
                }
        });
}

// ── Upstream (nxsha.space) ─────────────────────────────────────────────────

const NXSHA_ORIGIN = 'https://nxsha.space';
/** Part A e — documented identity: Chrome/125 desktop + the embed Referer. */
const NXSHA_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';
const UPSTREAM_TIMEOUT_MS = 6_000;
/** Part D c — exponential backoff 1s, 2s, 4s; the owner's cap truncates the
 * schedule at 3 attempts, so the 4s step only applies if MAX_ATTEMPTS is 4. */
const BACKOFF_MS = [1_000, 2_000, 4_000];
const MAX_ATTEMPTS = 3;

export type NxshaMediaType = 'movie' | 'tv';

/** The embed Referer the API requires, built from the resolve parameters. */
function refererFor(type: NxshaMediaType, tmdbId: string, season?: number, episode?: number): string {
        return type === 'movie'
                ? `${NXSHA_ORIGIN}/embed/movie/${tmdbId}`
                : `${NXSHA_ORIGIN}/embed/tv/${tmdbId}/${season ?? 1}/${episode ?? 1}`;
}

type UpstreamOutcome = { data: unknown; error?: string };

/** One upstream call with the documented headers + backoff on 429/5xx. */
async function callUpstream(init: {
        url: string;
        method: 'GET' | 'POST';
        referer: string;
        body?: string;
}): Promise<{ status: number; text: string } | { error: string }> {
        let lastStatus = 0;
        for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
                const controller = new AbortController();
                const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
                try {
                        const response = await fetch(init.url, {
                                method: init.method,
                                headers: {
                                        'user-agent': NXSHA_UA,
                                        referer: init.referer,
                                        accept: 'application/json, text/plain, */*',
                                        ...(init.method === 'POST' ? { 'content-type': 'application/json' } : {}),
                                },
                                ...(init.body ? { body: init.body } : {}),
                                cache: 'no-store',
                                signal: controller.signal,
                        });
                        // Part D c — back off and retry on 429/5xx, then treat as empty.
                        if (response.status === 429 || response.status >= 500) {
                                lastStatus = response.status;
                                if (attempt < MAX_ATTEMPTS) {
                                        await new Promise((resolve) => setTimeout(resolve, BACKOFF_MS[attempt - 1] ?? 4_000));
                                        continue;
                                }
                                return { error: `upstream ${response.status} after ${MAX_ATTEMPTS} attempts` };
                        }
                        if (!response.ok) {
                                return { error: `upstream HTTP ${response.status}` };
                        }
                        return { status: response.status, text: await response.text() };
                } catch (error) {
                        if (attempt >= MAX_ATTEMPTS) {
                                return { error: `upstream fetch failed: ${error instanceof Error ? error.message : String(error)}` };
                        }
                        await new Promise((resolve) => setTimeout(resolve, BACKOFF_MS[attempt - 1] ?? 4_000));
                } finally {
                        clearTimeout(timer);
                }
        }
        return { error: `upstream exhausted (${lastStatus || 'no response'})` };
}

/** Fetch + decrypt one upstream endpoint. Returns {data} or {error}; decrypt
 * failures are LOUD (console.error once per call) but never thrown. */
async function fetchDecrypted(kind: 'servers' | 'sources', request: {
        url: string;
        method: 'GET' | 'POST';
        referer: string;
        body?: string;
}): Promise<UpstreamOutcome> {
        const response = await callUpstream(request);
        if ('error' in response) return { data: null, error: response.error };
        let body: { _hash?: string; error?: string } = {};
        try {
                body = JSON.parse(response.text) as { _hash?: string; error?: string };
        } catch {
                return { data: null, error: `${kind}: non-JSON body: ${response.text.slice(0, 120)}` };
        }
        if (body.error && !body._hash) {
                // e.g. {"sources":null,"error":"febbox_cookie_required"}
                return { data: body, error: `${kind}: upstream error "${body.error}"` };
        }
        if (!body._hash) {
                return { data: null, error: `${kind}: no _hash in body: ${response.text.slice(0, 120)}` };
        }
        const decrypted = await nxshaDecrypt(body._hash);
        if (decrypted === null) {
                console.error(`[nxsha-v8] decrypt FAILED for ${kind} — hash length ${body._hash.length} prefix ${body._hash.slice(0, 16)}`);
                return { data: null, error: `${kind}: decrypt failed` };
        }
        return { data: decrypted };
}

// ── Cache API (decrypted results only) ─────────────────────────────────────

/** Fresh window: the owner's mandatory 2h TTL — an upstream call NEVER happens
 * while an entry is fresh. */
const FRESH_MAX_AGE_S = 2 * 60 * 60;
/** How long a fresh entry is retained so stale-while-revalidate can serve it. */
const CACHE_RETENTION_S = 24 * 60 * 60;
/** Part C — negative (empty) results live 5 minutes only. */
const NEGATIVE_TTL_S = 5 * 60;

type NxshaCacheEntry = { storedAt: number; negative: boolean; data: unknown };

interface NxshaCache {
        match(key: Request | string): Promise<Response | undefined>;
        put(key: Request | string, response: Response): Promise<void>;
}

function cacheStore(): NxshaCache | null {
        const cachesRef = (globalThis as { caches?: { default?: NxshaCache } }).caches;
        return cachesRef?.default ?? null;
}

/** The cache key, in the owner's exact format, namespaced for the Cache API
 * (which requires an absolute URL). */
function cacheUrl(key: string): string {
        return `https://nxsha-cache.internal/${key}`;
}

export function serversCacheKey(type: NxshaMediaType, tmdbId: string, season?: number, episode?: number): string {
        const scope = type === 'tv' && season !== undefined && episode !== undefined ? `:s${season}e${episode}` : '';
        return `servers:${type}:${tmdbId}${scope}`;
}

export function sourcesCacheKey(type: NxshaMediaType, tmdbId: string, scraper: string, season?: number, episode?: number): string {
        const scope = type === 'tv' && season !== undefined && episode !== undefined ? `:s${season}e${episode}` : '';
        return `sources:${type}:${tmdbId}:${scraper}${scope}`;
}

async function readCache(key: string): Promise<{ state: 'hit' | 'stale' | 'miss'; entry: NxshaCacheEntry | null }> {
        const store = cacheStore();
        if (!store) return { state: 'miss', entry: null };
        try {
                const stored = await store.match(cacheUrl(key));
                if (!stored) return { state: 'miss', entry: null };
                const entry = (await stored.json()) as NxshaCacheEntry;
                const ageS = (Date.now() - (entry.storedAt ?? 0)) / 1000;
                if (entry.negative) {
                        // negatives are only a "hit" inside their 5-minute window
                        return ageS < NEGATIVE_TTL_S ? { state: 'hit', entry } : { state: 'miss', entry: null };
                }
                if (ageS < FRESH_MAX_AGE_S) return { state: 'hit', entry };
                return { state: 'stale', entry };
        } catch {
                return { state: 'miss', entry: null };
        }
}

async function writeCache(key: string, data: unknown, negative: boolean): Promise<void> {
        const store = cacheStore();
        if (!store) return;
        const maxAge = negative ? NEGATIVE_TTL_S : CACHE_RETENTION_S;
        try {
                await store.put(
                        cacheUrl(key),
                        new Response(JSON.stringify({ storedAt: Date.now(), negative, data } satisfies NxshaCacheEntry), {
                                headers: { 'cache-control': `public, max-age=${maxAge}` },
                        }),
                );
        } catch (error) {
                console.info('[nxsha-v8] cache put failed (non-fatal):', error instanceof Error ? error.message : String(error));
        }
}

function isEmptyResult(data: unknown): boolean {
        if (Array.isArray(data)) return data.length === 0;
        const servers = (data as { servers?: unknown[] } | null)?.servers;
        if (Array.isArray(servers)) return servers.length === 0;
        const sources = (data as { sources?: unknown[] } | null)?.sources;
        if (Array.isArray(sources)) return sources.length === 0;
        return sources === null || servers === null;
}

// ── Routes ─────────────────────────────────────────────────────────────────

export type NxshaWorkerContext = { waitUntil(promise: Promise<unknown>): void };

type WorkerEnvLike = Record<string, string | undefined>;

function json(payload: unknown, status = 200): Response {
        return new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
}

function parseType(raw: string | null): NxshaMediaType | null {
        return raw === 'movie' || raw === 'tv' ? raw : null;
}

function parseTmdbId(raw: string | null): string | null {
        return raw && /^\d{1,12}$/.test(raw) ? raw : null;
}

function parseEpisodeScope(season: string | null, episode: string | null): { season?: number; episode?: number } {
        const s = season !== null && /^\d{1,3}$/.test(season) ? Number(season) : undefined;
        const e = episode !== null && /^\d{1,4}$/.test(episode) ? Number(episode) : undefined;
        if (s !== undefined && e !== undefined) return { season: s, episode: e };
        return {};
}

function cleanScraper(raw: string | null): string | null {
        return raw && /^[a-z0-9][a-z0-9-]{0,63}$/i.test(raw) ? raw.toLowerCase() : null;
}

async function serveServers(url: URL, ctx: NxshaWorkerContext | undefined): Promise<Response> {
        const type = parseType(url.searchParams.get('type'));
        const tmdbId = parseTmdbId(url.searchParams.get('tmdbId'));
        if (!type || !tmdbId) return json({ ok: false, error: 'type and numeric tmdbId are required' }, 400);
        const { season, episode } = parseEpisodeScope(url.searchParams.get('season'), url.searchParams.get('episode'));

        const key = serversCacheKey(type, tmdbId, season, episode);
        const cached = await readCache(key);
        if (cached.state === 'hit' && cached.entry) {
                // owner requirement: NEVER call upstream on a cache hit
                console.info(`[nxsha-v8] servers cache=hit key=${key}`);
                return json({ ok: true, cache: 'hit', key, data: cached.entry.data });
        }
        if (cached.state === 'stale' && cached.entry) {
                console.info(`[nxsha-v8] servers cache=stale key=${key} — serving stale, refreshing in background`);
                ctx?.waitUntil(refreshServers({ type, tmdbId, season, episode }, key));
                return json({ ok: true, cache: 'stale', key, data: cached.entry.data });
        }

        const fresh = await fetchServersFresh({ type, tmdbId, season, episode });
        if (fresh.error) {
                console.info(`[nxsha-v8] servers cache=miss key=${key} — ${fresh.error}`);
                return json({ ok: false, cache: 'miss', key, error: fresh.error }, 502);
        }
        const negative = isEmptyResult(fresh.data);
        await writeCache(key, fresh.data, negative);
        console.info(`[nxsha-v8] servers cache=miss key=${key} negative=${negative}`);
        return json({ ok: true, cache: 'miss', key, data: fresh.data });
}

async function refreshServers(input: { type: NxshaMediaType; tmdbId: string; season?: number; episode?: number }, key: string): Promise<void> {
        const fresh = await fetchServersFresh(input);
        if (!fresh.error) await writeCache(key, fresh.data, isEmptyResult(fresh.data));
}

async function fetchServersFresh(input: { type: NxshaMediaType; tmdbId: string; season?: number; episode?: number }): Promise<UpstreamOutcome> {
        const payload: Record<string, unknown> = { tmdbId: Number(input.tmdbId), type: input.type };
        if (input.type === 'tv') {
                payload.season = input.season ?? 1;
                payload.episode = input.episode ?? 1;
        }
        const encrypted = await nxshaEncrypt(payload);
        if (!encrypted) return { data: null, error: 'cipher unavailable' };
        return fetchDecrypted('servers', {
                url: `${NXSHA_ORIGIN}/api/servers?q=${encodeURIComponent(encrypted)}`,
                method: 'GET',
                referer: refererFor(input.type, input.tmdbId, input.season, input.episode),
        });
}

async function serveSources(request: Request, ctx: NxshaWorkerContext | undefined): Promise<Response> {
        let body: {
                type?: unknown; tmdbId?: unknown; scraper?: unknown; imdbId?: unknown;
                season?: unknown; episode?: unknown; cookie?: unknown;
        } = {};
        try {
                body = (await request.json()) as typeof body;
        } catch {
                return json({ ok: false, error: 'a JSON body is required' }, 400);
        }
        const type = typeof body.type === 'string' ? parseType(body.type) : null;
        const tmdbId = typeof body.tmdbId === 'string' ? parseTmdbId(body.tmdbId) : typeof body.tmdbId === 'number' ? String(body.tmdbId) : null;
        const scraper = typeof body.scraper === 'string' ? cleanScraper(body.scraper) : null;
        if (!type || !tmdbId || !scraper) return json({ ok: false, error: 'type, tmdbId and scraper are required' }, 400);
        const imdbId = typeof body.imdbId === 'string' && /^tt\d{1,12}$/.test(body.imdbId) ? body.imdbId : '';
        const season = typeof body.season === 'number' && Number.isSafeInteger(body.season) ? body.season : undefined;
        const episode = typeof body.episode === 'number' && Number.isSafeInteger(body.episode) ? body.episode : undefined;
        // The Febbox JWT travels OUTSIDE the encrypted payload (Part B).
        const cookie = typeof body.cookie === 'string' ? body.cookie : '';

        const key = sourcesCacheKey(type, tmdbId, scraper, season, episode);
        const cached = await readCache(key);
        if (cached.state === 'hit' && cached.entry) {
                console.info(`[nxsha-v8] sources cache=hit key=${key}`);
                return json({ ok: true, cache: 'hit', key, data: cached.entry.data });
        }
        if (cached.state === 'stale' && cached.entry) {
                console.info(`[nxsha-v8] sources cache=stale key=${key} — serving stale, refreshing in background`);
                ctx?.waitUntil(refreshSources({ type, tmdbId, scraper, imdbId, season, episode, cookie }, key));
                return json({ ok: true, cache: 'stale', key, data: cached.entry.data });
        }

        const fresh = await fetchSourcesFresh({ type, tmdbId, scraper, imdbId, season, episode, cookie });
        if (fresh.error) {
                console.info(`[nxsha-v8] sources cache=miss key=${key} — ${fresh.error}`);
                return json({ ok: false, cache: 'miss', key, error: fresh.error }, 502);
        }
        const negative = isEmptyResult(fresh.data);
        await writeCache(key, fresh.data, negative);
        console.info(`[nxsha-v8] sources cache=miss key=${key} negative=${negative}`);
        return json({ ok: true, cache: 'miss', key, data: fresh.data });
}

async function refreshSources(input: { type: NxshaMediaType; tmdbId: string; scraper: string; imdbId: string; season?: number; episode?: number; cookie: string }, key: string): Promise<void> {
        const fresh = await fetchSourcesFresh(input);
        if (!fresh.error) await writeCache(key, fresh.data, isEmptyResult(fresh.data));
}

async function fetchSourcesFresh(input: {
        type: NxshaMediaType; tmdbId: string; scraper: string; imdbId: string;
        season?: number; episode?: number; cookie: string;
}): Promise<UpstreamOutcome> {
        const payload: Record<string, unknown> = {
                lang: '',
                provider: input.scraper,
                tmdbId: Number(input.tmdbId),
                imdb_id: input.imdbId,
                type: input.type,
        };
        if (input.type === 'tv') {
                payload.season = input.season ?? 1;
                payload.episode = input.episode ?? 1;
        }
        const encrypted = await nxshaEncrypt(payload);
        if (!encrypted) return { data: null, error: 'cipher unavailable' };
        const referer = refererFor(input.type, input.tmdbId, input.season, input.episode);
        // Evidence-based transport (2026-12-22 probe): GET ?q= returns real sources
        // for every regular scraper; POST {data, cookie} with an EMPTY cookie
        // answered {"sources":null} for all of them. The POST shape is kept for the
        // Febbox flow, which is the one endpoint that consumes the cookie.
        if (input.cookie) {
                return fetchDecrypted('sources', {
                        url: `${NXSHA_ORIGIN}/api/sources`,
                        method: 'POST',
                        referer,
                        body: JSON.stringify({ data: encrypted, cookie: input.cookie }),
                });
        }
        return fetchDecrypted('sources', {
                url: `${NXSHA_ORIGIN}/api/sources?q=${encodeURIComponent(encrypted)}`,
                method: 'GET',
                referer,
        });
}

/**
 * /nxsha/* router. Returns a Response for every /nxsha path (404 JSON for
 * unknown sub-routes), or null when `pathname` is not an nxsha route so the
 * caller can fall through to the media proxy.
 */
export async function handleNxsha(request: Request, env: WorkerEnvLike, ctx: NxshaWorkerContext | undefined, pathname: string): Promise<Response | null> {
        if (pathname !== '/nxsha' && !pathname.startsWith('/nxsha/')) return null;
        const route = pathname.slice('/nxsha'.length) || '/';
        try {
                if (route === '/status' && request.method === 'GET') {
                        return json({ ok: true, cipher: nxshaCipherStatus(), upstream: NXSHA_ORIGIN });
                }
                if (route === '/servers' && request.method === 'GET') {
                        if (!cipher.exports) return json({ ok: false, error: `cipher unavailable: ${cipher.error}` }, 503);
                        return await serveServers(new URL(request.url), ctx);
                }
                if (route === '/sources' && request.method === 'POST') {
                        if (!cipher.exports) return json({ ok: false, error: `cipher unavailable: ${cipher.error}` }, 503);
                        return await serveSources(request, ctx);
                }
                void env;
                return json({ ok: false, error: 'unknown nxsha route' }, 404);
        } catch (error) {
                // Never throw into the caller (Part A d): report and answer empty.
                const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
                console.error('[nxsha-v8] handler exception:', detail);
                return json({ ok: false, error: `nxsha handler exception: ${detail}` }, 502);
        }
}
