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
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.mavero.app.data.network.dto.FavoriteRecordDto
import com.mavero.app.ui.components.MaveroChip
import com.mavero.app.ui.components.MaveroImage
import com.mavero.app.ui.components.ScreenScaffold
import com.mavero.app.ui.components.SkeletonUpcomingRows
import com.mavero.app.ui.theme.Spacing
import com.mavero.app.ui.theme.TextMuted

/**
 * R4.2 (POLISH) — the REAL Library screen, rebuilt around the DEVICE-LOCAL
 * library:
 *
 *  - works signed OUT: the local saved titles render normally, with a small
 *    NON-BLOCKING "Sign in to sync across devices" card at the top (no
 *    sign-in wall);
 *  - status chips: All · Watching · Planned · Completed (the sync contract's
 *    statuses); progress-derived "watching" rows appear here too (R4.1.3);
 *  - each row: poster, title, year · type, status chip, remove action;
 *  - pull-to-refresh: signed in re-pulls /api/account/sync; a guest just
 *    re-reads the local store;
 *  - empty: "Nothing saved yet — add titles from any Detail page."
 */
@Composable
fun LibraryScreen(
    onTitleClick: (type: String, tmdbId: String) -> Unit,
    onSignInClick: () -> Unit,
    modifier: Modifier = Modifier,
    viewModel: LibraryViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val signedIn by viewModel.signedIn.collectAsStateWithLifecycle()

    ScreenScaffold(title = "Library", modifier = modifier) {
        when (val current = state) {
            is LibraryViewModel.LibraryState.Loading -> SkeletonUpcomingRows()
            is LibraryViewModel.LibraryState.Loaded -> PullToRefreshBox(
                isRefreshing = current.refreshing,
                onRefresh = viewModel::refresh,
                modifier = Modifier.fillMaxSize(),
            ) {
                LibraryBody(
                    favorites = current.favorites,
                    filter = current.filter,
                    signedIn = signedIn == true,
                    onSelectFilter = viewModel::selectFilter,
                    onTitleClick = onTitleClick,
                    onRemove = viewModel::remove,
                    onSignInClick = onSignInClick,
                )
            }
        }
    }
}

@Composable
private fun LibraryBody(
    favorites: List<FavoriteRecordDto>,
    filter: String?,
    signedIn: Boolean,
    onSelectFilter: (String?) -> Unit,
    onTitleClick: (type: String, tmdbId: String) -> Unit,
    onRemove: (FavoriteRecordDto) -> Unit,
    onSignInClick: () -> Unit,
) {
    LazyColumn(Modifier.fillMaxSize()) {
        // R4.2 — the guest sync card: NON-blocking, sits ABOVE the list and
        // disappears entirely once a session exists.
        if (!signedIn) {
            item(key = "sync-card") {
                GuestSyncCard(onSignInClick)
            }
        }

        item(key = "chips") {
            // Status chips — the sync contract's watchlist statuses.
            Row(
                horizontalArrangement = Arrangement.spacedBy(Spacing.sm),
                modifier = Modifier.padding(horizontal = Spacing.lg, vertical = Spacing.xs),
            ) {
                MaveroChip(label = "All", selected = filter == null, onClick = { onSelectFilter(null) })
                MaveroChip(label = "Watching", selected = filter == "watching", onClick = { onSelectFilter("watching") })
                MaveroChip(label = "Planned", selected = filter == "planned", onClick = { onSelectFilter("planned") })
                MaveroChip(label = "Completed", selected = filter == "completed", onClick = { onSelectFilter("completed") })
            }
            Spacer(Modifier.height(Spacing.sm))
        }

        val shown = favorites.filter { filter == null || it.normalizedStatus == filter }
        if (shown.isEmpty()) {
            item(key = "empty") {
                Column(
                    modifier = Modifier.fillMaxSize().padding(Spacing.xl),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.Center,
                ) {
                    Text(
                        "Nothing saved yet — add titles from any Detail page.",
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        style = MaterialTheme.typography.bodyMedium,
                    )
                }
            }
        } else {
            items(shown, key = { it.key }) { favorite ->
                LibraryRow(
                    favorite = favorite,
                    onClick = { onTitleClick(favorite.contentType, LibraryViewModel.detailIdOf(favorite)) },
                    onRemove = { onRemove(favorite) },
                )
            }
        }
        item(key = "bottom-space") { Spacer(Modifier.height(Spacing.xl)) }
    }
}

/** The small, non-blocking guest card (R4.2) — never a sign-in wall. */
@Composable
private fun GuestSyncCard(onSignInClick: () -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = Spacing.lg, vertical = Spacing.sm)
            .clip(RoundedCornerShape(14.dp))
            .background(MaterialTheme.colorScheme.surface)
            .border(1.dp, MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(14.dp))
            .clickable(onClick = onSignInClick)
            .padding(horizontal = Spacing.lg, vertical = Spacing.md),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(
                "Sign in to sync across devices",
                color = MaterialTheme.colorScheme.onSurface,
                style = MaterialTheme.typography.titleSmall,
                fontWeight = FontWeight.SemiBold,
            )
            Spacer(Modifier.height(2.dp))
            Text(
                "Your saved titles stay on this device until then.",
                color = TextMuted,
                style = MaterialTheme.typography.bodySmall,
            )
        }
        Text(
            "Sign in",
            color = MaterialTheme.colorScheme.onPrimary,
            style = MaterialTheme.typography.labelLarge,
            modifier = Modifier
                .clip(RoundedCornerShape(10.dp))
                .background(MaterialTheme.colorScheme.primary)
                .padding(horizontal = Spacing.lg, vertical = Spacing.sm),
        )
    }
}

@Composable
private fun LibraryRow(
    favorite: FavoriteRecordDto,
    onClick: () -> Unit,
    onRemove: () -> Unit,
) {
    val snapshot = favorite.snapshot
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .padding(horizontal = Spacing.lg, vertical = Spacing.sm),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            Modifier
                .width(64.dp)
                .aspectRatio(2f / 3f)
                .clip(RoundedCornerShape(8.dp))
                .background(MaterialTheme.colorScheme.surfaceContainer),
        ) {
            // R6.3 — shimmer while the poster loads, neutral fallback on error.
            MaveroImage(
                url = snapshot.poster,
                contentDescription = snapshot.title,
                modifier = Modifier.fillMaxSize(),
            )
        }
        Spacer(Modifier.width(Spacing.md))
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
            ).joinToString("  ·  ")
            if (meta.isNotBlank()) {
                Text(meta, color = TextMuted, style = MaterialTheme.typography.labelSmall)
            }
        }
        // The row's status chip (watching/planned/completed).
        MaveroChip(
            label = favorite.normalizedStatus.replaceFirstChar { it.uppercase() },
            selected = false,
            enabled = false,
            onClick = onClick,
        )
        // The remove action (R4.2: ⋯/remove affordance).
        IconButton(onClick = onRemove) {
            Icon(
                Icons.Outlined.Delete,
                contentDescription = "Remove ${snapshot.title} from your library",
                tint = TextMuted,
            )
        }
    }
}
