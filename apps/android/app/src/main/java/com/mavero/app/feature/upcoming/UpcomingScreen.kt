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
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.mavero.app.ui.components.ErrorState
import com.mavero.app.ui.components.MaveroChip
import com.mavero.app.ui.components.MaveroImage
import com.mavero.app.ui.components.ScreenScaffold
import com.mavero.app.ui.components.SkeletonUpcomingRows
import com.mavero.app.ui.theme.Spacing
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * R3.3 (POLISH) — the Upcoming screen.
 *
 * One card row per release event: small 2:3 poster with a release-date
 * badge over it, title, S/E info and a type chip; MONTH SECTION HEADERS
 * between groups (only when the payload actually carries dates); "Load
 * more" pulls the next cursor page; skeleton rows while loading.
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
            is UpcomingViewModel.UpcomingState.Loading -> SkeletonUpcomingRows()
            is UpcomingViewModel.UpcomingState.Error -> ErrorState("Upcoming releases are unavailable right now.", onRetry = viewModel::load)
            is UpcomingViewModel.UpcomingState.Loaded -> PullToRefreshBox(
                // R6.2 — pull-to-refresh; R5.1 keeps the cached copy on screen
                // while the page-1 refresh runs (stale-while-revalidate).
                isRefreshing = current.refreshing,
                onRefresh = viewModel::refresh,
                modifier = Modifier.fillMaxSize(),
            ) {
                UpcomingLoadedBody(
                    current = current,
                    onTitleClick = onTitleClick,
                    onLoadMore = viewModel::loadMore,
                )
            }
        }
    }
}

@Composable
private fun UpcomingLoadedBody(
    current: UpcomingViewModel.UpcomingState.Loaded,
    onTitleClick: (type: String, tmdbId: String) -> Unit,
    onLoadMore: () -> Unit,
) {
    LazyColumn(Modifier.fillMaxSize()) {
        itemsIndexed(current.items, key = { _, item -> item.data.id }) { index, item ->
            // Month section header — only when the item's date parses
            // and the month differs from the previous row's month.
            val month = item.date.takeIf { it.isNotBlank() }?.let { monthLabel(it) }
            val previousMonth = current.items.getOrNull(index - 1)
                ?.date?.takeIf { it.isNotBlank() }?.let { monthLabel(it) }
            if (month != null && month != previousMonth) {
                Text(
                    text = month,
                    color = MaterialTheme.colorScheme.onSurface,
                    style = MaterialTheme.typography.titleMedium,
                    modifier = Modifier.padding(horizontal = Spacing.lg, vertical = Spacing.sm),
                )
            }
            UpcomingRow(item = item, onClick = { onTitleClick(item.data.type, item.data.tmdbId) })
        }
        if (current.hasNextPage) {
            item(key = "load-more") {
                Box(Modifier.fillMaxWidth().padding(horizontal = Spacing.lg, vertical = Spacing.md), contentAlignment = Alignment.Center) {
                    MaveroChip(
                        label = if (current.loadingMore) "Loading…" else "Load more",
                        selected = false,
                        enabled = !current.loadingMore,
                        onClick = onLoadMore,
                    )
                }
            }
        }
        item(key = "bottom-space") { Spacer(Modifier.height(Spacing.xl)) }
    }
}

/** "2026-12-18" → "December 2026" (null when the date is unparseable). */
private fun monthLabel(isoDate: String): String? = runCatching {
    val date = LocalDate.parse(isoDate)
    date.format(DateTimeFormatter.ofPattern("MMMM yyyy", Locale.ENGLISH))
}.getOrNull()

@Composable
private fun UpcomingRow(item: UpcomingViewModel.UpcomingCard, onClick: () -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .padding(horizontal = Spacing.lg, vertical = Spacing.sm),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        // Small 2:3 poster with the release-date badge over it — R6.3:
        // shimmer while loading, neutral fallback on error.
        Box(
            Modifier
                .width(64.dp)
                .aspectRatio(2f / 3f)
                .clip(RoundedCornerShape(8.dp))
                .background(MaterialTheme.colorScheme.surfaceContainer),
        ) {
            MaveroImage(
                url = item.data.posterUrl,
                contentDescription = item.data.title,
                modifier = Modifier.fillMaxSize(),
            )
            if (item.date.isNotBlank()) {
                Text(
                    text = item.date,
                    color = Color.White,
                    style = MaterialTheme.typography.labelSmall,
                    maxLines = 1,
                    modifier = Modifier
                        .align(Alignment.BottomStart)
                        .fillMaxWidth()
                        .background(Color.Black.copy(alpha = 0.65f))
                        .padding(horizontal = 5.dp, vertical = 3.dp),
                )
            }
        }
        Spacer(Modifier.width(Spacing.md))
        Column(Modifier.weight(1f)) {
            Text(
                text = item.data.title,
                color = MaterialTheme.colorScheme.onSurface,
                style = MaterialTheme.typography.bodyMedium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            item.episodeInfo?.let {
                Spacer(Modifier.height(2.dp))
                Text(
                    it,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    style = MaterialTheme.typography.bodySmall,
                )
            }
            Spacer(Modifier.height(4.dp))
            // The type chip (Movie / Series / Anime).
            Box(
                modifier = Modifier
                    .clip(RoundedCornerShape(6.dp))
                    .background(MaterialTheme.colorScheme.surfaceContainerHigh)
                    .padding(horizontal = 8.dp, vertical = 3.dp),
            ) {
                Text(
                    text = item.type.replaceFirstChar { it.uppercase() },
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    style = MaterialTheme.typography.labelSmall,
                )
            }
        }
        Text("›", color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.titleMedium, modifier = Modifier.size(24.dp))
    }
}
