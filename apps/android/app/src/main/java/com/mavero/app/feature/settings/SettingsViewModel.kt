package com.mavero.app.feature.settings

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.mavero.app.data.auth.AuthRepository
import com.mavero.app.data.prefs.AudioLanguagePref
import com.mavero.app.data.prefs.PlaybackPrefsRepository
import com.mavero.app.data.prefs.QualityPref
import com.mavero.app.data.prefs.SubtitleLanguagePref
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
 * ANDROID PHASE 1 — Settings state: account (sign in/out) + playback prefs (B5).
 */
@HiltViewModel
class SettingsViewModel @Inject constructor(
    private val authRepository: AuthRepository,
    private val playbackPrefsRepository: PlaybackPrefsRepository,
) : ViewModel() {

    /** The signed-in user's email, or null when browsing as guest. */
    val signedInEmail: StateFlow<String?> = authRepository.sessionStatus
        .map { status ->
            (status as? io.github.jan.supabase.auth.status.SessionStatus.Authenticated)
                ?.session?.user?.email
        }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), null)

    val audioLanguage: StateFlow<AudioLanguagePref> = playbackPrefsRepository.audioLanguage
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), AudioLanguagePref.AUTO)

    val subtitleLanguage: StateFlow<SubtitleLanguagePref> = playbackPrefsRepository.subtitleLanguage
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), SubtitleLanguagePref.OFF)

    val quality: StateFlow<QualityPref> = playbackPrefsRepository.quality
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), QualityPref.AUTO)

    private val _actionMessage = MutableStateFlow("")
    val actionMessage: StateFlow<String> = _actionMessage.asStateFlow()

    fun signOut() {
        viewModelScope.launch {
            authRepository.signOut().fold(
                onSuccess = { _actionMessage.value = "" },
                onFailure = { _actionMessage.value = "Sign out failed. Try again." },
            )
        }
    }

    fun setAudioLanguage(pref: AudioLanguagePref) {
        viewModelScope.launch { playbackPrefsRepository.setAudioLanguage(pref) }
    }

    fun setSubtitleLanguage(pref: SubtitleLanguagePref) {
        viewModelScope.launch { playbackPrefsRepository.setSubtitleLanguage(pref) }
    }

    fun setQuality(pref: QualityPref) {
        viewModelScope.launch { playbackPrefsRepository.setQuality(pref) }
    }
}
