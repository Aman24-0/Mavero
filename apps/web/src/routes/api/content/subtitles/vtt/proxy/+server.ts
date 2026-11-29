import type { RequestHandler } from './$types';
import {
  decodeVidboxSubtitleUrl,
  fetchVidboxSubtitleText,
  isWebVttBody,
  srtToWebVtt,
} from '$lib/server/subtitles/vidbox';

// ============================================================================
// Round 42 (2026-11) — VidBox SAME-ORIGIN SRT→VTT subtitle proxy.
//
// Serves /api/content/subtitles/vtt/proxy?u=<base64url(absolute https url)>
// for the player's external WebVTT <track> elements. See
// $lib/server/subtitles/vidbox.ts for the full security contract: opaque
// base64url input ONLY, decoded host must be EXACTLY
// cacdn.hakunaymatata.com (the VidBox subtitle CDN), https-only, no
// cross-host redirects (redirect: 'error'), 5s timeout + streamed 2 MB
// size cap, SRT→VTT conversion for non-WEBVTT bodies. NOT a generic URL
// proxy — the VDRK subtitle routes' security posture, applied to one host.
// ============================================================================

export const GET: RequestHandler = async ({ url }) => {
  const upstream = decodeVidboxSubtitleUrl(url.searchParams.get('u'));
  if (upstream === null) {
    return new Response('Invalid subtitle request', { status: 400 });
  }
  const result = await fetchVidboxSubtitleText(upstream);
  if (!result.ok) {
    return new Response('Subtitle unavailable', { status: result.status, headers: result.status === 504 ? { 'retry-after': '2' } : {} });
  }
  // A body that already starts with WEBVTT passes through as-is; anything
  // else (SRT) is converted: numeric cue indices dropped, the ',' decimal
  // separator in timestamp lines replaced with '.', "WEBVTT\n\n" prepended.
  const body = isWebVttBody(result.text) ? result.text : srtToWebVtt(result.text);
  return new Response(body, {
    status: 200,
    headers: {
      'content-type': 'text/vtt; charset=utf-8',
      'cache-control': 'public, max-age=300',
    },
  });
};
