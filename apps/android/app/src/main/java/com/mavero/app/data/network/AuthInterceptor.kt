package com.mavero.app.data.network

import com.mavero.app.BuildConfig
import com.mavero.app.data.auth.AuthRepository
import kotlinx.coroutines.runBlocking
import okhttp3.Authenticator
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.Interceptor
import okhttp3.Request
import okhttp3.Response
import okhttp3.Route

/**
 * ANDROID PHASE 1 — bearer-token plumbing for the native app.
 *
 * [AuthInterceptor] attaches `Authorization: Bearer <accessToken>` to Mavero
 * API calls whenever a Supabase session exists (guest requests stay
 * unauthenticated). [TokenAuthenticator] reacts to a 401 by refreshing the
 * session once and replaying the request with the fresh token.
 *
 * Both run on OkHttp worker threads — `runBlocking` there is safe and bounded
 * (a local token read, or one Supabase refresh roundtrip).
 */
class AuthInterceptor(private val authRepository: AuthRepository) : Interceptor {

    private val apiHost: String? = BuildConfig.MAVERO_API_BASE_URL.toHttpUrlOrNull()?.host

    override fun intercept(chain: Interceptor.Chain): Response {
        val request = chain.request()
        // Attach ONLY to our own API host — never to arbitrary media hosts.
        if (apiHost == null || request.url.host != apiHost) return chain.proceed(request)
        val token = runBlocking { authRepository.accessTokenOrNull() }
        if (token.isNullOrBlank()) return chain.proceed(request)
        return chain.proceed(
            request.newBuilder().header("Authorization", "Bearer $token").build()
        )
    }
}

class TokenAuthenticator(private val authRepository: AuthRepository) : Authenticator {

    override fun authenticate(route: Route?, response: Response): Request? {
        // One replay only — a second 401 for the same request means the
        // refresh did not help (bad credentials, revoked session).
        if (response.priorResponse != null) return null

        val token = runBlocking { authRepository.refreshedAccessTokenOrNull() }
            ?: return null // signed out → give up (the call surfaces as 401)

        return response.request.newBuilder()
            .header("Authorization", "Bearer $token")
            .build()
    }
}
