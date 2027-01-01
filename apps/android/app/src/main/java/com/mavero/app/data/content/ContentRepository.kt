package com.mavero.app.data.content

import android.util.Log
import com.mavero.app.BuildConfig
import com.mavero.app.data.cache.CatalogCache
import com.mavero.app.data.network.MaveroApi
import com.mavero.app.data.network.dto.ApiErrorDto
import com.mavero.app.data.network.dto.ContentListResponse
import com.mavero.app.data.network.dto.ContentLogoResponse
import com.mavero.app.data.network.dto.DiscoverBatchResponse
import com.mavero.app.data.network.dto.DiscoverFilterResponse
import com.mavero.app.data.network.dto.DiscoverProviderDto
import com.mavero.app.data.network.dto.DiscoverProvidersResponse
import com.mavero.app.data.network.dto.EmbedDto
import com.mavero.app.data.network.dto.MediaItemDto
import com.mavero.app.data.network.dto.MediaListItemDto
import com.mavero.app.data.network.dto.OneClickResolveResponse
import com.mavero.app.data.network.dto.OneClickResponse
import com.mavero.app.data.network.dto.SearchResponse
import com.mavero.app.data.network.dto.SeasonDto
import com.mavero.app.data.network.dto.StreamDto
import com.mavero.app.data.network.dto.StreamsResponse
import com.mavero.app.data.network.dto.UpcomingResponse
import com.mavero.app.data.network.dto.VibeRequestDto
import com.mavero.app.data.network.dto.VibeResponse
import com.mavero.app.di.ApplicationScope
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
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
    private val catalogCache: CatalogCache,
    @ApplicationScope private val appScope: CoroutineScope,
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
     *
     * R5.1 — every successful page is WRITE-THROUGH cached
     * (memory + DataStore; 20 min display TTL — the network refresh runs
     * regardless, the cache only feeds the instant paint).
     */
    suspend fun discover(type: String, page: Int = 1): Result<List<MediaListItemDto>> = runCatching {
        val response = timed("discover/$type/p$page") { api.discover(type = type, page = page) }
        if (!response.ok) error(response.error?.message ?: "Discover is unavailable.")
        catalogCache.putList("discover/$type/p$page", response.items, MediaListItemDto.serializer())
        response.items
    }

    /**
     * R5.1 — the cached discover page for the INSTANT paint (stale is fine).
     * Null = this page was never fetched (nothing to paint yet).
     */
    suspend fun discoverCache(type: String, page: Int): List<MediaListItemDto>? =
        catalogCache.peekList("discover/$type/p$page", MediaListItemDto.serializer())

    /** GET /api/content/search?q=&type=&page= — null type searches all types.
     *
     * R5.1 — successful searches are cached MEMORY-ONLY (short TTL; every
     * typed query must not fill the DataStore). The cache only feeds the
     * instant paint of a REPEATED query.
     */
    suspend fun search(
        query: String,
        type: String?,
        page: Int = 1,
    ): Result<SearchResponse> = runCatching {
        val response = timed("search/\"$query\"") { api.search(q = query, type = type, page = page) }
        if (!response.ok) error(response.error?.message ?: "Search failed.")
        if (page == 1) {
            catalogCache.put(searchCacheKey(query, type), response, SearchResponse.serializer(), persistToDisk = false)
        }
        response
    }

    /** R5.1 — the cached search result for an identical RECENT query. */
    suspend fun searchCache(query: String, type: String?): SearchResponse? {
        val key = searchCacheKey(query, type)
        if (catalogCache.isStale(key, CatalogCache.SEARCH_TTL_MS)) return null
        return catalogCache.peekMemory(key)
    }

    private fun searchCacheKey(query: String, type: String?): String {
        val normalized = query.trim().lowercase().take(120)
        return "search/${type ?: "all"}/${normalized.hashCode()}"
    }

    /**
     * GET /api/upcoming — cursor pagination. `cursor` is the opaque token from
     * the previous response, echoed back verbatim with the next page number.
     *
     * R5.1 — PAGE 1 (cursor == null) is WRITE-THROUGH cached: the owner's
     * cold-open took 10–12 s on the Upcoming tab; every later open now paints
     * the cached payload immediately and refreshes in the background.
     */
    suspend fun upcoming(
        page: Int = 1,
        cursor: String? = null,
        type: String = "all",
    ): Result<UpcomingResponse> = runCatching {
        val isPageOne = page == 1 && cursor == null
        val response = timed("upcoming/p$page") { api.upcoming(page = page, cursor = cursor, type = type) }
        if (!response.ok) error(response.error?.message ?: "Upcoming releases are unavailable.")
        if (isPageOne) catalogCache.put("upcoming/p1", response, UpcomingResponse.serializer())
        response
    }

    /** R5.1 — the cached Upcoming PAGE 1 for the instant paint. */
    suspend fun upcomingFirstPageCache(): UpcomingResponse? =
        catalogCache.peek("upcoming/p1", UpcomingResponse.serializer())

    // ------------------------------------------------------------------
    // DISCOVER REBUILD (page 1 of the page-by-page polish) — Discover V2.
    // ------------------------------------------------------------------

    /**
     * GET /api/discover/batch?language=all&sections=… — the 10-rail page is
     * built from ONE batch request (theatre + new-ott — the only two batch
     * sections the rebuilt page uses) plus the curated collection rails
     * ([collectionRail]). WRITE-THROUGH cached (memory + DataStore, 20 min
     * display TTL) so a re-open paints instantly and refreshes behind it.
     */
    suspend fun discoverBatch(sections: List<String>): Result<DiscoverBatchResponse> = runCatching {
        val key = "discover/batch/${sections.filter { it.isNotBlank() }.sorted().joinToString(",")}"
        val response = timed(key) {
            api.discoverBatch(language = "all", sections = sections.joinToString(","))
        }
        if (!response.ok) error(response.error?.message ?: "Discover is unavailable.")
        catalogCache.put(key, response, DiscoverBatchResponse.serializer())
        response
    }

    /** The cached batch for the instant paint (null = never fetched). */
    suspend fun discoverBatchCache(sections: List<String>): DiscoverBatchResponse? =
        catalogCache.peek(
            "discover/batch/${sections.filter { it.isNotBlank() }.sorted().joinToString(",")}",
            DiscoverBatchResponse.serializer(),
        )

    /**
     * GET /api/discover/filter?collection=<id>&rail=1 — one curated
     * collection rail (page 1, rail-sized slice through the SAME filter
     * pipeline the web uses — never a second TMDB path). WRITE-THROUGH
     * cached under the collection id.
     */
    suspend fun collectionRail(collectionId: String): Result<List<MediaListItemDto>> = runCatching {
        val response = timed("discover/coll/$collectionId") {
            api.discoverFilter(collection = collectionId, rail = 1, page = 1)
        }
        if (!response.ok) error(response.error?.message ?: "Discover is unavailable.")
        catalogCache.putList("discover/coll/$collectionId", response.items, MediaListItemDto.serializer())
        response.items
    }

    /** The cached collection rail for the instant paint. */
    suspend fun collectionRailCache(collectionId: String): List<MediaListItemDto>? =
        catalogCache.peekList("discover/coll/$collectionId", MediaListItemDto.serializer())

    /**
     * GET /api/discover/filter?<query> — the paged multi-filter grid ("View
     * all", the filter sheet, the vibe results). Paged by the caller
     * ("Load more"); page 1 of each query is cached MEMORY-ONLY so the
     * back-nav re-paint is instant without filling the DataStore.
     */
    suspend fun discoverGrid(query: DiscoverGridQuery, page: Int = 1): Result<DiscoverFilterResponse> = runCatching {
        val key = "discover/grid/${query.toApiQuery(1).hashCode()}/p$page"
        val response = timed(key) {
            api.discoverFilter(
                type = query.type,
                genres = query.genres.takeIf { it.isNotEmpty() }?.joinToString(","),
                excludeGenres = query.excludeGenres.takeIf { it.isNotEmpty() }?.joinToString(","),
                keywords = query.keywords.takeIf { it.isNotEmpty() }?.joinToString(","),
                excludeKeywords = query.excludeKeywords.takeIf { it.isNotEmpty() }?.joinToString(","),
                yearFrom = query.yearFrom,
                yearTo = query.yearTo,
                minRating = query.minRating,
                minVotes = query.minVotes,
                maxVotes = query.maxVotes,
                runtimeMax = query.runtimeMax,
                language = query.language,
                sort = query.sort.takeIf { it != DiscoverGridQuery.SORT_POPULARITY },
                collection = query.collection,
                mood = query.mood,
                provider = query.provider,
                page = page,
            )
        }
        if (!response.ok) error(response.error?.message ?: "Discover is unavailable.")
        if (page == 1 && !query.isEmptyForGrid) {
            catalogCache.put(key, response, DiscoverFilterResponse.serializer(), persistToDisk = false)
        }
        response
    }

    /** The cached grid page 1 for an identical RECENT query. */
    suspend fun discoverGridCache(query: DiscoverGridQuery): DiscoverFilterResponse? {
        if (query.isEmptyForGrid) return null
        val key = "discover/grid/${query.toApiQuery(1).hashCode()}/p1"
        if (catalogCache.isStale(key, CatalogCache.SEARCH_TTL_MS)) return null
        return catalogCache.peekMemory(key)
    }

    /**
     * GET /api/discover/rail?section=<id>&page=N — "View all" for the two
     * batch rails (theatre / new-ott): the SAME closed-union section paged
     * through the rail endpoint (the filter endpoint has no representation
     * for these two — no invented bundle). Reuses the ContentList DTO.
     * ROUND 2 — `provider` (a provider KEY) narrows the new-ott section to
     * that OTT app (the rail endpoint's real param — the filter endpoint has
     * NO provider dimension), so the same call also powers the New-on-OTT
     * app tabs.
     */
    suspend fun discoverRailPage(
        section: String,
        page: Int,
        provider: String? = null,
    ): Result<com.mavero.app.data.network.dto.ContentListResponse> = runCatching {
        val key = "discover/rail/$section/${provider ?: "all"}/p$page"
        val response = timed(key) {
            api.discoverRail(section = section, language = "all", provider = provider, page = page)
        }
        if (!response.ok) error(response.error?.message ?: "Discover is unavailable.")
        if (page == 1 && provider == null) {
            catalogCache.put(key, response, com.mavero.app.data.network.dto.ContentListResponse.serializer(), persistToDisk = false)
        }
        response
    }

    /**
     * POST /api/discover/vibe { phrase } — the AI Ask resolver. Never a 500
     * by contract (LLM failure → offline parser; `filter` null → nothing
     * matched). No cache layer on the app side — the phrase is the request.
     * NOTE (ROUND 2 root cause): a TYPE-ONLY parse (e.g. the bare phrase
     * "anime") returns ok:true with an EMPTY filter (type:"all", every list
     * empty, understood:[]) — the endpoint's honest not-understood answer.
     * The ViewModel must guard against it (the web does the same via
     * discoverVibeHasSemanticDimension); querying the grid with it dumps the
     * unfiltered popular catalog.
     */
    suspend fun vibe(phrase: String): Result<VibeResponse> = runCatching {
        val response = timed("discover/vibe") { api.discoverVibe(VibeRequestDto(phrase = phrase)) }
        if (!response.ok) error(response.error?.message ?: "Ask failed — try again.")
        response
    }

    // ------------------------------------------------------------------
    // ROUND 2 — hero title LOGO + OTT providers.
    // ------------------------------------------------------------------

    /**
     * In-memory logo cache (key "type:tmdb" — nulls cached too: a title
     * without a logo must not refetch on every slide visit). Process-lifetime
     * cache; the endpoint is CDN-cached server-side and the logo never
     * changes, so no TTL.
     */
    private val logoCache = HashMap<String, String?>()

    /**
     * GET /api/content/logo?tmdb=<digits>&type=movie|tv → the transparent
     * PNG title logo URL, or null when the title has none (the hero falls
     * back to the styled text title). Type: "movie" for movies AND anime
     * movies, "tv" for series and anime series (the TMDB vocabulary).
     */
    suspend fun contentLogo(tmdbId: String, type: String): Result<String?> = runCatching {
        val cacheKey = "$type:$tmdbId"
        if (logoCache.containsKey(cacheKey)) return@runCatching logoCache[cacheKey]
        val response = api.contentLogo(tmdb = tmdbId, type = type)
        val url = response.url?.takeIf { it.isNotBlank() }
        logoCache[cacheKey] = url
        url
    }

    /** In-memory provider list cache (public endpoint, stable within a session). */
    @Volatile
    private var providersCache: List<DiscoverProviderDto>? = null

    /**
     * GET /api/discover/providers — the India OTT provider list (the
     * New-on-OTT rail's app tabs). Cached in memory for the process
     * lifetime — the list is stable and the tabs render on every Discover
     * visit.
     */
    suspend fun discoverProviders(): Result<List<DiscoverProviderDto>> = runCatching {
        providersCache?.let { cached -> return@runCatching cached }
        val response = api.discoverProviders()
        if (!response.ok) error(response.error?.message ?: "OTT apps are unavailable.")
        val providers = response.providers.filter { it.key.isNotBlank() }
        providersCache = providers
        providers
    }

    // ------------------------------------------------------------------
    // Embed fallback + One Click
    // ------------------------------------------------------------------

    /**
     * R5.2 — the APP-START WARM-UP: called once AFTER the first screen is
     * drawn (never before), it fetches Upcoming page 1 + the Discover batch
     * (theatre + new-ott — the hero + the first two rails) through the SAME
     * write-through calls above, so the first tab switch paints instantly.
     * Streams/player data is NEVER prefetched. Every failure is swallowed —
     * a warm-up is invisible.
     */
    fun warmUpCaches() {
        appScope.launch {
            runCatching { upcoming(page = 1, cursor = null) }
        }
        appScope.launch {
            runCatching { discoverBatch(DISCOVER_BATCH_SECTIONS) }
        }
    }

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

        /**
         * The REAL batch section ids the rebuilt Discover page consumes (the
         * taxonomy has no curated "theatre" collection — "Running in Theatre"
         * maps to the batch section `theatre` = TMDB now-playing, "New on
         * OTT" to `new-ott`; the curated subgenre rails are collections
         * that ride /api/discover/filter?collection=<id>&rail=1).
         *
         * ROUND 2 (item 7) — the hero pool mixes TYPES: `popular-series`
         * (series) and `top-rated-anime` (anime) join the batch so the
         * carousel can mix movies + series + anime from ONE request. The
         * two extra sections are HERO POOL ONLY — they are NOT rendered as
         * rails (the rail list is owner-fixed).
         */
        val DISCOVER_BATCH_SECTIONS = listOf("theatre", "new-ott", "popular-series", "top-rated-anime")
    }

    /**
     * R5.4 — DEBUG-only timing around the catalog calls (tag MaveroPerf), so
     * the owner can read the cold/warm numbers straight from logcat. Release
     * builds skip the timing entirely (BuildConfig.DEBUG is a constant).
     */
    private suspend fun <T> timed(label: String, block: suspend () -> T): T {
        if (!BuildConfig.DEBUG) return block()
        val startedAt = android.os.SystemClock.elapsedRealtime()
        try {
            return block()
        } finally {
            Log.d(CatalogCache.PERF_TAG, "$label took ${android.os.SystemClock.elapsedRealtime() - startedAt}ms")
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
