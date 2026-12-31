package com.mavero.app.data.prefs

import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import javax.inject.Inject
import javax.inject.Singleton

/**
 * ANDROID PHASE 1 — persisted playback preferences (B5), read by the player's
 * auto-select + track selection. Stored in DataStore, exposed as Flows.
 */

/** Default audio language pref. `AUTO` = no forced language. */
enum class AudioLanguagePref(val id: String, val label: String, val languageCode: String?) {
    AUTO("auto", "Auto", null),
    HINDI("hindi", "Hindi", "hin"),
    ENGLISH("english", "English", "eng"),
    TAMIL("tamil", "Tamil", "tam"),
    TELUGU("telugu", "Telugu", "tel"),
    ;

    companion object {
        fun from(id: String?): AudioLanguagePref = entries.firstOrNull { it.id == id } ?: AUTO
    }
}

/** Default subtitle language pref. */
enum class SubtitleLanguagePref(val id: String, val label: String, val languageCode: String?) {
    OFF("off", "Off", null),
    ENGLISH("english", "English", "eng"),
    HINDI("hindi", "Hindi", "hin"),
    ;

    companion object {
        fun from(id: String?): SubtitleLanguagePref = entries.firstOrNull { it.id == id } ?: OFF
    }
}

/** Default quality pref — the auto-select ranks these, never forcing 4K. */
enum class QualityPref(val id: String, val label: String) {
    AUTO("auto", "Auto"),
    P1080("1080p", "1080p"),
    P720("720p", "720p"),
    P480("480p", "480p"),
    ;

    companion object {
        fun from(id: String?): QualityPref = entries.firstOrNull { it.id == id } ?: AUTO
    }
}

private val KEY_AUDIO_LANGUAGE = stringPreferencesKey("playback_audio_language")
private val KEY_SUBTITLE_LANGUAGE = stringPreferencesKey("playback_subtitle_language")
private val KEY_QUALITY = stringPreferencesKey("playback_quality")

@Singleton
class PlaybackPrefsRepository @Inject constructor(
    private val dataStore: DataStore<Preferences>,
) {
    val audioLanguage: Flow<AudioLanguagePref> =
        dataStore.data.map { AudioLanguagePref.from(it[KEY_AUDIO_LANGUAGE]) }

    val subtitleLanguage: Flow<SubtitleLanguagePref> =
        dataStore.data.map { SubtitleLanguagePref.from(it[KEY_SUBTITLE_LANGUAGE]) }

    val quality: Flow<QualityPref> =
        dataStore.data.map { QualityPref.from(it[KEY_QUALITY]) }

    suspend fun setAudioLanguage(pref: AudioLanguagePref) {
        dataStore.edit { it[KEY_AUDIO_LANGUAGE] = pref.id }
    }

    suspend fun setSubtitleLanguage(pref: SubtitleLanguagePref) {
        dataStore.edit { it[KEY_SUBTITLE_LANGUAGE] = pref.id }
    }

    suspend fun setQuality(pref: QualityPref) {
        dataStore.edit { it[KEY_QUALITY] = pref.id }
    }
}
