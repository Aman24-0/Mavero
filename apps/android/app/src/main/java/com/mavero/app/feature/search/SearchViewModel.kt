package com.mavero.app.feature.search

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.mavero.app.data.content.ContentRepository
import com.mavero.app.data.network.dto.MediaListItemDto
import com.mavero.app.data.search.RecentSearchesStore
import com.mavero.app.ui.components.MediaCardData
import com.mavero.app.feature.discover.toCard
import dagger.hilt.android.lifecycle.HiltViewModel
import java.io.IOException
import javax.inject.Inject
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.launchIn
import kotlinx.coroutines.flow.onEach
import kotlinx.coroutines.launch

/**
 * R3.3 (POLISH) — the Search screen's state.
 *
 * A ~400 ms debounce keeps the TMDB rate limit sane while typing; the type
 * chips map All → omitted (the server searches every type), Movie → "movie",
 * Series → "series". Recent searches (local DataStore, max 8) are recorded
 * when a query RETURNS RESULTS, re-runnable by tap, removable per row and
 * clearable as a whole.
 *
 * ROUND 5 (owner audit) —
 *  B1: typing used to FLASH an error screen. Root cause: cancelling the
 *      debounce cancelled the in-flight Retrofit call; the repository's
 *      runCatching returned the CancellationException as Result.failure and
 *      the stale request's id still matched → Error. Now the repository
 *      RETHROWS cancellation (never a failure), the ViewModel rethrows it
 *      too, and an error may only paint when it belongs to the CURRENT
 *      query + type (the previous results stay on screen until the
 *      debounced request actually starts).
 *  B5: scroll-to-end pagination — the next page appends (deduped by id),
 *      a new query/type resets to page 1, an empty page / hasNextPage=false
 *      stops.
 *  B8: the error state carries WHY — offline vs server failure — so the
 *      message is honest, and Retry re-runs the kept query.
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
        data class Results(
            val items: List<MediaCardData>,
            val totalResults: Int?,
            val page: Int = 1,
            val hasNextPage: Boolean = false,
            /** B5 — a shimmer row at the grid's end while the next page runs. */
            val loadingMore: Boolean = false,
        ) : SearchState
        data object NoResults : SearchState
        /** B1/B8 — tagged with the query + type it belongs to (a stale
         *  failure never paints) and whether the device was OFFLINE. */
        data class Error(
            val forQuery: String,
            val forType: String?,
            val offline: Boolean,
        ) : SearchState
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

    /** B6 — auto-focus fires ONCE per tab open (not again after a detail
     *  round-trip — the same ViewModel instance survives that navigation). */
    var hasAutoFocused: Boolean = false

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
        // B1 — the state is NOT touched here: the previous results stay
        // until the debounced request actually starts.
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

    /** Tap a recent query → fills the field and re-runs it (B11). */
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

    /** B7 — the results header's "Clear": back to the idle/recents state. */
    fun clearSearch() {
        debounceJob?.cancel()
        _query.value = ""
        _state.value = SearchState.Idle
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

    /**
     * B5 — the grid's end composes the loading row → the NEXT page appends
     * (deduped by id). Guarded: one page at a time, only while the same
     * query + type + page is still on screen; an empty page or
     * hasNextPage=false stops the paging.
     */
    fun loadMore() {
        val current = _state.value as? SearchState.Results ?: return
        if (current.loadingMore || !current.hasNextPage) return
        val query = _query.value.trim()
        val type = _type.value
        val nextPage = current.page + 1
        _state.value = current.copy(loadingMore = true)
        viewModelScope.launch {
            try {
                // getOrThrow — the repository rethrows CancellationException
                // before it ever becomes a failure (B1); a real failure is
                // rethrown here and handled below.
                val response = contentRepository.search(query, type, page = nextPage).getOrThrow()
                val fresh = _state.value as? SearchState.Results
                // Stale guards: a new query/type or a reset replaced the state.
                if (fresh == null || fresh.page != current.page || !fresh.loadingMore) return@launch
                if (_query.value.trim() != query || _type.value != type) return@launch
                _state.value = fresh.copy(
                    items = (fresh.items + response.items.map(MediaListItemDto::toCard)).distinctBy { it.id },
                    page = response.page,
                    // An empty page honestly ends the paging (B5 contract).
                    hasNextPage = response.hasNextPage && response.items.isNotEmpty(),
                    loadingMore = false,
                )
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                // A failed load-more never replaces the results with an
                // error screen — the paging just stops here.
                val fresh = _state.value as? SearchState.Results ?: return@launch
                if (fresh.page == current.page && _query.value.trim() == query && _type.value == type) {
                    _state.value = fresh.copy(hasNextPage = false, loadingMore = false)
                }
            }
        }
    }

    private suspend fun search(query: String) {
        val id = ++requestId
        val typeAtStart = _type.value
        // R5.1 — an identical RECENT query paints from the MEMORY cache
        // instantly (30 s TTL; never persisted to disk).
        val cached = contentRepository.searchCache(query, typeAtStart)
        if (cached != null) {
            if (id != requestId) return
            if (cached.items.isEmpty()) {
                _state.value = SearchState.NoResults
            } else {
                _state.value = SearchState.Results(
                    items = cached.items.map(MediaListItemDto::toCard),
                    totalResults = cached.totalResults,
                    page = cached.page,
                    hasNextPage = cached.hasNextPage,
                )
            }
            return
        }
        // B1 — Loading replaces the old state only NOW (the request really
        // started), never while the user is still typing.
        _state.value = SearchState.Loading
        try {
            val response = contentRepository.search(query, typeAtStart).getOrThrow()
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
        } catch (e: CancellationException) {
            // B1 — a cancelled request is NOT an error (the user typed on /
            // cleared): rethrow so the coroutine ends silently. The
            // repository rethrows it before it ever becomes a failure too.
            throw e
        } catch (e: Exception) {
            if (id != requestId) return
            // B1 — only an error belonging to the CURRENT query + type paints.
            if (query != _query.value.trim() || typeAtStart != _type.value) return
            // B8 — the honest message: offline vs the service being down.
            _state.value = SearchState.Error(
                forQuery = query,
                forType = typeAtStart,
                offline = e is IOException,
            )
        }
    }
}
