/**
 * Server-side Worker URL builder (Phase 1 security hardening).
 *
 * EVERY server-side call to the Cloudflare Worker must go through this helper,
 * because the Worker now requires a valid `&t=` session token. A resolver fetch
 * is server-to-server: it carries no Origin and no Referer, so the Worker's
 * origin gate cannot recognise it — the token is the only credential.
 *
 * Two shapes are supported (both existing Worker params):
 *   * `?u=<plain url>`  — used for playback URLs the client follows,
 *   * `?e=<base64url>`  — the opaque form used for resolver API scrapes so the
 *                          upstream URL never appears in plain sight.
 *
 * `&r=` is never sent: the CDN-facing Referer/Origin comes from the Worker's own
 * FORCED_IDENTITY_BY_HOST map.
 */

import { env as publicEnv } from '$env/dynamic/public';
import { mintWorkerToken } from './token';

/** The configured Worker base URL, or '' when none is set. */
export function workerBaseUrl(): string {
  return (publicEnv.PUBLIC_STREAM_PROXY_URL ?? '').replace(/\/+$/, '');
}

function base64Url(input: string): string {
  return Buffer.from(input, 'utf8').toString('base64url');
}

/**
 * Wraps an upstream URL for the Worker, token included.
 * Returns `rawUrl` untouched when no Worker is configured (dev fallback).
 */
export function workerProxyUrl(rawUrl: string, options: { opaque?: boolean } = {}): string {
  const base = workerBaseUrl();
  if (!base) return rawUrl;
  const token = mintWorkerToken(rawUrl);
  const tokenSuffix = token ? `&t=${encodeURIComponent(token)}` : '';
  const target = options.opaque
    ? `?e=${encodeURIComponent(base64Url(rawUrl))}`
    : `?u=${encodeURIComponent(rawUrl)}`;
  return `${base}/${target}${tokenSuffix}`;
}
