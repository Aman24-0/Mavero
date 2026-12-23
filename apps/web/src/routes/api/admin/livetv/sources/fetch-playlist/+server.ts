// ============================================================================
// Admin — Live TV server-side PLAYLIST DOWNLOAD (the "Fetch & Save" front half).
//
// POST /api/admin/livetv/sources/fetch-playlist
//   body: { sourceId: uuid }
//   → { ok: true, chunks: string[], count: number, bytes: number }
//
// WHY THIS EXISTS (2026-12-23): the admin page used to download the playlist
// with a plain BROWSER fetch. That can never work for hosts that block
// non-browser clients:
//   * a cross-origin fetch always carries `Origin: <admin origin>` — the host
//     (premiumplugx.live, verified live) 403s ANY foreign Origin;
//   * the host sends no Access-Control-Allow-Origin, so the browser hides the
//     response behind CORS and the page saw the opaque "Failed to fetch";
//   * User-Agent cannot be set from browser JS, and the host 403s non-browser
//     UAs (bare fetch → HTML "Welcome to PremiumPlugX" wall, HTTP 403).
// The download therefore happens HERE — server-side, through the bounded,
// SSRF-guarded fetchLivetvSourceText with a browser-shaped header set (Chrome
// UA + Accept + Accept-Language + the playlist's OWN origin as Referer, NO
// Origin) — verified live: HTTP 200 with the 919 KB M3U.
//
// NOT A PROXY: the URL is NEVER taken from the request body — it is read from
// the source's OWN registry config (playlistUrl, https-only validated at
// config time). The endpoint can only fetch what the admin already configured
// for this exact source. The response returns the playlist SPLIT into the
// same ~20-channel chunks the browser used to build, so the client-driven
// ingest-chunk upload (small DB transactions, per-chunk failure accounting,
// progress UI) is completely unchanged.
//
// Security: admin-only (requireAdmin), per-identity rate limit, bounded body,
// `no-store`. Error messages carry the HTTP status + the HOST (origin only —
// never a path or query) so the admin can tell "host blocked us" apart from
// "bad playlist format". Nothing else about the upstream response is echoed.
// ============================================================================

import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { requireAdmin } from '$lib/server/streaming/admin-auth';
import { createSupabaseAdminClient } from '$lib/server/supabase/admin';
import { readJsonBody } from '$lib/server/http/body';
import {
  checkRateLimit,
  clientIdentity,
  RATE_LIMITED_ERROR_CODE,
  RATE_LIMITED_MESSAGE
} from '$lib/server/http/rate-limit';
import { fetchLivetvSourceText, LivetvSourceFetchError } from '$lib/server/livetv/fetch-safe';
import { splitM3uIntoChunks } from '$lib/shared/livetv-m3u';

const NO_STORE = { 'cache-control': 'no-store' } as const;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function fail(status: number, code: string, message: string): Response {
  return json({ ok: false, error: { code, message } }, { status, headers: NO_STORE });
}

/**
 * Turns a typed LivetvSourceFetchError into an ACTIONABLE admin message that
 * always names the HTTP status (when there is one) and the HOST, so "blocked"
 * (403 walls, browser-only hosts) is distinguishable from "bad playlist
 * format" (HTML instead of M3U) and from plain network failures. The host is
 * the ORIGIN ONLY (requestedOrigin) — no path, no query, no response body.
 */
function describeFetchError(error: LivetvSourceFetchError): string {
  const host = error.requestedOrigin ?? 'the playlist host';
  switch (error.kind) {
    case 'http_error': {
      const status = error.httpStatus ?? 'unknown';
      if (status === 403 || status === 503) {
        return `This playlist refused the request (HTTP ${status} from ${host}). The host only serves its own app or browser — it cannot be fetched from here.`;
      }
      if (status === 429) {
        return `The playlist host rate-limited us (HTTP 429 from ${host}). Try again in a minute.`;
      }
      if (status === 404) {
        return `The playlist URL no longer exists (HTTP 404 from ${host}). Check the URL in the Edit sheet.`;
      }
      return `The playlist host answered HTTP ${status} (${host}). The URL may be wrong, or the host may be blocking server fetches.`;
    }
    case 'unsupported_media_type':
      return `The host returned an HTML page instead of a playlist (${host}). That is usually a login wall or a bad URL — open the URL in a browser to check what it actually serves.`;
    case 'too_large':
      return 'The playlist exceeds the 8 MB download budget. Use the Upload tab with a trimmed file instead.';
    case 'timeout':
      return 'The playlist host did not answer in time (18 s budget). Try again — if it keeps failing, the host may be down.';
    case 'blocked_url':
      return 'The playlist URL points at a network location that is not allowed (private/metadata addresses are blocked).';
    case 'invalid_url':
      return 'The playlist URL is not a valid https URL. Fix it in the Edit sheet.';
    case 'network':
      return `The playlist host could not be reached (${host}). DNS, TLS or the host itself failed.`;
    default:
      return `The playlist could not be downloaded from ${host}.`;
  }
}

export const POST: RequestHandler = async ({ request, locals }) => {
  const verdict = checkRateLimit('livetvAdminFetchPlaylist', clientIdentity(request.headers, locals.user?.id));
  if (!verdict.allowed) {
    return json(
      { ok: false, error: { code: RATE_LIMITED_ERROR_CODE, message: RATE_LIMITED_MESSAGE } },
      { status: 429, headers: { ...NO_STORE, 'retry-after': String(verdict.retryAfterSeconds) } }
    );
  }

  try {
    await requireAdmin(locals, { redirectTo: '/admin/system/livetv' });
  } catch {
    return fail(403, 'FORBIDDEN', 'Admin access is required.');
  }

  const parsed = await readJsonBody<{ sourceId?: unknown }>(request);
  if (!parsed.ok) return fail(parsed.status, 'INVALID_REQUEST', parsed.message);
  const sourceId = parsed.value?.sourceId;
  if (typeof sourceId !== 'string' || !UUID_RE.test(sourceId)) {
    return fail(400, 'INVALID_REQUEST', 'sourceId must be a UUID.');
  }

  // The URL comes from the REGISTRY, never from the request (not a proxy).
  const supabase = createSupabaseAdminClient();
  const { data: sourceRow, error: sourceError } = await supabase
    .from('livetv_sources')
    .select('id,source_type,config')
    .eq('id', sourceId)
    .maybeSingle();
  if (sourceError) return fail(500, 'DB_ERROR', 'The source could not be read.');
  if (!sourceRow) return fail(404, 'NOT_FOUND', 'This source no longer exists.');
  if (sourceRow.source_type !== 'm3u_playlist') {
    return fail(400, 'INVALID_SOURCE_TYPE', 'Fetch & Save only applies to M3U playlist sources.');
  }
  const playlistUrl =
    typeof (sourceRow.config as Record<string, unknown> | null)?.playlistUrl === 'string'
      ? ((sourceRow.config as Record<string, unknown>).playlistUrl as string).trim()
      : '';
  if (!playlistUrl || playlistUrl === 'uploaded_file') {
    return fail(400, 'NO_PLAYLIST_URL', 'This source was uploaded from a file — use "Replace File" instead.');
  }

  // Bounded, SSRF-guarded download with the browser-shaped header set.
  try {
    const document = await fetchLivetvSourceText(playlistUrl);
    const chunks = splitM3uIntoChunks(document.text, 20);
    if (chunks.length === 0) {
      return fail(422, 'EMPTY_PLAYLIST', 'The playlist had no channels — nothing to save.');
    }
    return json({ ok: true, chunks, count: chunks.length, bytes: document.text.length }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof LivetvSourceFetchError) {
      console.warn(
        `[livetv fetch-playlist] source=${sourceId} kind=${error.kind} status=${error.httpStatus ?? '-'} origin=${error.requestedOrigin ?? '-'}`
      );
      return fail(502, error.kind.toUpperCase(), describeFetchError(error));
    }
    console.warn('[livetv fetch-playlist] unexpected failure', error);
    return fail(500, 'UNEXPECTED', 'The playlist could not be downloaded. Try again.');
  }
};
