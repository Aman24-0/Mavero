package com.mavero.app.feature.detail

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.mavero.app.data.content.ContentRepository
import com.mavero.app.data.content.OneClickOutcome
import com.mavero.app.data.content.numericTmdbId
import com.mavero.app.data.downloads.OneClickDownloadLauncher
import com.mavero.app.data.library.LibraryRepository
import com.mavero.app.data.library.ToggleResult
import com.mavero.app.data.library.buildContentSnapshot
import com.mavero.app.data.library.buildFavoriteRecord
import com.mavero.app.data.network.dto.EpisodeDto
import com.mavero.app.data.network.dto.MediaItemDto
import com.mavero.app.data.network.dto.MediaListItemDto
import com.mavero.app.data.network.dto.OneClickSourceDto
import com.mavero.app.data.network.dto.SeasonDto
import com.mavero.app.data.network.dto.WatchProgressRecordDto
import com.mavero.app.data.network.dto.progressKey
import com.mavero.app.data.progress.ProgressRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * The Detail screen's state.
 *
 * Loads the title from GET /api/tv/content/{type}/{id} (the same payload the
 * web detail page renders).
 *
 * POLISH R1.1 — the season EPISODE GUIDE: the detail payload's seasonsData
 * rows carry NO episodes (the verified root cause of the empty episode list
 * that made the player send a season-less streams request → HTTP 400). Every
 * selected season now loads its episodes from
 * GET api/content/series/{id}/season/{season} (cached per season in memory so
 * switching back is instant), the Play button ALWAYS carries season+episode
 * for series/anime (last-watched episode when a progress record exists, else
 * the selected season's first episode), and downloads are per-episode.
 *
 * POLISH R2 — trailerKey + cast (+ director/creators/originalLanguage) are
 * mapped now, and the "You may like" rail loads from
 * GET api/content/recommendations/{type}/{id}.
 *
 * POLISH R1.2 — the One Click download sheet: the TMDB id is normalized to
 * DIGITS (the prefixed content id was the root cause of "The One Click
 * request is invalid."), and a rejected request surfaces the EXACT outgoing
 * URL in DEBUG builds so a mismatch is diagnosable on the device.
 *
 * R7 (detail redesign) — the progress plumbing the new Play button and
 * episode guide render from: the MOVIE's own progress record (the in-button
 * fill + "Resume · 42% left") and EVERY episode record of a series/anime
 * (the ✓ ticks, per-thumb bars, "N of M watched" line). The download state
 * types moved to DetailDownloadModels.kt (file-size rule).
 */
@HiltViewModel
class DetailViewModel @Inject constructor(
    savedStateHandle: SavedStateHandle,
    private val contentRepository: ContentRepository,
    private val downloadLauncher: OneClickDownloadLauncher,
    private val progressRepository: ProgressRepository,
    private val libraryRepository: LibraryRepository,
) : ViewModel() {

    val type: String = savedStateHandle.get<String>("type") ?: "movie"
    /** The route param — may be the prefixed content id; the server detail route accepts both. */
    val tmdbId: String = savedStateHandle.get<String>("tmdbId") ?: ""

    /** Digits-only TMDB id for the streams/oneclick endpoints (R1 root-cause fix). */
    val numericId: String = numericTmdbId(tmdbId)

    sealed interface DetailState {
        data object Loading : DetailState
        data object Error : DetailState
        data class Loaded(val item: MediaItemDto) : DetailState
    }

    private val _state = MutableStateFlow<DetailState>(DetailState.Loading)
    val state: StateFlow<DetailState> = _state.asStateFlow()

    private val _selectedSeason = MutableStateFlow<Int?>(null)
    val selectedSeason: StateFlow<Int?> = _selectedSeason.asStateFlow()

    // ------------------------------------------------------------------
    // R1.1 — the season episode guide (loading / error / cache per season)
    // ------------------------------------------------------------------

    /** One season's episode-guide state (server SeasonDto WITH episodes). */
    sealed interface SeasonGuideState {
        data object Loading : SeasonGuideState
        data object Error : SeasonGuideState
        data class Loaded(val season: SeasonDto) : SeasonGuideState
    }

    private val _seasonGuides = MutableStateFlow<Map<Int, SeasonGuideState>>(emptyMap())
    val seasonGuides: StateFlow<Map<Int, SeasonGuideState>> = _seasonGuides.asStateFlow()

    /** In-memory cache per (this title's) season — switching back is instant. */
    private val seasonGuideCache = HashMap<Int, SeasonDto>()

    /** Last-watched episode (season, episode) from the progress records; null = never watched. */
    private val _lastWatched = MutableStateFlow<SeasonEpisode?>(null)
    val lastWatched: StateFlow<SeasonEpisode?> = _lastWatched.asStateFlow()

    data class SeasonEpisode(val season: Int, val episode: Int)

    // ------------------------------------------------------------------
    // R7 — progress records for the redesigned Play button + episode guide
    // ------------------------------------------------------------------

    /** The MOVIE's progress record (null = never watched). Series: null. */
    private val _movieProgress = MutableStateFlow<WatchProgressRecordDto?>(null)
    val movieProgress: StateFlow<WatchProgressRecordDto?> = _movieProgress.asStateFlow()

    /** Every episode record of this series/anime, keyed "<season>:<episode>". */
    private val _episodeProgress = MutableStateFlow<Map<String, WatchProgressRecordDto>>(emptyMap())
    val episodeProgress: StateFlow<Map<String, WatchProgressRecordDto>> = _episodeProgress.asStateFlow()

    // ------------------------------------------------------------------
    // R4.1.2 — the device-local LIBRARY toggle (guests save too; signed in
    // pushes to the cloud through the same PUT /api/account/sync body).
    // ------------------------------------------------------------------

    data class LibraryState(
        val inLibrary: Boolean = false,
        val busy: Boolean = false,
    )

    private val _library = MutableStateFlow(LibraryState())
    val library: StateFlow<LibraryState> = _library.asStateFlow()

    /** Checks the LOCAL library for this title (button state). */
    private fun refreshLibraryState(item: MediaItemDto) {
        viewModelScope.launch {
            val present = libraryRepository.localRecord(item.type, item.id) != null
            _library.value = LibraryState(inLibrary = present)
        }
    }

    /**
     * Toggles the title in the library. Works signed OUT (DataStore) — when
     * signed in the same toggle pushes the merged set to the cloud
     * (LibraryRepository.toggle). The record uses the SAME contract shape the
     * web client writes: key "<type>:<contentId>", the full content snapshot
     * from the DETAIL payload, timestamps stamped by the repository.
     */
    fun toggleLibrary() {
        val item = (_state.value as? DetailState.Loaded)?.item ?: return
        if (_library.value.busy) return
        viewModelScope.launch {
            _library.value = _library.value.copy(busy = true)
            val outcome = libraryRepository.toggle(
                buildFavoriteRecord(
                    contentType = item.type,
                    contentId = item.id,
                    snapshot = buildContentSnapshot(
                        title = item.title,
                        year = item.year,
                        poster = item.poster,
                        backdrop = item.backdrop,
                        runtime = item.runtime,
                        rating = item.rating,
                        genres = item.genres,
                        description = item.description,
                        isAnime = item.isAnime,
                        animeFormat = item.animeFormat,
                    ),
                    status = null,
                    createdAt = 0,
                    updatedAt = 0,
                ),
            )
            _library.value = LibraryState(inLibrary = outcome == ToggleResult.Added)
        }
    }

    // ------------------------------------------------------------------
    // R2.8 — "You may like" recommendations
    // ------------------------------------------------------------------

    sealed interface RecommendationsState {
        data object Idle : RecommendationsState
        data object Loading : RecommendationsState
        data class Loaded(val items: List<MediaListItemDto>) : RecommendationsState
        /** The rail is optional — a failed load just hides it. */
        data object Error : RecommendationsState
    }

    private val _recommendations = MutableStateFlow<RecommendationsState>(RecommendationsState.Idle)
    val recommendations: StateFlow<RecommendationsState> = _recommendations.asStateFlow()

    init {
        load()
    }

    fun load() {
        _state.value = DetailState.Loading
        viewModelScope.launch {
            contentRepository.content(type, tmdbId).fold(
                onSuccess = { item ->
                    _state.value = DetailState.Loaded(item)
                    // Default season = the first season that actually has
                    // episodes (announced/empty seasons skipped), falling
                    // back to the first listed season.
                    val defaultSeason = item.seasonsData
                        .firstOrNull { it.episodeCount > 0 }
                        ?.number
                        ?: item.seasonsData.firstOrNull()?.number
                    _selectedSeason.value = defaultSeason
                    if (item.seasonsData.isNotEmpty()) {
                        defaultSeason?.let { ensureSeasonGuide(it) }
                        // Last-watched episode → the Play button resumes it.
                        launch {
                            val record = progressRepository.latestEpisodeRecord(item.id)
                            val s = record?.season
                            val e = record?.episode
                            if (s != null && e != null) _lastWatched.value = SeasonEpisode(s, e)
                            // R7 — the episode guide's ✓/progress/RESUME data.
                            _episodeProgress.value = progressRepository.recordsForContent(item.id)
                                .filter { it.season != null && it.episode != null }
                                .associateBy { "${it.season}:${it.episode}" }
                        }
                    } else {
                        // R7 — the movie Play button's progress fill + sub-label.
                        launch {
                            _movieProgress.value = progressRepository
                                .recordForKey(progressKey(item.type, item.id, null, null))
                        }
                    }
                    loadRecommendations(item)
                    refreshLibraryState(item)
                },
                onFailure = { _state.value = DetailState.Error },
            )
        }
    }

    /** Selects a season and makes sure its episode guide is loading/loaded. */
    fun selectSeason(number: Int) {
        _selectedSeason.value = number
        ensureSeasonGuide(number)
    }

    /**
     * Loads the season's episodes (once per season — cached in memory for
     * instant re-selection; failures surface as the inline retry state).
     */
    private fun ensureSeasonGuide(season: Int) {
        seasonGuideCache[season]?.let { cached ->
            _seasonGuides.value = _seasonGuides.value + (season to SeasonGuideState.Loaded(cached))
            return
        }
        if (_seasonGuides.value[season] is SeasonGuideState.Loading) return
        _seasonGuides.value = _seasonGuides.value + (season to SeasonGuideState.Loading)
        val contentId = (_state.value as? DetailState.Loaded)?.item?.id ?: "$type-$numericId"
        viewModelScope.launch {
            contentRepository.seriesSeason(contentId, season).fold(
                onSuccess = { seasonDto ->
                    seasonGuideCache[season] = seasonDto
                    if (_selectedSeason.value == season) {
                        _seasonGuides.value = _seasonGuides.value + (season to SeasonGuideState.Loaded(seasonDto))
                    }
                },
                onFailure = {
                    // Stale-response guard: only the SELECTED season shows the error.
                    if (_selectedSeason.value == season) {
                        _seasonGuides.value = _seasonGuides.value + (season to SeasonGuideState.Error)
                    }
                },
            )
        }
    }

    /** Inline retry under a failed episode guide. */
    fun retrySeasonGuide(season: Int) {
        _seasonGuides.value = _seasonGuides.value - season
        ensureSeasonGuide(season)
    }

    /** The selected season's loaded episode rows (empty while loading/failed). */
    fun selectedSeasonEpisodes(): List<EpisodeDto> {
        val season = _selectedSeason.value ?: return emptyList()
        return (_seasonGuides.value[season] as? SeasonGuideState.Loaded)
            ?.season?.episodes.orEmpty()
            .sortedBy { it.number }
    }

    /** First episode number of a season — from the guide, falling back to 1. */
    private fun firstEpisodeNumber(season: Int): Int =
        seasonGuideCache[season]?.episodes?.minByOrNull { it.number }?.number ?: 1

    /**
     * R1.1.4 — the Play button's episode context. For series/anime it is
     * ALWAYS present: the last-watched episode when a progress record exists,
     * else the selected season's first episode. Movies play without any
     * season/episode. (Null return = the detail payload is not ready yet.)
     */
    fun playContext(): SeasonEpisode? {
        val item = (_state.value as? DetailState.Loaded)?.item ?: return null
        if (item.seasonsData.isEmpty()) return null
        _lastWatched.value?.takeIf { it.season > 0 && it.episode > 0 }?.let { return it }
        val season = _selectedSeason.value ?: item.seasonsData.first().number
        return SeasonEpisode(season, firstEpisodeNumber(season))
    }

    private fun loadRecommendations(item: MediaItemDto) {
        _recommendations.value = RecommendationsState.Loading
        viewModelScope.launch {
            contentRepository.recommendations(type, item.id).fold(
                onSuccess = { items ->
                    _recommendations.value = RecommendationsState.Loaded(items.take(12))
                },
                onFailure = { _recommendations.value = RecommendationsState.Error },
            )
        }
    }

    // ------------------------------------------------------------------
    // One Click downloads (R1.2) — state types live in DetailDownloadModels.kt
    // ------------------------------------------------------------------

    private val _downloadState = MutableStateFlow<DownloadSheetState>(DownloadSheetState.Closed)
    val downloadState: StateFlow<DownloadSheetState> = _downloadState.asStateFlow()

    /** Stale-response guard for the sheet's re-fetches. */
    private var downloadRequestId = 0

    /** The last requested season/episode pair — what "Retry" re-requests. */
    private var lastDownloadSeason: Int? = null
    private var lastDownloadEpisode: Int? = null

    /**
     * Opens the sheet: movies fetch immediately (NO season/episode — the
     * server 400s a movie request that carries them); series/anime are
     * per-episode downloads (R1.1.5 — no top-level button) opened either from
     * the sheet's pickers or from an episode row's Download icon, always with
     * BOTH season+episode.
     */
    fun openDownloadSheet(season: Int? = null, episode: Int? = null) {
        val item = (_state.value as? DetailState.Loaded)?.item ?: return
        if (item.seasonsData.isEmpty()) {
            fetchDownloads(season = null, episode = null)
        } else {
            val s = season ?: _selectedSeason.value ?: item.seasonsData.firstOrNull()?.number ?: return
            val e = episode ?: firstEpisodeNumber(s)
            ensureSeasonGuide(s) // feed the sheet's season/episode chips
            fetchDownloads(season = s, episode = e)
        }
    }

    fun selectDownloadSeason(season: Int) {
        ensureSeasonGuide(season)
        fetchDownloads(season = season, episode = firstEpisodeNumber(season))
    }

    fun selectDownloadEpisode(episode: Int) {
        val current = _downloadState.value as? DownloadSheetState.Available ?: return
        val season = current.season ?: return
        fetchDownloads(season = season, episode = episode)
    }

    fun retryDownloads() {
        when (val current = _downloadState.value) {
            is DownloadSheetState.Available -> fetchDownloads(season = current.season, episode = current.episode)
            is DownloadSheetState.Error -> fetchDownloads(season = lastDownloadSeason, episode = lastDownloadEpisode)
            is DownloadSheetState.Disabled -> openDownloadSheet()
            else -> openDownloadSheet()
        }
    }

    private fun fetchDownloads(season: Int?, episode: Int?) {
        val id = ++downloadRequestId
        lastDownloadSeason = season
        lastDownloadEpisode = episode
        _downloadState.value = DownloadSheetState.Loading
        viewModelScope.launch {
            contentRepository.oneClick(
                tmdbId = numericId,
                appType = type,
                season = season,
                episode = episode,
            ).fold(
                onSuccess = { outcome ->
                    if (id != downloadRequestId) return@launch
                    _downloadState.value = when (outcome) {
                        is OneClickOutcome.Available ->
                            DownloadSheetState.Available(outcome.response, season, episode)
                        OneClickOutcome.ProviderDisabled ->
                            DownloadSheetState.Disabled
                        is OneClickOutcome.Unavailable ->
                            DownloadSheetState.Error(outcome.message, outcome.debugUrl)
                    }
                },
                onFailure = { throwable ->
                    if (id != downloadRequestId) return@launch
                    _downloadState.value = DownloadSheetState.Error(
                        throwable.message ?: "One Click is temporarily unavailable."
                    )
                },
            )
        }
    }

    /** Tap on a download card → resolve the "/get?t=…" href to a file URL. */
    fun prepareDownload(card: OneClickSourceDto) {
        _downloadState.value = DownloadSheetState.Resolving(card)
        viewModelScope.launch {
            contentRepository.resolveOneClick(card.href).fold(
                onSuccess = { resolved ->
                    val item = (_state.value as? DetailState.Loaded)?.item
                    _downloadState.value = DownloadSheetState.Ready(
                        DownloadRequest(
                            fileUrl = resolved.url,
                            filename = resolved.filename.ifBlank { "mavero-download" },
                            // "<Title> · <quality>" per the task contract.
                            notificationTitle = "${item?.title ?: "Mavero"} · ${card.quality}".trim(),
                        )
                    )
                },
                onFailure = { throwable ->
                    _downloadState.value = DownloadSheetState.Error(
                        throwable.message ?: "The download link could not be resolved."
                    )
                },
            )
        }
    }

    /**
     * Called by the UI AFTER the (optional) POST_NOTIFICATIONS ask — enqueues
     * the prepared request with the system DownloadManager.
     */
    fun launchPreparedDownload() {
        val ready = _downloadState.value as? DownloadSheetState.Ready ?: return
        downloadLauncher.enqueue(ready.request.fileUrl, ready.request.filename, ready.request.notificationTitle).fold(
            onSuccess = {
                _downloadState.value = DownloadSheetState.Started("Download started — see your notifications.")
            },
            onFailure = { throwable ->
                _downloadState.value = DownloadSheetState.Error(
                    throwable.message ?: "The download could not be started."
                )
            },
        )
    }

    fun closeDownloadSheet() {
        downloadRequestId += 1 // invalidate any in-flight fetch/resolve
        _downloadState.value = DownloadSheetState.Closed
    }
}
