import type { RequestHandler } from './$types';
import { fetchRemoteVttText, subtitleTrackProxyPath } from '$lib/server/subtitles/track-proxy';

// ============================================================================
// Player FIX 3 (2026-12-26) — SAME-ORIGIN VTT TRACK PROXY (generic).
//
// Serves /api/content/subtitles/vtt/track/<base64url> for the player's
// WebVTT <track> elements whose upstream file lives on ANOTHER origin. A
// cross-origin <track> never loads without a crossorigin attribute on the
// <video> (which must NOT be added — it would break the native-HLS
// providers), so every cross-origin caption URL is rewritten to this
// same-origin path by the resolver core (resultFromAdapter).
//
// SECURITY: NOT an open proxy. The single base64url segment decodes to one
// upstream URL which is re-validated through subtitleTrackProxyPath
// (https-only, no userinfo, public DNS hostname only) BEFORE any fetch, and
// the fetcher itself is bounded (redirect: 'error', timeout, streamed size
// cap) and content-gated (text/vtt or the WEBVTT magic bytes — anything
// else fails closed). See $lib/server/subtitles/track-proxy.ts.
// ============================================================================

export const GET: RequestHandler = async ({ params }) => {
  const encoded = params.encoded ?? '';
  if (!/^[A-Za-z0-9_-]{1,512}$/.test(encoded)) {
    return new Response('Invalid subtitle request', { status: 400 });
  }
  let upstream: string;
  try {
    upstream = Buffer.from(encoded, 'base64url').toString('utf8');
  } catch {
    return new Response('Invalid subtitle request', { status: 400 });
  }
  // Re-validate the DECODED value with the same rule the builder used — a
  // hand-forged segment can never smuggle in a private/localhost/http URL.
  if (subtitleTrackProxyPath(upstream) === null) {
    return new Response('Invalid subtitle request', { status: 400 });
  }
  const result = await fetchRemoteVttText(upstream);
  if (!result.ok) {
    return new Response('Subtitle unavailable', { status: result.status, headers: result.status === 503 ? { 'retry-after': '2' } : {} });
  }
  return new Response(result.text, {
    status: 200,
    headers: {
      'content-type': 'text/vtt; charset=utf-8',
      // Same cache contract as the VDRK proxy route.
      'cache-control': 'public, max-age=3600',
    },
  });
};
