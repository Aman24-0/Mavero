/**
 * Pure crypto core for the stream security layer (no SvelteKit `$env` import).
 *
 * `token.ts` is the env-reading wrapper the app uses; THIS module is what the
 * regression suite exercises (`scripts/stream_security_test.ts`), so the token /
 * opaque-id contract is tested in CI instead of in production.
 *
 * Rules encoded here (see the audit, findings F-01/F-02):
 *   * a Worker token signs `${exp}` only — a SESSION token, because the Worker
 *     re-issues it for every rewritten segment and a per-URL token could never
 *     cover a manifest's children;
 *   * an opaque stream id signs `base64url({u,e})` so the client never holds an
 *     upstream URL and no server-side cache is needed;
 *   * both use HMAC-SHA256 and a constant-time compare.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';

export const TOKEN_TTL_SECONDS = 60 * 60;
export const ID_TTL_SECONDS = 10 * 60;
/** Minimum secret length before the gates arm at all. */
export const MIN_SECRET_LENGTH = 16;

function b64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

function mac(secret: string, payload: string): string {
  return b64url(createHmac('sha256', secret).update(payload).digest());
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** True when a secret is configured well enough to arm the gates. */
export function secretArmed(secret: string | undefined): boolean {
  return (secret ?? '').trim().length >= MIN_SECRET_LENGTH;
}

/* ------------------------------------------------------------------ */
/* Worker session token:  <exp>.<sig>   sig = HMAC(secret, `${exp}`)    */
/* ------------------------------------------------------------------ */

export function signWorkerToken(secret: string, nowMs: number, ttlSeconds = TOKEN_TTL_SECONDS): string {
  const exp = Math.floor(nowMs / 1000) + Math.max(60, ttlSeconds);
  return `${exp}.${mac(secret, `${exp}`)}`;
}

export function verifyWorkerToken(secret: string, token: string | null | undefined, nowMs: number): boolean {
  if (!token) return false;
  const [expRaw, sig] = token.split('.');
  const exp = Number.parseInt(expRaw ?? '', 10);
  if (!Number.isFinite(exp) || !sig) return false;
  if (exp * 1000 < nowMs) return false;
  return safeEqual(sig, mac(secret, `${exp}`));
}

/* ------------------------------------------------------------------ */
/* Opaque stream id:  srv_<base64url({u,e})>.<sig>                      */
/* ------------------------------------------------------------------ */

export function signStreamId(secret: string, mediaUrl: string, nowMs: number, ttlSeconds = ID_TTL_SECONDS): string {
  const payload = b64url(JSON.stringify({ u: mediaUrl, e: Math.floor(nowMs / 1000) + ttlSeconds }));
  return `srv_${payload}.${mac(secret, payload)}`;
}

export function verifyStreamId(secret: string, id: string, nowMs: number): { url: string } | null {
  if (!id.startsWith('srv_')) return null;
  const rest = id.slice(4);
  const dot = rest.lastIndexOf('.');
  if (dot <= 0) return null;
  const payload = rest.slice(0, dot);
  const sig = rest.slice(dot + 1);
  if (!safeEqual(sig, mac(secret, payload))) return null;
  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { u?: unknown; e?: unknown };
    const url = typeof decoded.u === 'string' ? decoded.u : '';
    const exp = typeof decoded.e === 'number' ? decoded.e : 0;
    if (!/^https?:\/\//i.test(url) || exp * 1000 < nowMs) return null;
    return { url };
  } catch {
    return null;
  }
}

/**
 * The adapters hand back Worker-wrapped URLs (`<worker>/?u=<cdn>`). Masking THAT
 * string would wrap it twice and the Worker would receive its own host (the
 * URL_NOT_ALLOWED outage). The id always carries the INNER upstream URL.
 */
export function unwrapWorkerUrl(mediaUrl: string): string {
  try {
    const parsed = new URL(mediaUrl);
    const inner = parsed.searchParams.get('u');
    if (inner) return inner;
    const encoded = parsed.searchParams.get('e');
    if (encoded) {
      const decoded = Buffer.from(encoded, 'base64url').toString('utf8');
      if (/^https?:\/\//i.test(decoded)) return decoded;
    }
    return mediaUrl;
  } catch {
    return mediaUrl;
  }
}

/** Client-facing URL for a media URL when masking is on (else unchanged). */
export function maskUrl(secret: string, mediaUrl: string, nowMs: number): string {
  if (!/^https?:\/\//i.test(mediaUrl)) return mediaUrl;
  return `/api/playback/stream/${signStreamId(secret, unwrapWorkerUrl(mediaUrl), nowMs)}`;
}
