package com.mavero.app.data.content

import com.mavero.app.data.network.MaveroApi
import com.mavero.app.data.network.dto.ContentListResponse
import com.mavero.app.data.network.dto.EmbedDto
import com.mavero.app.data.network.dto.MediaItemDto
import com.mavero.app.data.network.dto.MediaListItemDto
import com.mavero.app.data.network.dto.OneClickResolveResponse
import com.mavero.app.data.network.dto.OneClickResponse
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

    // ------------------------------------------------------------------
    // ANDROID PHASE 3 — embed fallback (Part B) + One Click (Part D)
    // ------------------------------------------------------------------

    /**
     * GET /api/android/embeds — the Mavero-managed embed sources for one
     * title with ready-built URLs (the server owns the templates). The same
     * season/episode contract as [streams]: required for series/anime,
     * forbidden for movies.
     */
    suspend fun embeds(
        type: String,
        tmdbId: String,
        season: Int? = null,
        episode: Int? = null,
    ): Result<List<EmbedDto>> = runCatching {
        val response = api.embeds(type = type, tmdbId = tmdbId, season = season, episode = episode)
        if (!response.ok) error(response.error?.message ?: "Embeds are unavailable.")
        response.embeds
    }

    /**
     * GET /api/downloader/oneclick — the download cards. The `type` the
     * endpoint speaks is the WEB vocabulary ("movie" | "tv") — the app's
     * "series"/"anime" maps to "tv" at the call site. Returns the typed
     * outcome so the UI can distinguish a DISABLED provider (404 → "not
     * available") from a failed scrape (200 + empty sources/reason) and a
     * rate limit (429).
     */
    suspend fun oneClick(
        tmdbId: String,
        appType: String,
        season: Int? = null,
        episode: Int? = null,
    ): Result<OneClickOutcome> = runCatching {
        val webType = if (appType == "movie") "movie" else "tv"
        val response = api.oneClick(tmdb = tmdbId, type = webType, season = season, episode = episode)
        when {
            response.code() == 404 -> OneClickOutcome.ProviderDisabled
            !response.isSuccessful -> OneClickOutcome.Unavailable(
                response.errorBody()?.string()?.takeIf { it.isNotBlank() }?.let { body ->
                    runCatching { jsonDecoder.decodeFromString<ApiErrorBody>(body).error?.message }.getOrNull()
                } ?: "One Click is temporarily unavailable."
            )
            else -> {
                val body = response.body() ?: error("One Click returned an empty response.")
                OneClickOutcome.Available(body)
            }
        }
    }

    /**
     * GET /api/downloader/oneclick/resolve — a card's "/get?t=…" href becomes
     * the DIRECT file URL the system DownloadManager can fetch.
     */
    suspend fun resolveOneClick(href: String): Result<OneClickResolveResponse> = runCatching {
        val response = api.resolveOneClick(href = href)
        val body = response.body()
        if (!response.isSuccessful || body == null || !body.ok) {
            error(body?.reason ?: "The download link could not be resolved.")
        }
        body
    }

    companion object {
        /** Lenient decoder for error-body probing only (never the happy path). */
        private val jsonDecoder = kotlinx.serialization.json.Json {
            ignoreUnknownKeys = true
            isLenient = true
        }
    }
}

/** Typed GET /api/downloader/oneclick outcomes (Part D sheet states). */
sealed interface OneClickOutcome {
    /** 200 — the scrape succeeded (sources may still be empty + reason). */
    data class Available(val response: OneClickResponse) : OneClickOutcome
    /** 404 — the One Click provider is disabled ("not available right now"). */
    data object ProviderDisabled : OneClickOutcome
    /** 429/5xx/network — honest failure with a message. */
    data class Unavailable(val message: String) : OneClickOutcome
}

/** Minimal shape for probing a non-2xx error body's { error: { message } }. */
@kotlinx.serialization.Serializable
private data class ApiErrorBody(val error: com.mavero.app.data.network.dto.ApiErrorDto? = null)
