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
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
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
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.mavero.app.data.content.DiscoverGridQuery
import com.mavero.app.ui.components.EmptyState
import com.mavero.app.ui.components.ErrorState
import com.mavero.app.ui.components.MaveroChip
import com.mavero.app.ui.components.SkeletonPosterGrid
import com.mavero.app.ui.theme.Spacing
import com.mavero.app.ui.theme.TextMuted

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
    // ROUND 4 (item 6) — the grid's own scroll state releases the Ask
    // field's focus when the grid starts scrolling.
    val gridState = rememberLazyGridState()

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
            isListScrolling = gridState.isScrollInProgress,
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
                        state = gridState,
                        contentPadding = PaddingValues(horizontal = Spacing.lg, vertical = Spacing.sm),
                        horizontalArrangement = Arrangement.spacedBy(Spacing.md),
                        verticalArrangement = Arrangement.spacedBy(Spacing.md),
                        modifier = Modifier
                            .fillMaxSize()
                            // ROUND 4 (item 6) — a tap on inert background
                            // releases the Ask field.
                            .clearFocusOnTapOutside(),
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
        // in place. ROUND 4 (item 4) — the sheet MERGES onto the active
        // query (section / collection / mood survive); an emptied sheet on
        // a bare grid pops back (the "no filter → rails" rule).
        if (sheetOpen) {
            DiscoverFilterSheet(
                sheet = sheet,
                providers = providers,
                onUpdate = viewModel::updateSheet,
                onApply = {
                    sheetOpen = false
                    if (viewModel.applySheet()) onBack()
                },
                onDismiss = { sheetOpen = false },
            )
        }
    }
}

/** The grid skeleton — 3 columns × 3 rows of shimmering poster cards. */
@Composable
internal fun SkeletonGrid() {
    SkeletonPosterGrid(columns = 3, rows = 3)
}
