import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { resolveAndroidStreams } from '$lib/server/streaming/stremio/android-streams-service';
import { StreamServiceError } from '$lib/server/streaming/stremio/stream-errors';
import { createSupabaseAdminClient } from '$lib/server/supabase/admin';
import { assertAdultDownloadAllowed, downloaderContentId } from '$lib/server/content/adult-guard';
import type { ContentType } from '$lib/server/content/types';
import { RATE_LIMITED_ERROR_CODE, RATE_LIMITED_MESSAGE, checkRateLimit, clientIdentity } from '$lib/server/http/rate-limit';

// ============================================================
// GET /api/android/streams — ANDROID PHASE 1 (native app).
//
//   GET /api/android/streams?type=movie&tmdbId=27205
//   GET /api/android/streams?type=series&tmdbId=1396&season=1&episode=1
//
// Resolves the DIRECT (non-torrent) streams of every enabled Stremio addon
// for one title, in the fixed contract shape the native ExoPlayer consumes.
// Reuses the EXISTING downloader addon pipeline (see android-streams-service)
// and the SAME server guards as the downloader routes:
//
//   * bounded per-identity rate limit (own bucket — additive-only convention);
//   * Phase 10 adult guard: a centrally classified adult title is a
//     NON-DISCLOSING 404 for unauthorized callers;
//   * `no-store` — resolution state must stay fresh;
//   * the server fetches ONLY addon stream LIST endpoints; the media URLs go
//     to the app verbatim (NOT proxied) — the app sends the addon-supplied
//     headers itself.
//
// AUTH: guests are allowed (guest playback is a Phase 1 product decision).
// A signed-in app request carries `Authorization: Bearer <token>` — resolved
// additively by the server hook; the rate limit and adult guard then key off
// the user identity exactly like the web app.
// ============================================================

const NO_STORE = { 'cache-control': 'no-store' } as const;

const INVALID_REQUEST_MESSAGE = 'The Android streams request is invalid.';

function validMediaType(value: string | null): value is ContentType {
  return value === 'movie' || value === 'series' || value === 'anime';
}

/** Bounded TMDB id: digits only, 1..12 digits (safe-integer range). */
function validTmdbId(value: string): boolean {
  return /^\d{1,12}$/.test(value) && Number(value) >= 1 && Number.isSafeInteger(Number(value));
}

/** Season/episode bounds (audit API-17 convention): 1..10000 safe integers. */
function validEpisodeContext(value: number | undefined): boolean {
  if (value === undefined) return true;
  return Number.isSafeInteger(value) && value >= 1 && value <= 10000;
}

export const GET: RequestHandler = async ({ url, request, locals, cookies }) => {
  const mediaType = url.searchParams.get('type');
  const tmdbId = url.searchParams.get('tmdbId')?.trim() ?? '';
  const seasonRaw = url.searchParams.get('season');
  const episodeRaw = url.searchParams.get('episode');
  const season = seasonRaw === null ? undefined : Number(seasonRaw);
  const episode = episodeRaw === null ? undefined : Number(episodeRaw);

  if (!validMediaType(mediaType) || !validTmdbId(tmdbId)) {
    return json({ ok: false, error: { code: 'INVALID_REQUEST', message: INVALID_REQUEST_MESSAGE } }, { status: 400, headers: NO_STORE });
  }
  if (!validEpisodeContext(season) || !validEpisodeContext(episode)) {
    return json({ ok: false, error: { code: 'INVALID_REQUEST', message: INVALID_REQUEST_MESSAGE } }, { status: 400, headers: NO_STORE });
  }
  if (mediaType === 'movie' && (season !== undefined || episode !== undefined)) {
    return json({ ok: false, error: { code: 'INVALID_REQUEST', message: INVALID_REQUEST_MESSAGE } }, { status: 400, headers: NO_STORE });
  }
  if (mediaType !== 'movie' && (season === undefined || episode === undefined)) {
    return json({ ok: false, error: { code: 'INVALID_REQUEST', message: INVALID_REQUEST_MESSAGE } }, { status: 400, headers: NO_STORE });
  }

  // Bounded per-identity rate limit — SEPARATE bucket (androidStreams), the
  // same 10/min ceiling class as the downloader batch (same upstream cost).
  const rateVerdict = checkRateLimit('androidStreams', clientIdentity(request.headers, locals.user?.id));
  if (!rateVerdict.allowed) {
    return json(
      { ok: false, error: { code: RATE_LIMITED_ERROR_CODE, message: RATE_LIMITED_MESSAGE } },
      { status: 429, headers: { 'cache-control': 'no-store', 'retry-after': String(rateVerdict.retryAfterSeconds) } }
    );
  }

  // The canonical downloader content id ("<type>-<tmdbId>") + Adult Mode
  // enforced at the server boundary (non-disclosing 404; runs BEFORE any
  // catalog access — never swallowed by the catch below).
  const contentId = downloaderContentId(mediaType, tmdbId);
  await assertAdultDownloadAllowed(locals.supabase, locals.user, cookies, mediaType, contentId);

  try {
    const result = await resolveAndroidStreams(createSupabaseAdminClient(), {
      mediaType,
      contentId,
      ...(season !== undefined ? { season } : {}),
      ...(episode !== undefined ? { episode } : {}),
    });
    return json({ ok: true, addons: result.addons, streams: result.streams }, { headers: NO_STORE });
  } catch (error) {
    console.warn('[AndroidStreams] resolution failed', error instanceof StreamServiceError ? error.code : error);
    const invalid = error instanceof StreamServiceError && error.code === 'INVALID_REQUEST';
    return json(
      {
        ok: false,
        error: {
          code: invalid ? 'INVALID_REQUEST' : 'RESOLUTION_UNAVAILABLE',
          message: invalid ? INVALID_REQUEST_MESSAGE : 'Stream resolution is temporarily unavailable.',
        },
      },
      { status: invalid ? 400 : 503, headers: NO_STORE },
    );
  }
};
