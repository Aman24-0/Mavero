package com.mavero.app.data.auth

import com.mavero.app.BuildConfig
import io.github.jan.supabase.SupabaseClient
import io.github.jan.supabase.auth.Auth
import io.github.jan.supabase.auth.auth
import io.github.jan.supabase.auth.providers.builtin.Email
import io.github.jan.supabase.auth.status.SessionStatus
import io.github.jan.supabase.createSupabaseClient
import io.github.jan.supabase.postgrest.Postgrest
import kotlinx.coroutines.flow.Flow
import javax.inject.Inject
import javax.inject.Singleton

/**
 * ANDROID PHASE 1 — Supabase auth (email + password).
 *
 * Guest-first contract: browsing and playback work WITHOUT a session. Signing
 * in only adds cloud library/progress sync (the OkHttp interceptor attaches
 * the bearer token, and the server hook resolves it additively).
 */
@Singleton
class AuthRepository @Inject constructor(supabase: SupabaseClient) {

    private val auth = supabase.auth

    /** Observable session state (Authenticated / NotAuthenticated / Refreshing). */
    val sessionStatus: Flow<SessionStatus> = auth.sessionStatus

    /** Signs in with email + password (Supabase Auth, same account as the web app). */
    suspend fun signInWithEmail(email: String, password: String): Result<Unit> = runCatching {
        auth.signInWith(Email) {
            this.email = email
            this.password = password
        }
    }

    suspend fun signOut(): Result<Unit> = runCatching {
        auth.signOut()
    }

    /**
     * The current access token WITHOUT a refresh roundtrip, or null when
     * signed out. Used by the OkHttp interceptor on every request.
     */
    suspend fun accessTokenOrNull(): String? = runCatching {
        auth.currentAccessTokenOrNull()
    }.getOrNull()

    /**
     * Forces a token refresh, then returns the fresh token (or null when
     * signed out / refresh failed). Used by the OkHttp Authenticator on 401.
     */
    suspend fun refreshedAccessTokenOrNull(): String? = runCatching {
        auth.refreshCurrentSession()
        auth.currentAccessTokenOrNull()
    }.getOrNull()

    /** Cheap signed-in probe (local token check — no network). */
    suspend fun isSignedIn(): Boolean = accessTokenOrNull() != null
}

/**
 * DI provider for the Supabase client. The URL + publishable key come from
 * BuildConfig (public credentials — identical to what the web app ships).
 * A placeholder client is built when unconfigured so the graph still constructs
 * (auth calls fail gracefully; guest browsing is unaffected).
 */
@Singleton
class SupabaseClientProvider @Inject constructor() {
    val client: SupabaseClient by lazy {
        createSupabaseClient(
            BuildConfig.MAVERO_SUPABASE_URL.ifBlank { "https://placeholder.supabase.co" },
            BuildConfig.MAVERO_SUPABASE_ANON_KEY.ifBlank { "placeholder-anon-key" },
        ) {
            install(Auth)
            install(Postgrest)
        }
    }
}
