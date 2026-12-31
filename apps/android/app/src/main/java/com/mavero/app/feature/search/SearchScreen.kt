package com.mavero.app.feature.search

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.mavero.app.ui.components.EmptyState
import com.mavero.app.ui.components.ErrorState
import com.mavero.app.ui.components.LoadingState
import com.mavero.app.ui.components.MediaCard
import com.mavero.app.ui.components.MaveroChip
import com.mavero.app.ui.components.ScreenScaffold

/**
 * ANDROID PHASE 2 (C3) — the REAL Search screen.
 *
 * Debounced query field (~400 ms in the ViewModel) + type filter chips
 * (All · Movie · TV Show) + a 3-column results grid of MediaCards → detail.
 * Empty state when no query / no results; error + retry.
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

    ScreenScaffold(title = "Search", modifier = modifier) {
        Column(Modifier.fillMaxSize()) {
            // Search field — dark fill, #2A2F33 border, white focus border.
            OutlinedTextField(
                value = query,
                onValueChange = viewModel::onQueryChanged,
                placeholder = { Text("Search movies, shows, anime…", color = MaterialTheme.colorScheme.onSurfaceVariant) },
                singleLine = true,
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
                    .padding(horizontal = 16.dp),
            )
            Spacer(Modifier.height(10.dp))

            // Type filter chips — single line, white selected state.
            Row(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier.padding(horizontal = 16.dp),
            ) {
                MaveroChip(label = "All", selected = type == null, onClick = { viewModel.selectType(null) })
                MaveroChip(label = "Movie", selected = type == "movie", onClick = { viewModel.selectType("movie") })
                MaveroChip(label = "TV Show", selected = type == "series", onClick = { viewModel.selectType("series") })
            }
            Spacer(Modifier.height(6.dp))

            when (val current = state) {
                is SearchViewModel.SearchState.Idle -> EmptyState("Search the Mavero catalog to find titles.")
                is SearchViewModel.SearchState.Loading -> LoadingState("Searching…")
                is SearchViewModel.SearchState.Error -> ErrorState("Search failed. Check your connection.", onRetry = viewModel::retry)
                is SearchViewModel.SearchState.NoResults -> EmptyState("No results for \"$query\".")
                is SearchViewModel.SearchState.Results -> LazyVerticalGrid(
                    columns = GridCells.Fixed(3),
                    contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                    modifier = Modifier.fillMaxSize(),
                ) {
                    items(current.items, key = { it.id }) { card ->
                        MediaCard(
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
