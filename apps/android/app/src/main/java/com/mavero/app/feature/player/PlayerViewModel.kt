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
import androidx.media3.session.MediaController
import androidx.media3.session.SessionCommand
import androidx.media3.session.SessionToken
import com.mavero.app.data.content.ContentRepository
import com.mavero.app.data.content.numericTmdbId
import com.mavero.app.data.network.dto.AddonSummaryDto
import com.mavero.app.data.network.dto.EmbedDto
import com.mavero.app.data.network.dto.MediaItemDto
import com.mavero.app.data.network.dto.StreamDto
import com.mavero.app.data.network.dto.StreamsResponse
import com.mavero.app.data.network.dto.progressKey
import com.mavero.app.data.prefs.AudioLanguagePref
import com.mavero.app.data.prefs.PlaybackPrefsRepository
import com.mavero.app.data.prefs.QualityPref
import com.mavero.app.data.prefs.SubtitleLanguagePref
import com.mavero.app.data.progress.ProgressRepository
import com.mavero.app.playback.MaveroPlaybackService
import com.mavero.app.playback.PlaybackContract
import com.mavero.app.playback.StreamPicker
import dagger.hilt.android.lifecycle.HiltViewModel
import dagger.hilt.android.qualifiers.ApplicationContext
import java.util.concurrent.Executor
import javax.inject.Inject
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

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
 *
 * ANDROID PHASE 3 additions (source-selection workflow UNCHANGED):
 *  - Part B: when every addon candidate fails, the player falls back to the
 *    Mavero-managed EMBED sources (GET /api/android/embeds) in a WebView —
 *    auto-activated on the first exhausted walk, manually pickable from the
 *    Source sheet's "Embeds" section, advanced on per-embed failure;
 *  - Part C: bingeGroup carry-over (the next episode's auto-start prefers
 *    the group that just played), the Up Next card (~30s window → ~10s
 *    countdown → same-ViewModel episode switch) and a single in-memory
 *    streams prefetch for the next episode (never for movies).
 */
@HiltViewModel
class PlayerViewModel @Inject constructor(
    savedStateHandle: SavedStateHandle,
    internal val contentRepository: ContentRepository,
    internal val progressRepository: ProgressRepository,
    private val prefsRepository: PlaybackPrefsRepository,
    @ApplicationContext private val appContext: Context,
) : ViewModel() {

    val type: String = savedStateHandle.get<String>("type") ?: "movie"

    val tmdbId: String = savedStateHandle.get<String>("tmdbId") ?: ""

    /**
     * R1 (POLISH) — the id the streams/embeds endpoints need: DIGITS ONLY.
     * Detail routes may carry the prefixed content id ("series-1396") — the
     * playback endpoints reject that with 400, so every playback call below
     * normalizes through numericTmdbId().
     */
    internal val playbackTmdbId: String = numericTmdbId(tmdbId)

    // Route defaults are 0 — folded to null here (movies carry no episode context).
    val season: Int? = savedStateHandle.get<Int>("season")?.takeIf { it > 0 }

    val episode: Int? = savedStateHandle.get<Int>("episode")?.takeIf { it > 0 }

    // ------------------------------------------------------------------
    // PHASE 3 (Part C) — the episode context is MUTABLE now: the Up Next
    // flow re-points this SAME ViewModel at the next episode (a state
    // update, not a screen re-create). The savedStateHandle vals above are
    // the route's INITIAL context only.
    // ------------------------------------------------------------------
    internal val _season = MutableStateFlow(season)

    internal val _episode = MutableStateFlow(episode)

    val currentSeason: Int? get() = _season.value

    val currentEpisode: Int? get() = _episode.value

    // ---- streams / detail state ----
    internal val _loadingStreams = MutableStateFlow(true)

    val loadingStreams: StateFlow<Boolean> = _loadingStreams.asStateFlow()

    internal val _loadError = MutableStateFlow<String?>(null)

    val loadError: StateFlow<String?> = _loadError.asStateFlow()

    internal val _noPlayableSource = MutableStateFlow(false)

    val noPlayableSource: StateFlow<Boolean> = _noPlayableSource.asStateFlow()

    internal val _detail = MutableStateFlow<MediaItemDto?>(null)

    val detail: StateFlow<MediaItemDto?> = _detail.asStateFlow()

    internal val _addons = MutableStateFlow<List<AddonSummaryDto>>(emptyList())

    val addons: StateFlow<List<AddonSummaryDto>> = _addons.asStateFlow()

    internal val _allStreams = MutableStateFlow<List<StreamDto>>(emptyList())

    /** Ranked candidates (codec-filtered + scored). Failover walks this list. */
    internal val _candidates = MutableStateFlow<List<StreamDto>>(emptyList())

    val candidates: StateFlow<List<StreamDto>> = _candidates.asStateFlow()

    internal val _currentStream = MutableStateFlow<StreamDto?>(null)

    val currentStream: StateFlow<StreamDto?> = _currentStream.asStateFlow()

    internal val _currentCandidateIndex = MutableStateFlow(-1)

    // ---- PHASE 3 (Part B) — embed fallback state ----
    internal val _embeds = MutableStateFlow<List<EmbedDto>>(emptyList())

    val embeds: StateFlow<List<EmbedDto>> = _embeds.asStateFlow()

    /** Non-null = the WebView is playing this embed INSTEAD of ExoPlayer. */
    internal val _activeEmbed = MutableStateFlow<EmbedDto?>(null)

    val activeEmbed: StateFlow<EmbedDto?> = _activeEmbed.asStateFlow()

    internal val _embedLoading = MutableStateFlow(false)

    val embedLoading: StateFlow<Boolean> = _embedLoading.asStateFlow()

    /** Embed fallback already fired for the current episode (once per episode). */
    internal var embedAttempted = false

    internal val _upNext = MutableStateFlow<UpNextState?>(null)

    val upNext: StateFlow<UpNextState?> = _upNext.asStateFlow()

    internal var upNextTicker: Job? = null

    @Volatile
    internal var prefetch: PrefetchEntry? = null

    internal var prefetchJob: Job? = null

    /**
     * PHASE 3 (Part C) — bingeGroup carry-over: when the NEXT episode
     * auto-starts, prefer a stream whose bingeGroup equals the one that
     * played the PREVIOUS episode. Null = no carry (the normal auto-select
     * runs exactly as Phase 1 built it).
     */
    internal var carryBingeGroup: String? = null

    /** Bumped whenever the player reports new tracks (sheets re-read them). */
    private val _tracksVersion = MutableStateFlow(0)

    val tracksVersion: StateFlow<Int> = _tracksVersion.asStateFlow()

    // ---- prefs ----
    internal val _audioPref = MutableStateFlow(AudioLanguagePref.AUTO)

    val audioPref: StateFlow<AudioLanguagePref> = _audioPref.asStateFlow()

    internal val _subtitlePref = MutableStateFlow(SubtitleLanguagePref.OFF)

    val subtitlePref: StateFlow<SubtitleLanguagePref> = _subtitlePref.asStateFlow()

    internal val _qualityPref = MutableStateFlow(QualityPref.AUTO)

    val qualityPref: StateFlow<QualityPref> = _qualityPref.asStateFlow()

    // ---- controller ----
    internal val _controller = MutableStateFlow<MediaController?>(null)

    val controller: StateFlow<MediaController?> = _controller.asStateFlow()

    private var controllerFuture: com.google.common.util.concurrent.ListenableFuture<MediaController>? = null

    private val mainExecutor: Executor = Executor { runnable ->
        Handler(Looper.getMainLooper()).post(runnable)
    }

    // ---- failover / progress internals ----
    internal var readyReceived = false

    internal var firstFrameTimer: Job? = null

    internal var lastSavedPositionSec = 0.0

    internal var pendingResumeMs = 0L

    internal var initialStartDone = false

    internal var defaultTrackParamsApplied = false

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
        viewModelScope.launch {
            // PHASE 3 (Part C): the Up Next window needs position ticks even
            // while the controls are hidden (the screen's seek-bar poll only
            // runs while the controls are visible), so the ViewModel polls
            // the controller directly.
            while (isActive) {
                delay(500)
                val mediaController = _controller.value ?: continue
                if (mediaController.playbackState == Player.STATE_IDLE) continue
                onPlaybackProgress(
                    positionMs = mediaController.currentPosition.coerceAtLeast(0),
                    durationMs = mediaController.duration,
                    ended = mediaController.playbackState == Player.STATE_ENDED,
                )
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
        // PHASE 3 (Part B): an addon stream replaces the WebView embed mode.
        _activeEmbed.value = null
    }

    // ------------------------------------------------------------------
    // Auto-select + failover
    // ------------------------------------------------------------------

    private suspend fun loadDetail() {
        contentRepository.content(type, tmdbId).onSuccess { item ->
            _detail.value = item
        }
    }

    internal suspend fun loadStreams() {
        _loadingStreams.value = true
        _loadError.value = null
        val season = _season.value
        val episode = _episode.value
        // PHASE 3 (Part C): a fresh prefetch for THIS episode (the Up Next
        // flow) replaces the network call entirely — the next episode starts
        // instantly with the cached response.
        val prefetched = takePrefetched(season, episode)
        if (prefetched != null) {
            applyStreamsResponse(prefetched)
            return
        }
        contentRepository.streams(
            type = type,
            tmdbId = playbackTmdbId,
            season = season,
            episode = episode,
        ).fold(
            onSuccess = ::applyStreamsResponse,
            onFailure = { throwable ->
                _loadingStreams.value = false
                // R1.6 — a READABLE message (never a raw "HTTP 400"): the
                // repository maps the server's error body to honest text;
                // network failures get a friendly connection line here.
                _loadError.value = when (throwable) {
                    is java.io.IOException -> "We couldn't reach Mavero. Check your connection and try again."
                    else -> throwable.message ?: "We couldn't load sources for this title. Please try again."
                }
            },
        )
    }

    /** Shared success path for both the fresh fetch and the prefetch. */
    private fun applyStreamsResponse(response: StreamsResponse) {
        _loadingStreams.value = false
        _addons.value = response.addons
        _allStreams.value = response.streams
        _candidates.value = rankCandidates(StreamPicker.supportedCandidates(response.streams))
        tryInitialStart()
        // PHASE 3 (Part C): one background request for the NEXT episode while
        // this one plays (never for movies, never without candidates).
        if (_candidates.value.isNotEmpty()) schedulePrefetchIfNeeded()
    }

    fun retryStreams() {
        // A manual retry gives BOTH layers a fresh run: addon candidates
        // first, embed fallback again if they all fail.
        resetEmbedFallback()
        viewModelScope.launch { loadStreams() }
    }

    /** First auto-start: only once, when BOTH streams and controller are ready. */
    private fun tryInitialStart() {
        if (initialStartDone) return
        val candidates = _candidates.value
        if (candidates.isEmpty()) {
            if (!_loadingStreams.value && _loadError.value == null && _allStreams.value.isEmpty()) {
                enterNoPlayableSource()
            }
            return
        }
        if (_controller.value == null) return
        initialStartDone = true
        viewModelScope.launch {
            // Resume position for the title/episode (first candidate only).
            pendingResumeMs = progressRepository.resumePositionMs(
                progressKey(type, _detail.value?.id ?: "$type-$tmdbId", _season.value, _episode.value)
            )
            startCandidate(0, resumeMs = pendingResumeMs)
        }
    }

    private fun startCandidate(index: Int, resumeMs: Long = 0L) {
        val candidates = _candidates.value
        if (index < 0 || index >= candidates.size) {
            enterNoPlayableSource()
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
            enterNoPlayableSource()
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

    override fun onCleared() {
        firstFrameTimer?.cancel()
        upNextTicker?.cancel()
        prefetchJob?.cancel()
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

    companion object {
        const val FIRST_FRAME_TIMEOUT_MS = 8_000L

        /** PHASE 3 (Part C) — the "within 30s of the end" Up Next window. */
        const val UP_NEXT_WINDOW_MS = 30_000L

        /** PHASE 3 (Part C) — the Up Next countdown length. */
        const val UP_NEXT_COUNTDOWN_SECONDS = 10

        /** PHASE 3 (Part C) — prefetch cache lifetime ("a few minutes"). */
        const val PREFETCH_TTL_MS = 3 * 60_000L
    }
}
