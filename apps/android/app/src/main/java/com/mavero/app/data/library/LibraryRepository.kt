package com.mavero.app.data.library

import com.mavero.app.data.auth.AuthRepository
import com.mavero.app.data.network.MaveroApi
import com.mavero.app.data.network.dto.FavoriteRecordDto
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import javax.inject.Inject
import javax.inject.Singleton

/**
 * ANDROID PHASE 2 (C5) — the signed-in user's library (favourites).
 *
 * The favourites GET lives on GET /api/account/sync (the same payload the web
 * app pulls for cloud sync) — /api/account/favorites itself is DELETE-only
 * (tombstone removal), so no new server endpoint is needed. Records already
 * carry a snapshot (title/poster/year/…), so the library renders without any
 * per-title follow-up requests.
 */
@Singleton
class LibraryRepository @Inject constructor(
    private val api: MaveroApi,
    private val authRepository: AuthRepository,
) {

    /** Emits true while a Supabase session exists (guest-first contract). */
    val signedIn: Flow<Boolean> = authRepository.sessionStatus.map { status ->
        status is io.github.jan.supabase.auth.status.SessionStatus.Authenticated
    }

    /**
     * The user's favourites from the cloud, newest first (the server orders by
     * updated_at DESC). Guests get an empty list — the UI shows the sign-in
     * card instead.
     */
    suspend fun favorites(): Result<List<FavoriteRecordDto>> = runCatching {
        if (!authRepository.isSignedIn()) return@runCatching emptyList()
        api.pullSync().favorites
    }
}
