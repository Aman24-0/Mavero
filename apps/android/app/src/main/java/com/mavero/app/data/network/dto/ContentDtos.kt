package com.mavero.app.data.network.dto

import kotlinx.serialization.Serializable

/**
 * ANDROID PHASE 1 — DTOs for `GET /api/tv/content/{type}/{id}`.
 *
 * Field-for-field mirror of the server projection `toMediaItem(detail)`
 * (apps/web/src/lib/server/content/presenter.ts → MediaItem). kotlinx
 * serialization runs with ignoreUnknownKeys, so the client reads the subset
 * it renders and tolerates future server additions.
 */
@Serializable
data class ContentResponse(
    val ok: Boolean = false,
    val item: MediaItemDto? = null,
    val error: ApiErrorDto? = null,
)

/**
 * ROUND 2 — GET /api/content/logo?tmdb=X&type=movie|tv → { url: string | null }.
 * NOTE the exact server shape: there is NO `ok` field — the logo URL alone
 * (null = no logo exists; the caller falls back to the styled text title).
 */
@Serializable
data class ContentLogoResponse(val url: String? = null)

@Serializable
data class ApiErrorDto(
    val code: String = "",
    val message: String = "",
)

@Serializable
data class MediaItemDto(
    val id: String,
    val title: String,
    val year: Int = 0,
    val releaseDate: String? = null,
    val type: String = "movie",
    val isAnime: Boolean = false,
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
    val seasonsData: List<SeasonDto> = emptyList(),
    val tags: List<String> = emptyList(),
    // R2 (WEB PARITY) — the detail payload has carried these since MAV-21;
    // verified field-for-field against toMediaItem (presenter.ts) and the
    // MediaItem type (lib/data/content.ts). Previously unmapped by the app.
    /** YouTube trailer key — the web "Trailer" action's input. */
    val trailerKey: String? = null,
    /** Cast list — { id, name, character?, photo? } per the server CastMember. */
    val cast: List<CastMemberDto> = emptyList(),
    /** MAV-21: movie director (detail payload only). */
    val director: String? = null,
    /** MAV-21: TV/anime-series creators (detail payload only). */
    val creators: List<String> = emptyList(),
    /** TMDB original_language code ("en", "hi", "ja"…). */
    val originalLanguage: String? = null,
    val popularity: Double? = null,
    val voteCount: Int? = null,
) {
    /**
     * The numeric TMDB id — see [MediaListItemDto.tmdbId]. The detail route
     * accepts the prefixed id too (the server strips prefixes), but the
     * streams/embeds/oneclick endpoints validate DIGITS ONLY, so the player
     * and the download sheet always use this.
     */
    val numericTmdbId: String
        get() = id.substringAfterLast('-')
            .takeIf { it.isNotEmpty() && it.all(Char::isDigit) }
            ?: id
}

/** Mirrors the server `Season` type (lib/data/content.ts). */
@Serializable
data class SeasonDto(
    val number: Int,
    val title: String = "",
    val episodeCount: Int = 0,
    val airDate: String? = null,
    val poster: String? = null,
    val episodes: List<EpisodeDto> = emptyList(),
)

/**
 * GET /api/content/series/{id}/season/{season} — R1.1 (episode guide).
 * Server answer: { ok: true, season: SeasonDto } — the SAME SeasonDto the
 * detail payload's seasonsData carries, now WITH the episodes[] rows
 * (id, number, season, title, overview?, airDate?, runtime?, still?).
 */
@Serializable
data class SeasonResponseDto(
    val ok: Boolean = false,
    val season: SeasonDto? = null,
    val error: ApiErrorDto? = null,
)

/** Mirrors the server `CastMember` type (lib/data/content.ts). */
@Serializable
data class CastMemberDto(
    val id: String = "",
    val name: String = "",
    val character: String? = null,
    val photo: String? = null,
)

/**
 * GET /api/content/recommendations/{type}/{id} — R2.8 ("You may like").
 * Server answer: { ok: true, recommendations: MediaItem[] } — each item is
 * the FULL detail-item shape, read here as the list subset (MediaListItemDto
 * reads a subset via ignoreUnknownKeys).
 */
@Serializable
data class RecommendationsResponseDto(
    val ok: Boolean = false,
    val recommendations: List<MediaListItemDto> = emptyList(),
    val error: ApiErrorDto? = null,
)

/** Mirrors the server `Episode` type (lib/data/content.ts). */
@Serializable
data class EpisodeDto(
    val id: String,
    val number: Int,
    val season: Int,
    val title: String = "",
    val overview: String? = null,
    val airDate: String? = null,
    val runtime: String? = null,
    val still: String? = null,
)
