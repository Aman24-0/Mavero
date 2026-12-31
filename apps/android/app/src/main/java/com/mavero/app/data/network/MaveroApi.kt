package com.mavero.app.data.network

import com.mavero.app.data.network.dto.ContentListResponse
import com.mavero.app.data.network.dto.ContentResponse
import com.mavero.app.data.network.dto.SearchResponse
import com.mavero.app.data.network.dto.StreamsResponse
import com.mavero.app.data.network.dto.SyncOkDto
import com.mavero.app.data.network.dto.SyncRequestDto
import com.mavero.app.data.network.dto.SyncResponseDto
import com.mavero.app.data.network.dto.UpcomingResponse
import retrofit2.Response
import retrofit2.http.Body
import retrofit2.http.GET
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
     * Direct addon streams for one title. `season`/`episode` are REQUIRED for
     * series/anime and must be ABSENT for movies (the server validates this).
     * Retrofit omits null @Query params from the URL.
     */
    @GET("api/android/streams")
    suspend fun streams(
        @Query("type") type: String,
        @Query("tmdbId") tmdbId: String,
        @Query("season") season: Int? = null,
        @Query("episode") episode: Int? = null,
    ): StreamsResponse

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
}
