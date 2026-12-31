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
 * ANDROID PHASE 1 — sign-in state (B2).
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
                onFailure = { throwable ->
                    _message.value = throwable.message?.take(160) ?: "Sign in failed. Check your email and password."
                },
            )
            _inFlight.value = false
        }
    }
}
