package com.mavero.app.data.network

import com.mavero.app.data.network.dto.ContentListResponse
import com.mavero.app.data.network.dto.ContentLogoResponse
import com.mavero.app.data.network.dto.ContentResponse
import com.mavero.app.data.network.dto.DiscoverBatchResponse
import com.mavero.app.data.network.dto.DiscoverFilterResponse
import com.mavero.app.data.network.dto.DiscoverProvidersResponse
import com.mavero.app.data.network.dto.EmbedsResponse
import com.mavero.app.data.network.dto.OneClickResolveResponse
import com.mavero.app.data.network.dto.OneClickResponse
import com.mavero.app.data.network.dto.RecommendationsResponseDto
import com.mavero.app.data.network.dto.SearchResponse
import com.mavero.app.data.network.dto.SeasonResponseDto
import com.mavero.app.data.network.dto.StreamsResponse
import com.mavero.app.data.network.dto.SyncOkDto
import com.mavero.app.data.network.dto.SyncRequestDto
import com.mavero.app.data.network.dto.SyncResponseDto
import com.mavero.app.data.network.dto.UpcomingResponse
import com.mavero.app.data.network.dto.VibeRequestDto
import com.mavero.app.data.network.dto.VibeResponse
import retrofit2.Response
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Path
import retrofit2.http.Query

/**
 * The Mavero web API surface the app consumes.
 *
 * Base URL comes from BuildConfig.MAVERO_API_BASE_URL (Gradle property
 * `mavero.apiBaseUrl`, default https://maveroweb.space).
 */
interface MaveroApi {

    /** TV detail endpoint — the same payload the TV widget consumes. */
    @GET("api/tv/content/{type}/{id}")
    suspend fun content(
        @Path("type") type: String,
        @Path("id") id: String,
    ): ContentResponse

    /**
     * R1.1 (POLISH) — the season's EPISODE guide. The detail payload's
     * seasonsData rows carry NO episodes[] (episodes come from this separate
     * endpoint — the verified root cause of the empty episode list).
     *
     * GET api/content/series/{id}/season/{season} — `id` is the PREFIXED
     * content id ("series-<tmdbId>" for series, "anime-<tmdbId>" for anime —
     * the server strips both prefixes itself); season 0..99.
     * Answer: { ok, season: SeasonDto } — the same SeasonDto the detail
     * payload carries, now WITH the episodes[] rows.
     */
    @GET("api/content/series/{id}/season/{season}")
    suspend fun seriesSeason(
        @Path("id") id: String,
        @Path("season") season: Int,
    ): SeasonResponseDto

    /**
     * R2.8 (POLISH) — the classified "You may like" rail.
     * GET api/content/recommendations/{type}/{id} — `type` is the app
     * vocabulary (movie | series | anime), `id` the PREFIXED content id.
     * Answer: { ok, recommendations: MediaItem[] }.
     */
    @GET("api/content/recommendations/{type}/{id}")
    suspend fun recommendations(
        @Path("type") type: String,
        @Path("id") id: String,
    ): RecommendationsResponseDto

    /**
     * Direct addon streams for one title. `season`/`episode` are REQUIRED for
     * series/anime and must be ABSENT for movies (the server validates this).
     * Retrofit omits null @Query params from the URL.
     *
     * R1.6 (POLISH): wrapped in Response<> — on a non-2xx (400/429/5xx)
     * Retrofit would otherwise throw a raw HttpException ("HTTP 400" — the
     * error text the owner actually saw). With the wrapper the caller reads
     * the JSON error body { ok:false, error:{ code, message } } and shows a
     * READABLE state instead.
     */
    @GET("api/android/streams")
    suspend fun streams(
        @Query("type") type: String,
        @Query("tmdbId") tmdbId: String,
        @Query("season") season: Int? = null,
        @Query("episode") episode: Int? = null,
    ): Response<StreamsResponse>

    // ------------------------------------------------------------------
    // ANDROID PHASE 2 — catalog endpoints (Part C).
    // ------------------------------------------------------------------

    /**
     * GET /api/content/discover/{type} — one ranked flat list per type
     * (movie | series | anime). The server caps page at 1..20.
     */
    @GET("api/content/discover/{type}")
    suspend fun discover(
        @Path("type") type: String,
        @Query("page") page: Int = 1,
    ): ContentListResponse

    /**
     * GET /api/content/search?q=&type=&page= — type omitted (null) searches
     * across all types. `q` is capped by the server at 120 chars.
     */
    @GET("api/content/search")
    suspend fun search(
        @Query("q") q: String,
        @Query("type") type: String? = null,
        @Query("page") page: Int = 1,
    ): SearchResponse

    /**
     * GET /api/upcoming?startDate=&type=&language=&page=&cursor= — cursor
     * pagination. Omitted startDate = today (UTC window, server-parsed);
     * `type` "all" merges movie + series + anime; the cursor is an opaque
     * token echoed back verbatim with the next page number.
     */
    @GET("api/upcoming")
    suspend fun upcoming(
        @Query("startDate") startDate: String? = null,
        @Query("type") type: String = "all",
        @Query("language") language: String? = null,
        @Query("page") page: Int = 1,
        @Query("cursor") cursor: String? = null,
    ): UpcomingResponse

    /** Cloud progress sync — same endpoint the web app uses. */
    @PUT("api/account/sync")
    suspend fun syncProgress(@Body body: SyncRequestDto): Response<SyncOkDto>

    /**
     * Pulls the stored cloud progress AND favorites (the favorites GET lives
     * here — /api/account/favorites is DELETE-only).
     */
    @GET("api/account/sync")
    suspend fun pullSync(): SyncResponseDto

    // ------------------------------------------------------------------
    // DISCOVER REBUILD (page 1 of the page-by-page polish) — Discover V2.
    // ------------------------------------------------------------------

    /**
     * GET /api/discover/batch?language=all&sections=theatre,new-ott — MANY
     * rails in ONE request (cross-rail deduped server-side). `sections` is
     * validated against the closed section-key union (theatre / new-ott /
     * popular-* / top-rated-* / genre-*) — unknown keys are a 400. The
     * curated subgenre collections are NOT batch sections; they ride
     * [discoverFilter] with collection=<id>&rail=1.
     */
    @GET("api/discover/batch")
    suspend fun discoverBatch(
        @Query("language") language: String = "all",
        @Query("sections") sections: String? = null,
    ): DiscoverBatchResponse

    /**
     * GET /api/discover/rail?section=<id>&page=N — ONE rail of the closed
     * section union, paged ("View all" for the theatre / new-ott rails, the
     * New-on-OTT provider tabs and the "Running in Theatre" load-more).
     * `provider` (a provider KEY from /api/discover/providers) narrows the
     * new-ott section to that OTT; `page` is capped 1..20 server-side.
     * A3 (round 5) — `type` (movie | series | anime, the endpoint's closed
     * union) and the REAL `language` ride along for the new-ott explore
     * page (the server rejects a type on the sections that cannot take
     * one — a 400 — so theatre never sends it).
     */
    @GET("api/discover/rail")
    suspend fun discoverRail(
        @Query("section") section: String,
        @Query("language") language: String = "all",
        @Query("provider") provider: String? = null,
        @Query("type") type: String? = null,
        @Query("page") page: Int = 1,
    ): ContentListResponse

    /**
     * ROUND 2 — GET /api/content/logo?tmdb=<digits>&type=movie|tv
     * → { url: string | null } — the cached TMDB title logo (transparent
     * PNG) or null when none exists. The Discover hero renders THIS as the
     * slide title (styled-text fallback when null). Non-2xx still yields a
     * typed failure — the caller falls back to the text title.
     */
    @GET("api/content/logo")
    suspend fun contentLogo(
        @Query("tmdb") tmdb: String,
        @Query("type") type: String,
    ): ContentLogoResponse

    /**
     * ROUND 2 — GET /api/discover/providers — the India OTT provider list
     * ({ providerId, name, key, logoUrl }) the New-on-OTT rail's tabs are
     * built from. Public, CDN-cached, no user state.
     */
    @GET("api/discover/providers")
    suspend fun discoverProviders(): DiscoverProvidersResponse

    /**
     * GET /api/discover/filter — the paged Discover results behind the grid
     * AND (with rail=1) the collection rails. Every param is validated
     * server-side against the shared taxonomy (unknown genre id / language /
     * sort / preset id → 400). Omitted (null) params are left out of the URL
     * by Retrofit; `rail=1` forces page 1 + a rail-sized item cap.
     */
    @GET("api/discover/filter")
    suspend fun discoverFilter(
        @Query("type") type: String? = null,
        @Query("genres") genres: String? = null,
        @Query("excludeGenres") excludeGenres: String? = null,
        @Query("keywords") keywords: String? = null,
        @Query("excludeKeywords") excludeKeywords: String? = null,
        @Query("yearFrom") yearFrom: Int? = null,
        @Query("yearTo") yearTo: Int? = null,
        @Query("minRating") minRating: Double? = null,
        @Query("minVotes") minVotes: Int? = null,
        @Query("maxVotes") maxVotes: Int? = null,
        @Query("runtimeMax") runtimeMax: Int? = null,
        @Query("language") language: String? = null,
        @Query("sort") sort: String? = null,
        @Query("collection") collection: String? = null,
        @Query("mood") mood: String? = null,
        /** A3 (round 5) — the SECTION dimension: a batch section's TMDB
         *  base constraint on top of the filters (theatre | new-ott; the
         *  server's closed union — anything else is a 400). Powers the
         *  section explore page's sheet dims the rail endpoint cannot
         *  express (genres / rating / year / runtime / keywords / sort). */
        @Query("section") section: String? = null,
        @Query("rail") rail: Int? = null,
        /** ROUND 3 (item 7) — the India OTT app filter (a provider KEY from
         *  /api/discover/providers; the server resolves it to the TMDB
         *  with_watch_providers id on every leg). */
        @Query("provider") provider: String? = null,
        @Query("page") page: Int = 1,
    ): DiscoverFilterResponse

    /**
     * POST /api/discover/vibe  { phrase } — the AI Ask endpoint. Turns a
     * natural-language phrase into the SAME DiscoverFilterState the grid
     * consumes (never a 500: LLM failures degrade to the offline parser,
     * and `filter` is null when nothing matched).
     */
    @POST("api/discover/vibe")
    suspend fun discoverVibe(@Body body: VibeRequestDto): VibeResponse

    // ------------------------------------------------------------------
    // ANDROID PHASE 3 — embed fallback (Part A) + One Click (Part D).
    // ------------------------------------------------------------------

    /**
     * GET /api/android/embeds — the Mavero-managed EMBED sources for one
     * title, URLs already built server-side (templates never leave the
     * server). `season`/`episode` are REQUIRED for series/anime and ABSENT
     * for movies — the same validation contract as [streams].
     */
    @GET("api/android/embeds")
    suspend fun embeds(
        @Query("type") type: String,
        @Query("tmdbId") tmdbId: String,
        @Query("season") season: Int? = null,
        @Query("episode") episode: Int? = null,
    ): Response<EmbedsResponse>

    /**
     * GET /api/downloader/oneclick — One Click download cards. The WEB type
     * vocabulary is "movie" | "tv" (NOT the app's "series"); season+episode
     * are both required together for tv and forbidden for movie. A disabled
     * One Click provider answers 404 (surfaced via Response so the caller
     * can distinguish it from a scrape failure).
     */
    @GET("api/downloader/oneclick")
    suspend fun oneClick(
        @Query("tmdb") tmdb: String,
        @Query("type") type: String,
        @Query("season") season: Int? = null,
        @Query("episode") episode: Int? = null,
    ): Response<OneClickResponse>

    /**
     * GET /api/downloader/oneclick/resolve — turns a card's "/get?t=…" href
     * into the DIRECT file URL (server reads one byte of the upstream
     * redirect). 502 { ok:false, reason } on failure — surfaced via Response.
     */
    @GET("api/downloader/oneclick/resolve")
    suspend fun resolveOneClick(@Query("href") href: String): Response<OneClickResolveResponse>
}
