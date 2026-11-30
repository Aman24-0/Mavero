/**
 * Stream token + opaque-id signing (Phase 1/2 security hardening).
 *
 * SERVER-ONLY. Two independent artefacts live here:
 *
 *  1. `mintWorkerToken(url)` — the short-lived HMAC **session** token the
 *     Cloudflare Worker requires (`&t=<exp>.<sig>`). The signature covers the
 *     expiry only: the Worker must also accept the same token on every SEGMENT
 *     it rewrites back through itself (a per-URL token could never work for the
 *     manifest's children), so the token authorises the session, not one URL.
 *     The Worker's host allowlist still bounds what the token can reach.
 *
 *  2. `maskMediaUrl(url)` — the opaque, stateless server row id the client
 *     receives instead of the real CDN URL (`/api/playback/stream/<id>`). The id
 *     is `srv_<base64url(payload)>.<sig>` where payload = `{u, e}` — no server
 *     cache needed, so it survives any lambda instance.
 *
 * Both features are DARK by default: they activate only when the secrets are
 * present in the environment, so deploying this file cannot break playback.
 *
 *   STREAM_TOKEN_SECRET  — shared with the Worker (`wrangler secret put`).
 *                          Enables `&t=` minting.
 *   STREAM_MASKING       — "1" enables opaque ids in the resolve response.
 *                          Requires STREAM_TOKEN_SECRET for the worker path.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';
import { env } from '$env/dynamic/private';

const TOKEN_TTL_SECONDS = 60 * 60; // 1 h — matches a long playback session.
const ID_TTL_SECONDS = 10 * 60; // 10 min — the client resolves then plays.

function secret(): string {
  return (env.STREAM_TOKEN_SECRET ?? '').trim();
}

/** True when the Worker token feature is armed (secret present). */
export function streamTokensEnabled(): boolean {
  return secret().length >= 16;
}

/** True when the resolve response must carry opaque ids instead of CDN URLs. */
export function streamMaskingEnabled(): boolean {
  const flag = (env.STREAM_MASKING ?? '').trim().toLowerCase();
  return (flag === '1' || flag === 'true' || flag === 'yes') && secret().length >= 16;
}

function hmac(payload: string): Buffer {
  return createHmac('sha256', secret()).update(payload).digest();
}

function b64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/* ------------------------------------------------------------------ */
/* 1. Worker token:  &t=<exp>.<sig>  (sig = HMAC(secret, `${exp}|${url}`)) */
/* ------------------------------------------------------------------ */

/** Mints the Worker token for a media URL, or null when the feature is off. */
export function mintWorkerToken(mediaUrl: string, ttlSeconds = TOKEN_TTL_SECONDS): string | null {
  if (!streamTokensEnabled()) return null;
  const exp = Math.floor(Date.now() / 1000) + Math.max(60, ttlSeconds);
  const sig = b64url(hmac(`${exp}`));
  return `${exp}.${sig}`;
}

/** Verifies a Worker token. Exported for tests and for the in-app route. */
export function verifyWorkerToken(mediaUrl: string, token: string | null): boolean {
  if (!streamTokensEnabled()) return true; // feature off → nothing to verify
  if (!token) return false;
  const [expRaw, sig] = token.split('.');
  const exp = Number.parseInt(expRaw ?? '', 10);
  if (!Number.isFinite(exp) || !sig) return false;
  if (exp * 1000 < Date.now()) return false;
  return safeEqual(sig, b64url(hmac(`${exp}`)));
}

/* ------------------------------------------------------------------ */
/* 2. Opaque server id:  srv_<base64url({u,e})>.<sig>                   */
/* ------------------------------------------------------------------ */

/** Builds the opaque id for a media URL, or null when masking is off. */
export function signServerId(mediaUrl: string, ttlSeconds = ID_TTL_SECONDS): string | null {
  if (!streamMaskingEnabled()) return null;
  const payload = b64url(JSON.stringify({ u: mediaUrl, e: Math.floor(Date.now() / 1000) + ttlSeconds }));
  return `srv_${payload}.${b64url(hmac(payload))}`;
}

/** Verifies an opaque id and returns the media URL, or null when invalid/expired. */
export function verifyServerId(id: string): { url: string } | null {
  if (!streamMaskingEnabled()) return null;
  if (!id.startsWith('srv_')) return null;
  const rest = id.slice(4);
  const dot = rest.lastIndexOf('.');
  if (dot <= 0) return null;
  const payload = rest.slice(0, dot);
  const sig = rest.slice(dot + 1);
  if (!safeEqual(sig, b64url(hmac(payload)))) return null;
  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { u?: unknown; e?: unknown };
    const url = typeof decoded.u === 'string' ? decoded.u : '';
    const exp = typeof decoded.e === 'number' ? decoded.e : 0;
    if (!/^https?:\/\//i.test(url) || exp * 1000 < Date.now()) return null;
    return { url };
  } catch {
    return null;
  }
}

/**
 * The client-facing URL for a media URL: the opaque same-origin id when masking
 * is enabled, otherwise the input untouched (current behaviour).
 */
export function maskMediaUrl(mediaUrl: string): string {
  if (!/^https?:\/\//i.test(mediaUrl)) return mediaUrl;
  const id = signServerId(unwrapWorkerUrl(mediaUrl));
  return id ? `/api/playback/stream/${id}` : mediaUrl;
}

/**
 * The adapters already hand back Worker-wrapped URLs (`<worker>/?u=<cdn>`).
 * Masking THAT string would make the stream route wrap it a second time, and the
 * Worker would then receive its own host in `?u=` — which its allowlist rejects
 * (URL_NOT_ALLOWED). So the id always carries the INNER upstream URL; the route
 * rebuilds the Worker URL (with a fresh token) on the way out.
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
