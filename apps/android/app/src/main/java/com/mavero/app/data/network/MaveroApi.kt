package com.mavero.app.data.network

import com.mavero.app.data.network.dto.ContentResponse
import com.mavero.app.data.network.dto.StreamsResponse
import com.mavero.app.data.network.dto.SyncOkDto
import com.mavero.app.data.network.dto.SyncRequestDto
import com.mavero.app.data.network.dto.SyncResponseDto
import retrofit2.Response
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.PUT
import retrofit2.http.Path
import retrofit2.http.Query

/**
 * ANDROID PHASE 1 — the Mavero web API surface the app consumes.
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

    /** Cloud progress sync — same endpoint the web app uses. */
    @PUT("api/account/sync")
    suspend fun syncProgress(@Body body: SyncRequestDto): Response<SyncOkDto>

    /** Pulls the stored cloud progress (used for cross-device resume). */
    @GET("api/account/sync")
    suspend fun pullSync(): SyncResponseDto
}
