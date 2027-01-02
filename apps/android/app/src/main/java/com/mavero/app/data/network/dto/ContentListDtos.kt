package com.mavero.app.data.network.dto

import kotlinx.serialization.Serializable

/**
 * ANDROID PHASE 2 — DTOs for the catalog endpoints (Part C).
 *
 * Field-for-field mirrors of the server shapes:
 *  - GET /api/content/discover/{type}  → { ok, items: NormalizedMediaItem[], page, hasNextPage, totalPages?, totalResults?, source }
 *  - GET /api/content/search           → ContentList + { query, filters? }
 *  - GET /api/upcoming                 → { ok, items: UpcomingItem[], page, pageSize, hasNextPage, cursor, errors }
 *
 * Nullability mirrors the server types exactly (apps/web/src/lib/server/content/types.ts
 * and upcoming-types.ts): fields the server always sends are non-null in Kotlin
 * (with safe defaults), optional server fields stay nullable. `ignoreUnknownKeys`
 * on the shared Json lets the client read the subset it renders and tolerate
 * future server additions (e.g. `source`, `filters`, `providers`).
 */

/** One list-shaped catalog title (server `NormalizedMediaItem`, read subset). */
@Serializable
data class MediaListItemDto(
    val id: String,
    val title: String,
    val year: Int = 0,
    val releaseDate: String? = null,
    /** movie | series — anime movies keep 'movie', anime series keep 'series'. */
    val type: String = "movie",
    val isAnime: Boolean? = null,
    val animeFormat: String? = null,
    val maturity: String? = null,
    val runtime: String = "",
    val rating: Double = 0.0,
    val genres: List<String> = emptyList(),
    val description: String = "",
    val poster: String = "",
    val posterSmall: String? = null,
    val posterTiny: String? = null,
    val backdrop: String = "",
    val backdropSmall: String? = null,
    val backdropHero: String? = null,
    val status: String? = null,
    val episodes: Int? = null,
    val seasons: Int? = null,
) {
    /**
     * R1 (POLISH) ROOT-CAUSE FIX — the server's list `id` is the PREFIXED
     * content id ("movie-278", "series-1396", "anime-30984", "anime-movie-456").
     * Every endpoint that takes a bare TMDB id (streams / embeds /
     * downloader/oneclick) validates DIGITS ONLY (/^\d{1,12}$/), so the old
     * code that navigated with the prefixed id made the player answer
     * "HTTP 400" and the One Click sheet "The One Click request is invalid."
     * This computed property is the numeric id those endpoints need — while
     * [id] stays the canonical content id for detail/season/recommendations
     * routes (the server strips the prefix there itself).
     */
    val tmdbId: String
        get() = id.substringAfterLast('-')
            .takeIf { it.isNotEmpty() && it.all(Char::isDigit) }
            ?: id
}

/**
 * ContentList envelope shared by discover + search. `source` (and the search
 * extras `filters`) are ignored via ignoreUnknownKeys.
 */
@Serializable
data class ContentListResponse(
    val ok: Boolean = false,
    val items: List<MediaListItemDto> = emptyList(),
    val page: Int = 1,
    val hasNextPage: Boolean = false,
    val totalPages: Int? = null,
    val totalResults: Int? = null,
    val error: ApiErrorDto? = null,
)

/** GET /api/content/search — ContentList plus the echoed query. */
@Serializable
data class SearchResponse(
    val ok: Boolean = false,
    val items: List<MediaListItemDto> = emptyList(),
    val page: Int = 1,
    val hasNextPage: Boolean = false,
    val totalPages: Int? = null,
    val totalResults: Int? = null,
    val query: String = "",
    val error: ApiErrorDto? = null,
)

/**
 * GET /api/upcoming — cursor-paginated release events (server `UpcomingItem`).
 * The Upcoming rebuild renders `providers` (India flatrate) and `releaseKinds`
 * ("theatrical" | "digital") on the cards; `source` stays ignored via
 * ignoreUnknownKeys.
 */
@Serializable
data class UpcomingResponse(
    val ok: Boolean = false,
    val items: List<UpcomingItemDto> = emptyList(),
    val page: Int = 1,
    val pageSize: Int = 20,
    val hasNextPage: Boolean = false,
    /** Opaque compact transport token — pass back verbatim for the next page. */
    val cursor: String = "",
    val errors: List<String> = emptyList(),
    val error: ApiErrorDto? = null,
)

/** One India flatrate provider on an upcoming title (server `provider`). */
@Serializable
data class UpcomingProviderDto(
    val id: Int = 0,
    val name: String = "",
    val logo: String = "",
)

/** One upcoming release event (movie release / series-anime episode air date). */
@Serializable
data class UpcomingItemDto(
    /** e.g. "movie-123" | "anime-movie-456" | "series-789-s1e2" | "anime-321-s2e5". */
    val id: String,
    /** movie | series | anime */
    val type: String = "movie",
    val isAnime: Boolean? = null,
    val title: String = "",
    val poster: String = "",
    val backdrop: String? = null,
    /** ISO date (YYYY-MM-DD). */
    val date: String = "",
    /** unix ms for sorting/grouping. */
    val timestamp: Long = 0,
    val season: Int? = null,
    val episode: Int? = null,
    val episodeTitle: String? = null,
    val year: Int? = null,
    val rating: Double? = null,
    val genres: List<String> = emptyList(),
    /** India flatrate apps carrying the title (the card's provider row). */
    val providers: List<UpcomingProviderDto> = emptyList(),
    /** Movie release channels — "theatrical" | "digital" (the Theatrical/OTT badges). */
    val releaseKinds: List<String> = emptyList(),
) {
    /**
     * The numeric TMDB id for the detail route. The server event id carries
     * prefixes ("movie-", "anime-movie-", "series-", "anime-") and, for
     * series/anime, a trailing "-s{S}e{E}" — strip both.
     */
    val tmdbId: String
        get() = id.replace(Regex("-s\\d+e\\d+$"), "").substringAfterLast('-')
}
