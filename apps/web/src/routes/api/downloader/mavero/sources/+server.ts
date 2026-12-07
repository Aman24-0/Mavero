import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { listAddonDownloadTargets } from '$lib/server/streaming/stremio/addon-download-service';
import { StreamServiceError } from '$lib/server/streaming/stremio/stream-errors';
import { getGlobalSourceOrder } from '$lib/server/downloader/source-order';
import { rankUnifiedSources, type UnifiedSourceView } from '$lib/shared/unified-downloader';
import { assertAdultDownloadAllowed } from '$lib/server/content/adult-guard';
import type { ContentType } from '$lib/server/content/types';
import { RATE_LIMITED_ERROR_CODE, RATE_LIMITED_MESSAGE, checkRateLimit, clientIdentity } from '$lib/server/http/rate-limit';

/**
 * UNIFIED MAVERO DOWNLOADER — merged source list endpoint.
 *
 *   GET /api/downloader/mavero/sources?mediaType=movie&contentId=movie-123&tmdbId=123
 *   GET /api/downloader/mavero/sources?mediaType=series&contentId=series-94605&tmdbId=94605&season=1&episode=2
 *
 * Returns the merged, globally ranked source list for the unified Mavero
 * Downloader panel:
 *
 *     { ok: true, sources: [{ kind: 'addon', id, name, position }] }
 *
 * Phase 2 (2026-12-08, large-removal): the CloudStream Extension feature was
 * removed entirely. The endpoint now returns ONLY add-on (Stremio) sources.
 * The `extensionTabs` argument to rankUnifiedSources is permanently `[]`; the
 * `plugin` kind still exists in the shared type for backward compatibility but
 * is never produced. `consideredExtensions` is always 0 and
 * `extensionCatalogFailed` is never emitted.
 *
 * SECURITY CONTRACT (unchanged):
 *   * only safe display metadata crosses the wire — no manifest URLs, no auth tokens;
 *   * validation → rate limit (own bucket) → Adult Mode guard run BEFORE catalog access;
 *   * `no-store` — enable/ordering state must stay fresh;
 *   * the browser never executes provider code; every resolution stays server-side.
 */

const NO_STORE = { 'cache-control': 'no-store' } as const;

const INVALID_REQUEST_MESSAGE = 'The Mavero Downloader request is invalid.';

function validMediaType(value: string | null): value is ContentType {
  return value === 'movie' || value === 'series' || value === 'anime';
}

/** Season/episode bounds (audit API-17 convention): 1..10000 safe integers. */
function validEpisodeContext(value: number | undefined): boolean {
  if (value === undefined) return true;
  return Number.isSafeInteger(value) && value >= 1 && value <= 10000;
}

export const GET: RequestHandler = async ({ url, request, locals, cookies }) => {
  const mediaType = url.searchParams.get('mediaType');
  const contentId = url.searchParams.get('contentId')?.trim() ?? '';
  const tmdbId = url.searchParams.get('tmdbId')?.trim() ?? '';
  const seasonRaw = url.searchParams.get('season');
  const episodeRaw = url.searchParams.get('episode');
  const season = seasonRaw === null ? undefined : Number(seasonRaw);
  const episode = episodeRaw === null ? undefined : Number(episodeRaw);

  if (!validMediaType(mediaType) || !contentId || contentId.length > 200 || !tmdbId || tmdbId.length > 50) {
    return json(
      { ok: false, error: { code: 'INVALID_REQUEST', message: INVALID_REQUEST_MESSAGE } },
      { status: 400, headers: NO_STORE },
    );
  }
  if (!validEpisodeContext(season) || !validEpisodeContext(episode)) {
    return json(
      { ok: false, error: { code: 'INVALID_REQUEST', message: INVALID_REQUEST_MESSAGE } },
      { status: 400, headers: NO_STORE },
    );
  }
  if (mediaType === 'movie' && (season !== undefined || episode !== undefined)) {
    return json(
      { ok: false, error: { code: 'INVALID_REQUEST', message: INVALID_REQUEST_MESSAGE } },
      { status: 400, headers: NO_STORE },
    );
  }
  if (mediaType !== 'movie' && (season === undefined || episode === undefined)) {
    return json(
      { ok: false, error: { code: 'INVALID_REQUEST', message: INVALID_REQUEST_MESSAGE } },
      { status: 400, headers: NO_STORE },
    );
  }

  // Bounded per-identity rate limit — SEPARATE bucket from the addon endpoint.
  const rateVerdict = checkRateLimit('downloaderUnifiedSources', clientIdentity(request.headers, locals.user?.id));
  if (!rateVerdict.allowed) {
    return json({ ok: false, error: { code: RATE_LIMITED_ERROR_CODE, message: RATE_LIMITED_MESSAGE } }, { status: 429, headers: { 'cache-control': 'no-store', 'retry-after': String(rateVerdict.retryAfterSeconds) } });
  }
  // Adult Mode enforced at the server boundary (non-disclosing 404; runs
  // BEFORE catalog access — never swallowed by the catch below).
  await assertAdultDownloadAllowed(locals.supabase, locals.user, cookies, mediaType, contentId);

  // Lazily resolved admin client (the adult-guard pattern: the catalog tables
  // have no public read policy, so reads go through the service-role client).
  const { createSupabaseAdminClient } = await import('$lib/server/supabase/admin');
  const client = createSupabaseAdminClient();

  const requestContext = {
    mediaType,
    contentId,
    ...(season !== undefined ? { season } : {}),
    ...(episode !== undefined ? { episode } : {}),
  };

  // Add-on (Stremio) catalog. A failed catalog contributes ZERO sources
  // (honest degradation: the panel shows the add-on kind's unavailable
  // state; never a global 503).
  let addonTabs: Array<{ addonId: string; addonName: string }> = [];
  let consideredAddons = 0;
  try {
    const result = await listAddonDownloadTargets(client, requestContext);
    addonTabs = result.tabs.map((tab) => ({ addonId: tab.addonId, addonName: tab.addonName }));
    consideredAddons = result.consideredAddons;
  } catch (error) {
    if (error instanceof StreamServiceError && error.code === 'INVALID_REQUEST') {
      return json(
        { ok: false, error: { code: 'INVALID_REQUEST', message: INVALID_REQUEST_MESSAGE } },
        { status: 400, headers: NO_STORE },
      );
    }
    console.warn('[MaveroDownloader/sources] addon catalog failed', error instanceof StreamServiceError ? error.code : error);
  }

  // Phase 2: the CloudStream extension catalog is gone. The extension tabs
  // are permanently empty; consideredExtensions stays 0.
  const extensionTabs: Array<{ extensionId: string; extensionName: string; canonicalKey: string }> = [];
  const consideredExtensions = 0;

  // The persisted global order (degrades to [] pre-migration — the
  // deterministic fallback ordering applies).
  let order: Array<{ sourceKey: string; position: number }> = [];
  try {
    order = await getGlobalSourceOrder(client);
  } catch (error) {
    console.warn('[MaveroDownloader/sources] global order lookup failed', error instanceof Error ? error.message : error);
  }

  const sources: UnifiedSourceView[] = rankUnifiedSources(addonTabs, extensionTabs, order);

  return json(
    {
      ok: true,
      sources,
      consideredAddons,
      consideredExtensions,
      ...(addonTabs.length === 0 && consideredAddons > 0 ? { addonCatalogFailed: true } : {}),
    },
    { headers: NO_STORE },
  );
};
