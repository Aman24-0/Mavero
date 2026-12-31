package com.mavero.app.data.content

import com.mavero.app.data.network.MaveroApi
import com.mavero.app.data.network.dto.ContentListResponse
import com.mavero.app.data.network.dto.MediaItemDto
import com.mavero.app.data.network.dto.MediaListItemDto
import com.mavero.app.data.network.dto.SearchResponse
import com.mavero.app.data.network.dto.StreamDto
import com.mavero.app.data.network.dto.StreamsResponse
import com.mavero.app.data.network.dto.UpcomingItemDto
import com.mavero.app.data.network.dto.UpcomingResponse
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Read facade over the Mavero API (detail + streams + catalog lists).
 *
 * ANDROID PHASE 2 — adds discover / search / upcoming (Part C), all served by
 * the EXISTING web endpoints; every response shape was read from the server
 * route before this client code was written.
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

    // ------------------------------------------------------------------
    // ANDROID PHASE 2 — catalog (Part C)
    // ------------------------------------------------------------------

    /**
     * GET /api/content/discover/{type} — one ranked flat list (NOT sections;
     * the server payload is a single ContentList, presented client-side as
     * hero + rails).
     */
    suspend fun discover(type: String, page: Int = 1): Result<List<MediaListItemDto>> = runCatching {
        val response = api.discover(type = type, page = page)
        if (!response.ok) error(response.error?.message ?: "Discover is unavailable.")
        response.items
    }

    /** GET /api/content/search?q=&type=&page= — null type searches all types. */
    suspend fun search(
        query: String,
        type: String?,
        page: Int = 1,
    ): Result<SearchResponse> = runCatching {
        val response = api.search(q = query, type = type, page = page)
        if (!response.ok) error(response.error?.message ?: "Search failed.")
        response
    }

    /**
     * GET /api/upcoming — cursor pagination. `cursor` is the opaque token from
     * the previous response, echoed back verbatim with the next page number.
     */
    suspend fun upcoming(
        page: Int = 1,
        cursor: String? = null,
        type: String = "all",
    ): Result<UpcomingResponse> = runCatching {
        val response = api.upcoming(page = page, cursor = cursor, type = type)
        if (!response.ok) error(response.error?.message ?: "Upcoming releases are unavailable.")
        response
    }
}
