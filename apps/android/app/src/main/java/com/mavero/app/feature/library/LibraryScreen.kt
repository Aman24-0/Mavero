package com.mavero.app.feature.library

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import coil3.compose.AsyncImage
import com.mavero.app.data.network.dto.FavoriteRecordDto
import com.mavero.app.ui.components.LoadingState
import com.mavero.app.ui.components.MaveroChip
import com.mavero.app.ui.components.ScreenScaffold
import com.mavero.app.ui.theme.Outline

/**
 * ANDROID PHASE 2 (C5) — the REAL Library screen.
 *
 * Signed in: the user's favourites from GET /api/account/sync with status
 * chips (All · Watching · Planned · Completed) and pull-to-refresh.
 * Guest: a friendly "Sign in to sync your library" card → the sign-in route.
 */
@Composable
fun LibraryScreen(
    onTitleClick: (type: String, tmdbId: String) -> Unit,
    onSignInClick: () -> Unit,
    modifier: Modifier = Modifier,
    viewModel: LibraryViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()

    ScreenScaffold(title = "Library", modifier = modifier) {
        when (val current = state) {
            is LibraryViewModel.LibraryState.Loading -> LoadingState("Loading your library…")
            is LibraryViewModel.LibraryState.Guest -> GuestCard(onSignInClick)
            is LibraryViewModel.LibraryState.Loaded -> PullToRefreshBox(
                isRefreshing = current.refreshing,
                onRefresh = viewModel::refresh,
                modifier = Modifier.fillMaxSize(),
            ) {
                LibraryBody(
                    favorites = current.favorites,
                    filter = current.filter,
                    onSelectFilter = viewModel::selectFilter,
                    onTitleClick = onTitleClick,
                )
            }
        }
    }
}

@Composable
private fun GuestCard(onSignInClick: () -> Unit) {
    Column(
        modifier = Modifier.fillMaxSize().padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(16.dp))
                .background(MaterialTheme.colorScheme.surface)
                .border(1.dp, MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(16.dp))
                .padding(20.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Text("Your library lives in the cloud", color = MaterialTheme.colorScheme.onSurface, style = MaterialTheme.typography.titleMedium)
            Spacer(Modifier.height(8.dp))
            Text(
                "Sign in to sync your library and watch progress across devices. Browsing and playback also work as a guest.",
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                style = MaterialTheme.typography.bodySmall,
            )
            Spacer(Modifier.height(16.dp))
            Text(
                text = "Sign in",
                color = MaterialTheme.colorScheme.onPrimary,
                style = MaterialTheme.typography.labelLarge,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier
                    .clip(RoundedCornerShape(12.dp))
                    .background(MaterialTheme.colorScheme.primary)
                    .clickable(onClick = onSignInClick)
                    .padding(horizontal = 28.dp, vertical = 12.dp),
            )
        }
    }
}

@Composable
private fun LibraryBody(
    favorites: List<FavoriteRecordDto>,
    filter: String?,
    onSelectFilter: (String?) -> Unit,
    onTitleClick: (type: String, tmdbId: String) -> Unit,
) {
    LazyColumn(Modifier.fillMaxSize()) {
        item {
            // Status chips — the payload carries status (watching/planned/completed).
            Row(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier.padding(horizontal = 16.dp),
            ) {
                MaveroChip(label = "All", selected = filter == null, onClick = { onSelectFilter(null) })
                MaveroChip(label = "Watching", selected = filter == "watching", onClick = { onSelectFilter("watching") })
                MaveroChip(label = "Planned", selected = filter == "planned", onClick = { onSelectFilter("planned") })
                MaveroChip(label = "Completed", selected = filter == "completed", onClick = { onSelectFilter("completed") })
            }
            Spacer(Modifier.height(6.dp))
        }

        val shown = favorites.filter { filter == null || it.normalizedStatus == filter }
        if (shown.isEmpty()) {
            item {
                Column(
                    modifier = Modifier.fillMaxSize().padding(24.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.Center,
                ) {
                    Text("Nothing here yet.", color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
                    Spacer(Modifier.height(6.dp))
                    Text(
                        "Titles you add from the web app appear here.",
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        style = MaterialTheme.typography.labelSmall,
                    )
                }
            }
        } else {
            items(shown, key = { it.key }) { favorite ->
                FavoriteRow(favorite = favorite, onClick = { onTitleClick(favorite.contentType, favorite.contentId) })
            }
        }
        item { Spacer(Modifier.height(24.dp)) }
    }
}

@Composable
private fun FavoriteRow(favorite: FavoriteRecordDto, onClick: () -> Unit) {
    val snapshot = favorite.snapshot
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .padding(horizontal = 16.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            Modifier
                .width(64.dp)
                .aspectRatio(2f / 3f)
                .clip(RoundedCornerShape(8.dp))
                .background(MaterialTheme.colorScheme.surfaceContainer),
        ) {
            if (snapshot.poster.isNotBlank()) {
                AsyncImage(
                    model = snapshot.poster,
                    contentDescription = snapshot.title,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize(),
                )
            }
        }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(
                text = snapshot.title,
                color = MaterialTheme.colorScheme.onSurface,
                style = MaterialTheme.typography.bodyMedium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Spacer(Modifier.height(2.dp))
            val meta = listOfNotNull(
                snapshot.year?.takeIf { it > 0 }?.toString(),
                favorite.contentType.replaceFirstChar { it.uppercase() },
                favorite.normalizedStatus.replaceFirstChar { it.uppercase() },
            ).joinToString("  ·  ")
            if (meta.isNotBlank()) {
                Text(meta, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelSmall)
            }
        }
        Text("›", color = Outline, style = MaterialTheme.typography.titleMedium)
    }
}
