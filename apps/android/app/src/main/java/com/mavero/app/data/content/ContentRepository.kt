package com.mavero.app.data.content

import com.mavero.app.data.network.MaveroApi
import com.mavero.app.data.network.dto.ApiErrorDto
import com.mavero.app.data.network.dto.ContentListResponse
import com.mavero.app.data.network.dto.EmbedDto
import com.mavero.app.data.network.dto.MediaItemDto
import com.mavero.app.data.network.dto.MediaListItemDto
import com.mavero.app.data.network.dto.OneClickResolveResponse
import com.mavero.app.data.network.dto.OneClickResponse
import com.mavero.app.data.network.dto.SearchResponse
import com.mavero.app.data.network.dto.SeasonDto
import com.mavero.app.data.network.dto.StreamDto
import com.mavero.app.data.network.dto.StreamsResponse
import com.mavero.app.data.network.dto.UpcomingItemDto
import com.mavero.app.data.network.dto.UpcomingResponse
import retrofit2.Response
import javax.inject.Inject
import javax.inject.Singleton

/**
 * R1 (POLISH) ROOT-CAUSE FIX — the server's content ids are PREFIXED
 * ("movie-278", "series-1396", "anime-30984", "anime-movie-456") while the
 * playback/download endpoints (streams / embeds / downloader/oneclick)
 * validate a DIGITS-ONLY TMDB id (/^\d{1,12}$/). Passing the prefixed id made
 * every one of those endpoints answer 400 — the player showed the raw
 * "HTTP 400" and the One Click sheet "The One Click request is invalid."
 *
 * This helper extracts the numeric id from either vocabulary:
 *   "movie-934433" → "934433"   "series-1396" → "1396"
 *   "anime-movie-456" → "456"   "1396" → "1396"
 */
fun numericTmdbId(raw: String): String = raw
    .substringAfterLast('-')
    .takeIf { it.isNotEmpty() && it.all(Char::isDigit) }
    ?: raw

/**
 * Read facade over the Mavero API (detail + streams + catalog lists).
 *
 * POLISH R1/R2 — adds the season episode-guide + recommendations endpoints,
 * normalizes every TMDB id through [numericTmdbId], and maps non-2xx
 * responses to READABLE messages (never a raw "HTTP 400" string).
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
     * R1.1 — GET /api/content/series/{id}/season/{season}: the season's
     * EPISODE guide (the detail payload's seasonsData carries no episodes).
     * `id` is the PREFIXED content id — the server strips the prefix itself
     * and also serves anime ("anime-<tmdbId>") through the same endpoint.
     */
    suspend fun seriesSeason(contentId: String, season: Int): Result<SeasonDto> = runCatching {
        val response = api.seriesSeason(id = contentId, season = season)
        if (!response.ok) error(response.error?.message ?: "This season could not be loaded.")
        response.season ?: error("This season could not be loaded.")
    }

    /** R2.8 — GET /api/content/recommendations/{type}/{id} ("You may like"). */
    suspend fun recommendations(type: String, contentId: String): Result<List<MediaListItemDto>> = runCatching {
        val response = api.recommendations(type = type, id = contentId)
        if (!response.ok) error(response.error?.message ?: "Recommendations are unavailable.")
        response.recommendations
    }

    /**
     * GET /api/android/streams — direct addon streams. season/episode are
     * required for series/anime, absent for movies. The TMDB id is normalized
     * to DIGITS (R1 root-cause fix). A non-2xx answer becomes a READABLE
     * error (the server's { error: { message } } body when present) — the
     * player renders it with Retry + Back, never as "HTTP 400".
     */
    suspend fun streams(
        type: String,
        tmdbId: String,
        season: Int? = null,
        episode: Int? = null,
    ): Result<StreamsResponse> = runCatching {
        val response = api.streams(
            type = type,
            tmdbId = numericTmdbId(tmdbId),
            season = season,
            episode = episode,
        )
        if (!response.isSuccessful) error(readableHttpError(response, "We couldn't load sources for this title."))
        val body = response.body() ?: error("We couldn't load sources for this title.")
        if (!body.ok) error(body.error?.message ?: "We couldn't load sources for this title.")
        body
    }

    /** Convenience: every direct stream of one addon, in server order. */
    fun streamsOf(response: StreamsResponse, addonId: String): List<StreamDto> =
        response.streams.filter { it.addonId == addonId }

    // ------------------------------------------------------------------
    // Catalog (discover / search / upcoming)
    // ------------------------------------------------------------------

    /**
     * GET /api/content/discover/{type} — one ranked flat list (NOT sections;
     * the server payload is a single ContentList, presented client-side as
     * hero + rails). R3.2 loads pages 1..3 through the SAME call.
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
    // Embed fallback + One Click
    // ------------------------------------------------------------------

    /**
     * GET /api/android/embeds — the Mavero-managed embed sources for one
     * title with ready-built URLs (the server owns the templates). The same
     * season/episode contract as [streams]: required for series/anime,
     * forbidden for movies. Non-2xx → readable error (R1.6).
     */
    suspend fun embeds(
        type: String,
        tmdbId: String,
        season: Int? = null,
        episode: Int? = null,
    ): Result<List<EmbedDto>> = runCatching {
        val response = api.embeds(
            type = type,
            tmdbId = numericTmdbId(tmdbId),
            season = season,
            episode = episode,
        )
        if (!response.isSuccessful) error(readableHttpError(response, "Embeds are unavailable right now."))
        val body = response.body() ?: error("Embeds are unavailable right now.")
        if (!body.ok) error(body.error?.message ?: "Embeds are unavailable right now.")
        body.embeds
    }

    /**
     * GET /api/downloader/oneclick — the download cards. The `type` the
     * endpoint speaks is the WEB vocabulary ("movie" | "tv") — the app's
     * "series"/"anime" maps to "tv" at the call site; the TMDB id is
     * normalized to DIGITS (R1.2 root-cause fix: the old call sent the
     * prefixed content id, e.g. tmdb=movie-934433, which fails the server's
     * /^\d{1,12}$/ check → "The One Click request is invalid.").
     *
     * Returns the typed outcome so the UI can distinguish a DISABLED provider
     * (404 → "not available") from a failed scrape (200 + empty sources) and
     * a rate limit / validation failure. `debugUrl` (see [OneClickOutcome])
     * carries the exact outgoing URL for the debug-only error state.
     */
    suspend fun oneClick(
        tmdbId: String,
        appType: String,
        season: Int? = null,
        episode: Int? = null,
    ): Result<OneClickOutcome> = runCatching {
        val webType = if (appType == "movie") "movie" else "tv"
        val numeric = numericTmdbId(tmdbId)
        // The exact URL this call produces — surfaced in DEBUG builds only
        // when the request is rejected, so mismatches are diagnosable on-device.
        val debugUrl = buildString {
            append(com.mavero.app.BuildConfig.MAVERO_API_BASE_URL)
            append("api/downloader/oneclick?tmdb=")
            append(numeric)
            append("&type=")
            append(webType)
            if (season != null) append("&season=").append(season)
            if (episode != null) append("&episode=").append(episode)
        }
        val response = api.oneClick(tmdb = numeric, type = webType, season = season, episode = episode)
        when {
            response.code() == 404 -> OneClickOutcome.ProviderDisabled
            !response.isSuccessful -> {
                val serverMessage = response.errorBody()?.string()?.takeIf { it.isNotBlank() }?.let { body ->
                    runCatching { jsonDecoder.decodeFromString<ApiErrorBody>(body).error?.message }.getOrNull()
                }
                OneClickOutcome.Unavailable(
                    message = when (response.code()) {
                        429 -> "Too many download requests. Try again in a few minutes."
                        400 -> serverMessage ?: "The One Click request is invalid."
                        else -> serverMessage ?: "One Click is temporarily unavailable."
                    },
                    debugUrl = debugUrl,
                )
            }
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

    /**
     * One readable message for any non-2xx Retrofit response: prefer the
     * server's { error: { message } } body; fall back to the given friendly
     * text + status class. NEVER the raw "HTTP 400" exception text (R1.6).
     */
    private fun readableHttpError(response: Response<*>, fallback: String): String {
        val serverMessage = runCatching {
            response.errorBody()?.string()?.takeIf { it.isNotBlank() }?.let { body ->
                jsonDecoder.decodeFromString<ApiErrorBody>(body).error?.message
            }
        }.getOrNull()
        if (!serverMessage.isNullOrBlank()) return serverMessage
        return when {
            response.code() == 429 -> "$fallback Too many requests right now — try again in a minute."
            response.code() in 500..599 -> "$fallback The server is having trouble right now."
            else -> "$fallback Please try again."
        }
    }

    companion object {
        /** Lenient decoder for error-body probing only (never the happy path). */
        private val jsonDecoder = kotlinx.serialization.json.Json {
            ignoreUnknownKeys = true
            isLenient = true
        }
    }
}

/**
 * Typed GET /api/downloader/oneclick outcomes (R1.2 sheet states).
 * `debugUrl` is the EXACT outgoing request URL — rendered by the sheet in
 * DEBUG builds only when the request was rejected, so a parameter mismatch
 * can be diagnosed on the device itself.
 */
sealed interface OneClickOutcome {
    /** 200 — the scrape succeeded (sources may still be empty + reason). */
    data class Available(val response: OneClickResponse) : OneClickOutcome
    /** 404 — the One Click provider is disabled ("not available right now"). */
    data object ProviderDisabled : OneClickOutcome
    /** 429/400/5xx/network — honest failure with a message (+ debug URL). */
    data class Unavailable(
        val message: String,
        val debugUrl: String? = null,
    ) : OneClickOutcome
}

/** Minimal shape for probing a non-2xx error body's { error: { message } }. */
@kotlinx.serialization.Serializable
private data class ApiErrorBody(val error: ApiErrorDto? = null)
