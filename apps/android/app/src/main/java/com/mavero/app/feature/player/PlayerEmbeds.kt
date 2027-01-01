package com.mavero.app.feature.player

import androidx.lifecycle.viewModelScope
import com.mavero.app.data.network.dto.EmbedDto
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

/** Manual retry / episode switch — the embeds get a fresh run. */
internal fun PlayerViewModel.resetEmbedFallback() {
    embedAttempted = false
    _embeds.value = emptyList()
    _activeEmbed.value = null
    _embedLoading.value = false
}

/**
 * Switches the surface to the WebView embed mode: stops (and saves) any
 * ExoPlayer playback first. The order matters — the launched save reads
 * the current stream and position BEFORE the stop/clear below
 * (viewModelScope dispatches on Main.immediate, so the coroutine body
 * starts inline).
 */
internal fun PlayerViewModel.activateEmbed(embed: EmbedDto) {
    _activeEmbed.value = embed
    _noPlayableSource.value = false
    firstFrameTimer?.cancel()
    if (_currentStream.value != null) {
        viewModelScope.launch { saveProgress() }
    }
    val mediaController = _controller.value
    mediaController?.stop()
    mediaController?.clearMediaItems()
    _currentStream.value = null
    _currentCandidateIndex.value = -1
}

// ------------------------------------------------------------------
// PHASE 3 (Part B) — embed fallback
// ------------------------------------------------------------------

/**
 * The single "addon candidates are done" sink. The first exhausted walk
 * fetches the Mavero embeds and falls back to the WebView player
 * AUTOMATICALLY (Part B1); only when embeds are also exhausted (or the
 * embeds request itself fails) does the honest "No playable source"
 * state appear. A streams-request failure (loadError) does NOT trigger
 * the fallback — that keeps Retry honest.
 */
internal fun PlayerViewModel.enterNoPlayableSource() {
    if (embedAttempted) {
        _noPlayableSource.value = true
        return
    }
    embedAttempted = true
    _embedLoading.value = true
    viewModelScope.launch {
        contentRepository.embeds(
            type = type,
            tmdbId = playbackTmdbId,
            season = _season.value,
            episode = _episode.value,
        ).fold(
            onSuccess = { list ->
                _embedLoading.value = false
                _embeds.value = list
                val first = list.firstOrNull()
                if (first != null) activateEmbed(first) else _noPlayableSource.value = true
            },
            onFailure = {
                _embedLoading.value = false
                _embeds.value = emptyList()
                _noPlayableSource.value = true
            },
        )
    }
}

/** Manual embed pick from the Source sheet's "Embeds" section (Part B1). */
fun PlayerViewModel.playEmbed(embed: EmbedDto) {
    activateEmbed(embed)
}

/**
 * WebView-reported failure (main-frame error or ~20s blank) — walk to
 * the NEXT embed in order; when the list is exhausted the honest
 * "No playable source" state appears.
 */
fun PlayerViewModel.reportEmbedFailed() {
    val current = _activeEmbed.value ?: return
    val index = _embeds.value.indexOfFirst { it.id == current.id }
    val next = _embeds.value.getOrNull(index + 1)
    if (next != null) {
        _activeEmbed.value = next
    } else {
        _activeEmbed.value = null
        _noPlayableSource.value = true
    }
}
