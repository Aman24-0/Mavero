package com.mavero.app.feature.detail

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.mavero.app.data.content.ContentRepository
import com.mavero.app.data.downloads.OneClickDownloadLauncher
import com.mavero.app.data.network.dto.MediaItemDto
import com.mavero.app.data.network.dto.OneClickResponse
import com.mavero.app.data.network.dto.OneClickSourceDto
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * ANDROID PHASE 1 — the Detail screen's state (B3).
 *
 * Loads the title from GET /api/tv/content/{type}/{id} (the same payload the
 * web detail page renders) and exposes the selected season for series.
 *
 * ANDROID PHASE 3 (Part D) — the One Click download sheet lives here too:
 * GET /api/downloader/oneclick (cards for the picked season/episode) →
 * GET /api/downloader/oneclick/resolve (direct file URL) → the system
 * DownloadManager (via OneClickDownloadLauncher). A 404 means the One Click
 * provider is DISABLED → the honest "not available right now" state.
 */
@HiltViewModel
class DetailViewModel @Inject constructor(
    savedStateHandle: SavedStateHandle,
    private val contentRepository: ContentRepository,
    private val downloadLauncher: OneClickDownloadLauncher,
) : ViewModel() {

    val type: String = savedStateHandle.get<String>("type") ?: "movie"
    val tmdbId: String = savedStateHandle.get<String>("tmdbId") ?: ""

    sealed interface DetailState {
        data object Loading : DetailState
        data object Error : DetailState
        data class Loaded(val item: MediaItemDto) : DetailState
    }

    private val _state = MutableStateFlow<DetailState>(DetailState.Loading)
    val state: StateFlow<DetailState> = _state.asStateFlow()

    private val _selectedSeason = MutableStateFlow<Int?>(null)
    val selectedSeason: StateFlow<Int?> = _selectedSeason.asStateFlow()

    init {
        load()
    }

    fun load() {
        _state.value = DetailState.Loading
        viewModelScope.launch {
            contentRepository.content(type, tmdbId).fold(
                onSuccess = { item ->
                    _state.value = DetailState.Loaded(item)
                    // Default season: the first season that actually has episodes.
                    _selectedSeason.value = item.seasonsData
                        .firstOrNull { it.episodes.isNotEmpty() || it.episodeCount > 0 }
                        ?.number
                        ?: item.seasonsData.firstOrNull()?.number
                },
                onFailure = { _state.value = DetailState.Error },
            )
        }
    }

    fun selectSeason(number: Int) {
        _selectedSeason.value = number
    }

    // ------------------------------------------------------------------
    // PHASE 3 (Part D) — One Click downloads
    // ------------------------------------------------------------------

    /** One resolved, ready-to-enqueue download. */
    data class DownloadRequest(
        val fileUrl: String,
        val filename: String,
        val notificationTitle: String,
    )

    sealed interface DownloadSheetState {
        data object Closed : DownloadSheetState
        data object Loading : DownloadSheetState
        /** 404 — the One Click provider is disabled in the admin registry. */
        data object Disabled : DownloadSheetState
        data class Error(val message: String) : DownloadSheetState
        data class Available(
            val response: OneClickResponse,
            val season: Int?,
            val episode: Int?,
        ) : DownloadSheetState
        data class Resolving(val card: OneClickSourceDto) : DownloadSheetState
        data class Ready(val request: DownloadRequest) : DownloadSheetState
        data class Started(val message: String) : DownloadSheetState
    }

    private val _downloadState = MutableStateFlow<DownloadSheetState>(DownloadSheetState.Closed)
    val downloadState: StateFlow<DownloadSheetState> = _downloadState.asStateFlow()

    /** Stale-response guard for the sheet's re-fetches. */
    private var downloadRequestId = 0

    /** Opens the sheet: movies fetch immediately; series pick S/E first. */
    fun openDownloadSheet() {
        val item = (_state.value as? DetailState.Loaded)?.item ?: return
        if (item.seasonsData.isEmpty()) {
            fetchDownloads(season = null, episode = null)
        } else {
            val season = _selectedSeason.value
                ?: item.seasonsData.firstOrNull()?.number
                ?: return
            val episode = item.seasonsData
                .firstOrNull { it.number == season }
                ?.episodes
                ?.minByOrNull { it.number }
                ?.number
                // Seasons with no listed episodes still default to E1 — the
                // endpoint REQUIRES season+episode together for tv.
                ?: 1
            fetchDownloads(season = season, episode = episode)
        }
    }

    fun selectDownloadSeason(season: Int) {
        val item = (_state.value as? DetailState.Loaded)?.item ?: return
        val episode = item.seasonsData
            .firstOrNull { it.number == season }
            ?.episodes
            ?.minByOrNull { it.number }
            ?.number
            ?: 1
        fetchDownloads(season = season, episode = episode)
    }

    fun selectDownloadEpisode(episode: Int) {
        val current = _downloadState.value as? DownloadSheetState.Available ?: return
        fetchDownloads(season = current.season, episode = episode)
    }

    fun retryDownloads() {
        val current = _downloadState.value
        when (current) {
            is DownloadSheetState.Available -> fetchDownloads(season = current.season, episode = current.episode)
            is DownloadSheetState.Error -> fetchDownloads(season = null, episode = null)
            is DownloadSheetState.Disabled -> openDownloadSheet()
            else -> openDownloadSheet()
        }
    }

    private fun fetchDownloads(season: Int?, episode: Int?) {
        val id = ++downloadRequestId
        _downloadState.value = DownloadSheetState.Loading
        viewModelScope.launch {
            contentRepository.oneClick(
                tmdbId = tmdbId,
                appType = type,
                season = season,
                episode = episode,
            ).fold(
                onSuccess = { outcome ->
                    if (id != downloadRequestId) return@launch
                    _downloadState.value = when (outcome) {
                        is com.mavero.app.data.content.OneClickOutcome.Available ->
                            DownloadSheetState.Available(outcome.response, season, episode)
                        com.mavero.app.data.content.OneClickOutcome.ProviderDisabled ->
                            DownloadSheetState.Disabled
                        is com.mavero.app.data.content.OneClickOutcome.Unavailable ->
                            DownloadSheetState.Error(outcome.message)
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
