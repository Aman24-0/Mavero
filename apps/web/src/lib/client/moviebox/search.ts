/**
 * CLIENT-SIDE MovieBox search — the VidBox pre-step that runs in the USER'S
 * BROWSER (2026-12-27, "LAST TRY" architecture change).
 *
 * WHY CLIENT-SIDE: the mobile BFF (apig.inmoviebox.com) blocks DATACENTER
 * IPs — visitor-login + search answer 403 from Netlify/AWS/Cloudflare while
 * the SAME calls succeed from a residential IP (verified 2026-12-26, Termux
 * audit). The TV BFF (tv.aoneroom.com) DOES work server-side, and a
 * subjectId found by ANY search works on it (subjectIds are global
 * snowflakes). So: the BROWSER (residential IP) searches, the SERVER
 * resolves the stream through the TV BFF.
 *
 * CONTRACT (everything fail-soft — this module NEVER throws):
 *   * `startMovieboxSearch(input)`  — fire-and-forget; the watch route calls
 *     it as soon as the item is known, IN PARALLEL with the resolve.
 *   * `peekMovieboxSubjectId(...)`  — synchronous; the resolve body builder
 *     includes the subjectId only when the search ALREADY finished. A
 *     search that lands after the resolve is simply skipped for that play
 *     (the localStorage cache serves the next play).
 *   * `searchMovieboxSubject(input)` — one-shot awaitable; the admin test
 *     panel awaits it before POSTing the test request.
 *
 * SIGNING mirrors `lib/server/resolver/moviebox/signer.ts` exactly (same
 * canonical string, same base64-decoded HMAC key) — but in pure JS with NO
 * new dependency (WebCrypto has no MD5; ~80 lines below). Forbidden browser
 * headers (User-Agent / Referer / Origin) are included where the wire
 * contract names them purely as documentation — fetch() silently drops
 * them and the browser's own values take their place.
 *
 * SECURITY: never logs a token, a signature or a playback URL. One console
 * line per failed search, nothing on success.
 */

// ---------------------------------------------------------------------------
// MD5 (pure JS) — WebCrypto has no MD5 and the gateway demands it.
// ---------------------------------------------------------------------------

const MD5_SHIFTS = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];

/** K[i] = floor(|sin(i+1)| × 2^32) — the standard MD5 constants. */
const MD5_CONSTANTS = (() => {
  const table = new Int32Array(64);
  for (let i = 0; i < 64; i += 1) {
    table[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) | 0;
  }
  return table;
})();

function rotl(value: number, shift: number): number {
  return ((value << shift) | (value >>> (32 - shift))) | 0;
}

/** Raw MD5 digest of a byte array (16 bytes out). */
function md5Bytes(input: Uint8Array): Uint8Array {
  const originalLength = input.length;
  // Padded message: input + 0x80 + zeros + 64-bit little-endian bit length.
  const paddedLength = ((originalLength + 8) >> 6) * 64 + 64;
  const message = new Uint8Array(paddedLength);
  message.set(input);
  message[originalLength] = 0x80;
  const bitLength = originalLength * 8;
  // NOTE: JS shifts wrap mod 32 (`x >>> 32 === x >>> 0`), so the byte
  // extraction MUST divide — a shift-based loop wrote the length byte twice
  // (bytes 56 AND 60) and corrupted every non-empty digest.
  for (let i = 0; i < 8; i += 1) {
    message[paddedLength - 8 + i] = Math.floor(bitLength / 2 ** (8 * i)) & 0xff;
  }

  let a0 = 0x67452301 | 0;
  let b0 = 0xefcdab89 | 0;
  let c0 = 0x98badcfe | 0;
  let d0 = 0x10325476 | 0;

  const words = new Int32Array(16);
  for (let chunk = 0; chunk < paddedLength; chunk += 64) {
    for (let i = 0; i < 16; i += 1) {
      const base = chunk + i * 4;
      words[i] = (message[base] | (message[base + 1] << 8) | (message[base + 2] << 16) | (message[base + 3] << 24)) | 0;
    }
    let a = a0;
    let b = b0;
    let c = c0;
    let d = d0;
    for (let i = 0; i < 64; i += 1) {
      let f: number;
      let g: number;
      if (i < 16) {
        f = (b & c) | (~b & d);
        g = i;
      } else if (i < 32) {
        f = (d & b) | (~d & c);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        f = b ^ c ^ d;
        g = (3 * i + 5) % 16;
      } else {
        f = c ^ (b | ~d);
        g = (7 * i) % 16;
      }
      const temp = d;
      d = c;
      c = b;
      const sum = (a + f + MD5_CONSTANTS[i] + words[g]) | 0;
      b = (b + rotl(sum, MD5_SHIFTS[i])) | 0;
      a = temp;
    }
    a0 = (a0 + a) | 0;
    b0 = (b0 + b) | 0;
    c0 = (c0 + c) | 0;
    d0 = (d0 + d) | 0;
  }

  const digest = new Uint8Array(16);
  const registers = [a0, b0, c0, d0];
  for (let r = 0; r < 4; r += 1) {
    for (let i = 0; i < 4; i += 1) {
      digest[r * 4 + i] = (registers[r] >>> (8 * i)) & 0xff;
    }
  }
  return digest;
}

function md5Hex(text: string): string {
  const digest = md5Bytes(new TextEncoder().encode(text));
  let hex = '';
  for (const byte of digest) hex += byte.toString(16).padStart(2, '0');
  return hex;
}

// ---------------------------------------------------------------------------
// HMAC-MD5 (RFC 2104, block size 64) over the raw key bytes.
// ---------------------------------------------------------------------------

function hmacMd5(key: Uint8Array, message: Uint8Array): Uint8Array {
  const BLOCK = 64;
  const normalizedKey = key.length > BLOCK ? md5Bytes(key) : key;
  const inner = new Uint8Array(BLOCK + message.length);
  const outer = new Uint8Array(BLOCK + 16);
  for (let i = 0; i < BLOCK; i += 1) {
    const k = i < normalizedKey.length ? normalizedKey[i] : 0;
    inner[i] = k ^ 0x36;
    outer[i] = k ^ 0x5c;
  }
  inner.set(message, BLOCK);
  outer.set(md5Bytes(inner), BLOCK);
  return md5Bytes(outer);
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

// ---------------------------------------------------------------------------
// Signing — the exact server signer semantics (signer.ts), browser edition.
// ---------------------------------------------------------------------------

/** The gateway secret (base64). DECODE to raw bytes before signing. */
const GATEWAY_KEY_B64 = '76iRl07s0xSN9jqmEWAt79EBJZulIQIsV64FZr2O';
let gatewayKeyBytes: Uint8Array | null = null;

function getGatewayKey(): Uint8Array {
  if (!gatewayKeyBytes) gatewayKeyBytes = base64ToBytes(GATEWAY_KEY_B64);
  return gatewayKeyBytes;
}

/** The `x-client-token` proof-of-client: `<ts>,<md5 of the reversed ts>`. */
function clientToken(ts: string): string {
  return `${ts},${md5Hex(ts.split('').reverse().join(''))}`;
}

/**
 * `x-tr-signature` — `<ts>|2|<base64 HMAC-MD5>` over the SEVEN
 * newline-separated canonical fields (identical to the server signer):
 * METHOD \n "application/json" \n "application/json" \n contentLength \n
 * ts \n bodyMd5 \n "/path?sortedQuery".
 */
function xTrSignature(input: { ts: string; method: 'GET' | 'POST'; path: string; sortedQuery?: string; body?: string }): string {
  const isGet = input.method === 'GET';
  const body = isGet ? '' : (input.body ?? '');
  const canonical = [
    input.method,
    'application/json',
    'application/json',
    isGet ? '' : String(new TextEncoder().encode(body).length),
    input.ts,
    isGet ? '' : md5Hex(body),
    `${input.path}${input.sortedQuery ? `?${input.sortedQuery}` : ''}`,
  ].join('\n');
  const signature = bytesToBase64(hmacMd5(getGatewayKey(), new TextEncoder().encode(canonical)));
  return `${input.ts}|2|${signature}`;
}

// ---------------------------------------------------------------------------
// Storage helpers (browser-only; every access is try/caught).
// ---------------------------------------------------------------------------

const TOKEN_STORAGE_KEY = 'mavero:vidbox:token';
const DEVICE_STORAGE_KEY = 'mavero:vidbox:device-id';
const SUBJECT_STORAGE_PREFIX = 'mavero:vidbox:subject:';
/** The visitor-login JWT is honored ~90 days; refresh comfortably early. */
const TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** The tmdbId → subjectId cache TTL (mirrors the old server-side mapping). */
const SUBJECT_TTL_MS = 24 * 60 * 60 * 1000;

function storageGet(store: 'local' | 'session', key: string): string | null {
  try {
    const backend = store === 'local' ? window.localStorage : window.sessionStorage;
    return backend.getItem(key);
  } catch {
    return null;
  }
}

function storageSet(store: 'local' | 'session', key: string, value: string): void {
  try {
    const backend = store === 'local' ? window.localStorage : window.sessionStorage;
    backend.setItem(key, value);
  } catch {
    /* private mode / quota — the search still works without caching */
  }
}

function storageRemove(store: 'local' | 'session', key: string): void {
  try {
    const backend = store === 'local' ? window.localStorage : window.sessionStorage;
    backend.removeItem(key);
  } catch {
    /* nothing to undo */
  }
}

/** A stable per-install device id (the X-Client-Info profile wants one). */
function deviceId(): string {
  const existing = storageGet('local', DEVICE_STORAGE_KEY);
  if (existing) return existing;
  const fresh = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `px-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  storageSet('local', DEVICE_STORAGE_KEY, fresh);
  return fresh;
}

// ---------------------------------------------------------------------------
// Client profiles — MOBILE BFF (apig.inmoviebox.com) and H5 web BFF.
// ---------------------------------------------------------------------------

/** The MOBILE profile — verified working from a residential IP. */
function mobileClientInfo(): string {
  return JSON.stringify({
    package_name: 'com.community.oneroom',
    version_name: '4.0.03.0930.03',
    version_code: '50020132',
    install_ch: 'google-play',
    store: 'official',
    device_id: deviceId(),
    model: 'Pixel',
    brand: 'Google',
    region: 'IN',
    timezone: 'Asia/Kolkata',
  });
}

const H5_CLIENT_INFO = JSON.stringify({ timezone: 'Asia/Kolkata' });

const MOBILE_BFF_BASE = 'https://apig.inmoviebox.com';
const MOBILE_LOGIN_PATH = '/wefeed-mobile-bff/user-api/visitor-login';
const MOBILE_SEARCH_PATH = '/wefeed-mobile-bff/subject-api/search';
const H5_BFF_BASE = 'https://h5-api.aoneroom.com';
const H5_SEARCH_PATH = '/wefeed-h5api-bff/subject/search';

const FETCH_TIMEOUT_MS = 6_000;
/** Overall search budget (login + search + one auth retry + H5 fallback). */
const SEARCH_DEADLINE_MS = 10_000;

/**
 * 2026-12-27 — the LAST search failure, human-readable (e.g. "mobile search
 * HTTP 403", "mobile search: Failed to fetch", "mobile search: 5 result(s),
 * no title match"). The admin test panel shows it so a failed client search
 * is diagnosable WITHOUT opening the browser console.
 */
let lastSearchFailure: string | null = null;

export function movieboxSearchFailureReason(): string | null {
  return lastSearchFailure;
}

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message || error.name;
  return String(error);
}

type MovieBoxPayload = Record<string, unknown>;

// ---------------------------------------------------------------------------
// MOBILE BFF — signed fetch, visitor-login (sessionStorage token cache).
// ---------------------------------------------------------------------------

type MobileHeaders = Record<string, string>;

/**
 * The signed mobile-BFF header set. `token` adds the Bearer authorization.
 * User-Agent / Referer / Origin are FORBIDDEN headers in browsers (fetch
 * drops them silently) — the browser's own identity rides along instead;
 * they are listed here to document the wire shape the gateway expects.
 */
function buildMobileHeaders(input: { path: string; sortedQuery: string; body: string; token?: string }): MobileHeaders {
  const ts = Date.now().toString();
  const headers: MobileHeaders = {
    accept: 'application/json',
    'content-type': 'application/json',
    'x-client-info': mobileClientInfo(),
    // Forbidden in browsers — dropped by fetch(), documented only:
    'user-agent': 'MovieBoxPro/16.2.1',
    'x-play-mode': '1',
    'x-client-status': '0',
    'x-requested-with': 'XMLHttpRequest',
    'x-client-token': clientToken(ts),
    'x-tr-signature': xTrSignature({ ts, method: 'POST', path: input.path, sortedQuery: input.sortedQuery, body: input.body }),
  };
  if (input.token) headers.authorization = `Bearer ${input.token}`;
  return headers;
}

/** The mobile visitor token: `data.token`, cached in sessionStorage. */
async function mobileLogin(): Promise<string> {
  const cached = storageGet('session', TOKEN_STORAGE_KEY);
  if (cached) {
    try {
      const entry = JSON.parse(cached) as { token: string; expiresAt: number };
      if (entry.token && entry.expiresAt > Date.now()) return entry.token;
    } catch {
      /* fall through to a fresh login */
    }
  }
  const body = '{}';
  const response = await fetch(`${MOBILE_BFF_BASE}${MOBILE_LOGIN_PATH}`, {
    method: 'POST',
    headers: buildMobileHeaders({ path: MOBILE_LOGIN_PATH, sortedQuery: '', body }),
    body,
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`mobile visitor-login HTTP ${response.status}`);
  const payload = (await response.json()) as MovieBoxPayload;
  const data = payload.data && typeof payload.data === 'object' ? (payload.data as MovieBoxPayload) : payload;
  const token = typeof data.token === 'string' && data.token ? data.token : null;
  if (!token) throw new Error('mobile visitor-login returned no token');
  storageSet('session', TOKEN_STORAGE_KEY, JSON.stringify({ token, expiresAt: Date.now() + TOKEN_TTL_MS }));
  return token;
}

/** One signed, authenticated mobile-BFF search POST. */
async function mobileSearchOnce(input: { token: string; body: string }): Promise<{ status: number; payload: MovieBoxPayload }> {
  const response = await fetch(`${MOBILE_BFF_BASE}${MOBILE_SEARCH_PATH}`, {
    method: 'POST',
    headers: buildMobileHeaders({ path: MOBILE_SEARCH_PATH, sortedQuery: '', body: input.body, token: input.token }),
    body: input.body,
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  const payload = (await response.json().catch(() => ({}))) as MovieBoxPayload;
  return { status: response.status, payload };
}

// ---------------------------------------------------------------------------
// H5 web BFF — the fallback when the mobile BFF is unreachable/CORS-blocked.
// The H5 client signs with a SECONDS timestamp (same md5 token form).
// ---------------------------------------------------------------------------

async function h5Search(body: string): Promise<MovieBoxPayload> {
  const sec = Math.floor(Date.now() / 1000).toString();
  const response = await fetch(`${H5_BFF_BASE}${H5_SEARCH_PATH}`, {
    method: 'POST',
    headers: {
      accept: 'application/json, text/plain, */*',
      'content-type': 'application/json',
      // Forbidden in browsers — dropped by fetch(), documented only:
      'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      referer: 'https://movieboxonline.org/',
      origin: 'https://movieboxonline.org',
      'x-request-lang': 'en',
      'x-client-info': H5_CLIENT_INFO,
      'x-client-token': clientToken(sec),
      'x-source': 'moviebox',
      'x-vip-restrict': '0',
      'x-no-high-risk-restrict': '0',
    },
    body,
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`h5 search HTTP ${response.status}`);
  return (await response.json()) as MovieBoxPayload;
}

// ---------------------------------------------------------------------------
// Matching — the same normalization the old server-side search used.
// ---------------------------------------------------------------------------

function normalizeTitle(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function pickString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}

function pickNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return null;
}

/** Extracts a subject id from one entry shape (6-25 digit string). */
function subjectIdOf(record: MovieBoxPayload): string | null {
  const raw = pickString(record.id) ?? pickString(record.subjectId) ?? pickString(record.subject_id);
  return raw && /^\d{6,25}$/.test(raw) ? raw : null;
}

function titleOf(record: MovieBoxPayload): string | null {
  return pickString(record.title) ?? pickString(record.name) ?? pickString(record.subject_title);
}

function yearOf(record: MovieBoxPayload): number | null {
  const direct = pickNumber(record.year) ?? pickNumber(record.release_year);
  if (direct) return direct;
  const date = pickString(record.releaseDate) ?? pickString(record.release_date) ?? pickString(record.premiere_date);
  if (date) {
    const year = Number(date.slice(0, 4));
    if (Number.isFinite(year) && year > 1900) return year;
  }
  return null;
}

/** Flattens the payload: `{ data: … }` unwrap + the common list shapes. */
function entriesOf(payload: MovieBoxPayload): MovieBoxPayload[] {
  const data = payload.data && typeof payload.data === 'object' && !Array.isArray(payload.data) ? (payload.data as MovieBoxPayload) : payload;
  for (const key of ['items', 'list', 'subjects', 'results']) {
    if (Array.isArray(data[key])) return data[key] as MovieBoxPayload[];
  }
  return Array.isArray(data) ? (data as unknown as MovieBoxPayload[]) : [];
}

/** Title (± year) match → subjectId, mirroring the retired server search. */
function matchSubject(entries: MovieBoxPayload[], title: string, year?: number): string | null {
  const wanted = normalizeTitle(title);
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;
    // The mobile search returns items shaped { subject: { subjectId, title,
    // releaseDate, ... } }; older shapes are flat — accept both.
    const nested = entry.subject;
    const record = nested && typeof nested === 'object' ? (nested as MovieBoxPayload) : entry;
    const id = subjectIdOf(record);
    const entryTitle = titleOf(record);
    if (!id || !entryTitle) continue;
    if (normalizeTitle(entryTitle) !== wanted) continue;
    const entryYear = yearOf(record);
    if (year && entryYear && Math.abs(entryYear - year) > 1) continue;
    return id;
  }
  return null;
}

// ---------------------------------------------------------------------------
// The search pipeline: mobile BFF (auth-retried) → H5 fallback.
// ---------------------------------------------------------------------------

async function runSearch(input: { title: string; year?: number }): Promise<string | null> {
  const mobileBody = JSON.stringify({ keyword: input.title, type: 0, page: 1, pageSize: 5 });
  const h5Body = JSON.stringify({ keyword: input.title, page: 1, perPage: 20, subjectType: 0 });
  lastSearchFailure = null;
  const note = (reason: string): void => {
    lastSearchFailure = lastSearchFailure ? `${lastSearchFailure} · ${reason}` : reason;
  };

  // Primary — the MOBILE BFF from the user's residential IP.
  try {
    let token = await mobileLogin();
    let attempt = await mobileSearchOnce({ token, body: mobileBody });
    if (attempt.status === 401 || attempt.status === 441) {
      // Token expired/invalid — ONE silent re-login + retry.
      storageRemove('session', TOKEN_STORAGE_KEY);
      token = await mobileLogin();
      attempt = await mobileSearchOnce({ token, body: mobileBody });
    }
    if (attempt.status >= 200 && attempt.status < 300) {
      const entries = entriesOf(attempt.payload);
      const match = matchSubject(entries, input.title, input.year);
      if (match) return match;
      note(`mobile search: ${entries.length} result(s), no title match`);
    } else {
      note(`mobile search HTTP ${attempt.status}`);
    }
  } catch (error) {
    note(`mobile search: ${errorText(error)}`);
  }

  // Fallback — the H5 web BFF (no Authorization; its own seconds-ts token).
  try {
    const payload = await h5Search(h5Body);
    const entries = entriesOf(payload);
    const match = matchSubject(entries, input.title, input.year);
    if (match) return match;
    note(`h5 search: ${entries.length} result(s), no title match`);
  } catch (error) {
    note(`h5 search: ${errorText(error)}`);
  }
  return null;
}

/**
 * One-shot search. Order: the localStorage cache → the MOBILE BFF (the
 * verified working path from a residential IP; on 401/441 the token is
 * dropped, re-login runs once, the search retries once) → the H5 web BFF.
 * Throws nothing: any failure returns null.
 */
export async function searchMovieboxSubject(input: { mediaType: 'movie' | 'series'; tmdbId: string | number; title: string; year?: number }): Promise<string | null> {
  const cacheKey = `${SUBJECT_STORAGE_PREFIX}${input.mediaType}:${input.tmdbId}`;
  const cached = storageGet('local', cacheKey);
  if (cached) {
    try {
      const entry = JSON.parse(cached) as { subjectId: string; expiresAt: number };
      if (entry.subjectId && entry.expiresAt > Date.now()) return entry.subjectId;
    } catch {
      /* fall through to a fresh search */
    }
  }

  const title = input.title.trim();
  if (!title) return null;

  try {
    const result = (await Promise.race([
      runSearch({ title, year: input.year }),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), SEARCH_DEADLINE_MS)),
    ])) as string | null;
    if (result) {
      storageSet('local', cacheKey, JSON.stringify({ subjectId: result, expiresAt: Date.now() + SUBJECT_TTL_MS }));
    }
    return result;
  } catch {
    return null; // runSearch never throws — belt and braces
  }
}

// ---------------------------------------------------------------------------
// Parallel orchestration — start early (page mount), peek at resolve time.
// ---------------------------------------------------------------------------

/** Per-identity in-flight searches (dedupe) + resolved results (peek). */
const searchKey = (mediaType: string, tmdbId: string | number): string => `${mediaType}:${tmdbId}`;
const inflightSearches = new Map<string, Promise<string | null>>();
const resolvedSearches = new Map<string, string | null>();

/**
 * Fire-and-forget. Idempotent per (mediaType, tmdbId): an in-flight or
 * already-resolved search is not restarted (a FAILED result is retried on
 * the next call). Never throws, never blocks.
 */
export function startMovieboxSearch(input: { mediaType: 'movie' | 'series'; tmdbId: string | number; title: string; year?: number }): void {
  if (typeof window === 'undefined') return; // SSR-safe no-op
  const key = searchKey(input.mediaType, input.tmdbId);
  if (inflightSearches.has(key)) return;
  const existing = resolvedSearches.get(key);
  if (existing) return;
  const promise = searchMovieboxSubject(input)
    .then((subjectId) => {
      resolvedSearches.set(key, subjectId);
      if (!subjectId) console.warn('[vidbox] client search found no MovieBox subject for this title — VidBox skipped until the next play');
      return subjectId;
    })
    .catch(() => {
      resolvedSearches.set(key, null);
      return null;
    })
    .finally(() => {
      inflightSearches.delete(key);
    });
  inflightSearches.set(key, promise);
}

/**
 * Synchronous peek for the resolve body builder: the localStorage cache
 * first, then a search that already RESOLVED in this session. Returns null
 * while the search is still in flight or after a failed search — the caller
 * then omits VidBox's identifier for this play (it is served from the cache
 * on the next play).
 */
export function peekMovieboxSubjectId(mediaType: 'movie' | 'series', tmdbId: string | number): string | null {
  if (typeof window === 'undefined') return null;
  const key = searchKey(mediaType, tmdbId);
  const resolved = resolvedSearches.get(key);
  if (resolved) return resolved;
  try {
    const cached = window.localStorage.getItem(`${SUBJECT_STORAGE_PREFIX}${mediaType}:${tmdbId}`);
    if (cached) {
      const entry = JSON.parse(cached) as { subjectId: string; expiresAt: number };
      if (entry.subjectId && entry.expiresAt > Date.now()) return entry.subjectId;
    }
  } catch {
    /* unreadable storage — treat as absent */
  }
  return null;
}
