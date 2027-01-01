package com.mavero.app.data.content

import com.mavero.app.data.cache.CatalogCache
import com.mavero.app.data.network.MaveroApi
import com.mavero.app.data.network.dto.DiscoverBatchResponse
import com.mavero.app.data.network.dto.DiscoverFilterResponse
import com.mavero.app.data.network.dto.DiscoverProviderDto
import com.mavero.app.data.network.dto.MediaListItemDto
import com.mavero.app.data.network.dto.VibeRequestDto
import com.mavero.app.data.network.dto.VibeResponse
import com.mavero.app.di.ApplicationScope
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Discover V2 endpoint family (batch / collection rails / filter grid /
 * vibe / providers), split out of [ContentRepository] by endpoint family —
 * the same calls, the same cache keys, the same behaviour; only the
 * injection surface moved.
 */
@Singleton
class DiscoverRepository @Inject constructor(
    private val api: MaveroApi,
    private val catalogCache: CatalogCache,
    @ApplicationScope private val appScope: CoroutineScope,
) {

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
     * ROUND 4 (item 3) — GET /api/discover/filter?collection=<id>&page=N —
     * the collection rail's NEXT pages. The initial rail=1 slice is page 1
     * only; the NON-rail filter endpoint pages the SAME collection preset
     * ({ ok, items, page, hasNextPage }). Not cached — the rail appends the
     * fresh page and dedups by id; an empty page / hasNextPage=false ends
     * the paging (the endpoint can honestly return an empty merge page when
     * a leg runs dry, so the empty-page stop is part of the contract).
     */
    suspend fun collectionRailPage(collectionId: String, page: Int): Result<DiscoverFilterResponse> = runCatching {
        val response = timed("discover/coll/$collectionId/p$page") {
            api.discoverFilter(collection = collectionId, page = page)
        }
        if (!response.ok) error(response.error?.message ?: "Discover is unavailable.")
        response
    }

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
                // A3 (round 5) — a section explore page with a dimension the
                // rail endpoint cannot express rides the filter endpoint's
                // section base instead (theatre | new-ott).
                section = query.section,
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
     * A3 (round 5) — the explore page's sheet dimensions the rail endpoint
     * REALLY accepts ride along: `language` (the query's language, "all"
     * when unset — the call used to hardcode "all") and `type` (the rail's
     * closed union movie|series|anime — new-ott only). The cache key
     * includes BOTH.
     */
    suspend fun discoverRailPage(
        section: String,
        page: Int,
        provider: String? = null,
        language: String = "all",
        type: String? = null,
    ): Result<com.mavero.app.data.network.dto.ContentListResponse> = runCatching {
        val key = "discover/rail/$section/${provider ?: "all"}/$language/${type ?: "all"}/p$page"
        val response = timed(key) {
            api.discoverRail(section = section, language = language, provider = provider, type = type, page = page)
        }
        if (!response.ok) error(response.error?.message ?: "Discover is unavailable.")
        if (page == 1) {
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

    /**
     * R5.2 — the APP-START WARM-UP (the Discover half): the Discover batch
     * (theatre + new-ott — the hero + the first two rails) through the SAME
     * write-through [discoverBatch], so the first Discover paint is instant.
     * Every failure is swallowed — a warm-up is invisible.
     */
    fun warmUpCaches() {
        appScope.launch {
            runCatching { discoverBatch(DISCOVER_BATCH_SECTIONS) }
        }
    }

    companion object {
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
}
