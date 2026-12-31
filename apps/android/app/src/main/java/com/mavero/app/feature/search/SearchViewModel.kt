package com.mavero.app.feature.search

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.mavero.app.data.content.ContentRepository
import com.mavero.app.data.network.dto.MediaListItemDto
import com.mavero.app.data.search.RecentSearchesStore
import com.mavero.app.ui.components.MediaCardData
import com.mavero.app.feature.discover.toCard
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.launchIn
import kotlinx.coroutines.flow.onEach
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * R3.3 (POLISH) — the Search screen's state.
 *
 * A ~400 ms debounce keeps the TMDB rate limit sane while typing; the type
 * chips map All → omitted (the server searches every type), Movie → "movie",
 * TV Show → "series". Recent searches (local DataStore, max 8) are recorded
 * when a query RETURNS RESULTS, re-runnable by tap, removable per row and
 * clearable as a whole.
 */
@OptIn(FlowPreview::class)
@HiltViewModel
class SearchViewModel @Inject constructor(
    private val contentRepository: ContentRepository,
    private val recentSearches: RecentSearchesStore,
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

    /** Recent searches (local, most recent first, max 8). */
    private val _recents = MutableStateFlow<List<String>>(emptyList())
    val recents: StateFlow<List<String>> = _recents.asStateFlow()

    private var debounceJob: Job? = null
    private var requestId = 0

    init {
        recentSearches.recent
            .onEach { _recents.value = it }
            .launchIn(viewModelScope)
    }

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

    /** Tap a recent query → re-run it. */
    fun runRecent(query: String) {
        _query.value = query
        debounceJob?.cancel()
        viewModelScope.launch { search(query) }
    }

    /**
     * R6.7 — the keyboard's "Search" IME action: skip the debounce and run
     * the query immediately (the same path the debounce uses).
     */
    fun onImeSearch() {
        val trimmed = _query.value.trim()
        if (trimmed.isEmpty()) return
        debounceJob?.cancel()
        viewModelScope.launch { search(trimmed) }
    }

    fun removeRecent(query: String) {
        viewModelScope.launch { recentSearches.remove(query) }
    }

    fun clearRecents() {
        viewModelScope.launch { recentSearches.clearAll() }
    }

    fun retry() {
        val trimmed = _query.value.trim()
        if (trimmed.isNotEmpty()) viewModelScope.launch { search(trimmed) }
    }

    private suspend fun search(query: String) {
        val id = ++requestId
        // R5.1 — an identical RECENT query paints from the MEMORY cache
        // instantly (30 s TTL; never persisted to disk).
        val cached = contentRepository.searchCache(query, _type.value)
        if (cached != null) {
            if (id != requestId) return
            if (cached.items.isEmpty()) {
                _state.value = SearchState.NoResults
            } else {
                _state.value = SearchState.Results(
                    items = cached.items.map(MediaListItemDto::toCard),
                    totalResults = cached.totalResults,
                )
            }
            return
        }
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
                    // Only RESULTFUL searches become recents.
                    recentSearches.record(query)
                }
            },
            onFailure = {
                if (id == requestId) _state.value = SearchState.Error
            },
        )
    }
}
