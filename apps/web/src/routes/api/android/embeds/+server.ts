import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { createSupabaseAdminClient } from '$lib/server/supabase/admin';
import { assertAdultDownloadAllowed, downloaderContentId } from '$lib/server/content/adult-guard';
import type { ContentType } from '$lib/server/content/types';
import { getDetail } from '$lib/server/content/service';
import { normalizeContentIdentifiers } from '$lib/server/resolver/identifiers';
import { templateForContext, resolveTemplate } from '$lib/server/resolver/template';
import {
  allowedEmbedOriginsFromCapabilities,
  allowDynamicEmbedOriginsFromCapabilities,
  validatePlaybackUrl,
} from '$lib/server/resolver/safe-url';
import { ResolverError } from '$lib/server/resolver/errors';
import { VIDSRC_SCRAPE_ADAPTER_ID } from '$lib/server/resolver/vidsrc-scrape';
import type { IntegrationType } from '$lib/server/streaming/types';
import type { Json } from '$lib/server/supabase/database.types';
import type { ResolverContext, ResolverRequest, TrustedResolutionConfig } from '$lib/server/resolver/types';
import { RATE_LIMITED_ERROR_CODE, RATE_LIMITED_MESSAGE, checkRateLimit, clientIdentity } from '$lib/server/http/rate-limit';

// ============================================================
// GET /api/android/embeds — ANDROID PHASE 3 (Part A, embed fallback).
//
//   GET /api/android/embeds?type=movie&tmdbId=27205
//   GET /api/android/embeds?type=series&tmdbId=1396&season=1&episode=2
//
// The public streaming config deliberately does NOT expose templates, so the
// native app cannot build embed URLs itself. This endpoint resolves the
// Mavero-managed EMBED sources (Boron, Mercury, Vibranium, …) for one title
// and returns ready-to-load URLs for the app's WebView fallback player.
//
// Reuse, not re-invention:
//   * params validate EXACTLY like /api/android/streams (safe ints,
//     season/episode 1..10000 required for non-movies);
//   * the source list is the SAME trusted list the resolver's fallback
//     walker loads (streaming_sources + streaming_providers, ordering ASC —
//     the admin-controlled order the web source sheet shows);
//   * URL construction goes through the EXISTING resolveTemplate() /
//     templateForContext() pair, and identifiers come from the SAME
//     normalizeContentIdentifiers() lookup the resolver/android streams use;
//   * the playback boundary is the SAME validatePlaybackUrl('embed') gate
//     the resolver applies (https-only, no credentials, no private hosts,
//     effective embed-origin allowlist + dynamic-origins opt-in).
//
// A source whose template cannot be resolved (missing template, missing
// identifier, boundary rejection) is SKIPPED — never a crash, never a
// placeholder URL.
//
// AUTH/guards mirror /api/android/streams: guests allowed, per-identity rate
// limit (own additive bucket), Adult Mode non-disclosing 404, `no-store`.
// ============================================================

const NO_STORE = { 'cache-control': 'no-store' } as const;

const INVALID_REQUEST_MESSAGE = 'The Android embeds request is invalid.';

/** Hard response cap (the app walks the list front-to-back). */
const MAX_EMBEDS = 20;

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

function capabilitiesResultType(capabilities: Json): string | undefined {
  return capabilities && typeof capabilities === 'object' && !Array.isArray(capabilities)
    ? typeof (capabilities as { result_type?: Json }).result_type === 'string'
      ? ((capabilities as { result_type: string }).result_type)
      : undefined
    : undefined;
}

/**
 * The template-driven integration types — exactly the adapters whose
 * playback URL IS the resolved template (mirrors createDefaultAdapters()).
 * Scraper-backed sources (DirectStream / vidsrc-scrape adapter) are skipped:
 * their real playback URL comes from a scrape, not the template, so a
 * template URL would be a lie.
 */
const TEMPLATE_INTEGRATION_TYPES = new Set<string>(['template', 'embed', 'direct']);

export const GET: RequestHandler = async ({ url, request, locals, cookies }) => {
  const mediaType = url.searchParams.get('type');
  const tmdbId = url.searchParams.get('tmdbId')?.trim() ?? '';
  const seasonRaw = url.searchParams.get('season');
  const episodeRaw = url.searchParams.get('episode');
  const season = seasonRaw === null ? undefined : Number(seasonRaw);
  const episode = episodeRaw === null ? undefined : Number(episodeRaw);

  // 1. Request validation — byte-for-byte the /api/android/streams rules.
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

  // 2. Bounded per-identity rate limit — SEPARATE additive bucket (the
  //    endpoint is cheap: one DB read + one content lookup — no upstream
  //    fan-out — so a lighter ceiling than streams is honest).
  const rateVerdict = checkRateLimit('androidEmbeds', clientIdentity(request.headers, locals.user?.id));
  if (!rateVerdict.allowed) {
    return json(
      { ok: false, error: { code: RATE_LIMITED_ERROR_CODE, message: RATE_LIMITED_MESSAGE } },
      { status: 429, headers: { 'cache-control': 'no-store', 'retry-after': String(rateVerdict.retryAfterSeconds) } }
    );
  }

  // 3. Adult Mode at the server boundary — the SAME non-disclosing 404 guard
  //    the streams route runs (never swallowed by the catch below).
  const contentId = downloaderContentId(mediaType, tmdbId);
  try {
    await assertAdultDownloadAllowed(locals.supabase, locals.user, cookies, mediaType, contentId);
  } catch {
    return json({ ok: false, error: { code: 'NOT_FOUND', message: 'Not found.' } }, { status: 404, headers: NO_STORE });
  }

  try {
    // 4. Content identifiers through the CANONICAL pipeline (getDetail →
    //    normalizeContentIdentifiers) — the same lookup the resolver and the
    //    android streams service use, so {imdb_id} templates resolve exactly
    //    like they do on the web.
    const content = await getDetail(mediaType, contentId);
    // Resolver contract: 'anime' normalizes to the SERIES provider pipeline
    // (anime IS TMDB TV) — the same normalization parseResolverRequest does.
    const resolverMediaType: 'movie' | 'series' = mediaType === 'movie' ? 'movie' : 'series';

    // 5. The trusted source list — the SAME shape/order the resolver's
    //    fallback walker loads: enabled + public + active (the web source
    //    sheet's eligibility), ordering ASC then name ASC.
    const admin = createSupabaseAdminClient();
    const sourceResult = await admin
      .from('streaming_sources')
      .select('*')
      .eq('enabled', true)
      .eq('visibility', 'public')
      .in('status', ['active', 'experimental', 'maintenance'])
      .order('ordering', { ascending: true })
      .order('name', { ascending: true })
      .limit(200);
    if (sourceResult.error) throw new ResolverError('INTERNAL_RESOLUTION_ERROR', sourceResult.error);

    const providerIds = [...new Set((sourceResult.data ?? []).map((source) => source.provider_id))];
    const providerResult = providerIds.length
      ? await admin
          .from('streaming_providers')
          .select('*')
          .in('id', providerIds)
          .eq('enabled', true)
          .in('status', ['active', 'experimental', 'maintenance'])
          .limit(200)
      : { data: [], error: null };
    if (providerResult.error) throw new ResolverError('INTERNAL_RESOLUTION_ERROR', providerResult.error);
    const providers = new Map((providerResult.data ?? []).map((provider) => [provider.id, provider]));

    const embeds: Array<{ id: string; name: string; slug: string; url: string; icon: string | null; badge: string | null }> = [];
    for (const source of sourceResult.data ?? []) {
      if (embeds.length >= MAX_EMBEDS) break;
      const provider = providers.get(source.provider_id);
      if (!provider) continue;

      // Scraper-backed providers resolve through a scrape adapter, not the
      // template — a template URL would NOT be the real playback page.
      if (provider.adapter_id === VIDSRC_SCRAPE_ADAPTER_ID) continue;

      // Only template-driven integration types can produce a template URL.
      const integrationType = (source.integration_type ?? provider.integration_type) as IntegrationType | null;
      if (!integrationType || !TEMPLATE_INTEGRATION_TYPES.has(integrationType)) continue;

      // Embed-type ONLY — skip DirectStream and every direct source
      // (mirrors resultTypeFromCapabilities: source OR provider 'direct').
      if (capabilitiesResultType(source.capabilities) === 'direct') continue;
      if (capabilitiesResultType(provider.capabilities) === 'direct') continue;

      const request: ResolverRequest = {
        sourceId: source.id,
        contentId,
        mediaType: resolverMediaType,
        ...(season !== undefined ? { season } : {}),
        ...(episode !== undefined ? { episode } : {}),
      };
      const config: TrustedResolutionConfig = { provider, source };
      const context: ResolverContext = {
        request,
        content,
        identifiers: normalizeContentIdentifiers(content, request),
        config,
      };

      // resolveTemplate throws (missing template, missing identifier,
      // invalid placeholder) and validatePlaybackUrl throws on the
      // playback boundary — a failed source is SKIPPED, never surfaced
      // as a broken URL.
      try {
        const resolved = resolveTemplate(templateForContext(context), context);
        const safeUrl = validatePlaybackUrl(
          resolved,
          'embed',
          [
            ...allowedEmbedOriginsFromCapabilities(provider.capabilities as Json),
            ...allowedEmbedOriginsFromCapabilities(source.capabilities as Json),
          ],
          allowDynamicEmbedOriginsFromCapabilities(provider.capabilities as Json) ||
            allowDynamicEmbedOriginsFromCapabilities(source.capabilities as Json),
        );
        embeds.push({
          id: source.id,
          name: source.name,
          slug: source.slug,
          url: safeUrl,
          icon: source.icon ?? null,
          badge: source.badge ?? null,
        });
      } catch (error) {
        console.info(
          `[AndroidEmbeds] source skipped slug=${source.slug} reason=${error instanceof ResolverError ? error.code : 'UNKNOWN'}`
        );
      }
    }

    return json({ ok: true, embeds }, { headers: NO_STORE });
  } catch (error) {
    console.warn('[AndroidEmbeds] resolution failed', error instanceof ResolverError ? error.code : error);
    const invalid = error instanceof ResolverError && error.code === 'INVALID_REQUEST';
    return json(
      {
        ok: false,
        error: {
          code: invalid ? 'INVALID_REQUEST' : 'RESOLUTION_UNAVAILABLE',
          message: invalid ? INVALID_REQUEST_MESSAGE : 'Embed resolution is temporarily unavailable.',
        },
      },
      { status: invalid ? 400 : 503, headers: NO_STORE },
    );
  }
};
