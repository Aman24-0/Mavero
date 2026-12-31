package com.mavero.app.feature.player

import android.content.ComponentName
import android.content.Context
import android.os.Handler
import android.os.Looper
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.media3.common.C
import androidx.media3.common.Player
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.TrackSelectionParameters
import androidx.media3.session.MediaController
import androidx.media3.session.SessionCommand
import androidx.media3.session.SessionToken
import com.mavero.app.data.content.ContentRepository
import com.mavero.app.data.network.dto.AddonSummaryDto
import com.mavero.app.data.network.dto.ContentSnapshotDto
import com.mavero.app.data.network.dto.MediaItemDto
import com.mavero.app.data.network.dto.SourceRuntimeDto
import com.mavero.app.data.network.dto.StreamDto
import com.mavero.app.data.network.dto.StreamsResponse
import com.mavero.app.data.network.dto.WatchProgressRecordDto
import com.mavero.app.data.network.dto.completionStateFor
import com.mavero.app.data.network.dto.progressKey
import com.mavero.app.data.prefs.AudioLanguagePref
import com.mavero.app.data.prefs.PlaybackPrefsRepository
import com.mavero.app.data.prefs.QualityPref
import com.mavero.app.data.prefs.SubtitleLanguagePref
import com.mavero.app.data.progress.ProgressRepository
import com.mavero.app.playback.PlaybackContract
import com.mavero.app.playback.MaveroPlaybackService
import com.mavero.app.playback.StreamPicker
import dagger.hilt.android.lifecycle.HiltViewModel
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.util.concurrent.Executor
import javax.inject.Inject

/**
 * ANDROID PHASE 1 — the player screen's brain (B4).
 *
 * Responsibilities:
 *  - loads the detail payload (title/snapshot) and GET /api/android/streams;
 *  - connects a MediaController to MaveroPlaybackService;
 *  - auto-selects the best candidate (codec support filter → StreamPicker
 *    score) and starts it IMMEDIATELY through the SET_STREAM session command;
 *  - fatal-error / 8s-no-first-frame failover to the next candidate, and a
 *    clear "no playable source" state when every candidate fails;
 *  - resume (first 10s / beyond 95% never seeked) + save (every ~10s, on
 *    pause, on stop — local always, cloud when signed in).
 */
@HiltViewModel
class PlayerViewModel @Inject constructor(
    savedStateHandle: SavedStateHandle,
    private val contentRepository: ContentRepository,
    private val progressRepository: ProgressRepository,
    private val prefsRepository: PlaybackPrefsRepository,
    @ApplicationContext private val appContext: Context,
) : ViewModel() {

    val type: String = savedStateHandle.get<String>("type") ?: "movie"
    val tmdbId: String = savedStateHandle.get<String>("tmdbId") ?: ""
    // Route defaults are 0 — folded to null here (movies carry no episode context).
    val season: Int? = savedStateHandle.get<Int>("season")?.takeIf { it > 0 }
    val episode: Int? = savedStateHandle.get<Int>("episode")?.takeIf { it > 0 }

    // ---- streams / detail state ----
    private val _loadingStreams = MutableStateFlow(true)
    val loadingStreams: StateFlow<Boolean> = _loadingStreams.asStateFlow()

    private val _loadError = MutableStateFlow<String?>(null)
    val loadError: StateFlow<String?> = _loadError.asStateFlow()

    private val _noPlayableSource = MutableStateFlow(false)
    val noPlayableSource: StateFlow<Boolean> = _noPlayableSource.asStateFlow()

    private val _detail = MutableStateFlow<MediaItemDto?>(null)
    val detail: StateFlow<MediaItemDto?> = _detail.asStateFlow()

    private val _addons = MutableStateFlow<List<AddonSummaryDto>>(emptyList())
    val addons: StateFlow<List<AddonSummaryDto>> = _addons.asStateFlow()

    private val _allStreams = MutableStateFlow<List<StreamDto>>(emptyList())

    /** Ranked candidates (codec-filtered + scored). Failover walks this list. */
    private val _candidates = MutableStateFlow<List<StreamDto>>(emptyList())
    val candidates: StateFlow<List<StreamDto>> = _candidates.asStateFlow()

    private val _currentStream = MutableStateFlow<StreamDto?>(null)
    val currentStream: StateFlow<StreamDto?> = _currentStream.asStateFlow()

    private val _currentCandidateIndex = MutableStateFlow(-1)

    /** Bumped whenever the player reports new tracks (sheets re-read them). */
    private val _tracksVersion = MutableStateFlow(0)
    val tracksVersion: StateFlow<Int> = _tracksVersion.asStateFlow()

    // ---- prefs ----
    private val _audioPref = MutableStateFlow(AudioLanguagePref.AUTO)
    val audioPref: StateFlow<AudioLanguagePref> = _audioPref.asStateFlow()

    private val _subtitlePref = MutableStateFlow(SubtitleLanguagePref.OFF)
    val subtitlePref: StateFlow<SubtitleLanguagePref> = _subtitlePref.asStateFlow()

    private val _qualityPref = MutableStateFlow(QualityPref.AUTO)
    val qualityPref: StateFlow<QualityPref> = _qualityPref.asStateFlow()

    // ---- controller ----
    private val _controller = MutableStateFlow<MediaController?>(null)
    val controller: StateFlow<MediaController?> = _controller.asStateFlow()

    private var controllerFuture: com.google.common.util.concurrent.ListenableFuture<MediaController>? = null

    private val mainExecutor: Executor = Executor { runnable ->
        Handler(Looper.getMainLooper()).post(runnable)
    }

    // ---- failover / progress internals ----
    private var readyReceived = false
    private var firstFrameTimer: Job? = null
    private var lastSavedPositionSec = 0.0
    private var pendingResumeMs = 0L
    private var initialStartDone = false
    private var defaultTrackParamsApplied = false

    private val playerListener = object : Player.Listener {
        override fun onPlaybackStateChanged(playbackState: Int) {
            when (playbackState) {
                Player.STATE_READY -> {
                    readyReceived = true
                    firstFrameTimer?.cancel()
                    applyResumeIfPending()
                }
                Player.STATE_ENDED -> viewModelScope.launch { saveProgress(explicitCompleted = true) }
            }
            _tracksVersion.value += 1
        }

        override fun onPlayerError(error: androidx.media3.common.PlaybackException) {
            advanceToNextCandidate("error ${error.errorCodeName}")
        }

        override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) {
            if (!playWhenReady) {
                viewModelScope.launch { saveProgress() }
            }
        }

        override fun onTracksChanged(tracks: androidx.media3.common.Tracks) {
            _tracksVersion.value += 1
            applyLanguageDefaultsIfNeeded()
        }
    }

    init {
        viewModelScope.launch {
            _audioPref.value = prefsRepository.audioLanguage.first()
            _subtitlePref.value = prefsRepository.subtitleLanguage.first()
            _qualityPref.value = prefsRepository.quality.first()
        }
        connectController()
        viewModelScope.launch {
            loadDetail()
            loadStreams()
        }
        viewModelScope.launch {
            // Save progress every ~10s while playing.
            while (isActive) {
                delay(10_000)
                if (_controller.value?.isPlaying == true) saveProgress()
            }
        }
    }

    // ------------------------------------------------------------------
    // Controller + session
    // ------------------------------------------------------------------

    private fun connectController() {
        val token = SessionToken(appContext, ComponentName(appContext, MaveroPlaybackService::class.java))
        val future = MediaController.Builder(appContext, token).buildAsync()
        controllerFuture = future
        future.addListener({
            val mediaController = try {
                future.get()
            } catch (t: Throwable) {
                null
            }
            if (mediaController != null) {
                mediaController.addListener(playerListener)
                _controller.value = mediaController
                applyDefaultTrackParameters()
                tryInitialStart()
            } else {
                _loadError.value = "Could not start the playback service."
                _loadingStreams.value = false
            }
        }, mainExecutor)
    }

    /** Sends the SET_STREAM command for one candidate. */
    private fun sendSetStream(stream: StreamDto, startPositionMs: Long) {
        val mediaController = _controller.value ?: return
        val args = PlaybackContract.setStreamArgs(
            mediaId = stream.id,
            url = stream.url,
            title = stream.title,
            addonName = stream.addonName,
            headers = stream.headers,
            subtitles = stream.subtitles.map { Triple(it.url, it.lang, it.label) },
            startPositionMs = startPositionMs,
        )
        mediaController.sendCustomCommand(SessionCommand(PlaybackContract.ACTION_SET_STREAM, android.os.Bundle.EMPTY), args)
        _currentStream.value = stream
        _noPlayableSource.value = false
    }

    // ------------------------------------------------------------------
    // Auto-select + failover
    // ------------------------------------------------------------------

    private suspend fun loadDetail() {
        contentRepository.content(type, tmdbId).onSuccess { item ->
            _detail.value = item
        }
    }

    private suspend fun loadStreams() {
        _loadingStreams.value = true
        _loadError.value = null
        val result = contentRepository.streams(
            type = type,
            tmdbId = tmdbId,
            season = season,
            episode = episode,
        )
        result.onSuccess { response ->
            _loadingStreams.value = false
            _addons.value = response.addons
            _allStreams.value = response.streams
            _candidates.value = StreamPicker.rank(
                StreamPicker.supportedCandidates(response.streams),
                _qualityPref.value,
                _audioPref.value,
            )
            tryInitialStart()
        }.onFailure { throwable ->
            _loadingStreams.value = false
            _loadError.value = throwable.message ?: "Stream resolution failed."
        }
    }

    fun retryStreams() {
        viewModelScope.launch { loadStreams() }
    }

    /** First auto-start: only once, when BOTH streams and controller are ready. */
    private fun tryInitialStart() {
        if (initialStartDone) return
        val candidates = _candidates.value
        if (candidates.isEmpty()) {
            if (!_loadingStreams.value && _loadError.value == null && _allStreams.value.isEmpty()) {
                _noPlayableSource.value = true
            }
            return
        }
        if (_controller.value == null) return
        initialStartDone = true
        viewModelScope.launch {
            // Resume position for the title/episode (first candidate only).
            pendingResumeMs = progressRepository.resumePositionMs(
                progressKey(type, _detail.value?.id ?: "$type-$tmdbId", season, episode)
            )
            startCandidate(0, resumeMs = pendingResumeMs)
        }
    }

    private fun startCandidate(index: Int, resumeMs: Long = 0L) {
        val candidates = _candidates.value
        if (index < 0 || index >= candidates.size) {
            _noPlayableSource.value = true
            return
        }
        _currentCandidateIndex.value = index
        readyReceived = false
        sendSetStream(candidates[index], resumeMs)
        // "No first frame within ~8s" → treat as fatal and try the next one.
        firstFrameTimer?.cancel()
        firstFrameTimer = viewModelScope.launch {
            delay(FIRST_FRAME_TIMEOUT_MS)
            if (!readyReceived) advanceToNextCandidate("no first frame within 8s")
        }
    }

    private fun advanceToNextCandidate(reason: String) {
        val next = _currentCandidateIndex.value + 1
        if (next < _candidates.value.size) {
            startCandidate(next)
        } else {
            _noPlayableSource.value = true
        }
    }

    /** Manual stream pick from the Source sheet — resets the failover cursor. */
    fun playStream(stream: StreamDto) {
        val index = _candidates.value.indexOfFirst { it.id == stream.id }
        _currentCandidateIndex.value = if (index >= 0) index else -1
        readyReceived = false
        pendingResumeMs = 0L
        sendSetStream(stream, 0L)
        firstFrameTimer?.cancel()
        firstFrameTimer = viewModelScope.launch {
            delay(FIRST_FRAME_TIMEOUT_MS)
            if (!readyReceived) advanceToNextCandidate("no first frame within 8s (manual pick)")
        }
    }

    // ------------------------------------------------------------------
    // Track selection / transport controls (driven by the UI)
    // ------------------------------------------------------------------

    private fun applyDefaultTrackParameters() {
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
    private fun applyLanguageDefaultsIfNeeded() {
        if (defaultTrackParamsApplied) return
        val mediaController = _controller.value ?: return
        val hasTracks = mediaController.currentTracks.groups.isNotEmpty()
        if (!hasTracks) return
        applyDefaultTrackParameters()
    }

    /** Audio tracks reported by the player for the CURRENT stream. */
    fun audioTracks(): List<PlayerTrackOption> {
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
    fun videoTracks(): List<PlayerTrackOption> {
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
    fun hasVideoRenditions(): Boolean = videoTracks().any { (it.height ?: 0) > 0 }

    fun selectAudioTrack(option: PlayerTrackOption) {
        val mediaController = _controller.value ?: return
        mediaController.trackSelectionParameters = mediaController.trackSelectionParameters.buildUpon()
            .setOverrideForType(TrackSelectionOverride(option.groupMediaId, option.trackIndex))
            .build()
    }

    fun selectVideoTrack(option: PlayerTrackOption) {
        val mediaController = _controller.value ?: return
        mediaController.trackSelectionParameters = mediaController.trackSelectionParameters.buildUpon()
            .setOverrideForType(TrackSelectionOverride(option.groupMediaId, option.trackIndex))
            .build()
    }

    /** Quality = Auto: clear the video override (track selector picks freely). */
    fun selectQualityAuto() {
        val mediaController = _controller.value ?: return
        mediaController.trackSelectionParameters = mediaController.trackSelectionParameters.buildUpon()
            .clearOverridesOfType(C.TRACK_TYPE_VIDEO)
            .build()
    }

    fun setSubtitlesOff() {
        val mediaController = _controller.value ?: return
        mediaController.trackSelectionParameters = mediaController.trackSelectionParameters.buildUpon()
            .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
            .build()
    }

    fun selectSubtitleLanguage(languageCode: String) {
        val mediaController = _controller.value ?: return
        mediaController.trackSelectionParameters = mediaController.trackSelectionParameters.buildUpon()
            .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false)
            .setPreferredTextLanguage(languageCode)
            .build()
    }

    fun setPlaybackSpeed(speed: Float) {
        val mediaController = _controller.value ?: return
        mediaController.playbackParameters = mediaController.playbackParameters.withSpeed(speed)
    }

    fun togglePlayPause() {
        _controller.value?.let { if (it.isPlaying) it.pause() else it.play() }
    }

    /**
     * PHASE 2 (B1): closing the player stops playback — the top-left back
     * button and the system back both call this before popping the route.
     * A stopped Media3 player KEEPS its position, so the progress save below
     * still records the exact point the user left off at.
     */
    fun stopPlayback() {
        val mediaController = _controller.value ?: return
        mediaController.stop()
        mediaController.clearMediaItems()
        if (_currentStream.value != null) {
            viewModelScope.launch { saveProgress() }
        }
    }

    fun seekBack() {
        _controller.value?.seekBack()
    }

    fun seekForward() {
        _controller.value?.seekForward()
    }

    fun seekTo(positionMs: Long) {
        _controller.value?.seekTo(positionMs)
    }

    // ------------------------------------------------------------------
    // Progress
    // ------------------------------------------------------------------

    private suspend fun saveProgress(explicitCompleted: Boolean = false) {
        val mediaController = _controller.value ?: return
        val item = _detail.value ?: return
        val stream = _currentStream.value ?: return
        val positionSec = (mediaController.currentPosition.coerceAtLeast(0L)).toDouble() / 1000.0
        val durationSec = if (mediaController.duration > 0) mediaController.duration.toDouble() / 1000.0 else 0.0
        // Server validator: duration === 0 || currentTime <= duration.
        val clampedPositionSec = if (durationSec > 0) minOf(positionSec, durationSec) else positionSec
        val now = System.currentTimeMillis()
        val advanced = clampedPositionSec - lastSavedPositionSec > 0.5 || lastSavedPositionSec == 0.0
        val record = WatchProgressRecordDto(
            key = progressKey(type, item.id, season, episode),
            contentType = type,
            contentId = item.id,
            season = season,
            episode = episode,
            episodeTitle = null,
            currentTime = clampedPositionSec,
            duration = durationSec,
            completionState = if (explicitCompleted) "completed" else completionStateFor(clampedPositionSec, durationSec),
            selectedSourceId = stream.id,
            sourceRuntimes = if (durationSec > 0) {
                mapOf(stream.id to SourceRuntimeDto(duration = durationSec, updatedAt = now))
            } else {
                emptyMap()
            },
            snapshot = ContentSnapshotDto(
                // Field bounds mirror the server validator's limits.
                title = item.title.take(240),
                poster = item.poster.take(2000),
                backdrop = item.backdrop.take(2000).takeIf { it.isNotBlank() },
                year = item.year.takeIf { it in 1800..3000 },
                runtime = item.runtime.take(80).takeIf { it.isNotBlank() },
                rating = item.rating.takeIf { it in 0.0..10.0 },
                genres = item.genres.take(20).map { it.take(80) },
                description = item.description.take(4000).takeIf { it.isNotBlank() },
                isAnime = item.isAnime.takeIf { it },
                animeFormat = item.animeFormat,
            ),
            lastWatchedAt = now,
            updatedAt = now,
            positionUpdatedAt = if (advanced) now else 0L,
        )
        lastSavedPositionSec = clampedPositionSec
        progressRepository.save(record)
    }

    // ------------------------------------------------------------------
    // Resume plumbing
    // ------------------------------------------------------------------

    private fun applyResumeIfPending() {
        if (pendingResumeMs <= 0L) return
        val mediaController = _controller.value ?: return
        val durationMs = mediaController.duration
        // Belt and braces: never resume inside the first 10s or beyond 95%.
        if (pendingResumeMs <= 10_000L) {
            pendingResumeMs = 0L
            return
        }
        if (durationMs > 0 && pendingResumeMs >= (durationMs * 95) / 100) {
            pendingResumeMs = 0L
            return
        }
        mediaController.seekTo(pendingResumeMs)
        pendingResumeMs = 0L
    }

    private fun languageLabel(language: String?): String? = when (language?.lowercase()) {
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

    override fun onCleared() {
        firstFrameTimer?.cancel()
        // Final progress write on stop (bounded, synchronous — the record is
        // also stored locally on every tick, so a failure here is harmless).
        if (_currentStream.value != null) {
            kotlinx.coroutines.runBlocking {
                kotlinx.coroutines.withTimeoutOrNull(2_000) { saveProgress() }
            }
        }
        _controller.value?.removeListener(playerListener)
        controllerFuture?.let { MediaController.releaseFuture(it) }
        controllerFuture = null
        super.onCleared()
    }

    data class PlayerTrackOption(
        val label: String,
        val language: String?,
        val height: Int?,
        val groupMediaId: androidx.media3.common.TrackGroup,
        val trackIndex: Int,
    )

    companion object {
        const val FIRST_FRAME_TIMEOUT_MS = 8_000L
    }
}
