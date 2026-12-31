package com.mavero.app.feature.auth

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.mavero.app.data.auth.AuthRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * ANDROID PHASE 1 — sign-in state (B2). R4.4 (POLISH): the error text is
 * MAPPED to clear, honest messages (wrong credentials vs network) instead of
 * leaking the raw Supabase SDK message.
 *
 * On success the library sync runs automatically — the process-wide session
 * collector (data.library.LibrarySyncController) reacts to the new
 * Authenticated status and pulls → merges → pushes silently.
 */
@HiltViewModel
class SignInViewModel @Inject constructor(
    private val authRepository: AuthRepository,
) : ViewModel() {

    /** True while a Supabase session exists (drives the auto-pop-back). */
    val signedIn: StateFlow<Boolean> = authRepository.sessionStatus
        .map { status -> status is io.github.jan.supabase.auth.status.SessionStatus.Authenticated }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), false)

    private val _inFlight = MutableStateFlow(false)
    val inFlight: StateFlow<Boolean> = _inFlight.asStateFlow()

    private val _message = MutableStateFlow("")
    val message: StateFlow<String> = _message.asStateFlow()

    fun signIn(email: String, password: String) {
        _inFlight.value = true
        _message.value = ""
        viewModelScope.launch {
            authRepository.signInWithEmail(email, password).fold(
                onSuccess = { _message.value = "" },
                onFailure = { throwable -> _message.value = readableError(throwable) },
            )
            _inFlight.value = false
        }
    }

    /** R4.4 — clear inline errors; never the raw SDK exception text. */
    private fun readableError(throwable: Throwable): String {
        val raw = throwable.message ?: ""
        return when {
            raw.contains("Invalid login credentials", ignoreCase = true) ->
                "Wrong email or password. Try again."
            raw.contains("Email not confirmed", ignoreCase = true) ->
                "This email has not been confirmed yet."
            raw.contains("rate limit", ignoreCase = true) ->
                "Too many attempts. Wait a minute and try again."
            raw.contains("Unable to resolve host", ignoreCase = true) ||
                raw.contains("Failed to connect", ignoreCase = true) ||
                throwable is java.io.IOException ->
                "You appear to be offline. Check your connection and try again."
            else -> "Sign in failed. Check your email and password."
        }
    }
}
