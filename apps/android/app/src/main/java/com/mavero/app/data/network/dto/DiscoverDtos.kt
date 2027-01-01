package com.mavero.app.data.network.dto

import kotlinx.serialization.Serializable

/**
 * DISCOVER REBUILD (page 1 of the page-by-page polish) — DTOs for the three
 * Discover V2 endpoints the app now consumes, field-for-field mirrors of the
 * server shapes (apps/web/src/lib/server/content/…):
 *
 *  - GET /api/discover/batch?language=all&sections=theatre,new-ott
 *      → { ok, language, provider, rails: { <section>: { items, page, hasNextPage } } }
 *    (the route: apps/web/src/routes/api/discover/batch/+server.ts; `sections`
 *    is validated against the closed section-key union — theatre / new-ott /
 *    popular-* / top-rated-* / genre-*. The curated collections are NOT batch
 *    sections; they ride /api/discover/filter?collection=<id>&rail=1.)
 *
 *  - GET /api/discover/filter?type=&genres=&collection=&rail=1&page=…
 *      → { ok, items, page, totalPages, totalResults, hasNextPage, applied }
 *    (the route: apps/web/src/routes/api/discover/filter/+server.ts — every
 *    param is validated server-side against the shared taxonomy; a preset
 *    `collection=<id>` expands through the SAME merge implementation.)
 *
 *  - POST /api/discover/vibe  { phrase } → { ok, filter, understood, unmatched, source }
 *    (the route: apps/web/src/routes/api/discover/vibe/+server.ts — `filter`
 *    is the SAME DiscoverFilterState the filter bar uses; `understood` chips
 *    carry { label, kind } — the removable `remove` dimension object is not
 *    rendered by the app and is dropped via ignoreUnknownKeys.)
 *
 * Nullability mirrors the server: optional fields stay nullable; the shared
 * Json (ignoreUnknownKeys) tolerates future server additions.
 */

/** GET /api/discover/batch — many rails in ONE response, cross-rail deduped. */
@Serializable
data class DiscoverBatchResponse(
    val ok: Boolean = false,
    val language: String = "all",
    val provider: String? = null,
    /** Keyed by section id ("theatre", "new-ott", …). */
    val rails: Map<String, DiscoverRailDto> = emptyMap(),
    val error: ApiErrorDto? = null,
)

/**
 * ROUND 2 — GET /api/discover/providers — the India OTT provider list the
 * New-on-OTT rail's app tabs are built from ({ ok, providers: [...] }). The
 * `key` is what /api/discover/rail's `provider` param validates against.
 */
@Serializable
data class DiscoverProvidersResponse(
    val ok: Boolean = false,
    val providers: List<DiscoverProviderDto> = emptyList(),
    val error: ApiErrorDto? = null,
)

/** One OTT provider: { providerId, name, key, logoUrl }. */
@Serializable
data class DiscoverProviderDto(
    val providerId: Int = 0,
    val name: String = "",
    val key: String = "",
    val logoUrl: String = "",
)

/** One batch rail (server: { items, page, hasNextPage }). */
@Serializable
data class DiscoverRailDto(
    val items: List<MediaListItemDto> = emptyList(),
    val page: Int = 1,
    val hasNextPage: Boolean = false,
)

/** GET /api/discover/filter — the paged results the grid + rails render. */
@Serializable
data class DiscoverFilterResponse(
    val ok: Boolean = false,
    val items: List<MediaListItemDto> = emptyList(),
    val page: Int = 1,
    val totalPages: Int? = null,
    val totalResults: Int? = null,
    val hasNextPage: Boolean = false,
    /** The normalized filter echo (server `applied`) — read subset. */
    val applied: AppliedFilterDto? = null,
    val error: ApiErrorDto? = null,
)

/** The `applied` echo of /api/discover/filter (ParsedDiscoverFilter, read subset). */
@Serializable
data class AppliedFilterDto(
    val type: String = "all",
    val genreIds: List<Int> = emptyList(),
    val excludeGenreIds: List<Int> = emptyList(),
    val keywordIds: List<Int> = emptyList(),
    val excludeKeywordIds: List<Int> = emptyList(),
    val yearFrom: Int? = null,
    val yearTo: Int? = null,
    val minRating: Double? = null,
    val minVotes: Int? = null,
    val maxVotes: Int? = null,
    val runtimeMax: Int? = null,
    val language: String? = null,
    val sort: String = "popularity",
    val page: Int = 1,
)

/** POST /api/discover/vibe request body. */
@Serializable
data class VibeRequestDto(val phrase: String)

/** POST /api/discover/vibe response — `filter` is null when nothing matched. */
@Serializable
data class VibeResponse(
    val ok: Boolean = false,
    val filter: VibeFilterDto? = null,
    /** The "I understood" chips (human labels). */
    val understood: List<VibeTokenDto> = emptyList(),
    val unmatched: String = "",
    /** llm | parser | cache — diagnostics only. */
    val source: String = "",
    val error: ApiErrorDto? = null,
)

/** One understood chip: { label, kind } (the `remove` dimension is not rendered). */
@Serializable
data class VibeTokenDto(
    val label: String = "",
    val kind: String = "",
)

/**
 * The vibe filter — the DiscoverFilterState the web grid consumes, read
 * subset. Serialised back into /api/discover/filter query params (the SAME
 * serialization the web's serializeDiscoverFilterApiQuery produces).
 */
@Serializable
data class VibeFilterDto(
    val type: String = "all",
    val genreIds: List<Int> = emptyList(),
    val excludeGenreIds: List<Int> = emptyList(),
    val keywordIds: List<Int> = emptyList(),
    val excludeKeywordIds: List<Int> = emptyList(),
    val yearFrom: Int? = null,
    val yearTo: Int? = null,
    val minRating: Double? = null,
    val minVotes: Int? = null,
    val maxVotes: Int? = null,
    val runtimeMax: Int? = null,
    val language: String? = null,
    val sort: String = "popularity",
)
