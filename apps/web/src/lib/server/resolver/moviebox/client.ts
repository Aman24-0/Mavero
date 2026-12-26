/**
 * MovieBox TV BFF client — server-side STREAM RESOLUTION ONLY (2026-12-27).
 *
 * 2026-12-27 ARCHITECTURE CHANGE ("VidBox LAST TRY"): the MOBILE BFF
 * (apig.inmoviebox.com) blocks DATACENTER IPs — visitor-login, search and
 * play-info all answered 403 from Netlify while the SAME calls succeed from
 * a residential IP (verified 2026-12-26, Termux audit). The server-side
 * search layers are GONE:
 *
 *   * SEARCH        → moved to the USER'S BROWSER
 *                     (`lib/client/moviebox/search.ts` — the browser is a
 *                     residential IP). The subjectId rides into the resolve
 *                     request as `movieboxSubjectId`.
 *   * MOBILE PLAY-INFO (Layer 2a) → REMOVED (403 from datacenter).
 *   * UGC BYPASS (Layer 2b) → REMOVED (mobile BFF — same 403).
 *
 * WHAT REMAINS (all verified working from Netlify):
 *   AUTH    POST /wefeed-tv-bff/user/visitor-login?host=tv.aoneroom.com
 *           (body {}) → data.token (JWT, ~90 days) — CACHED module-side;
 *           refreshed whenever a signed call answers 401/441.
 *   RESOLVE GET /wefeed-tv-bff/subject/play-info/v2?subjectId=…&se&ep&vipLevel=1
 *           &host=tv.aoneroom.com (Bearer) → data.resources[] — hosts on
 *           hakunaymatata.com / aoneroom.com. TV BFF resources carry NO
 *           signCookie (only url, duration, resolution, codec) — none is
 *           built here.
 *
 * The DECOY FILTER stays: macdn.aoneroom.com / b164fbfb43 / dummy.mp4 /
 * duration < 120s candidates are dropped BEFORE any result leaves this
 * module (a 23s fake "update your app" MP4 must never reach the player).
 *
 * EVERYTHING is signed by ./signer.ts (x-client-token + x-tr-signature).
 *
 * SECURITY: this module NEVER logs a playback URL, a token or the signature
 * — hosts, counts, codes and durations only (the DirectStream adapter
 * convention).
 *
 * FAIL SOFT: every bail-out logs ONE line and surfaces as a typed
 * MovieBoxError; the adapter maps those into the resolver vocabulary.
 */

import { randomUUID } from 'node:crypto';
import { clientToken, sortedQuery, xTrSignature, MOVIEBOX_ACCEPT, MOVIEBOX_CONTENT_TYPE } from './signer';

const TV_BFF_BASE = 'https://tv.aoneroom.com';
const LOGIN_PATH = '/wefeed-tv-bff/user/visitor-login';
const TV_PLAY_INFO_PATH = '/wefeed-tv-bff/subject/play-info/v2';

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

type TokenCache = { token: string; expiresAt: number };
/** TV BFF token (tv.aoneroom.com) — the only server-side credential. */
let cachedToken: TokenCache | null = null;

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
  path: string;
  method: 'GET' | 'POST';
  query?: Record<string, string>;
  body?: string;
  authenticated?: boolean;
  label: string;
}): Promise<MovieBoxPayload> {
  const query = input.query ?? {};
  const sorted = sortedQuery(query);
  const requestUrl = `${TV_BFF_BASE}${input.path}${sorted ? `?${sorted}` : ''}`;
  const body = input.body ?? '';
  const headers: Record<string, string> = {
    accept: MOVIEBOX_ACCEPT,
    'x-client-info': X_CLIENT_INFO,
  };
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
    const token = await ensureToken();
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
    cachedToken = null;
    const fresh = await ensureToken();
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
 * error (the adapter turns it into a fail-soft bail-out). The verified
 * request carries `?host=tv.aoneroom.com` on the login itself.
 */
async function ensureToken(): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now()) return cachedToken.token;
  const payload = await signedFetch({
    path: LOGIN_PATH,
    method: 'POST',
    query: { host: 'tv.aoneroom.com' },
    body: '{}',
    label: 'tv visitor-login',
  });
  const data = dataOf(payload);
  const token = pickString(data.token) ?? pickString((payload as MovieBoxPayload).token);
  if (!token) throw new MovieBoxError('NO_TOKEN', 'visitor-login returned no token');
  cachedToken = { token, expiresAt: Date.now() + TOKEN_TTL_MS };
  return token;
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

/** Extracts stream candidates from one play-info payload. */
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
 * THE resolution — the TV BFF play-info v2 with the provided subjectId.
 * Movies pass se=0&ep=0; series pass the resolver's season/episode.
 */
async function tvPlayInfo(input: {
  subjectId: string;
  mediaType: 'movie' | 'series';
  season?: number;
  episode?: number;
}): Promise<RawCandidate[]> {
  const payload = await signedFetch({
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

export type MovieBoxStream = {
  url: string;
  quality: string | null;
  language: string | null;
  source: 'tv';
};

/**
 * Resolve ONE subjectId (found by the CLIENT-SIDE search) into accepted CDN
 * URLs via the TV BFF. The subjectId is a global snowflake — any search's
 * result works here. Throws a typed MovieBoxError (never a decoy URL, never
 * a bare exception) when the TV BFF yields nothing usable.
 */
export async function resolveMovieBoxStreams(input: {
  subjectId: string;
  mediaType: 'movie' | 'series';
  season?: number;
  episode?: number;
}): Promise<MovieBoxStream[]> {
  const candidates = await tvPlayInfo({
    subjectId: input.subjectId,
    mediaType: input.mediaType,
    season: input.season,
    episode: input.episode,
  });
  if (candidates.length === 0) {
    throw new MovieBoxError('NO_STREAM', 'tv play-info returned no accepted resource');
  }
  return candidates.map((candidate) => ({ url: candidate.url, quality: candidate.quality, language: candidate.language, source: 'tv' as const }));
}
