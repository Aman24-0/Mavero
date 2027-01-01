package com.mavero.app.feature.discover

import androidx.compose.foundation.lazy.grid.items
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.mavero.app.data.content.DiscoverGridQuery
import com.mavero.app.data.content.DiscoverRepository
import com.mavero.app.data.network.dto.DiscoverProviderDto
import com.mavero.app.ui.components.MediaCardData
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * DISCOVER REBUILD (spec §3) — the multi-filter GRID screen ("View all →" on
 * any rail, the filter sheet's Apply, and the type chips):
 *
 *  - 3-column poster grid driven by /api/discover/filter (collection / mood /
 *    type / genres / language / sort — the endpoint's real dimensions) or,
 *    for the two batch rails (theatre / new-ott), by the paged
 *    /api/discover/rail endpoint (a section has no filter-bundle
 *    representation — never invented);
 *  - the active filters shown as removable chips + "Clear all";
 *  - a sort control (the endpoint's real sort union; hidden in section mode —
 *    the rail endpoint has no sort param);
 *  - paging via a "Load more" row;
 *  - D-pad focusable throughout; back does the obvious thing.
 *
 * ROUND 3 (item 9) — the grid carries the SAME AI Ask row + filter button at
 * its top (the Discover components, reused): Ask replaces the active query
 * with the vibe filter (the filter can be changed here without going back),
 * the filter button opens the FULL sheet pre-filled from the active query,
 * and a long-press clears everything (haptic + toast, then back to Discover
 * — the no-filter rule).
 */
@HiltViewModel
class DiscoverFilterGridViewModel @Inject constructor(
    savedStateHandle: SavedStateHandle,
    private val discoverRepository: DiscoverRepository,
) : ViewModel() {

    sealed interface GridState {
        data object Loading : GridState
        data object Error : GridState
        data class Loaded(
            val items: List<MediaCardData>,
            val page: Int,
            val hasNextPage: Boolean,
            val loadingMore: Boolean = false,
        ) : GridState
    }

    /** The active query — chip removal / sort changes re-derive it. */
    private val _query = MutableStateFlow(DiscoverGridQuery.decode(savedStateHandle.get<String>("params") ?: ""))
    val query: StateFlow<DiscoverGridQuery> = _query.asStateFlow()

    private val _state = MutableStateFlow<GridState>(GridState.Loading)
    val state: StateFlow<GridState> = _state.asStateFlow()

    /** ROUND 3 (item 9) — the filter sheet's pending selection. */
    private val _sheet = MutableStateFlow(FilterSheet())
    val sheet: StateFlow<FilterSheet> = _sheet.asStateFlow()

    /** ROUND 3 (item 9) — the OTT apps for the sheet's provider section. */
    private val _providers = MutableStateFlow<List<DiscoverProviderDto>>(emptyList())
    val providers: StateFlow<List<DiscoverProviderDto>> = _providers.asStateFlow()

    /** ROUND 3 (item 2) — the not-understood ask note (null = hidden). */
    private val _askNote = MutableStateFlow<String?>(null)
    val askNote: StateFlow<String?> = _askNote.asStateFlow()

    private var loadId = 0

    init {
        load()
        viewModelScope.launch {
            _providers.value = discoverRepository.discoverProviders().getOrNull().orEmpty()
        }
    }

    /**
     * A3 (round 5) — which endpoint a SECTION explore page pages through:
     * the rail endpoint takes ONLY language (+ type / provider on new-ott);
     * every other dimension (genres / rating / year / runtime / keywords /
     * votes / sort — and on theatre also type + provider) must ride the
     * filter endpoint's section base (the same TMDB base the rail serves,
     * composed with the user's filters).
     */
    private fun usesFilterEndpoint(query: DiscoverGridQuery): Boolean {
        val gridOnlyDims = query.genres.isNotEmpty() || query.excludeGenres.isNotEmpty() ||
            query.keywords.isNotEmpty() || query.excludeKeywords.isNotEmpty() ||
            query.minRating != null || query.minVotes != null || query.maxVotes != null ||
            query.yearFrom != null || query.yearTo != null || query.runtimeMax != null ||
            query.sort != DiscoverGridQuery.SORT_POPULARITY
        return when (query.section) {
            null -> false
            "new-ott" -> gridOnlyDims
            else -> gridOnlyDims || query.type != null || query.provider != null
        }
    }

    /** The rail endpoint's type value for a query type (tv → series — the
     *  rail's closed union; null when the section cannot take a type). */
    private fun railType(query: DiscoverGridQuery): String? = when (query.section) {
        "new-ott" -> when (query.type) {
            DiscoverGridQuery.TYPE_MOVIE -> "movie"
            DiscoverGridQuery.TYPE_TV -> "series"
            DiscoverGridQuery.TYPE_ANIME -> "anime"
            else -> null
        }
        else -> null
    }

    fun load() {
        val id = ++loadId
        val query = _query.value
        viewModelScope.launch {
            _state.value = GridState.Loading
            // Both endpoints answer { ok, items, page, hasNextPage } — unified
            // into one triple so the two branches share the same handling.
            // ROUND 3 (item 7/9): a new-ott section grid passes the selected
            // provider through the rail endpoint's provider dimension.
            // A3 (round 5): the section branch now threads the query's REAL
            // language + type into the rail call, or rides the filter
            // endpoint's section base when a dim is not rail-expressible.
            val result: Triple<List<com.mavero.app.data.network.dto.MediaListItemDto>, Int, Boolean>? =
                when (val section = query.section) {
                    null -> discoverRepository.discoverGrid(query).getOrNull()
                        ?.let { Triple(it.items, it.page, it.hasNextPage) }
                    else -> if (usesFilterEndpoint(query)) {
                        discoverRepository.discoverGrid(query).getOrNull()
                            ?.let { Triple(it.items, it.page, it.hasNextPage) }
                    } else {
                        discoverRepository.discoverRailPage(
                            section = section,
                            page = 1,
                            provider = query.provider.takeIf { section == "new-ott" },
                            language = query.language ?: "all",
                            type = railType(query),
                        ).getOrNull()?.let { Triple(it.items, it.page, it.hasNextPage) }
                    }
                }
            if (id != loadId) return@launch
            when {
                result != null && result.first.isNotEmpty() -> _state.value = GridState.Loaded(
                    items = result.first.map { it.toCard() },
                    page = result.second,
                    hasNextPage = result.third,
                )
                result != null -> _state.value = GridState.Loaded(
                    items = emptyList(),
                    page = 1,
                    hasNextPage = false,
                )
                else -> _state.value = GridState.Error
            }
        }
    }

    /** "Load more" — appends the next page. */
    fun loadMore() {
        val current = _state.value as? GridState.Loaded ?: return
        if (current.loadingMore || !current.hasNextPage) return
        val id = loadId
        val query = _query.value
        val nextPage = current.page + 1
        _state.value = current.copy(loadingMore = true)
        viewModelScope.launch {
            val result: Triple<List<com.mavero.app.data.network.dto.MediaListItemDto>, Int, Boolean>? =
                when (val section = query.section) {
                    null -> discoverRepository.discoverGrid(query, page = nextPage).getOrNull()
                        ?.let { Triple(it.items, it.page, it.hasNextPage) }
                    else -> if (usesFilterEndpoint(query)) {
                        discoverRepository.discoverGrid(query, page = nextPage).getOrNull()
                            ?.let { Triple(it.items, it.page, it.hasNextPage) }
                    } else {
                        discoverRepository.discoverRailPage(
                            section = section,
                            page = nextPage,
                            provider = query.provider.takeIf { section == "new-ott" },
                            language = query.language ?: "all",
                            type = railType(query),
                        ).getOrNull()?.let { Triple(it.items, it.page, it.hasNextPage) }
                    }
                }
            if (id != loadId) return@launch
            val fresh = _state.value as? GridState.Loaded
            if (fresh == null) return@launch
            _state.value = fresh.copy(
                items = fresh.items + (result?.first.orEmpty()).map { it.toCard() },
                page = result?.second ?: nextPage,
                hasNextPage = result?.third ?: false,
                loadingMore = false,
            )
        }
    }

    /** The sort chips (filter mode only) — a sort change reloads page 1. */
    fun setSort(sort: String) {
        if (_query.value.sort == sort) return
        _query.value = _query.value.copy(sort = sort)
        load()
    }

    /**
     * A chip's ✕ — removes that dimension; returns TRUE when nothing is left
     * (the "no filter → rails" rule) so the screen pops back to Discover.
     */
    fun removeChip(kind: DiscoverGridQuery.ChipKind): Boolean {
        val next = _query.value.without(kind)
        if (next.isEmptyForGrid) return true
        _query.value = next
        load()
        return false
    }

    /** True when the chips row is empty → the screen asks its host to pop back. */
    fun shouldPopBack(): Boolean = _query.value.isEmptyForGrid

    /** The screen title (collection / mood / type / section label). */
    fun title(): String = _query.value.gridTitle()

    // ------------------------------------------------------------------
    // ROUND 3 (item 9) — the grid's own AI Ask + filter sheet.
    // ------------------------------------------------------------------

    /** Sheet edits (chips) — never navigates on its own. */
    fun updateSheet(transform: (FilterSheet) -> FilterSheet) {
        _sheet.value = transform(_sheet.value)
    }

    /**
     * Pre-fills the sheet from the ACTIVE query (reopen shows what is on).
     * ROUND 4 (item 4): the sheet never touches the journey dimensions —
     * section / collection / mood stay on the query untouched; only the
     * sheet's own dimensions are read back here.
     */
    fun prefillSheetFromQuery() {
        val q = _query.value
        _sheet.value = FilterSheet(
            type = q.type,
            genres = q.genres.toSet(),
            language = q.language,
            minRating = q.minRating,
            yearFrom = q.yearFrom,
            yearTo = q.yearTo,
            runtimeMax = q.runtimeMax,
            keywords = q.keywords.toSet(),
            providerKey = q.provider,
            sort = q.sort,
        )
    }

    /** Sheet Apply — ROUND 4 (item 4): the sheet MERGES onto the ACTIVE
     *  query ([mergedWith]) — section / collection / mood survive, only the
     *  sheet's dimensions replace. Returns TRUE when the merged query has
     *  no filter left (the sheet was emptied on a bare grid) — the "no
     *  filter → rails" rule, the SAME contract [removeChip] returns. */
    fun applySheet(): Boolean {
        val merged = _query.value.mergedWith(_sheet.value)
        if (merged.isEmptyForGrid) {
            _query.value = merged
            return true
        }
        _query.value = merged
        load()
        return false
    }

    /** Long-press clear (item 13) — every dimension resets; the grid then
     *  has no filter left, so the caller pops back to Discover. */
    fun clearFilters() {
        _sheet.value = FilterSheet()
        _query.value = DiscoverGridQuery()
    }

    /**
     * The grid's Ask: the vibe filter REPLACES the active query (the filter
     * can be changed here without going back — item 9). The SAME honest guard
     * as the Discover rail ([vibeToQuery]) — not-understood sets the note and
     * never re-queries.
     */
    fun askAi(phraseRaw: String) {
        val phrase = phraseRaw.trim()
        if (phrase.length < 2) return
        _askNote.value = null
        viewModelScope.launch {
            val vibe = discoverRepository.vibe(phrase).getOrNull()
            val query = vibeToQuery(vibe, phrase)
            if (query == null) {
                _askNote.value = phrase
                return@launch
            }
            _query.value = query
            load()
        }
    }
}
