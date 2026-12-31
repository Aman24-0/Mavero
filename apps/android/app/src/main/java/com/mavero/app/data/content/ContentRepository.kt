package com.mavero.app.data.content

import com.mavero.app.data.network.MaveroApi
import com.mavero.app.data.network.dto.MediaItemDto
import com.mavero.app.data.network.dto.StreamDto
import com.mavero.app.data.network.dto.StreamsResponse
import javax.inject.Inject
import javax.inject.Singleton

/**
 * ANDROID PHASE 1 — read facade over the Mavero API (detail + streams).
 */
@Singleton
class ContentRepository @Inject constructor(
    private val api: MaveroApi,
) {

    /** GET /api/tv/content/{type}/{id} — the detail payload (MediaItem shape). */
    suspend fun content(type: String, id: String): Result<MediaItemDto> = runCatching {
        val response = api.content(type, id)
        if (!response.ok) error(response.error?.message ?: "Detail is unavailable.")
        response.item ?: error("Detail payload is missing the item.")
    }

    /**
     * GET /api/android/streams — direct addon streams. season/episode are
     * required for series/anime, absent for movies.
     */
    suspend fun streams(
        type: String,
        tmdbId: String,
        season: Int? = null,
        episode: Int? = null,
    ): Result<StreamsResponse> = runCatching {
        val response = api.streams(type = type, tmdbId = tmdbId, season = season, episode = episode)
        if (!response.ok) error(response.error?.message ?: "Stream resolution is unavailable.")
        response
    }

    /** Convenience: every direct stream of one addon, in server order. */
    fun streamsOf(response: StreamsResponse, addonId: String): List<StreamDto> =
        response.streams.filter { it.addonId == addonId }
}
