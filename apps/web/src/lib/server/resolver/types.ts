import type { ContentType, NormalizedMediaItem } from '$lib/server/content/types';
import type { SandboxPolicy, SandboxPolicyRuntime } from '$lib/shared/sandbox-policy';
import type { IntegrationType, StreamingProviderRow, StreamingSourceRow } from '$lib/server/streaming/types';

export type ResolverMediaType = ContentType;
export type ResolverResultType = 'direct' | 'embed' | 'unavailable' | 'error';
export type PlaybackProtocol = 'hls' | 'dash' | 'mp4' | 'file' | 'unknown';

export type ResolverRequest = {
  sourceId: string;
  contentId: string;
  mediaType: ResolverMediaType;
  season?: number;
  episode?: number;
  allowFallback?: boolean;
  /**
   * Phase 2: admin-configured per-content-type default source id. When
   * `allowFallback !== false` and this is provided AND the default source
   * appears in the fallback candidate list, the resolver sorts it to the
   * front of the candidate order so it is attempted first. The default
   * is NOT given an artificial health-score boost — it just wins the
   * `sourceOrder ASC` tiebreaker within its score bucket in the existing
   * `rankProviderSourceList` sort. If the default is ineligible (disabled,
   * in cooldown, unsupported media type, etc.), the existing ranking gates
   * exclude it and the resolver proceeds with the remaining candidates.
   */
  defaultSourceId?: string;
  /**
   * MAVP-5 (Issue 6): the admin-configured ORDERED default sources for the
   * content type — up to three distinct ids in explicit attempt order
   * (primary → secondary → tertiary). When `allowFallback !== false`, the
   * resolver attempts each in order (each at most once) before the
   * health-ranked fallback walk; ineligible/deleted/disabled entries are
   * skipped exactly like the single default always was. `defaultSourceId`
   * remains supported for backward compatibility and is treated as a
   * one-entry order when `defaultSourceIds` is absent.
   */
  defaultSourceIds?: string[];
  /**
   * Phase 7F (MegaPlay): optional playback variant requested by the user.
   * Currently only consumed by the MegaPlay anime adapter to switch
   * between SUB and DUB audio. Adapters that do not support variants
   * ignore this field. The value is provider-specific (e.g. 'sub' or
   * 'dub' for MegaPlay).
   */
  variant?: string;
  /**
   * VidBox (2026-12-27): the MovieBox subjectId found by the CLIENT-SIDE
   * search in the user's browser (`lib/client/moviebox/search.ts`) — the
   * mobile BFF blocks datacenter IPs, so the browser (residential IP)
   * searches and the SERVER resolves through the TV BFF with this id.
   * Digits only, ≤ 25 chars (parseResolverRequest validates strictly);
   * absent when the browser search has not finished (or found nothing) —
   * the VidBox adapter then bails with MISSING_IDENTIFIER and the play is
   * served by the other adapters (the id is cached in the browser for the
   * next play). Every other adapter ignores this field.
   */
  movieboxSubjectId?: string;
};

export type ContentIdentifiers = {
  internalId: string;
  tmdbId?: string;
  imdbId?: string;
  anilistId?: string;
  malId?: string;
  slug: string;
};

export type SafePlaybackHeaders = {
  referer?: string;
  origin?: string;
};

export type SubtitleSource = {
  url: string;
  language?: string;
  label?: string;
  /** Round 36 E — origin tag ('vidstream' for Rivestream captions). */
  origin?: string;
};

export type QualitySource = {
  url: string;
  label?: string;
  height?: number;
  bitrate?: number;
};

export type SafeSourceMetadata = {
  title?: string;
  sourceName?: string;
  providerName?: string;
  protocol?: PlaybackProtocol;
  note?: string;
  /**
   * Phase 7 (Mavero-hosted): the hosting adapter_id that produced this
   * source (e.g. the deleted hosting providers). Set by the Mavero-hosted adapter
   * so downstream consumers (notably the demand-tracking check in
   * /api/playback/resolve) can robustly identify a Mavero-hosted
   * resolution by exact adapter id instead of by fragile providerName
   * substring matching. Undefined for non-hosting adapters.
   */
  adapterId?: string;
  /**
   * Snake-case alias kept for backward compatibility with any code path
   * that sets the DB column name form. Preferred form is `adapterId`.
   */
  adapter_id?: string;
  /**
   * Phase 7F (MegaPlay): variants exposed by this source at runtime
   * (e.g. ['sub','dub']). Forwarded into PlayerSource.metadata.variants
   * so the source selector can render inline variant toggles.
   */
  variants?: string[];
  /**
   * Phase 7F (MegaPlay): the variant currently encoded in `url`
   * (e.g. 'sub' or 'dub'). Forwarded into PlayerSource.metadata.selectedVariant.
   */
  selectedVariant?: string;
  /**
   * 2026-10 round 32 (VidCore Multi Stream): the ORDERED list of playback
   * servers this resolution exposed — each entry is a fully proxied,
   * https-validated HLS URL plus a display label (e.g. "Supreme", "Prime").
   * `servers[0]` (when present) is the same stream as `url`. The player
   * renders the Server menu from this list and auto-falls-back to the next
   * entry when the active server dies. Absent for single-stream adapters.
   */
  /**
   * Round 36 — extended server entry. Backward-compatible: the old shape
   * { url, label } still works; the new optional fields add server name,
   * language, and per-quality URLs for the Vidstream grouped server list.
   * Round 42 — optional `protocol` ('hls' | 'dash'): DASH rows are DASH
   * (.mpd) manifests; absent means 'hls' (every pre-existing group).
   * Round 50 — `protocol` extended with 'mp4': VidMovies rows are direct MP4
   * files and take the NATIVE playback path (no hls.js, no VOD DASH engine).
   */
  servers?: Array<{
    url: string;
    label: string;
    server?: string;
    language?: string;
    qualities?: Array<{ label: string; url: string }>;
    protocol?: 'hls' | 'dash' | 'mp4';
  }>;
};

export type ResolverErrorCode =
  | 'INVALID_REQUEST'
  | 'SOURCE_NOT_FOUND'
  | 'PROVIDER_NOT_FOUND'
  | 'PROVIDER_DISABLED'
  | 'SOURCE_DISABLED'
  | 'SOURCE_MAINTENANCE'
  | 'UNSUPPORTED_MEDIA_TYPE'
  | 'MISSING_IDENTIFIER'
  | 'INVALID_TEMPLATE'
  | 'INVALID_SOURCE_URL'
  | 'INVALID_PROVIDER_ENDPOINT'
  | 'PROVIDER_RESPONSE_INVALID'
  | 'SOURCE_EXPIRED'
  | 'RESOLUTION_UNAVAILABLE'
  | 'RESOLUTION_TIMEOUT'
  | 'INTERNAL_RESOLUTION_ERROR'
  /**
   * Player UI V2 (Part 1, Phase 1C): the upstream API contract CONFIRMED the
   * title/content does not exist on this source. Reserved — adapters may
   * emit it ONLY when verified response semantics support the conclusion
   * (never for generic HTTP errors, empty responses or unknown shapes).
   */
  | 'TITLE_NOT_AVAILABLE';

export type ResolverErrorShape = {
  code: ResolverErrorCode;
  message: string;
  status: number;
};

export type SourceResult = {
  type: ResolverResultType;
  url: string | null;
  providerId: string;
  sourceId: string;
  mediaType: ResolverMediaType;
  subtitles?: SubtitleSource[];
  qualities?: QualitySource[];
  headers?: SafePlaybackHeaders;
  expiresAt?: string;
  sandboxPolicy?: SandboxPolicy;
  /** Phase 11 (GOAL D): full configured-vs-effective sandbox provenance. */
  sandboxRuntime?: SandboxPolicyRuntime;
  metadata?: SafeSourceMetadata;
  error?: ResolverErrorShape;
};

export type TrustedResolutionConfig = {
  provider: Pick<StreamingProviderRow, 'id' | 'name' | 'status' | 'enabled' | 'integration_type' | 'adapter_id' | 'capabilities'>;
  source: Pick<StreamingSourceRow, 'id' | 'provider_id' | 'name' | 'slug' | 'status' | 'enabled' | 'visibility' | 'integration_type' | 'capabilities' | 'movie_template' | 'series_template' | 'anime_template' | 'identifier_mode' | 'audio_languages' | 'subtitle_capability' | 'quality_capability'>;
};

export type ResolverContext = {
  request: ResolverRequest;
  content: NormalizedMediaItem;
  identifiers: ContentIdentifiers;
  config: TrustedResolutionConfig;
  /** Part D — rate-limit identity of the caller (`u:<id>` / `ip:<x>`);
   * undefined on admin/benchmark paths (fail open). */
  requester?: string;
};

export type AdapterResult = {
  type: Exclude<ResolverResultType, 'error' | 'unavailable'>;
  url: string;
  protocol?: PlaybackProtocol;
  headers?: SafePlaybackHeaders;
  subtitles?: SubtitleSource[];
  qualities?: QualitySource[];
  expiresAt?: string;
  sandboxPolicy?: SandboxPolicy;
  metadata?: SafeSourceMetadata;
};

export interface ProviderAdapter {
  readonly integrationType: IntegrationType;
  readonly adapterId?: string;
  resolve(context: ResolverContext): Promise<AdapterResult | null>;
}

export type ResolverDependencies = {
  loadContent?: (request: ResolverRequest) => Promise<NormalizedMediaItem>;
  loadConfig?: (request: ResolverRequest) => Promise<TrustedResolutionConfig>;
  adapters?: Partial<Record<IntegrationType, ProviderAdapter>>;
  adaptersById?: Record<string, ProviderAdapter>;
  /**
   * Phase 7: when `true`, the resolver MUST NOT mutate
   * `streaming_provider_health` (the `recordRuntimeSuccess` /
   * `recordRuntimeFailure` callbacks become no-ops). Default is `false` —
   * production behavior (the anonymous /api/playback/resolve endpoint) is
   * unchanged. Used by the admin source-test endpoint to test a source
   * without polluting production health state.
   */
  skipHealthMutation?: boolean;
  /**
   * Part D (2026-12-22): the rate-limit identity of the caller — `u:<user id>`
   * for authenticated users or `ip:<address>` for guests, produced by
   * `clientIdentity()` in the resolve route. Threaded into the
   * `ResolverContext` so the per-user upstream rate limiting keys on the
   * REAL caller. Admin/benchmark paths that do not set it fail open
   * (documented in the resolve limiter).
   */
  requesterIdentity?: string;
  /**
   * Phase 1 (audit PRV-09): overall resolver deadline in ms. When omitted,
   * the resolver uses `RESOLVER_OVERALL_DEADLINE_MS` (7s, under the Netlify function limit). The deadline is
   * typed (`RESOLUTION_TIMEOUT`, 504) and complements — never replaces —
   * the existing per-operation timeouts. Injectable for tests.
   */
  deadlineMs?: number;
};
