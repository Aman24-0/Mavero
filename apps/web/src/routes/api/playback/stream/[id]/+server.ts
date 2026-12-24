/**
 * GET /api/playback/stream/<opaque-id>
 *
 * Phase 2 (domain masking) — the ONLY URL the client ever sees for an upstream
 * stream. It verifies the signed opaque id, re-mints the short-lived Worker
 * token, and 302-redirects to the real transport:
 *
 *   * in-app-proxy-only hosts (vidbolt.xyz) → the same-origin
 *     /api/livetv/stream-proxy (never the Worker, never the CDN directly),
 *   * every other host → the Cloudflare Worker with `&t=<token>`,
 *   * no Worker configured → the same-origin in-app proxy.
 *
 * The id is stateless (HMAC over `{u,e}`), so no server cache is involved and
 * any lambda instance can serve it. Responses are `no-store` and the redirect
 * never echoes the upstream URL back to the client in a readable header.
 */

import { redirect } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { env as publicEnv } from '$env/dynamic/public';
import { mintWorkerToken, unwrapWorkerUrl, verifyServerId } from '$lib/server/stream/token';
import { isInAppProxyOnlyUrl, isDirectCdnOnlyUrl, livetvStreamProxyUrl } from '$lib/shared/livetv-proxy';

const NO_STORE = { 'cache-control': 'no-store' };

export const GET: RequestHandler = async ({ params }) => {
  const id = params.id ?? '';
  const verified = verifyServerId(id);
  if (!verified) {
    return new Response(JSON.stringify({ ok: false, error: { code: 'INVALID_STREAM_ID', message: 'This stream link is invalid or has expired.' } }), {
      status: 410,
      headers: { 'content-type': 'application/json', ...NO_STORE },
    });
  }

  // Defensive: an older id may still carry a Worker-wrapped URL — always use the
  // inner upstream URL so the Worker never receives its own host.
  const mediaUrl = unwrapWorkerUrl(verified.url);
  const workerBase = (publicEnv.PUBLIC_STREAM_PROXY_URL ?? '').replace(/\/+$/, '');

  // 2026-12-25 — VidGrid CDN (recommet.cfd): 403 for the Worker's egress, fine
  // from the browser. Owner-approved exception — hand the raw URL straight to
  // the player (hls.js), never the Worker media proxy.
  if (isDirectCdnOnlyUrl(mediaUrl)) {
    throw redirect(302, mediaUrl);
  }

  // vidbolt-style CDNs: same-origin proxy only (the Worker's egress is 403'd).
  if (isInAppProxyOnlyUrl(mediaUrl) || !workerBase) {
    throw redirect(302, livetvStreamProxyUrl(mediaUrl));
  }

  const token = mintWorkerToken(mediaUrl);
  const target = new URL(`${workerBase}/`);
  target.searchParams.set('u', mediaUrl);
  if (token) target.searchParams.set('t', token);
  throw redirect(302, target.toString());
};
