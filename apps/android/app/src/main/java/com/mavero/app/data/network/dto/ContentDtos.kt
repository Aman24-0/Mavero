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
)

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
