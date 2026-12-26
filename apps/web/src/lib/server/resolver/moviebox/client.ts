/**
 * MovieBox BFF client — the 3-layer fail-safe stream resolution (2026-12-26).
 *
 * Protocol summary (owner's report, "Mavero Core Master Integration Guide"):
 *
 *   AUTH      POST /wefeed-tv-bff/user/visitor-login        (TV BFF, body {})
 *             → data.token (JWT, ~90 days) — CACHED module-side; refreshed
 *             whenever a signed call answers 401/441.
 *   SEARCH    the BFF subject search (kw = the TMDB title) → match on
 *             title (+ year when both known) → subjectId. The mapping is
 *             cached (24h) so one TMDB id pays the search at most once a day.
 *   LAYER 1   GET /wefeed-tv-bff/subject/play-info/v2 (TV BFF, Bearer)
 *             → data.resources[] — accept hosts on hakunaymatata.com /
 *             aoneroom.com.
 *   LAYER 2   GET /wefeed-mobile-bff/subject-api/play-info (mobile BFF)
 *             → DECOY FILTER: the guest trap is a short fake "update your
 *             app" MP4 — discard any URL containing macdn.aoneroom.com,
 *             b164fbfb43, dummy.mp4, or a duration < 120s.
 *             → if everything was a decoy: /wefeed-mobile-bff/ugc/video/
 *             first-by-subject → collectionId → /wefeed-mobile-bff/ugc/
 *             collection/download-list → the real bcdn.hakunaymatata.com URLs.
 *
 * EVERYTHING is signed by ./signer.ts (x-client-token + x-tr-signature).
 * The TV data calls additionally carry `Authorization: Bearer <token>`.
 *
 * SECURITY: this module NEVER logs a playback URL, a token or the signature
 * — hosts, counts, codes and durations only (the DirectStream adapter
 * convention). A decoy URL can never leave this module: the decoy filter
 * runs BEFORE any result is returned.
 *
 * FAIL SOFT: every bail-out logs ONE line and surfaces as a typed
 * MovieBoxError; the adapter maps those into the resolver vocabulary.
 */

import { randomUUID } from 'node:crypto';
import { clientToken, sortedQuery, xTrSignature, MOVIEBOX_ACCEPT, MOVIEBOX_CONTENT_TYPE } from './signer';

const TV_BFF_BASE = 'https://tv.aoneroom.com';
const MOBILE_BFF_BASE = 'https://apig.inmoviebox.com';

const LOGIN_PATH = '/wefeed-tv-bff/user/visitor-login';
// 2026-12-26 (round 3) — the mobile BFF has its OWN visitor-login (user-api,
// not user) and the tokens are HOST-SPECIFIC: a TV token is rejected on the
// mobile BFF (403) and vice versa. Mobile BFF calls must use the mobile token.
const MOBILE_LOGIN_PATH = '/wefeed-mobile-bff/user-api/visitor-login';
const TV_PLAY_INFO_PATH = '/wefeed-tv-bff/subject/play-info/v2';
// 2026-12-26 (fix) — MovieBox has NO search on the TV BFF (the TV BFF
// /wefeed-tv-bff/subject/search answers 404). Search is a POST on the mobile
// BFF with a JSON body { keyword, page, perPage }; /subject-api/search/v2 is
// the mirror. (Public MovieBox API docs: the old GET form is gone → 404.)
const MOBILE_SEARCH_PATH = '/wefeed-mobile-bff/subject-api/search';
const MOBILE_SEARCH_V2_PATH = '/wefeed-mobile-bff/subject-api/search/v2';
// 2026-12-26 (round 2) — the mobile BFF 403s the TV X-Client-Info profile, and
// the H5 web BFF has a plain (unsigned) search: POST
// https://h5-api.aoneroom.com/wefeed-h5api-bff/subject/search with the body
// { keyword, page, perPage, subjectType } and the h5 headers below.
const H5_BFF_BASE = 'https://h5-api.aoneroom.com';
const H5_SEARCH_PATH = '/wefeed-h5api-bff/subject/search';
const MOBILE_PLAY_INFO_PATH = '/wefeed-mobile-bff/subject-api/play-info';
const MOBILE_UGC_FIRST_PATH = '/wefeed-mobile-bff/ugc/video/first-by-subject';
const MOBILE_UGC_DOWNLOAD_LIST_PATH = '/wefeed-mobile-bff/ugc/collection/download-list';

/** CDN hosts the report allows. macdn.* is allowlisted here too — the DECOY
 * filter (not the host gate) is what discards it. */
const ACCEPTED_CDN_SUFFIXES = ['hakunaymatata.com', 'aoneroom.com'] as const;

/** The decoy markers — ANY match means "fake trap response", discard. */
const DECOY_URL_MARKERS = ['macdn.aoneroom.com', 'b164fbfb43', 'dummy.mp4'] as const;
/** A candidate shorter than this is the 23s fake MP4, never a real title. */
const MIN_DURATION_SECONDS = 120;

/** Per-call timeout — the adapter's own budget bounds the wall clock. */
const FETCH_TIMEOUT_MS = 8_000;

/** The visitor-login JWT is honored ~90 days; refresh comfortably early. */
const TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** The TMDB → subjectId mapping cache TTL. */
const SUBJECT_TTL_MS = 24 * 60 * 60 * 1000;
const SUBJECT_CACHE_MAX = 256;

export class MovieBoxError extends Error {
  readonly code: string;
  constructor(code: string, detail?: string) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = 'MovieBoxError';
    this.code = code;
  }
}

/** The TV profile the gateway expects (X-Client-Info header). */
const X_CLIENT_INFO = JSON.stringify({
  package_name: 'com.community.mbox.tv',
  version_name: '1.2.3.1113',
  version_code: '50040022',
  install_ch: 'google-play',
  store: 'official',
  device_id: randomUUID(), // stable per isolate — never 'demo-one-device'
  model: 'Pixel',
  brand: 'Google',
  region: 'IN',
  timezone: 'Asia/Kolkata',
});

/** The MOBILE profile (X-Client-Info) — the mobile BFF rejects the TV profile
 *  with a 403. Values mirror the public MovieBox Android client. */
const MOBILE_CLIENT_INFO = JSON.stringify({
  package_name: 'com.community.oneroom',
  version_name: '4.0.03.0930.03',
  version_code: '50020132',
  install_ch: 'google-play',
  store: 'official',
  device_id: randomUUID(),
  model: 'Pixel',
  brand: 'Google',
  region: 'IN',
  timezone: 'Asia/Kolkata',
});

/** The H5 (web) BFF only wants a tiny client-info JSON + x-request-lang. */
const H5_CLIENT_INFO = JSON.stringify({ timezone: 'Asia/Kolkata' });

type TokenCache = { token: string; expiresAt: number };
/** TV BFF token (tv.aoneroom.com) — the primary stream resolver. */
let cachedToken: TokenCache | null = null;
/** Mobile BFF token (apig.inmoviebox.com) — the search + fallback layers. */
let cachedMobileToken: TokenCache | null = null;

/** True for the mobile BFF host (its own token + its own client identity). */
function isMobileBff(base: string): boolean {
  return base === MOBILE_BFF_BASE;
}

type SubjectCacheEntry = { subjectId: string; expiresAt: number };
const subjectCache = new Map<string, SubjectCacheEntry>();

type MovieBoxPayload = Record<string, unknown>;

/** True when the payload looks like the gateway's auth failure. */
function isAuthFailure(status: number): boolean {
  return status === 401 || status === 441;
}

function pickNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return null;
}

function pickString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}

/**
 * Signed fetch. Builds BOTH credentials, sends the request with the exact
 * Accept/Content-Type the canonical string uses, and parses JSON. On a 401/441
 * for an authenticated call, the token cache is cleared and the call retried
 * ONCE with a fresh visitor-login.
 */
async function signedFetch(input: {
  base: string;
  path: string;
  method: 'GET' | 'POST';
  query?: Record<string, string>;
  body?: string;
  authenticated?: boolean;
  clientInfo?: string;
  label: string;
}): Promise<MovieBoxPayload> {
  const query = input.query ?? {};
  const sorted = sortedQuery(query);
  const requestUrl = `${input.base}${input.path}${sorted ? `?${sorted}` : ''}`;
  const body = input.body ?? '';
  const mobile = isMobileBff(input.base);
  const headers: Record<string, string> = {
    accept: MOVIEBOX_ACCEPT,
    'x-client-info': input.clientInfo ?? (mobile ? MOBILE_CLIENT_INFO : X_CLIENT_INFO),
  };
  if (mobile) {
    // The mobile gateway additionally wants the app UA + these three flags
    // (verified working request, 2026-12-26) — without them it answers 403.
    headers['user-agent'] = 'MovieBoxPro/16.2.1';
    headers['x-play-mode'] = '1';
    headers['x-client-status'] = '0';
    headers['x-requested-with'] = 'XMLHttpRequest';
    // The official client also sends these two (docs: X-M-Version + Referer).
    headers['x-m-version'] = '16.2.1';
    headers['referer'] = 'https://api6.aoneroom.com/';
  }
  const ts = Date.now().toString();
  headers['x-client-token'] = clientToken(ts);
  if (input.method === 'POST') {
    headers['content-type'] = MOVIEBOX_CONTENT_TYPE;
  }
  headers['x-tr-signature'] = xTrSignature({
    ts,
    method: input.method,
    path: input.path,
    sortedQuery: sorted,
    body: input.method === 'POST' ? body : undefined,
  });
  if (input.authenticated) {
    const token = await ensureToken(input.base);
    if (token) headers.authorization = `Bearer ${token}`;
  }

  const doFetch = async (): Promise<Response> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      return await fetch(requestUrl, {
        method: input.method,
        headers,
        ...(input.method === 'POST' ? { body } : {}),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  };

  let response = await doFetch();
  if (isAuthFailure(response.status) && input.authenticated) {
    // Token expired/invalid — one silent refresh + retry.
    if (mobile) cachedMobileToken = null;
    else cachedToken = null;
    const fresh = await ensureToken(input.base);
    if (fresh) {
      headers.authorization = `Bearer ${fresh}`;
      response = await doFetch();
    }
  }
  if (!response.ok) {
    throw new MovieBoxError('HTTP_ERROR', `${input.label} HTTP ${response.status}`);
  }
  let payload: MovieBoxPayload;
  try {
    payload = (await response.json()) as MovieBoxPayload;
  } catch {
    throw new MovieBoxError('BAD_JSON', `${input.label} returned non-JSON`);
  }
  return payload;
}

/** The BFF wraps results in `{ code, msg, data }`; data may itself nest. */
function dataOf(payload: MovieBoxPayload): MovieBoxPayload {
  const data = payload.data;
  if (data && typeof data === 'object' && !Array.isArray(data)) return data as MovieBoxPayload;
  return payload;
}

/** Finds the first array value in a payload's common list shapes. */
function firstArray(payload: MovieBoxPayload, keys: string[]): unknown[] {
  for (const key of keys) {
    const value = payload[key];
    if (Array.isArray(value)) return value;
  }
  return [];
}

/**
 * The visitor token. Cached module-side; a missing/failed login is a typed
 * error (the adapter turns it into a fail-soft bail-out).
 */
async function ensureToken(base: string): Promise<string> {
  const mobile = isMobileBff(base);
  const cache = mobile ? cachedMobileToken : cachedToken;
  if (cache && cache.expiresAt > Date.now()) return cache.token;
  const payload = await signedFetch({
    base,
    path: mobile ? MOBILE_LOGIN_PATH : LOGIN_PATH,
    method: 'POST',
    body: '{}',
    label: mobile ? 'mobile visitor-login' : 'tv visitor-login',
  });
  const data = dataOf(payload);
  const token = pickString(data.token) ?? pickString((payload as MovieBoxPayload).token);
  if (!token) throw new MovieBoxError('NO_TOKEN', 'visitor-login returned no token');
  const entry: TokenCache = { token, expiresAt: Date.now() + TOKEN_TTL_MS };
  if (mobile) cachedMobileToken = entry;
  else cachedToken = entry;
  return token;
}

/** Normalizes a title for the TMDB↔MovieBox match (lowercase, alnum only). */
function normalizeTitle(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

/** Extracts a subject id from one search-entry shape (19-digit string). */
function subjectIdOf(entry: Record<string, unknown>): string | null {
  const raw = pickString(entry.id) ?? pickString(entry.subjectId) ?? pickString(entry.subject_id);
  return raw && /^\d{6,25}$/.test(raw) ? raw : null;
}

function titleOf(entry: Record<string, unknown>): string | null {
  return pickString(entry.title) ?? pickString(entry.name) ?? pickString(entry.subject_title);
}

function yearOf(entry: Record<string, unknown>): number | null {
  const direct = pickNumber(entry.year) ?? pickNumber(entry.release_year);
  if (direct) return direct;
  const date = pickString(entry.releaseDate) ?? pickString(entry.release_date) ?? pickString(entry.premiere_date);
  if (date) {
    const year = Number(date.slice(0, 4));
    if (Number.isFinite(year) && year > 1900) return year;
  }
  return null;
}

/**
 * Layer 0 — TMDB → subjectId. Searches the MovieBox subject search on the TV
 * BFF (mobile mirror as fallback), matches normalized title (+ year ±1 when
 * both sides know it), caches the mapping for 24h. ONE warn line per failed
 * candidate endpoint.
 */
/**
 * The H5 (web) BFF search — unsigned, POST JSON body, tiny headers. Used as
 * the last search candidate when the mobile BFF answers 403.
 */
async function h5Search(body: string, label: string): Promise<MovieBoxPayload> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    // The H5 web client ALSO sends x-client-token (its ts is in SECONDS) —
    // without it the search answers 400. (Reference: the public moviebox.js
    // H5 client: Accept/Content-Type json, X-Client-Info {timezone},
    // X-Request-Lang en, X-Client-Token `${sec},${md5(reverse(sec))}`.)
    const sec = Math.floor(Date.now() / 1000).toString();
    // 2026-12-26 (round 4) — the H5 gateway answered 400 to the bare request.
    // A working public H5 client sends a BROWSER identity + a mirror
    // Referer/Origin + the sec-fetch/extra flags; without them the search is
    // rejected as a bad request.
    const response = await fetch(`${H5_BFF_BASE}${H5_SEARCH_PATH}`, {
      method: 'POST',
      headers: {
        accept: 'application/json, text/plain, */*',
        'content-type': 'application/json',
        'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        // 2026-12-26 (round 5) — Qwen-verified H5 Referer: movieboxonline.org.
        referer: 'https://movieboxonline.org/',
        origin: 'https://movieboxonline.org',
        'x-request-lang': 'en',
        'x-client-info': H5_CLIENT_INFO,
        'x-client-token': clientToken(sec),
        'x-source': 'moviebox',
        'x-vip-restrict': '0',
        'x-no-high-risk-restrict': '0',
        'sec-fetch-dest': 'empty',
        'sec-fetch-mode': 'cors',
        'sec-fetch-site': 'cross-site',
      },
      body,
      signal: controller.signal,
    });
    if (!response.ok) throw new MovieBoxError('HTTP_ERROR', `${label} HTTP ${response.status}`);
    try {
      return (await response.json()) as MovieBoxPayload;
    } catch {
      throw new MovieBoxError('BAD_JSON', `${label} returned non-JSON`);
    }
  } finally {
    clearTimeout(timer);
  }
}

async function resolveSubjectId(input: {
  title: string;
  year?: number;
  cacheKey: string;
}): Promise<string> {
  const cached = subjectCache.get(input.cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.subjectId;

  const kw = input.title.trim();
  // The mobile BFF's v1 search body uses `type` + `pageSize` (verified
  // working request); v2 and the H5 web search use perPage + subjectType.
  const mobileSearchBody = JSON.stringify({ keyword: kw, type: 0, page: 1, pageSize: 5 });
  const searchBody = JSON.stringify({ keyword: kw, page: 1, perPage: 20, subjectType: 0 });
  const candidates: Array<{ label: string; run: () => Promise<MovieBoxPayload> }> = [
    {
      label: 'mobile-bff search',
      run: () => signedFetch({ base: MOBILE_BFF_BASE, path: MOBILE_SEARCH_PATH, method: 'POST', body: mobileSearchBody, authenticated: true, label: 'mobile-bff search' }),
    },
    {
      label: 'mobile-bff search/v2',
      run: () => signedFetch({ base: MOBILE_BFF_BASE, path: MOBILE_SEARCH_V2_PATH, method: 'POST', body: searchBody, authenticated: true, label: 'mobile-bff search/v2' }),
    },
    {
      label: 'h5-bff search',
      run: () => h5Search(searchBody, 'h5-bff search'),
    },
  ];
  let lastError: MovieBoxError | null = null;
  for (const candidate of candidates) {
    let entries: unknown[];
    try {
      const payload = await candidate.run();
      const data = dataOf(payload);
      entries = firstArray(data, ['list', 'items', 'subjects', 'results', 'data']);
      if (entries.length === 0 && Array.isArray(data)) entries = data;
    } catch (error) {
      lastError = error instanceof MovieBoxError ? error : new MovieBoxError('SEARCH_FAILED', String(error));
      console.warn(`[vidbox] ${candidate.label} failed — ${lastError.message}`);
      continue;
    }
    const wanted = normalizeTitle(input.title);
    let match: string | null = null;
    for (const entry of entries) {
      if (!entry || typeof entry !== 'object') continue;
      const outer = entry as Record<string, unknown>;
      // The mobile search returns items shaped { subject: { subjectId, title,
      // releaseDate, subjectType, ... } }; older shapes are flat — accept both.
      const nested = outer.subject;
      const record = nested && typeof nested === 'object' ? (nested as Record<string, unknown>) : outer;
      const id = subjectIdOf(record);
      const entryTitle = titleOf(record);
      if (!id || !entryTitle) continue;
      if (normalizeTitle(entryTitle) !== wanted) continue;
      const entryYear = yearOf(record);
      if (input.year && entryYear && Math.abs(entryYear - input.year) > 1) continue;
      match = id;
      break;
    }
    if (match) {
      if (subjectCache.size >= SUBJECT_CACHE_MAX) {
        const oldest = subjectCache.keys().next().value;
        if (oldest) subjectCache.delete(oldest);
      }
      subjectCache.set(input.cacheKey, { subjectId: match, expiresAt: Date.now() + SUBJECT_TTL_MS });
      return match;
    }
    // The endpoint answered but no entry matched this title.
    lastError = new MovieBoxError('SUBJECT_NOT_FOUND', `${candidate.label} matched no subject for the title`);
    console.warn(`[vidbox] ${lastError.message}`);
  }
  throw lastError ?? new MovieBoxError('SUBJECT_NOT_FOUND');
}

/** True when the URL host is one of the accepted CDN suffixes. */
function isAcceptedCdnHost(rawUrl: string): boolean {
  let host = '';
  try {
    host = new URL(rawUrl).hostname.toLowerCase();
  } catch {
    return false;
  }
  return ACCEPTED_CDN_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
}

/** Normalizes a duration to seconds (ms-shaped values are divided by 1000). */
function durationSeconds(raw: unknown): number | null {
  const value = pickNumber(raw);
  if (value === null || value <= 0) return null;
  return value >= 100_000 ? Math.round(value / 1000) : Math.round(value);
}

/**
 * THE DECOY FILTER — never returns a trap URL. A candidate is a decoy when
 * it carries any marker host/string or a duration under 120s.
 */
function isDecoy(rawUrl: string, duration?: number | null): boolean {
  const lower = rawUrl.toLowerCase();
  if (DECOY_URL_MARKERS.some((marker) => lower.includes(marker))) return true;
  if (duration !== null && duration !== undefined && duration < MIN_DURATION_SECONDS) return true;
  return false;
}

type RawCandidate = { url: string; quality: string | null; language: string | null; duration: number | null };

/** Extracts stream candidates from one play-info/download-list payload. */
function candidatesFrom(payload: MovieBoxPayload, listKeys: string[]): RawCandidate[] {
  const data = dataOf(payload);
  const entries = firstArray(data, listKeys);
  const out: RawCandidate[] = [];
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as Record<string, unknown>;
    const url = pickString(record.url) ?? pickString(record.play_url) ?? pickString(record.download_url) ?? pickString(record.file);
    if (!url) continue;
    out.push({
      url,
      quality: pickString(record.quality) ?? pickString(record.quality_name) ?? pickString(record.clarity),
      language: pickString(record.language) ?? pickString(record.lang),
      duration: durationSeconds(record.duration),
    });
  }
  return out;
}

/** Applies the host gate + decoy filter, keeps the accepted order. */
function acceptedCandidates(raw: RawCandidate[]): RawCandidate[] {
  const out: RawCandidate[] = [];
  for (const candidate of raw) {
    if (!isAcceptedCdnHost(candidate.url)) continue;
    if (isDecoy(candidate.url, candidate.duration)) continue;
    out.push(candidate);
  }
  return out;
}

/**
 * Layer 1 — the TV BFF play-info v2. Movies pass se=0&ep=0; series pass the
 * resolver's season/episode. Returns [] when the payload has no usable
 * resource (the caller falls through to Layer 2).
 */
async function tvPlayInfo(input: {
  subjectId: string;
  mediaType: 'movie' | 'series';
  season?: number;
  episode?: number;
}): Promise<RawCandidate[]> {
  const payload = await signedFetch({
    base: TV_BFF_BASE,
    path: TV_PLAY_INFO_PATH,
    method: 'GET',
    query: {
      subjectId: input.subjectId,
      se: input.mediaType === 'series' ? String(input.season ?? 1) : '0',
      ep: input.mediaType === 'series' ? String(input.episode ?? 1) : '0',
      vipLevel: '1',
      host: 'tv.aoneroom.com',
    },
    authenticated: true,
    label: 'tv play-info/v2',
  });
  return acceptedCandidates(candidatesFrom(payload, ['resources', 'list', 'items', 'streams']));
}

/**
 * Layer 2a — the mobile BFF play-info, with the DECOY FILTER applied. An
 * all-decoy/empty answer triggers the UGC bypass (Layer 2b).
 */
async function mobilePlayInfo(input: {
  subjectId: string;
  mediaType: 'movie' | 'series';
  season?: number;
  episode?: number;
}): Promise<RawCandidate[]> {
  const payload = await signedFetch({
    base: MOBILE_BFF_BASE,
    path: MOBILE_PLAY_INFO_PATH,
    method: 'GET',
    query: {
      subjectId: input.subjectId,
      ...(input.mediaType === 'series' ? { se: String(input.season ?? 1), ep: String(input.episode ?? 1) } : { se: '0', ep: '0' }),
    },
    authenticated: true,
    label: 'mobile play-info',
  });
  return acceptedCandidates(candidatesFrom(payload, ['resources', 'list', 'items', 'streams', 'sources']));
}

/**
 * Layer 2b — the UGC bypass: first-by-subject → collectionId → download-list
 * (real bcdn.hakunaymatata.com URLs).
 */
async function ugcDownloadList(input: { subjectId: string }): Promise<RawCandidate[]> {
  const firstPayload = await signedFetch({
    base: MOBILE_BFF_BASE,
    path: MOBILE_UGC_FIRST_PATH,
    method: 'GET',
    query: { subjectId: input.subjectId },
    authenticated: true,
    label: 'ugc first-by-subject',
  });
  const firstData = dataOf(firstPayload);
  const collectionId =
    pickString(firstData.collectionId) ??
    pickString(firstData.collection_id) ??
    pickString(firstData.id) ??
    (() => {
      const nested = firstData.video;
      if (nested && typeof nested === 'object') {
        const record = nested as Record<string, unknown>;
        return pickString(record.collectionId) ?? pickString(record.collection_id);
      }
      return null;
    })();
  if (!collectionId) throw new MovieBoxError('NO_COLLECTION', 'ugc first-by-subject returned no collectionId');

  const listPayload = await signedFetch({
    base: MOBILE_BFF_BASE,
    path: MOBILE_UGC_DOWNLOAD_LIST_PATH,
    method: 'GET',
    query: { collectionId, page: '1', perPage: '5' },
    authenticated: true,
    label: 'ugc download-list',
  });
  return acceptedCandidates(candidatesFrom(listPayload, ['list', 'items', 'downloads', 'data']));
}

export type MovieBoxStream = {
  url: string;
  quality: string | null;
  language: string | null;
  source: 'tv' | 'mobile' | 'ugc';
};

/**
 * The full 3-layer fail-safe resolution for ONE title. Layer order per the
 * report: TV play-info → mobile play-info → UGC download-list. A layer that
 * throws moves to the next; a layer that answers with only decoys counts as
 * empty (the decoy filter already dropped them). NEVER returns a decoy URL.
 */
export async function resolveMovieBoxStreams(input: {
  title: string;
  year?: number;
  mediaType: 'movie' | 'series';
  season?: number;
  episode?: number;
}): Promise<MovieBoxStream[]> {
  // Layer 0 — identity. One cache key per normalized title + year + type.
  const cacheKey = `${input.mediaType}:${normalizeTitle(input.title)}:${input.year ?? 0}`;
  const subjectId = await resolveSubjectId({ title: input.title, year: input.year, cacheKey });

  // Layer 1 — TV BFF.
  let tvError: MovieBoxError | null = null;
  try {
    const tvCandidates = await tvPlayInfo({ subjectId, mediaType: input.mediaType, season: input.season, episode: input.episode });
    if (tvCandidates.length > 0) {
      return tvCandidates.map((candidate) => ({ url: candidate.url, quality: candidate.quality, language: candidate.language, source: 'tv' as const }));
    }
    console.warn('[vidbox] tv play-info returned no accepted resource');
  } catch (error) {
    tvError = error instanceof MovieBoxError ? error : new MovieBoxError('TV_FAILED', String(error));
    console.warn(`[vidbox] ${tvError.message}`);
  }

  // Layer 2a — mobile BFF (decoy-filtered).
  let mobileError: MovieBoxError | null = null;
  try {
    const mobileCandidates = await mobilePlayInfo({ subjectId, mediaType: input.mediaType, season: input.season, episode: input.episode });
    if (mobileCandidates.length > 0) {
      return mobileCandidates.map((candidate) => ({ url: candidate.url, quality: candidate.quality, language: candidate.language, source: 'mobile' as const }));
    }
    console.warn('[vidbox] mobile play-info returned no accepted resource (decoys dropped)');
  } catch (error) {
    mobileError = error instanceof MovieBoxError ? error : new MovieBoxError('MOBILE_FAILED', String(error));
    console.warn(`[vidbox] ${mobileError.message}`);
  }

  // Layer 2b — the UGC bypass.
  try {
    const ugcCandidates = await ugcDownloadList({ subjectId });
    if (ugcCandidates.length > 0) {
      return ugcCandidates.map((candidate) => ({ url: candidate.url, quality: candidate.quality, language: candidate.language, source: 'ugc' as const }));
    }
    console.warn('[vidbox] ugc download-list returned no accepted resource');
  } catch (error) {
    const ugcError = error instanceof MovieBoxError ? error : new MovieBoxError('UGC_FAILED', String(error));
    console.warn(`[vidbox] ${ugcError.message}`);
  }

  const detail = [tvError?.code, mobileError?.code].filter(Boolean).join(', ');
  throw new MovieBoxError('NO_STREAM', detail || 'every layer returned nothing usable');
}

/** Test hook: clears the module caches (token + subject mapping). */
export function clearMovieBoxCachesForTests(): void {
  cachedToken = null;
  cachedMobileToken = null;
  subjectCache.clear();
}
