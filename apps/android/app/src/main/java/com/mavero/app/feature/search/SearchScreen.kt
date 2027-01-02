package com.mavero.app.feature.search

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
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.History
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.mavero.app.feature.discover.CollectionCard
import com.mavero.app.ui.components.EmptyState
import com.mavero.app.ui.components.ErrorState
import com.mavero.app.ui.components.MaveroChip
import com.mavero.app.ui.components.ScreenScaffold
import com.mavero.app.ui.components.ShimmerBox
import com.mavero.app.ui.components.SkeletonPosterGrid
import com.mavero.app.ui.theme.Spacing
import com.mavero.app.ui.theme.TextMuted

/**
 * R3.3 (POLISH) — the Search screen.
 *
 * ROUND 5 (owner audit) —
 *  B2  one compact bar (~56 dp): ONE-line ellipsised placeholder, leading
 *      search icon, trailing clear ✕; the AI-ask row's visual language
 *      (rounded corners, dark fill, white focus border);
 *  B3  "Series" label (value stays "series") and the three type chips fill
 *      the full row as EQUAL segments;
 *  B4  results are the Discover cards (CollectionCard: ★ badge + play
 *      circle + the "2021 · Movie/Series/Anime …" line — no rating in the
 *      text); tapping the card still opens the detail, the play circle plays;
 *  B5  scroll-to-end pagination appends the next page (deduped) behind a
 *      small loading row;
 *  B6  the field auto-focuses + opens the keyboard ONCE per tab open;
 *  B7  a results header with the count + a "Clear" action;
 *  B8  the error message is honest (offline vs service down) + Retry;
 *  B9  a grid scroll hides the keyboard and clears the focus;
 *  B10 the no-results state offers "Clear search" (type chips stay visible);
 *  B11 tapping a recent fills the field, runs the search and resets the
 *      focus state (✕ per row + "Clear all" unchanged, History icon kept).
 */
@Composable
fun SearchScreen(
    onTitleClick: (type: String, tmdbId: String) -> Unit,
    onPlayMovie: (type: String, tmdbId: String) -> Unit,
    onPlayEpisode: (type: String, tmdbId: String, season: Int, episode: Int) -> Unit,
    modifier: Modifier = Modifier,
    viewModel: SearchViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val query by viewModel.query.collectAsStateWithLifecycle()
    val type by viewModel.type.collectAsStateWithLifecycle()
    val recents by viewModel.recents.collectAsStateWithLifecycle()
    val focusManager = LocalFocusManager.current
    val keyboard = LocalSoftwareKeyboardController.current

    // B6 — auto-focus ONCE per tab open (the flag lives in the ViewModel,
    // which survives a detail round-trip but not a fresh tab open).
    val focusRequester = remember { FocusRequester() }
    LaunchedEffect(Unit) {
        if (!viewModel.hasAutoFocused) {
            viewModel.hasAutoFocused = true
            focusRequester.requestFocus()
            keyboard?.show()
        }
    }

    // B9 — the grid started scrolling: keyboard down + focus clear (the
    // SAME behaviour the Discover AI-ask row has).
    val gridState = rememberLazyGridState()
    LaunchedEffect(gridState.isScrollInProgress) {
        if (gridState.isScrollInProgress) {
            keyboard?.hide()
            focusManager.clearFocus()
        }
    }

    ScreenScaffold(title = "Search", modifier = modifier) {
        Column(Modifier.fillMaxSize()) {
            // B2 — one compact search bar, the AI-ask row's language.
            OutlinedTextField(
                value = query,
                onValueChange = viewModel::onQueryChanged,
                placeholder = {
                    Text(
                        "Search movies, series, anime…",
                        color = TextMuted,
                        style = MaterialTheme.typography.bodySmall,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                },
                leadingIcon = {
                    Icon(Icons.Filled.Search, contentDescription = null, tint = TextMuted)
                },
                trailingIcon = {
                    if (query.isNotEmpty()) {
                        Box(
                            modifier = Modifier
                                .size(32.dp)
                                .clickable { viewModel.onQueryChanged("") },
                            contentAlignment = Alignment.Center,
                        ) {
                            Icon(
                                Icons.Filled.Close,
                                contentDescription = "Clear search",
                                tint = TextMuted,
                                modifier = Modifier.size(18.dp),
                            )
                        }
                    }
                },
                singleLine = true,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                keyboardActions = KeyboardActions(onSearch = {
                    focusManager.clearFocus()
                    viewModel.onImeSearch()
                }),
                shape = RoundedCornerShape(14.dp),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = Color.White,
                    unfocusedBorderColor = com.mavero.app.ui.theme.Outline,
                    focusedTextColor = MaterialTheme.colorScheme.onSurface,
                    unfocusedTextColor = MaterialTheme.colorScheme.onSurface,
                    cursorColor = Color.White,
                ),
                textStyle = MaterialTheme.typography.bodySmall,
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = Spacing.lg)
                    .focusRequester(focusRequester),
            )
            Spacer(Modifier.height(Spacing.md))

            // B3 — All · Movie · Series: three EQUAL full-row segments.
            Row(
                horizontalArrangement = Arrangement.spacedBy(Spacing.sm),
                modifier = Modifier
                    .padding(horizontal = Spacing.lg)
                    .fillMaxWidth(),
            ) {
                MaveroChip(
                    label = "All",
                    selected = type == null,
                    onClick = { viewModel.selectType(null) },
                    modifier = Modifier.weight(1f),
                    // R6 — equal-width segments centre their labels.
                    centerLabel = true,
                )
                MaveroChip(
                    label = "Movie",
                    selected = type == "movie",
                    onClick = { viewModel.selectType("movie") },
                    modifier = Modifier.weight(1f),
                    centerLabel = true,
                )
                MaveroChip(
                    label = "Series",
                    selected = type == "series",
                    onClick = { viewModel.selectType("series") },
                    modifier = Modifier.weight(1f),
                    centerLabel = true,
                )
            }
            Spacer(Modifier.height(Spacing.sm))

            when (val current = state) {
                is SearchViewModel.SearchState.Idle -> Column {
                    // Recent searches while idle.
                    if (recents.isNotEmpty()) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier.padding(horizontal = Spacing.lg),
                        ) {
                            Text(
                                "Recent searches",
                                color = MaterialTheme.colorScheme.onSurface,
                                style = MaterialTheme.typography.titleMedium,
                                modifier = Modifier.weight(1f),
                            )
                            Text(
                                "Clear all",
                                color = TextMuted,
                                style = MaterialTheme.typography.labelMedium,
                                modifier = Modifier.clickable(onClick = viewModel::clearRecents).padding(Spacing.xs),
                            )
                        }
                        Spacer(Modifier.height(Spacing.xs))
                        recents.forEach { recent ->
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clickable {
                                        // B11 — fill + run, focus state resets.
                                        keyboard?.hide()
                                        focusManager.clearFocus()
                                        viewModel.runRecent(recent)
                                    }
                                    .padding(horizontal = Spacing.lg, vertical = Spacing.sm),
                            ) {
                                Icon(
                                    Icons.Filled.History,
                                    contentDescription = null,
                                    tint = TextMuted,
                                    modifier = Modifier.size(18.dp),
                                )
                                Spacer(Modifier.size(Spacing.sm))
                                Text(
                                    recent,
                                    color = MaterialTheme.colorScheme.onSurface,
                                    style = MaterialTheme.typography.bodyMedium,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.weight(1f),
                                )
                                Icon(
                                    Icons.Filled.Close,
                                    contentDescription = "Remove \"$recent\"",
                                    tint = TextMuted,
                                    modifier = Modifier
                                        .size(16.dp)
                                        .clickable { viewModel.removeRecent(recent) },
                                )
                            }
                        }
                    } else {
                        EmptyState("Search the Mavero catalog to find titles.")
                    }
                }
                is SearchViewModel.SearchState.Loading -> SkeletonPosterGrid()
                is SearchViewModel.SearchState.Error -> ErrorState(
                    // B8 — the honest message.
                    message = if (current.offline) {
                        "You're offline."
                    } else {
                        "Search is unavailable right now."
                    },
                    onRetry = viewModel::retry,
                )
                is SearchViewModel.SearchState.NoResults -> Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    modifier = Modifier.fillMaxSize(),
                ) {
                    // B10 — the typed query stays visible; the chips above
                    // remain for switching the type without retyping. The
                    // message box is WEIGHTED so the "Clear search" button
                    // below keeps its place on screen.
                    Box(Modifier.weight(1f), contentAlignment = Alignment.Center) {
                        EmptyState("No results for \"$query\".")
                    }
                    Text(
                        text = "Clear search",
                        color = MaterialTheme.colorScheme.onPrimary,
                        style = MaterialTheme.typography.labelLarge,
                        modifier = Modifier
                            .clip(RoundedCornerShape(12.dp))
                            .background(MaterialTheme.colorScheme.primary)
                            .border(1.dp, MaterialTheme.colorScheme.primary, RoundedCornerShape(12.dp))
                            .clickable(onClick = viewModel::clearSearch)
                            .padding(horizontal = 24.dp, vertical = 12.dp),
                    )
                    Spacer(Modifier.height(Spacing.lg))
                }
                is SearchViewModel.SearchState.Results -> {
                    // B7 — the results header: count + Clear.
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = Spacing.lg),
                    ) {
                        Text(
                            text = "${current.totalResults ?: current.items.size} results",
                            color = TextMuted,
                            style = MaterialTheme.typography.labelMedium,
                            modifier = Modifier.weight(1f),
                        )
                        Text(
                            text = "Clear",
                            color = TextMuted,
                            style = MaterialTheme.typography.labelMedium,
                            modifier = Modifier.clickable(onClick = viewModel::clearSearch).padding(Spacing.xs),
                        )
                    }
                    Spacer(Modifier.height(Spacing.xs))
                    LazyVerticalGrid(
                        columns = GridCells.Fixed(3),
                        state = gridState,
                        contentPadding = PaddingValues(horizontal = Spacing.lg, vertical = Spacing.sm),
                        horizontalArrangement = Arrangement.spacedBy(Spacing.md),
                        verticalArrangement = Arrangement.spacedBy(Spacing.md),
                        modifier = Modifier.fillMaxSize(),
                    ) {
                        items(current.items, key = { it.id }) { card ->
                            // B4 — the Discover card look (★ badge + play
                            // circle + the "year · type word" line).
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
                        // B5 — the scroll-to-end pagination row.
                        if (current.hasNextPage) {
                            item(key = "search-load-more", span = { GridItemSpan(3) }) {
                                LoadMoreRow(page = current.page, loading = current.loadingMore, onLoadMore = viewModel::loadMore)
                            }
                        }
                        item(span = { GridItemSpan(3) }) {
                            Spacer(Modifier.height(Spacing.lg))
                        }
                    }
                }
            }
        }
    }
}

/** B5 — the trailing row: fires the next-page fetch ONCE per page change
 *  when it scrolls into composition; a small shimmer bar marks the loading. */
@Composable
private fun LoadMoreRow(page: Int, loading: Boolean, onLoadMore: () -> Unit) {
    LaunchedEffect(page) { onLoadMore() }
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .height(28.dp)
            .padding(vertical = Spacing.xs),
        contentAlignment = Alignment.Center,
    ) {
        if (loading) {
            ShimmerBox(
                modifier = Modifier.size(width = 48.dp, height = 6.dp),
                cornerRadius = 3.dp,
            )
        }
    }
}
