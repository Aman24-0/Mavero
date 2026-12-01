/**
 * Stream token + opaque-id signing — the ENV-AWARE wrapper.
 *
 * SERVER-ONLY. All crypto lives in `./token-core.ts` (pure, unit-tested by
 * `scripts/stream_security_test.ts`); this file only decides whether the
 * features are armed from the environment and forwards the calls.
 *
 *   STREAM_TOKEN_SECRET  — shared with the Worker (`wrangler secret put`).
 *                          Arms `&t=` minting.
 *   STREAM_MASKING       — "1" turns opaque ids on in the resolve response.
 *
 * Both features are DARK by default: they activate only when the secrets are
 * present, so deploying this file cannot break playback.
 */

import { env } from '$env/dynamic/private';
import {
  ID_TTL_SECONDS,
  MIN_SECRET_LENGTH,
  TOKEN_TTL_SECONDS,
  maskUrl,
  secretArmed,
  signStreamId,
  signWorkerToken,
  unwrapWorkerUrl,
  verifyStreamId,
  verifyWorkerToken,
} from './token-core';

export { unwrapWorkerUrl, ID_TTL_SECONDS, TOKEN_TTL_SECONDS, MIN_SECRET_LENGTH };

function secret(): string {
  return (env.STREAM_TOKEN_SECRET ?? '').trim();
}

/** True when the Worker token feature is armed (secret present). */
export function streamTokensEnabled(): boolean {
  return secretArmed(secret());
}

/** True when the resolve response must carry opaque ids instead of CDN URLs. */
export function streamMaskingEnabled(): boolean {
  const flag = (env.STREAM_MASKING ?? '').trim().toLowerCase();
  return (flag === '1' || flag === 'true' || flag === 'yes') && secretArmed(secret());
}

/** Mints the Worker token for a media URL, or null when the feature is off. */
export function mintWorkerToken(mediaUrl: string, ttlSeconds = TOKEN_TTL_SECONDS): string | null {
  void mediaUrl; // session token — the URL is not part of the signature
  if (!streamTokensEnabled()) return null;
  return signWorkerToken(secret(), Date.now(), ttlSeconds);
}

/** Verifies a Worker token (exported for tests and the in-app route). */
export function verifyWorkerTokenFor(mediaUrl: string, token: string | null): boolean {
  void mediaUrl;
  if (!streamTokensEnabled()) return true; // feature off → nothing to verify
  return verifyWorkerToken(secret(), token, Date.now());
}

/** Builds the opaque id for a media URL, or null when masking is off. */
export function signServerId(mediaUrl: string, ttlSeconds = ID_TTL_SECONDS): string | null {
  if (!streamMaskingEnabled()) return null;
  return signStreamId(secret(), mediaUrl, Date.now(), ttlSeconds);
}

/** Verifies an opaque id and returns the media URL, or null when invalid/expired. */
export function verifyServerId(id: string): { url: string } | null {
  if (!streamMaskingEnabled()) return null;
  return verifyStreamId(secret(), id, Date.now());
}

/**
 * The client-facing URL for a media URL: the opaque same-origin id when masking
 * is enabled, otherwise the input untouched (current behaviour).
 */
export function maskMediaUrl(mediaUrl: string): string {
  if (!streamMaskingEnabled()) return mediaUrl;
  return maskUrl(secret(), mediaUrl, Date.now());
}
