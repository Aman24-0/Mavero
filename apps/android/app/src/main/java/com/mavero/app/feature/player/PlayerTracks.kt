package com.mavero.app.feature.player

import androidx.lifecycle.viewModelScope
import androidx.media3.common.C
import androidx.media3.common.TrackSelectionOverride
import com.mavero.app.data.prefs.QualityPref
import com.mavero.app.data.prefs.SubtitleLanguagePref
import kotlinx.coroutines.launch

data class PlayerTrackOption(
    val label: String,
    val language: String?,
    val height: Int?,
    val groupMediaId: androidx.media3.common.TrackGroup,
    val trackIndex: Int,
)

/** Audio tracks reported by the player for the CURRENT stream. */
fun PlayerViewModel.audioTracks(): List<PlayerTrackOption> {
    val mediaController = _controller.value ?: return emptyList()
    return mediaController.currentTracks.groups
        .filter { it.type == C.TRACK_TYPE_AUDIO && it.isSupported }
        .flatMap { group ->
            (0 until group.length).map { i ->
                val format = group.getTrackFormat(i)
                PlayerTrackOption(
                    label = format.label ?: languageLabel(format.language) ?: "Audio ${i + 1}",
                    language = format.language,
                    height = null,
                    groupMediaId = group.mediaTrackGroup,
                    trackIndex = i,
                )
            }
        }
        .distinctBy { it.label to it.language }
}

/** Video levels reported by the player (HLS renditions). */
fun PlayerViewModel.videoTracks(): List<PlayerTrackOption> {
    val mediaController = _controller.value ?: return emptyList()
    return mediaController.currentTracks.groups
        .filter { it.type == C.TRACK_TYPE_VIDEO && it.isSupported }
        .flatMap { group ->
            (0 until group.length).map { i ->
                val format = group.getTrackFormat(i)
                PlayerTrackOption(
                    label = if (format.height > 0) "${format.height}p" else "Auto (source)",
                    language = null,
                    height = format.height,
                    groupMediaId = group.mediaTrackGroup,
                    trackIndex = i,
                )
            }
        }
        .distinctBy { it.height to it.groupMediaId }
}

/** True when the player has no selectable video renditions (progressive). */
fun PlayerViewModel.hasVideoRenditions(): Boolean = videoTracks().any { (it.height ?: 0) > 0 }

fun PlayerViewModel.selectAudioTrack(option: PlayerTrackOption) {
    val mediaController = _controller.value ?: return
    mediaController.trackSelectionParameters = mediaController.trackSelectionParameters.buildUpon()
        .setOverrideForType(TrackSelectionOverride(option.groupMediaId, option.trackIndex))
        .build()
}

fun PlayerViewModel.selectVideoTrack(option: PlayerTrackOption) {
    val mediaController = _controller.value ?: return
    mediaController.trackSelectionParameters = mediaController.trackSelectionParameters.buildUpon()
        .setOverrideForType(TrackSelectionOverride(option.groupMediaId, option.trackIndex))
        .build()
}

/** Quality = Auto: clear the video override (track selector picks freely). */
fun PlayerViewModel.selectQualityAuto() {
    val mediaController = _controller.value ?: return
    mediaController.trackSelectionParameters = mediaController.trackSelectionParameters.buildUpon()
        .clearOverridesOfType(C.TRACK_TYPE_VIDEO)
        .build()
}

fun PlayerViewModel.setSubtitlesOff() {
    val mediaController = _controller.value ?: return
    mediaController.trackSelectionParameters = mediaController.trackSelectionParameters.buildUpon()
        .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
        .build()
}

fun PlayerViewModel.selectSubtitleLanguage(languageCode: String) {
    val mediaController = _controller.value ?: return
    mediaController.trackSelectionParameters = mediaController.trackSelectionParameters.buildUpon()
        .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false)
        .setPreferredTextLanguage(languageCode)
        .build()
}

fun PlayerViewModel.setPlaybackSpeed(speed: Float) {
    val mediaController = _controller.value ?: return
    mediaController.playbackParameters = mediaController.playbackParameters.withSpeed(speed)
}

fun PlayerViewModel.togglePlayPause() {
    _controller.value?.let { if (it.isPlaying) it.pause() else it.play() }
}

/**
 * PHASE 2 (B1): closing the player stops playback — the top-left back
 * button and the system back both call this before popping the route.
 * A stopped Media3 player KEEPS its position, so the progress save below
 * still records the exact point the user left off at.
 */
fun PlayerViewModel.stopPlayback() {
    val mediaController = _controller.value ?: return
    mediaController.stop()
    mediaController.clearMediaItems()
    if (_currentStream.value != null) {
        viewModelScope.launch { saveProgress() }
    }
}

fun PlayerViewModel.seekBack() {
    _controller.value?.seekBack()
}

fun PlayerViewModel.seekForward() {
    _controller.value?.seekForward()
}

fun PlayerViewModel.seekTo(positionMs: Long) {
    _controller.value?.seekTo(positionMs)
}

// ------------------------------------------------------------------
// Track selection / transport controls (driven by the UI)
// ------------------------------------------------------------------

internal fun PlayerViewModel.applyDefaultTrackParameters() {
    val mediaController = _controller.value ?: return
    val videoHeightCap = when (_qualityPref.value) {
        QualityPref.AUTO -> 1080 // highest ≤ 1080p — never force 4K
        QualityPref.P1080 -> 1080
        QualityPref.P720 -> 720
        QualityPref.P480 -> 480
    }
    val builder = mediaController.trackSelectionParameters.buildUpon()
        .setMaxVideoSize(1920, videoHeightCap)
    _audioPref.value.languageCode?.let { builder.setPreferredAudioLanguage(it) }
    val subtitlePref = _subtitlePref.value
    if (subtitlePref == SubtitleLanguagePref.OFF) {
        builder.setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
    } else {
        subtitlePref.languageCode?.let { builder.setPreferredTextLanguage(it) }
    }
    mediaController.trackSelectionParameters = builder.build()
    defaultTrackParamsApplied = true
}

/** Applies audio/subtitle language defaults once tracks actually exist. */
internal fun PlayerViewModel.applyLanguageDefaultsIfNeeded() {
    if (defaultTrackParamsApplied) return
    val mediaController = _controller.value ?: return
    val hasTracks = mediaController.currentTracks.groups.isNotEmpty()
    if (!hasTracks) return
    applyDefaultTrackParameters()
}

internal fun languageLabel(language: String?): String? = when (language?.lowercase()) {
    "hin" -> "Hindi"
    "eng" -> "English"
    "tam" -> "Tamil"
    "tel" -> "Telugu"
    "mal" -> "Malayalam"
    "kan" -> "Kannada"
    "ben" -> "Bengali"
    "pan" -> "Punjabi"
    "mar" -> "Marathi"
    null -> null
    else -> language.uppercase()
}
