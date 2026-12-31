package com.mavero.app.feature.upcoming

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import coil3.compose.AsyncImage
import com.mavero.app.ui.components.ErrorState
import com.mavero.app.ui.components.LoadingState
import com.mavero.app.ui.components.MaveroChip
import com.mavero.app.ui.components.ScreenScaffold

/**
 * ANDROID PHASE 2 (C4) — the REAL Upcoming screen.
 *
 * One list row per upcoming release event: poster, title, release date and
 * type; series/anime rows also show S/E. "Load more" pulls the next cursor
 * page from GET /api/upcoming. Tap → detail/{type}/{id}.
 */
@Composable
fun UpcomingScreen(
    onTitleClick: (type: String, tmdbId: String) -> Unit,
    modifier: Modifier = Modifier,
    viewModel: UpcomingViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()

    ScreenScaffold(title = "Upcoming", modifier = modifier) {
        when (val current = state) {
            is UpcomingViewModel.UpcomingState.Loading -> LoadingState("Loading upcoming releases…")
            is UpcomingViewModel.UpcomingState.Error -> ErrorState("Upcoming releases are unavailable right now.", onRetry = viewModel::load)
            is UpcomingViewModel.UpcomingState.Loaded -> LazyColumn(Modifier.fillMaxSize()) {
                items(current.items, key = { it.data.id }) { item ->
                    UpcomingRow(item = item, onClick = { onTitleClick(item.data.type, item.data.tmdbId) })
                }
                if (current.hasNextPage) {
                    item(key = "load-more") {
                        Box(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp), contentAlignment = Alignment.Center) {
                            MaveroChip(
                                label = if (current.loadingMore) "Loading…" else "Load more",
                                selected = false,
                                enabled = !current.loadingMore,
                                onClick = viewModel::loadMore,
                            )
                        }
                    }
                }
                item(key = "bottom-space") { Spacer(Modifier.height(24.dp)) }
            }
        }
    }
}

@Composable
private fun UpcomingRow(item: UpcomingViewModel.UpcomingCard, onClick: () -> Unit) {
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
            if (item.data.posterUrl.isNotBlank()) {
                AsyncImage(
                    model = item.data.posterUrl,
                    contentDescription = item.data.title,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize(),
                )
            }
        }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(
                text = item.data.title,
                color = Color.White,
                style = MaterialTheme.typography.bodyMedium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Spacer(Modifier.height(2.dp))
            val meta = buildList {
                add(item.date)
                item.episodeInfo?.let { add(it) }
            }.joinToString("  ·  ")
            if (meta.isNotBlank()) {
                Text(meta, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelSmall)
            }
            Spacer(Modifier.height(4.dp))
            Text(
                text = item.type.replaceFirstChar { it.uppercase() },
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                style = MaterialTheme.typography.labelSmall,
            )
        }
        Text("›", color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.titleMedium, modifier = Modifier.size(24.dp))
    }
}
