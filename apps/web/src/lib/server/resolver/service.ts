import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { env } from '$env/dynamic/private';
import { env as publicEnv } from '$env/dynamic/public';
import { getDetail } from '$lib/server/content/service';
import type { Database } from '$lib/server/supabase/database.types';
import type { NormalizedMediaItem } from '$lib/server/content/types';
import { resolveSourceFromConfig, adapterFor } from './core';
import { ResolverError, asResolverError } from './errors';
import { parseResolverRequest } from './identifiers';
import { DEFAULT_FALLBACK_MAX_ATTEMPTS, resolveWithBoundedFallback, type FallbackAttempt, type FallbackCandidate } from './fallback';
// MAVP-5 (RC-3): the requested-source primary attempt reuses the walker's
// eligibility gates — the deterministic negative cache and the transient-
// failure provider cooldown — so a primary attempt follows exactly the same
// skip/record policy the fallback walk applies to every candidate.
import { getCachedNegative, setCachedNegative, negativeCacheKey, isCacheableNegative } from './negative-cache';
import { isProviderEligible, isProbeDue, recordProviderSuccess, recordProviderFailure, isTransientFailure } from './provider-cooldown';
import { createResolutionDeadline, RESOLVER_OVERALL_DEADLINE_MS } from './deadline';
import { rankProviderSourceList } from './ranking';
import { createBoundedHealthScheduler, loadSourceHealthMap, type BoundedHealthScheduler } from '$lib/server/streaming/health-service';
// Phase 4b: the default-source ordering functions are no longer used by the
// resolver (the default-source concept was removed). The module is kept for
// backward compat; the functions are no-ops when defaultSourceId is absent.
import type { ResolverDependencies, ResolverRequest, TrustedResolutionConfig } from './types';


export { RESOLVER_OVERALL_DEADLINE_MS } from './deadline';

export type ResolverClient = SupabaseClient<Database>;

/**
 * 2026-12-26 — EMBED-FIRST FAST PHASE (Part A of the embed playback fixes).
 *
 * Resolves ONLY the requested source, and ONLY when that source's own
 * adapter is a zero-network template adapter (integration types 'template',
 * 'direct', 'embed' — the provider templates render by string substitution
 * and return instantly). The DirectStream fan-out (vidstream / vidmovies /
 * vidgrid — the 'api'/'vidsrc-scrape' adapters) is NEVER attempted here, and
 * neither is the fallback walk: those belong to the slow phase (the existing
 * full `resolveSource` call, which stays unchanged).
 *
 * Contract:
 *   * Returns the resolved SourceResult when the requested source is a
 *     template and resolves cleanly — the player mounts the embed iframe
 *     the moment this lands (target < ~1s from pressing Play, instant on
 *     switching to another embed source).
 *   * Returns null — NOT an error — whenever the fast phase does not apply
 *     or does not succeed in time: a non-template requested source (e.g.
 *     the forced `ds` DirectStream code), an ineligible/disabled source, a
 *     cached negative outcome, a template failure, or the phase deadline
 *     firing. The caller answers with a `pending` marker and the player
 *     waits for the slow phase (the full resolve), which stays authoritative.
 *
 * Kept deliberately gate-for-gate with the primary attempt of `resolveSource`:
 * eligibility (provider enabled + status active, source enabled + public) and
 * the deterministic negative cache. The transient-failure provider cooldown
 * is intentionally NOT consulted — a template resolution never contacts the
 * provider's API, so a cooldown for a network adapter says nothing about it.
 * The bounded deadline is much tighter than the overall resolver deadline
 * (4s): any resolve that needs longer is by definition not the instant path.
 */
const EMBED_FAST_DEADLINE_MS = 4_000;

export async function resolveEmbedFast(
  client: ResolverClient,
  input: unknown,
  dependencies: ResolverDependencies = {},
): Promise<import('./types').SourceResult | null> {
  const request = parseResolverRequest(input);
  const config = await (dependencies.loadConfig ?? ((value: ResolverRequest) => loadTrustedConfig(client, value)))(request);

  // Same eligibility gates as the resolver's primary attempt: a disabled or
  // hidden source must never resolve through the fast phase either.
  const eligible = config.provider.enabled && config.source.enabled && config.source.visibility === 'public';
  if (!eligible) return null;

  // The negative cache is in-memory and exact per (source, content, season,
  // episode): a cached not-found/unsupported outcome is not re-attempted.
  const negativeKey = negativeCacheKey({
    sourceId: config.source.id,
    contentId: request.contentId,
    mediaType: request.mediaType,
    season: request.season,
    episode: request.episode,
  });
  if (getCachedNegative(negativeKey)) return null;

  // Template-only: the adapter the full resolve would pick must be a
  // zero-network template adapter. Anything else (api / custom / the
  // vidsrc-scrape DirectStream fan-out) → null → the caller answers
  // `pending` and the player waits for the slow phase.
  const adapter = adapterFor(config, dependencies);
  const integrationType = adapter?.integrationType;
  if (!adapter || (integrationType !== 'template' && integrationType !== 'direct' && integrationType !== 'embed')) return null;

  const deadline = createResolutionDeadline(EMBED_FAST_DEADLINE_MS);
  try {
    const content = await deadline.guard((dependencies.loadContent ?? loadContent)(request));
    return await deadline.guard(resolveSourceFromConfig(request, config, content, dependencies));
  } catch {
    // ANY fast-phase failure (template error, deadline, unavailable content)
    // degrades to "no instant embed" — never an error response. The slow
    // phase owns the authoritative outcome and its error reporting.
    return null;
  } finally {
    deadline.dispose();
  }
}

/** MAVP-5 (RC-3): the primary attempt accepts exactly the walker's usable shapes. */
function isPrimaryResultUsable(result: { type: string; url?: string | null }): boolean {
  return result.type === 'direct' || result.type === 'embed' ? Boolean(result.url) : false;
}

function unavailableError(): ResolverError {
  return new ResolverError('RESOLUTION_UNAVAILABLE');
}

function serviceClient(): ResolverClient {
  const supabaseUrl = publicEnv.PUBLIC_SUPABASE_URL;
  const serviceRoleKey = env.PRIVATE_SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceRoleKey) throw new ResolverError('RESOLUTION_UNAVAILABLE');
  return createClient<Database>(supabaseUrl, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }, global: { fetch } }) as ResolverClient;
}

async function loadTrustedConfig(client: ResolverClient, request: ResolverRequest): Promise<TrustedResolutionConfig> {
  const trustedClient = serviceClient();
  const sourceResult = await trustedClient.from('streaming_sources').select('*').eq('id', request.sourceId).limit(1).maybeSingle();
  if (sourceResult.error) throw new ResolverError('INTERNAL_RESOLUTION_ERROR', sourceResult.error);
  if (!sourceResult.data) throw new ResolverError('SOURCE_NOT_FOUND');

  const providerResult = await trustedClient.from('streaming_providers').select('*').eq('id', sourceResult.data.provider_id).limit(1).maybeSingle();
  if (providerResult.error) throw new ResolverError('INTERNAL_RESOLUTION_ERROR', providerResult.error);
  if (!providerResult.data) throw new ResolverError('PROVIDER_NOT_FOUND');

  return { provider: providerResult.data, source: sourceResult.data };
}

async function loadTrustedFallbackCandidates(primary: TrustedResolutionConfig): Promise<FallbackCandidate[]> {
  const trustedClient = serviceClient();
  const sourceResult = await trustedClient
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
  if (!providerIds.length) return [{ config: primary }];
  const providerResult = await trustedClient
    .from('streaming_providers')
    .select('*')
    .in('id', providerIds)
    .eq('enabled', true)
    .in('status', ['active', 'experimental', 'maintenance'])
    .limit(200);
  if (providerResult.error) throw new ResolverError('INTERNAL_RESOLUTION_ERROR', providerResult.error);

  const providers = new Map((providerResult.data ?? []).map((provider) => [provider.id, provider]));
  const candidates: FallbackCandidate[] = [];
  const seen = new Set<string>();
  for (const source of sourceResult.data ?? []) {
    const provider = providers.get(source.provider_id);
    if (!provider || seen.has(source.id)) continue;
    seen.add(source.id);
    candidates.push({ config: { provider, source } });
  }
  if (!seen.has(primary.source.id)) candidates.unshift({ config: primary });
  return candidates.length ? candidates : [{ config: primary }];
}

async function loadContent(request: ResolverRequest): Promise<NormalizedMediaItem> {
  try {
    // All content IDs now come from TMDB (movie-{tmdbId}, series-{tmdbId},
    // or anime-{tmdbId} for the legacy /anime/ route). The content type
    // passed to getDetail matches request.mediaType, which is always
    // 'movie', 'series', or (rarely, for legacy deep links) 'anime'.
    // Anime content is backed by TMDB TV — getDetail('anime', id) maps
    // internally to the TMDB /tv/{id} endpoint.
    return await getDetail(request.mediaType, request.contentId);
  } catch (error) {
    throw new ResolverError('RESOLUTION_UNAVAILABLE', error);
  }
}

/**
 * 2026-12-02 — alert helper. The resolve request carries the OPAQUE source id, so
 * an operator-facing alert showed a uuid instead of a source name. This resolves
 * it against the trusted config, best-effort, and is only ever called on the
 * ERROR path (never on a successful playback).
 */
export async function loadTrustedConfigForAlert(client: ResolverClient, input: unknown): Promise<string | null> {
  try {
    const request = parseResolverRequest(input);
    const config = await loadTrustedConfig(client, request);
    const wanted = request.sourceId;
    if (!wanted) return config.source.name ?? null;
    if (config.source.id === wanted || config.source.slug === wanted) return config.source.name ?? null;
    return null;
  } catch {
    return null;
  }
}

export async function resolveSource(client: ResolverClient, input: unknown, dependencies: ResolverDependencies = {}, sourceList?: TrustedResolutionConfig[]) {
  const request = parseResolverRequest(input);

  // Phase 1 (audit PRV-09): ONE overall resolver deadline. It complements
  // (never replaces) the existing per-operation timeouts: automatic
  // fallback cannot run indefinitely, every expensive phase is raced
  // against the deadline, expiry produces the TYPED RESOLUTION_TIMEOUT
  // error (504 — the existing resolver error convention, never a generic
  // exception), and losing operations are drained so stale results can
  // never overwrite later source results. Explicit source selection keeps
  // its deterministic ordering — the deadline bounds only its duration.
  const deadline = createResolutionDeadline(dependencies.deadlineMs ?? RESOLVER_OVERALL_DEADLINE_MS);

  try {
    const config = await deadline.guard((dependencies.loadConfig ?? ((value: ResolverRequest) => loadTrustedConfig(client, value)))(request));
    const content = await deadline.guard((dependencies.loadContent ?? loadContent)(request));
    if (request.allowFallback === false) {
      // Manual explicit source selection: deterministic, uncapped in
      // ordering — but still bounded by the overall deadline.
      const result = await deadline.guard(resolveSourceFromConfig(request, config, content, dependencies));
      return result;
    }

    const trustedClient = serviceClient();
    const skipHealthMutation = dependencies.skipHealthMutation === true;
    // Phase 4b: the defaultSourceId concept was removed — the resolver no longer
    // boosts a default source to the front of the candidate list. The requested
    // source is still attempted first (RC-3 primary), then health-ranked fallback.

    // Phase 1 (audit BL-6 / PRV-01): health bookkeeping is OFF the critical
    // path — writes are issued but no longer awaited per attempt, and the
    // final flush is bounded (see createBoundedHealthScheduler).
    const health: BoundedHealthScheduler | null = skipHealthMutation ? null : createBoundedHealthScheduler(trustedClient);

    // MAVP-5 (RC-3 — embed rendering delay): attempt the REQUESTED source
    // FIRST, before any fallback infrastructure is loaded. The previous flow
    // always ran `loadTrustedFallbackCandidates` (2 Supabase queries over up
    // to ~200 sources + providers) AND `loadSourceHealthMap` AND full ranking
    // BEFORE the first resolution attempt — pure serial overhead on the
    // critical path between the player's resolver request and the embed
    // iframe mount for every primary-source success. The requested source is
    // also what the client already selected (the admin default on the
    // initial path, the user's explicit choice on a resume path), so
    // attempting it first honors the existing selection contracts (Phase 2
    // default-first; Phase 4 "saved → default → health-ranked fallback").
    //
    // The attempt preserves the walker's eligibility gates for the requested
    // source: the deterministic negative cache (a cached not-found/unsupported
    // outcome for this exact source+content tuple is not re-attempted) and the
    // transient-failure provider cooldown (unless a probe is due). It ALSO
    // preserves the exact eligibility gates the ranking's eligible list has
    // always applied to a default attempt (provider enabled, source enabled,
    // public visibility): a disabled or hidden requested source is NOT
    // attempted here and gets NO primary health bookkeeping — the lazy
    // fallback pipeline below excludes it through the unchanged ranking,
    // exactly like the pre-MAVP-5 flow. On success the resolver returns
    // immediately — the fallback candidate list, the health map and the
    // ranking are NEVER loaded (that is the latency win). On failure the
    // full ranked fallback pipeline loads LAZILY below, with every existing
    // semantic preserved (bounded attempts, duplicate-provider skipping,
    // default-first ordering, negative cache, cooldowns, health
    // bookkeeping, deadline guards).
    const negativeKey = negativeCacheKey({
      sourceId: config.source.id,
      contentId: request.contentId,
      mediaType: request.mediaType,
      season: request.season,
      episode: request.episode,
    });
    const primaryEligible =
      config.provider.enabled && config.source.enabled && config.source.visibility === 'public';
    const cachedNegative = getCachedNegative(negativeKey);
    if (primaryEligible && !cachedNegative && !isProviderEligible(config.provider.id) && !isProbeDue(config.provider.id)) {
      health?.recordFailure(config.provider.id, config.source.id, unavailableError());
    } else if (primaryEligible && !cachedNegative) {
      try {
        const primaryResult = await deadline.guard(resolveSourceFromConfig(request, config, content, dependencies));
        if (!isPrimaryResultUsable(primaryResult)) throw unavailableError();
        health?.recordSuccess(config.provider.id, config.source.id);
        recordProviderSuccess(config.provider.id);
        return primaryResult;
      } catch (primaryError) {
        if (deadline.expired) throw primaryError;
        health?.recordFailure(config.provider.id, config.source.id, primaryError);
        const primaryResolverError = asResolverError(primaryError);
        if (isCacheableNegative(primaryResolverError.code)) {
          setCachedNegative(negativeKey, primaryResolverError.code, primaryResolverError.status);
        }
        if (isTransientFailure(primaryResolverError.code)) {
          recordProviderFailure(config.provider.id, primaryResolverError.code);
        }
      }
    }

    // LAZY fallback pipeline — reached only when the requested source failed
    // (or was gated out by the negative cache / cooldown). Everything below
    // is the pre-existing fallback behavior, unchanged.
    const orderedConfigs = sourceList?.length
      ? sourceList
      : dependencies.loadConfig
        ? [config]
        : (await loadTrustedFallbackCandidates(config)).map((candidate) => candidate.config);

    // Phase 4b: the default-first resolver policy was removed — the
    // default-source concept is gone. The candidate list is used in
    // health-ranked order directly (no ordered-default boost).

    try {
      // Build the full candidate list with ranking for fallback.
      const sortedConfigs = orderedConfigs;
      const healthMap = await deadline.guard(loadSourceHealthMap(trustedClient, sortedConfigs.map((candidate) => candidate.source.id)));
      const ranking = rankProviderSourceList(request, content, sortedConfigs, healthMap);

      // MAVP-5 (RC-3): the REQUESTED source was already attempted above (or
      // gated by the negative cache / provider cooldown). It must never be
      // re-attempted by the fallback walk.
      const alreadyAttemptedSourceIds = new Set<string>([config.source.id]);

      // Phase 4b: the ordered-default loop was removed — no default-source
      // boost. Health-ranked fallback is the primary resolution path.

      // Health-ranked fallback EXCLUDING every already-attempted source (the
      // requested source). No already-failed source gets a second attempt.
      const candidates: FallbackCandidate[] = ranking.eligible
        .filter((ranked) => !alreadyAttemptedSourceIds.has(ranked.config.source.id))
        .map((ranked) => ({ config: ranked.config, eligible: true }));
      const resolved = await resolveWithBoundedFallback(request, content, candidates, dependencies, {
        allowFallback: true,
        // Phase 1 (audit BL-6): automatic fallback is BOUNDED by the small
        // default cap — the candidate count (up to ~200 sources) no longer
        // scales the attempt budget. Manual explicit selection never
        // reaches this loop (handled above) and keeps its deterministic
        // single-source behavior.
        maxAttempts: DEFAULT_FALLBACK_MAX_ATTEMPTS,
        avoidDuplicateProviders: true,
        isEligible: async (candidate) => {
          // Deadline checkpoint between attempts: once the overall budget
          // expires, no further attempt starts (typed error, loop aborts).
          deadline.throwIfExpired();
          return candidate.eligible !== false;
        },
        onSuccess: health
          ? (candidate) => {
              health.recordSuccess(candidate.config.provider.id, candidate.config.source.id);
              // Non-async on purpose: the write starts but does NOT block
              // the fallback loop (Phase 1, audit BL-6 / PRV-01).
            }
          : undefined,
        onFailure: health
          ? (candidate, error) => {
              health.recordFailure(candidate.config.provider.id, candidate.config.source.id, error);
            }
          : undefined,
      });
      return resolved.result;
    } finally {
      // Bounded final flush — health updates are durable (not fire-and-
      // forget) without unbounded critical-path cost. Safe on serverless:
      // no post-response execution is relied upon.
      await health?.flush();
    }
  } finally {
    deadline.dispose();
  }
}

/**
 * Phase 7: resolve a single source with full fallback diagnostics, without
 * mutating provider/source health. Used by the admin source-test endpoint
 * to give admins visibility into the resolution attempts and ranking without
 * polluting production health state.
 *
 * Returns the resolved `SourceResult` (or error), the list of fallback
 * attempts, and the ranking diagnostics (eligible + excluded candidates).
 */
export async function resolveSourceDiagnostics(
  client: ResolverClient,
  input: unknown,
  dependencies: ResolverDependencies = {},
): Promise<{
  result: import('./types').SourceResult;
  attempts: FallbackAttempt[];
  ranking: { eligible: { sourceId: string; providerId: string }[]; excluded: { sourceId: string; providerId: string; reason: string }[] };
}> {
  const request = parseResolverRequest(input);
  const config = await (dependencies.loadConfig ?? ((value: ResolverRequest) => loadTrustedConfig(client, value)))(request);
  const content = await (dependencies.loadContent ?? loadContent)(request);

  // For diagnostics, we resolve ONLY the requested source (no fallback to
  // other sources). This ensures the admin test does NOT accidentally test
  // or rank other production sources.
  const orderedConfigs: TrustedResolutionConfig[] = [config];
  const sortedConfigs = orderedConfigs;
  const trustedClient = serviceClient();
  const healthMap = await loadSourceHealthMap(trustedClient, sortedConfigs.map((candidate) => candidate.source.id));
  const ranking = rankProviderSourceList(request, content, sortedConfigs, healthMap);

  const eligibleCandidates: FallbackCandidate[] = ranking.eligible.map((ranked) => ({ config: ranked.config, eligible: true }));
  // skipHealthMutation = true: no health table writes.
  const resolved = await resolveWithBoundedFallback(request, content, eligibleCandidates, dependencies, {
    allowFallback: true,
    maxAttempts: eligibleCandidates.length,
    avoidDuplicateProviders: true,
    isEligible: async (candidate) => candidate.eligible !== false,
    // No onSuccess/onFailure → no health mutation.
  });

  return {
    result: resolved.result,
    attempts: resolved.attempts,
    ranking: {
      eligible: ranking.eligible.map((r) => ({ sourceId: r.config.source.id, providerId: r.config.provider.id })),
      excluded: ranking.excluded.map((r) => ({ sourceId: r.config.source.id, providerId: r.config.provider.id, reason: r.reason })),
    },
  };
}

