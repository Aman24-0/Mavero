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
import com.mavero.app.data.content.numericTmdbId
import com.mavero.app.data.network.dto.AddonSummaryDto
import com.mavero.app.data.network.dto.ContentSnapshotDto
import com.mavero.app.data.network.dto.EmbedDto
import com.mavero.app.data.network.dto.EpisodeDto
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
    private val contentRepository: ContentRepository,
    private val progressRepository: ProgressRepository,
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
    private val playbackTmdbId: String = numericTmdbId(tmdbId)
    // Route defaults are 0 — folded to null here (movies carry no episode context).
    val season: Int? = savedStateHandle.get<Int>("season")?.takeIf { it > 0 }
    val episode: Int? = savedStateHandle.get<Int>("episode")?.takeIf { it > 0 }

    // ------------------------------------------------------------------
    // PHASE 3 (Part C) — the episode context is MUTABLE now: the Up Next
    // flow re-points this SAME ViewModel at the next episode (a state
    // update, not a screen re-create). The savedStateHandle vals above are
    // the route's INITIAL context only.
    // ------------------------------------------------------------------
    private val _season = MutableStateFlow(season)
    private val _episode = MutableStateFlow(episode)
    val currentSeason: Int? get() = _season.value
    val currentEpisode: Int? get() = _episode.value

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

    // ---- PHASE 3 (Part B) — embed fallback state ----
    private val _embeds = MutableStateFlow<List<EmbedDto>>(emptyList())
    val embeds: StateFlow<List<EmbedDto>> = _embeds.asStateFlow()

    /** Non-null = the WebView is playing this embed INSTEAD of ExoPlayer. */
    private val _activeEmbed = MutableStateFlow<EmbedDto?>(null)
    val activeEmbed: StateFlow<EmbedDto?> = _activeEmbed.asStateFlow()

    private val _embedLoading = MutableStateFlow(false)
    val embedLoading: StateFlow<Boolean> = _embedLoading.asStateFlow()

    /** Embed fallback already fired for the current episode (once per episode). */
    private var embedAttempted = false

    // ---- PHASE 3 (Part C) — Up Next (binge) state ----
    data class NextEpisode(val season: Int, val episode: Int, val label: String)

    data class UpNextState(val next: NextEpisode, val countdownSeconds: Int)

    private val _upNext = MutableStateFlow<UpNextState?>(null)
    val upNext: StateFlow<UpNextState?> = _upNext.asStateFlow()

    private var upNextTicker: Job? = null

    // ---- PHASE 3 (Part C) — one in-memory prefetch for the NEXT episode ----
    private data class PrefetchEntry(val season: Int, val episode: Int, val atMs: Long, val response: StreamsResponse)

    @Volatile
    private var prefetch: PrefetchEntry? = null
    private var prefetchJob: Job? = null

    /**
     * PHASE 3 (Part C) — bingeGroup carry-over: when the NEXT episode
     * auto-starts, prefer a stream whose bingeGroup equals the one that
     * played the PREVIOUS episode. Null = no carry (the normal auto-select
     * runs exactly as Phase 1 built it).
     */
    private var carryBingeGroup: String? = null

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

    private suspend fun loadStreams() {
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

    /**
     * PHASE 3 (Part C) — bingeGroup carry-over: streams from the SAME group
     * as the previous episode's stream come first; the StreamPicker score
     * order is preserved within both partitions (stable sort). No match →
     * the order is EXACTLY the Phase 1 auto-select (unchanged).
     */
    private fun rankCandidates(supported: List<StreamDto>): List<StreamDto> {
        val ranked = StreamPicker.rank(supported, _qualityPref.value, _audioPref.value)
        val carry = carryBingeGroup
        carryBingeGroup = null
        if (carry == null) return ranked
        return ranked.sortedByDescending { it.bingeGroup == carry }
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
    private fun enterNoPlayableSource() {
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

    /** Manual retry / episode switch — the embeds get a fresh run. */
    private fun resetEmbedFallback() {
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
    private fun activateEmbed(embed: EmbedDto) {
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

    /** Manual embed pick from the Source sheet's "Embeds" section (Part B1). */
    fun playEmbed(embed: EmbedDto) {
        activateEmbed(embed)
    }

    /**
     * WebView-reported failure (main-frame error or ~20s blank) — walk to
     * the NEXT embed in order; when the list is exhausted the honest
     * "No playable source" state appears.
     */
    fun reportEmbedFailed() {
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
    fun nextEpisodeContext(): NextEpisode? {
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

    private fun upNextLabel(season: Int, episode: EpisodeDto): String {
        val title = episode.title.takeIf { it.isNotBlank() }
        return if (title != null) "S$season · E${episode.number} — $title" else "S$season · E${episode.number}"
    }

    /**
     * Called on every ~500ms controller tick (see init). Arms the ~10s Up
     * Next countdown when within ~30s of the end (or ENDED); cancels it
     * when playback moves back out of the window (e.g. the user seeks back).
     */
    fun onPlaybackProgress(positionMs: Long, durationMs: Long, ended: Boolean) {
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

    private fun armUpNext(next: NextEpisode) {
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

    /** "Cancel" on the Up Next card — no autoplay this run. */
    fun cancelUpNext() {
        disarmUpNext()
    }

    /** "Play now" on the Up Next card — skip the countdown, switch immediately. */
    fun upNextPlayNow() {
        val armed = _upNext.value?.next ?: return
        disarmUpNext()
        switchToEpisode(armed.season, armed.episode)
    }

    private fun disarmUpNext() {
        upNextTicker?.cancel()
        upNextTicker = null
        _upNext.value = null
    }

    /**
     * PHASE 3 (Part C) — ONE background streams fetch for the NEXT episode
     * (cached in memory for a few minutes; never for movies). The Up Next
     * switch consumes it so the next episode starts instantly.
     */
    private fun schedulePrefetchIfNeeded() {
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

    private fun takePrefetched(season: Int?, episode: Int?): StreamsResponse? {
        val entry = prefetch ?: return null
        if (entry.season != season || entry.episode != episode) return null
        if (System.currentTimeMillis() - entry.atMs >= PREFETCH_TTL_MS) return null
        prefetch = null
        return entry.response
    }

    /**
     * PHASE 3 (Part C) — re-points THIS ViewModel at the next episode:
     * persists the leaving episode's progress, resets the addon + embed
     * state, carries the bingeGroup, and loads streams again (from the
     * prefetch when fresh). The screen never leaves the player route.
     */
    fun switchToEpisode(newSeason: Int, newEpisode: Int) {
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
            key = progressKey(type, item.id, _season.value, _episode.value),
            contentType = type,
            contentId = item.id,
            season = _season.value,
            episode = _episode.value,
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

    data class PlayerTrackOption(
        val label: String,
        val language: String?,
        val height: Int?,
        val groupMediaId: androidx.media3.common.TrackGroup,
        val trackIndex: Int,
    )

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
