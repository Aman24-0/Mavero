package com.mavero.app.feature.discover

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.mavero.app.data.content.ContentRepository
import com.mavero.app.data.content.DiscoverGridQuery
import com.mavero.app.data.network.dto.DiscoverProviderDto
import com.mavero.app.ui.components.EmptyState
import com.mavero.app.ui.components.ErrorState
import com.mavero.app.ui.components.MaveroChip
import com.mavero.app.ui.components.MediaCardData
import com.mavero.app.ui.components.SkeletonPosterGrid
import com.mavero.app.ui.theme.Spacing
import com.mavero.app.ui.theme.TextMuted
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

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
    private val contentRepository: ContentRepository,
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
    private val _sheet = MutableStateFlow(DiscoverViewModel.FilterSheet())
    val sheet: StateFlow<DiscoverViewModel.FilterSheet> = _sheet.asStateFlow()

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
            _providers.value = contentRepository.discoverProviders().getOrNull().orEmpty()
        }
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
            val result: Triple<List<com.mavero.app.data.network.dto.MediaListItemDto>, Int, Boolean>? =
                when (val section = query.section) {
                    null -> contentRepository.discoverGrid(query).getOrNull()
                        ?.let { Triple(it.items, it.page, it.hasNextPage) }
                    else -> contentRepository.discoverRailPage(section, page = 1, provider = query.provider).getOrNull()
                        ?.let { Triple(it.items, it.page, it.hasNextPage) }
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
                    null -> contentRepository.discoverGrid(query, page = nextPage).getOrNull()
                        ?.let { Triple(it.items, it.page, it.hasNextPage) }
                    else -> contentRepository.discoverRailPage(section, page = nextPage, provider = query.provider).getOrNull()
                        ?.let { Triple(it.items, it.page, it.hasNextPage) }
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
    fun updateSheet(transform: (DiscoverViewModel.FilterSheet) -> DiscoverViewModel.FilterSheet) {
        _sheet.value = transform(_sheet.value)
    }

    /** Pre-fills the sheet from the ACTIVE query (reopen shows what is on). */
    fun prefillSheetFromQuery() {
        val q = _query.value
        _sheet.value = DiscoverViewModel.FilterSheet(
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

    /** Sheet Apply — the query IS the sheet's filter now (changed in place). */
    fun applySheet() {
        _sheet.value.toQuery()?.let { applied ->
            _query.value = applied
            load()
        }
    }

    /** Long-press clear (item 13) — every dimension resets; the grid then
     *  has no filter left, so the caller pops back to Discover. */
    fun clearFilters() {
        _sheet.value = DiscoverViewModel.FilterSheet()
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
            val vibe = contentRepository.vibe(phrase).getOrNull()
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

@Composable
fun DiscoverFilterGridScreen(
    onTitleClick: (type: String, tmdbId: String) -> Unit,
    onPlayMovie: (type: String, tmdbId: String) -> Unit,
    onPlayEpisode: (type: String, tmdbId: String, season: Int, episode: Int) -> Unit,
    onBack: () -> Unit,
    modifier: Modifier = Modifier,
    viewModel: DiscoverFilterGridViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val query by viewModel.query.collectAsStateWithLifecycle()
    val sheet by viewModel.sheet.collectAsStateWithLifecycle()
    val providers by viewModel.providers.collectAsStateWithLifecycle()
    val askNote by viewModel.askNote.collectAsStateWithLifecycle()
    var sheetOpen by remember { mutableStateOf(false) }

    Box(modifier = modifier.fillMaxSize()) {
        Column(modifier = Modifier.fillMaxSize()) {
        // Top bar — back + title (+ Clear all on the right when chips exist).
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .statusBarsPadding()
                .padding(horizontal = Spacing.lg, vertical = Spacing.md),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(
                modifier = Modifier
                    .width(38.dp)
                    .height(38.dp)
                    .clip(RoundedCornerShape(12.dp))
                    .background(MaterialTheme.colorScheme.surfaceContainer)
                    .border(1.dp, com.mavero.app.ui.theme.Outline, RoundedCornerShape(12.dp))
                    .clickable(onClick = onBack),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    imageVector = Icons.AutoMirrored.Outlined.ArrowBack,
                    contentDescription = "Back",
                    tint = MaterialTheme.colorScheme.onSurface,
                    modifier = Modifier.padding(8.dp),
                )
            }
            Spacer(Modifier.width(Spacing.md))
            Text(
                text = viewModel.title(),
                color = MaterialTheme.colorScheme.onSurface,
                style = MaterialTheme.typography.titleMedium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
        }

        // ROUND 3 (item 9) — the SAME AI Ask row + filter button the Discover
        // page carries: Ask replaces the active filter here (no going back),
        // the filter button opens the sheet pre-filled from the active
        // query, and a long-press clears everything (then back — the
        // no-filter rule).
        AskAiRow(
            onAsk = viewModel::askAi,
            activeFilterCount = query.chipLabels().size,
            onOpenSheet = {
                viewModel.prefillSheetFromQuery()
                sheetOpen = true
            },
            onClearFilters = {
                viewModel.clearFilters()
                onBack()
            },
        )
        askNote?.let { phrase ->
            // The honest not-understood note + the suggestion chips (item 2).
            Column(modifier = Modifier.padding(horizontal = Spacing.lg, vertical = Spacing.xs)) {
                Text(
                    text = "Couldn't read “$phrase” — try a genre or a vibe.",
                    color = TextMuted,
                    style = MaterialTheme.typography.bodySmall,
                )
                Spacer(Modifier.height(Spacing.xs))
                Row(horizontalArrangement = Arrangement.spacedBy(Spacing.sm)) {
                    VIBE_SUGGESTIONS.take(3).forEach { suggestion ->
                        MaveroChip(
                            label = suggestion,
                            selected = false,
                            onClick = { viewModel.askAi(suggestion) },
                        )
                    }
                }
            }
        }

        // Active filters — removable chips + Clear all (when any exist).
        val chips = query.chipLabels()
        if (chips.isNotEmpty()) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = Spacing.lg),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Spacing.sm),
            ) {
                Row(
                    modifier = Modifier.weight(1f),
                    horizontalArrangement = Arrangement.spacedBy(Spacing.sm),
                ) {
                    chips.take(3).forEach { (label, kind) ->
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier
                                .clip(RoundedCornerShape(10.dp))
                                .background(MaterialTheme.colorScheme.surfaceContainer)
                                .border(1.dp, com.mavero.app.ui.theme.Outline, RoundedCornerShape(10.dp))
                                .clickable {
                                    if (viewModel.removeChip(kind)) onBack()
                                }
                                .padding(horizontal = 10.dp, vertical = 6.dp),
                        ) {
                            Text(
                                text = label,
                                color = MaterialTheme.colorScheme.onSurface,
                                style = MaterialTheme.typography.labelSmall,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.weight(1f, fill = false),
                            )
                            Spacer(Modifier.width(4.dp))
                            Text(
                                text = "✕",
                                color = TextMuted,
                                style = MaterialTheme.typography.labelSmall,
                            )
                        }
                    }
                }
                Text(
                    text = "Clear all",
                    color = TextMuted,
                    style = MaterialTheme.typography.labelMedium,
                    modifier = Modifier.clickable(onClick = onBack).padding(Spacing.xs),
                )
            }
            Spacer(Modifier.height(Spacing.sm))
        }

        // Sort control (filter mode only — the rail endpoint has no sort).
        if (query.section == null) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = Spacing.lg),
                horizontalArrangement = Arrangement.spacedBy(Spacing.sm),
            ) {
                Text(
                    text = "Sort:",
                    color = TextMuted,
                    style = MaterialTheme.typography.labelMedium,
                    modifier = Modifier.align(Alignment.CenterVertically),
                )
                listOf(
                    DiscoverGridQuery.SORT_POPULARITY to "Popularity",
                    DiscoverGridQuery.SORT_RATING to "Rating",
                    DiscoverGridQuery.SORT_NEWEST to "Newest",
                ).forEach { (value, label) ->
                    Text(
                        text = label,
                        color = if (query.sort == value) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurface,
                        style = MaterialTheme.typography.labelMedium,
                        modifier = Modifier
                            .clip(RoundedCornerShape(8.dp))
                            .background(
                                if (query.sort == value) {
                                    MaterialTheme.colorScheme.primary
                                } else {
                                    MaterialTheme.colorScheme.surfaceContainer
                                }
                            )
                            .border(
                                1.dp,
                                if (query.sort == value) MaterialTheme.colorScheme.primary else com.mavero.app.ui.theme.Outline,
                                RoundedCornerShape(8.dp),
                            )
                            .clickable { viewModel.setSort(value) }
                            .padding(horizontal = 10.dp, vertical = 6.dp),
                    )
                }
            }
            Spacer(Modifier.height(Spacing.sm))
        }

        when (val grid = state) {
            is DiscoverFilterGridViewModel.GridState.Loading -> SkeletonGrid()
            is DiscoverFilterGridViewModel.GridState.Error -> ErrorState(
                "Could not load these titles.",
                onRetry = viewModel::load,
            )
            is DiscoverFilterGridViewModel.GridState.Loaded -> {
                if (grid.items.isEmpty()) {
                    EmptyState("Nothing matched these filters.")
                } else {
                    LazyVerticalGrid(
                        columns = GridCells.Fixed(3),
                        contentPadding = PaddingValues(horizontal = Spacing.lg, vertical = Spacing.sm),
                        horizontalArrangement = Arrangement.spacedBy(Spacing.md),
                        verticalArrangement = Arrangement.spacedBy(Spacing.md),
                        modifier = Modifier.fillMaxSize(),
                    ) {
                        items(grid.items, key = { it.id }) { card ->
                            CollectionCard(
                                item = card,
                                onClick = { onTitleClick(card.type, card.tmdbId) },
                                onPlay = {
                                    if (card.type == "movie") {
                                        onPlayMovie(card.type, card.tmdbId)
                                    } else {
                                        onPlayEpisode(card.type, card.tmdbId, 1, 1)
                                    }
                                },
                            )
                        }
                        // "Load more" (paging) + bottom spacing.
                        if (grid.hasNextPage) {
                            item(span = { androidx.compose.foundation.lazy.grid.GridItemSpan(3) }) {
                                Box(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .padding(vertical = Spacing.md),
                                    contentAlignment = Alignment.Center,
                                ) {
                                    Text(
                                        text = if (grid.loadingMore) "Loading…" else "Load more",
                                        color = MaterialTheme.colorScheme.onSurface,
                                        style = MaterialTheme.typography.labelLarge,
                                        fontWeight = FontWeight.SemiBold,
                                        modifier = Modifier
                                            .clip(RoundedCornerShape(12.dp))
                                            .border(1.dp, com.mavero.app.ui.theme.Outline, RoundedCornerShape(12.dp))
                                            .clickable(enabled = !grid.loadingMore, onClick = viewModel::loadMore)
                                            .padding(horizontal = 24.dp, vertical = 12.dp),
                                    )
                                }
                            }
                        }
                        item(span = { androidx.compose.foundation.lazy.grid.GridItemSpan(3) }) {
                            Spacer(Modifier.height(Spacing.xl))
                        }
                    }
                }
            }
        }
        }

        // The filter sheet (item 9) — the SAME full sheet the Discover page
        // hosts, pre-filled from the active query; Apply changes the filter
        // in place.
        if (sheetOpen) {
            DiscoverFilterSheet(
                sheet = sheet,
                providers = providers,
                onUpdate = viewModel::updateSheet,
                onApply = {
                    sheetOpen = false
                    viewModel.applySheet()
                },
                onDismiss = { sheetOpen = false },
            )
        }
    }
}

/** The grid skeleton — 3 columns × 3 rows of shimmering poster cards. */
@Composable
private fun SkeletonGrid() {
    SkeletonPosterGrid(columns = 3, rows = 3)
}
