package com.mavero.app.feature.player

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.media3.common.C
import com.mavero.app.data.network.dto.EpisodeDto
import com.mavero.app.data.network.dto.StreamDto
import com.mavero.app.data.network.dto.StreamsResponse
import com.mavero.app.playback.StreamPicker
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

// ---- PHASE 3 (Part C) — Up Next (binge) state ----
data class NextEpisode(val season: Int, val episode: Int, val label: String)

data class UpNextState(val next: NextEpisode, val countdownSeconds: Int)

// ---- PHASE 3 (Part C) — one in-memory prefetch for the NEXT episode ----
internal data class PrefetchEntry(val season: Int, val episode: Int, val atMs: Long, val response: StreamsResponse)

/** PHASE 3 (Part C) — the "within 30s of the end" Up Next window. */
internal const val UP_NEXT_WINDOW_MS = 30_000L

/** PHASE 3 (Part C) — the Up Next countdown length. */
internal const val UP_NEXT_COUNTDOWN_SECONDS = 10

/** PHASE 3 (Part C) — prefetch cache lifetime ("a few minutes"). */
internal const val PREFETCH_TTL_MS = 3 * 60_000L

// ------------------------------------------------------------------
// PHASE 3 (Part C) — next episode (Up Next + prefetch)
// ------------------------------------------------------------------

/**
 * The next episode of the current series/anime, computed from the
 * detail payload's seasonsData: the next numbered episode in the same
 * season, else the first episode of the next season that has episodes.
 * Null = no next episode (last episode of the last season) — NO Up Next
 * card, NO autoplay, NO prefetch.
 */
fun PlayerViewModel.nextEpisodeContext(): NextEpisode? {
    if (type == "movie") return null
    val item = _detail.value ?: return null
    if (item.seasonsData.isEmpty()) return null
    val seasonNumber = _season.value ?: return null
    val episodeNumber = _episode.value ?: return null
    val currentSeasonData = item.seasonsData.firstOrNull { it.number == seasonNumber }
    val currentEpisodes = currentSeasonData?.episodes.orEmpty().sortedBy { it.number }
    val currentIndex = currentEpisodes.indexOfFirst { it.number == episodeNumber }
    if (currentIndex >= 0) {
        val next = currentEpisodes.getOrNull(currentIndex + 1)
        if (next != null) return NextEpisode(seasonNumber, next.number, upNextLabel(seasonNumber, next))
    }
    val nextSeason = item.seasonsData
        .filter { it.number > seasonNumber && it.episodes.isNotEmpty() }
        .minByOrNull { it.number }
        ?: return null
    val first = nextSeason.episodes.minByOrNull { it.number } ?: return null
    return NextEpisode(nextSeason.number, first.number, upNextLabel(nextSeason.number, first))
}

/**
 * Called on every ~500ms controller tick (see init). Arms the ~10s Up
 * Next countdown when within ~30s of the end (or ENDED); cancels it
 * when playback moves back out of the window (e.g. the user seeks back).
 */
fun PlayerViewModel.onPlaybackProgress(positionMs: Long, durationMs: Long, ended: Boolean) {
    val next = nextEpisodeContext()
    if (next == null) {
        disarmUpNext()
        return
    }
    val remaining = if (durationMs > 0) durationMs - positionMs else Long.MAX_VALUE
    val inWindow = ended || remaining in 0..UP_NEXT_WINDOW_MS
    if (inWindow) {
        if (_upNext.value == null) armUpNext(next)
    } else {
        disarmUpNext()
    }
}

/** "Cancel" on the Up Next card — no autoplay this run. */
fun PlayerViewModel.cancelUpNext() {
    disarmUpNext()
}

/** "Play now" on the Up Next card — skip the countdown, switch immediately. */
fun PlayerViewModel.upNextPlayNow() {
    val armed = _upNext.value?.next ?: return
    disarmUpNext()
    switchToEpisode(armed.season, armed.episode)
}

/**
 * PHASE 3 (Part C) — re-points THIS ViewModel at the next episode:
 * persists the leaving episode's progress, resets the addon + embed
 * state, carries the bingeGroup, and loads streams again (from the
 * prefetch when fresh). The screen never leaves the player route.
 */
fun PlayerViewModel.switchToEpisode(newSeason: Int, newEpisode: Int) {
    if (type == "movie") return
    if (newSeason == _season.value && newEpisode == _episode.value) return
    disarmUpNext()
    firstFrameTimer?.cancel()
    val leavingStream = _currentStream.value
    if (leavingStream != null) {
        // Inline (Main.immediate): reads the leaving episode's position
        // and context BEFORE the stop + season/episode update below.
        viewModelScope.launch { saveProgress() }
    }
    val mediaController = _controller.value
    mediaController?.stop()
    mediaController?.clearMediaItems()
    _currentStream.value = null
    _currentCandidateIndex.value = -1
    _allStreams.value = emptyList()
    _addons.value = emptyList()
    _candidates.value = emptyList()
    _loadError.value = null
    _noPlayableSource.value = false
    resetEmbedFallback()
    // bingeGroup carry-over: the NEXT auto-start prefers the group that
    // just played (consumed once in rankCandidates).
    carryBingeGroup = leavingStream?.bingeGroup?.takeIf { it.isNotBlank() }
    initialStartDone = false
    pendingResumeMs = 0L
    readyReceived = false
    lastSavedPositionSec = 0.0
    _season.value = newSeason
    _episode.value = newEpisode
    _loadingStreams.value = true
    viewModelScope.launch { loadStreams() }
}

/**
 * PHASE 3 (Part C) — bingeGroup carry-over: streams from the SAME group
 * as the previous episode's stream come first; the StreamPicker score
 * order is preserved within both partitions (stable sort). No match →
 * the order is EXACTLY the Phase 1 auto-select (unchanged).
 */
internal fun PlayerViewModel.rankCandidates(supported: List<StreamDto>): List<StreamDto> {
    val ranked = StreamPicker.rank(supported, _qualityPref.value, _audioPref.value)
    val carry = carryBingeGroup
    carryBingeGroup = null
    if (carry == null) return ranked
    return ranked.sortedByDescending { it.bingeGroup == carry }
}

/**
 * PHASE 3 (Part C) — ONE background streams fetch for the NEXT episode
 * (cached in memory for a few minutes; never for movies). The Up Next
 * switch consumes it so the next episode starts instantly.
 */
internal fun PlayerViewModel.schedulePrefetchIfNeeded() {
    if (type == "movie") return
    val next = nextEpisodeContext() ?: return
    val fresh = prefetch?.let {
        it.season == next.season && it.episode == next.episode && System.currentTimeMillis() - it.atMs < PREFETCH_TTL_MS
    }
    if (fresh == true) return
    prefetchJob?.cancel()
    prefetchJob = viewModelScope.launch {
        contentRepository.streams(
            type = type,
            tmdbId = playbackTmdbId,
            season = next.season,
            episode = next.episode,
        ).onSuccess { response ->
            prefetch = PrefetchEntry(next.season, next.episode, System.currentTimeMillis(), response)
        }
    }
}

internal fun PlayerViewModel.takePrefetched(season: Int?, episode: Int?): StreamsResponse? {
    val entry = prefetch ?: return null
    if (entry.season != season || entry.episode != episode) return null
    if (System.currentTimeMillis() - entry.atMs >= PREFETCH_TTL_MS) return null
    prefetch = null
    return entry.response
}

internal fun PlayerViewModel.upNextLabel(season: Int, episode: EpisodeDto): String {
    val title = episode.title.takeIf { it.isNotBlank() }
    return if (title != null) "S$season · E${episode.number} — $title" else "S$season · E${episode.number}"
}

internal fun PlayerViewModel.armUpNext(next: NextEpisode) {
    _upNext.value = UpNextState(next, UP_NEXT_COUNTDOWN_SECONDS)
    upNextTicker?.cancel()
    upNextTicker = viewModelScope.launch {
        var remaining = UP_NEXT_COUNTDOWN_SECONDS
        while (remaining > 0) {
            delay(1_000)
            remaining -= 1
            val state = _upNext.value ?: return@launch
            _upNext.value = state.copy(countdownSeconds = remaining)
        }
        // Countdown zero → the next episode (same ViewModel, updated state).
        val armed = _upNext.value?.next ?: return@launch
        _upNext.value = null
        switchToEpisode(armed.season, armed.episode)
    }
}

internal fun PlayerViewModel.disarmUpNext() {
    upNextTicker?.cancel()
    upNextTicker = null
    _upNext.value = null
}
