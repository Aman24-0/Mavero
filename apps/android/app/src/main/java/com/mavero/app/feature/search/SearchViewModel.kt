package com.mavero.app.feature.search

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.mavero.app.data.content.ContentRepository
import com.mavero.app.data.network.dto.MediaListItemDto
import com.mavero.app.ui.components.MediaCardData
import com.mavero.app.feature.discover.toCard
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * ANDROID PHASE 2 (C3) — the Search screen's state.
 *
 * A ~400 ms debounce keeps the TMDB rate limit sane while typing; the type
 * chips map All → omitted (the server searches every type), Movie → "movie",
 * TV Show → "series".
 */
@OptIn(FlowPreview::class)
@HiltViewModel
class SearchViewModel @Inject constructor(
    private val contentRepository: ContentRepository,
) : ViewModel() {

    sealed interface SearchState {
        data object Idle : SearchState
        data object Loading : SearchState
        data class Results(val items: List<MediaCardData>, val totalResults: Int?) : SearchState
        data object NoResults : SearchState
        data object Error : SearchState
    }

    private val _state = MutableStateFlow<SearchState>(SearchState.Idle)
    val state: StateFlow<SearchState> = _state.asStateFlow()

    /** The raw query field content. */
    private val _query = MutableStateFlow("")
    val query: StateFlow<String> = _query.asStateFlow()

    /** null = All (type omitted server-side); "movie"; "series". */
    private val _type = MutableStateFlow<String?>(null)
    val type: StateFlow<String?> = _type.asStateFlow()

    private var debounceJob: Job? = null
    private var requestId = 0

    fun onQueryChanged(value: String) {
        _query.value = value
        debounceJob?.cancel()
        val trimmed = value.trim()
        if (trimmed.isEmpty()) {
            _state.value = SearchState.Idle
            return
        }
        debounceJob = viewModelScope.launch {
            delay(400)
            search(trimmed)
        }
    }

    /** Chips re-run the search immediately for the CURRENT query. */
    fun selectType(type: String?) {
        if (_type.value == type) return
        _type.value = type
        val trimmed = _query.value.trim()
        if (trimmed.isNotEmpty()) {
            debounceJob?.cancel()
            viewModelScope.launch { search(trimmed) }
        }
    }

    fun retry() {
        val trimmed = _query.value.trim()
        if (trimmed.isNotEmpty()) viewModelScope.launch { search(trimmed) }
    }

    private suspend fun search(query: String) {
        val id = ++requestId
        _state.value = SearchState.Loading
        contentRepository.search(query, _type.value).fold(
            onSuccess = { response ->
                // Only the latest request may write the screen.
                if (id != requestId) return
                if (response.items.isEmpty()) {
                    _state.value = SearchState.NoResults
                } else {
                    _state.value = SearchState.Results(
                        items = response.items.map(MediaListItemDto::toCard),
                        totalResults = response.totalResults,
                    )
                }
            },
            onFailure = {
                if (id == requestId) _state.value = SearchState.Error
            },
        )
    }
}
