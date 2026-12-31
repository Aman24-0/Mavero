package com.mavero.app.feature.search

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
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
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.mavero.app.ui.components.EmptyState
import com.mavero.app.ui.components.ErrorState
import com.mavero.app.ui.components.PosterCard
import com.mavero.app.ui.components.MaveroChip
import com.mavero.app.ui.components.ScreenScaffold
import com.mavero.app.ui.components.SkeletonPosterGrid
import com.mavero.app.ui.theme.Spacing
import com.mavero.app.ui.theme.TextMuted

/**
 * R3.3 (POLISH) — the Search screen.
 *
 *  - search field with a LEADING search icon + a trailing CLEAR button;
 *  - recent searches (local DataStore, max 8): History icon + query + a
 *    remove ✕ per row, "Clear all" trailing the header — tap to re-run;
 *  - type chips (All · Movie · TV Show), white selected state;
 *  - a 3-column poster grid (PosterCard); skeleton grid while loading;
 *  - empty state (no query), no-results state, error + retry.
 */
@Composable
fun SearchScreen(
    onTitleClick: (type: String, tmdbId: String) -> Unit,
    modifier: Modifier = Modifier,
    viewModel: SearchViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val query by viewModel.query.collectAsStateWithLifecycle()
    val type by viewModel.type.collectAsStateWithLifecycle()
    val recents by viewModel.recents.collectAsStateWithLifecycle()
    val focusManager = LocalFocusManager.current

    ScreenScaffold(title = "Search", modifier = modifier) {
        Column(Modifier.fillMaxSize()) {
            // Search field — leading icon + clear button, dark fill. R6.7:
            // the keyboard shows the "Search" IME action and submits.
            OutlinedTextField(
                value = query,
                onValueChange = viewModel::onQueryChanged,
                placeholder = { Text("Search movies, shows, anime…", color = MaterialTheme.colorScheme.onSurfaceVariant) },
                leadingIcon = {
                    Icon(Icons.Filled.Search, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
                },
                trailingIcon = {
                    if (query.isNotEmpty()) {
                        Icon(
                            Icons.Filled.Close,
                            contentDescription = "Clear search",
                            tint = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier
                                .size(22.dp)
                                .clickable { viewModel.onQueryChanged("") },
                        )
                    }
                },
                singleLine = true,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                keyboardActions = KeyboardActions(onSearch = {
                    focusManager.clearFocus()
                    viewModel.onImeSearch()
                }),
                shape = MaterialTheme.shapes.large,
                colors = OutlinedTextFieldDefaults.colors(
                    focusedContainerColor = MaterialTheme.colorScheme.surface,
                    unfocusedContainerColor = MaterialTheme.colorScheme.surface,
                    focusedBorderColor = MaterialTheme.colorScheme.primary,
                    unfocusedBorderColor = MaterialTheme.colorScheme.outline,
                    focusedTextColor = MaterialTheme.colorScheme.onSurface,
                    unfocusedTextColor = MaterialTheme.colorScheme.onSurface,
                    cursorColor = MaterialTheme.colorScheme.primary,
                ),
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = Spacing.lg),
            )
            Spacer(Modifier.height(Spacing.md))

            // Type filter chips — single line, white selected state.
            Row(
                horizontalArrangement = Arrangement.spacedBy(Spacing.sm),
                modifier = Modifier.padding(horizontal = Spacing.lg),
            ) {
                MaveroChip(label = "All", selected = type == null, onClick = { viewModel.selectType(null) })
                MaveroChip(label = "Movie", selected = type == "movie", onClick = { viewModel.selectType("movie") })
                MaveroChip(label = "TV Show", selected = type == "series", onClick = { viewModel.selectType("series") })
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
                                    .clickable { viewModel.runRecent(recent) }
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
                is SearchViewModel.SearchState.Error -> ErrorState("Search failed. Check your connection.", onRetry = viewModel::retry)
                is SearchViewModel.SearchState.NoResults -> EmptyState("No results for \"$query\".")
                is SearchViewModel.SearchState.Results -> LazyVerticalGrid(
                    columns = GridCells.Fixed(3),
                    contentPadding = PaddingValues(horizontal = Spacing.lg, vertical = Spacing.sm),
                    horizontalArrangement = Arrangement.spacedBy(Spacing.md),
                    verticalArrangement = Arrangement.spacedBy(Spacing.md),
                    modifier = Modifier.fillMaxSize(),
                ) {
                    items(current.items, key = { it.id }) { card ->
                        PosterCard(
                            title = card.title,
                            posterUrl = card.posterUrl,
                            meta = card.meta,
                            onClick = { onTitleClick(card.type, card.tmdbId) },
                        )
                    }
                }
            }
        }
    }
}
