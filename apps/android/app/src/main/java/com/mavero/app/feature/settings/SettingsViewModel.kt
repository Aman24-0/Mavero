package com.mavero.app.feature.settings

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import coil3.ImageLoader
import com.mavero.app.data.auth.AuthRepository
import com.mavero.app.data.prefs.AudioLanguagePref
import com.mavero.app.data.prefs.PlaybackPrefsRepository
import com.mavero.app.data.prefs.QualityPref
import com.mavero.app.data.prefs.SubtitleLanguagePref
import com.mavero.app.data.search.RecentSearchesStore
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
 * R4.5 (POLISH) — adds the DATA section actions (clear image cache / clear
 * recent searches; the local library is deliberately NOT clearable here) and
 * the About facts (app version from BuildConfig).
 */
@HiltViewModel
class SettingsViewModel @Inject constructor(
    private val authRepository: AuthRepository,
    private val playbackPrefsRepository: PlaybackPrefsRepository,
    private val imageLoader: ImageLoader,
    private val recentSearches: RecentSearchesStore,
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

    /** R4.5 — app version from BuildConfig (About section). */
    val appVersion: String = com.mavero.app.BuildConfig.VERSION_NAME

    fun signOut() {
        viewModelScope.launch {
            authRepository.signOut().fold(
                onSuccess = { _actionMessage.value = "" },
                onFailure = { _actionMessage.value = "Sign out failed. Try again." },
            )
        }
    }

    /**
     * R4.5 — clears BOTH Coil caches (memory + the 100 MB disk store). The
     * posters reload lazily on the next scroll.
     */
    fun clearImageCache() {
        imageLoader.memoryCache?.clear()
        imageLoader.diskCache?.clear()
        _actionMessage.value = "Image cache cleared."
    }

    /** R4.5 — empties the device-local recent searches. */
    fun clearRecentSearches() {
        viewModelScope.launch {
            recentSearches.clearAll()
            _actionMessage.value = "Recent searches cleared."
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
