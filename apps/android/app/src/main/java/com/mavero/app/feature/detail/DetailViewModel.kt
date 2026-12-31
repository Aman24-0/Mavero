package com.mavero.app.feature.detail

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.mavero.app.data.content.ContentRepository
import com.mavero.app.data.network.dto.MediaItemDto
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
 */
@HiltViewModel
class DetailViewModel @Inject constructor(
    savedStateHandle: SavedStateHandle,
    private val contentRepository: ContentRepository,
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
}
