package com.mavero.app.feature.discover

import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.mavero.app.data.network.dto.DiscoverProviderDto
import com.mavero.app.ui.components.MaveroImage
import com.mavero.app.ui.components.MediaCardData
import com.mavero.app.ui.components.SkeletonRail
import com.mavero.app.ui.theme.Spacing
import com.mavero.app.ui.theme.TextMuted

// ----------------------------------------------------------------------
// Continue Watching rail (spec §3) — unchanged in round 2.
// ----------------------------------------------------------------------

@Composable
fun ContinueWatchingRail(
    cards: List<ContinueCard>,
    onResume: (ContinueCard) -> Unit,
    modifier: Modifier = Modifier,
) {
    if (cards.isEmpty()) return
    Column(modifier = modifier.fillMaxWidth()) {
        DiscoverRailHeader(title = "Continue watching", eyebrow = "PICK UP WHERE YOU LEFT OFF")
        LazyRow(
            contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = Spacing.lg),
            horizontalArrangement = Arrangement.spacedBy(Spacing.md),
        ) {
            items(cards, key = { it.id }) { card ->
                ContinueWatchingCard(card = card, onClick = { onResume(card) })
            }
        }
        Spacer(Modifier.height(Spacing.xl))
    }
}

@Composable
internal fun ContinueWatchingCard(card: ContinueCard, onClick: () -> Unit) {
    var focused by remember { mutableStateOf(false) }
    Column(modifier = Modifier.width(232.dp)) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .aspectRatio(16f / 9f)
                .clip(RoundedCornerShape(14.dp))
                .background(MaterialTheme.colorScheme.surfaceContainer)
                .then(
                    if (focused) {
                        Modifier.border(2.dp, Color.White, RoundedCornerShape(14.dp))
                    } else {
                        Modifier
                    }
                )
                .clickable(onClick = onClick)
                .onFocusChanged { focused = it.isFocused },
        ) {
            MaveroImage(
                url = card.backdropUrl.ifBlank { card.posterUrl },
                contentDescription = card.title,
                modifier = Modifier.fillMaxSize(),
            )
            // Time-left badge (top-right).
            Text(
                text = card.badge,
                color = Color.White,
                style = MaterialTheme.typography.labelSmall,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .padding(6.dp)
                    .clip(RoundedCornerShape(6.dp))
                    .background(Color.Black.copy(alpha = 0.72f))
                    .padding(horizontal = 6.dp, vertical = 3.dp),
            )
            // Thin progress bar (bottom, inside the card) — white fill = % watched.
            Box(
                modifier = Modifier
                    .align(Alignment.BottomStart)
                    .fillMaxWidth()
                    .height(3.dp)
                    .background(Color.White.copy(alpha = 0.22f)),
            ) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth(card.progressFraction)
                        .height(3.dp)
                        .background(Color.White),
                )
            }
        }
        Text(
            text = card.title,
            color = MaterialTheme.colorScheme.onSurface,
            style = MaterialTheme.typography.titleSmall,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.padding(top = Spacing.sm),
        )
    }
}

/** One titled rail of collection cards (the §5 pattern — every rail identical). */
@Composable
fun DiscoverCollectionRail(
    rail: DiscoverRail,
    onTitleClick: (MediaCardData) -> Unit,
    onPlayClick: (MediaCardData) -> Unit,
    onViewAll: (() -> Unit)?,
    modifier: Modifier = Modifier,
) {
    // ROUND 3 (item 14) — a subtle one-shot fade/slide-in on the rail's
    // first composition (≤240 ms, no jank — pure graphicsLayer, no layout
    // animation).
    var appeared by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { appeared = true }
    val enterAlpha by animateFloatAsState(
        targetValue = if (appeared) 1f else 0f,
        animationSpec = tween(240, easing = FastOutSlowInEasing),
        label = "rail-enter-alpha",
    )
    val enterOffset by animateFloatAsState(
        targetValue = if (appeared) 0f else 22f,
        animationSpec = tween(240, easing = FastOutSlowInEasing),
        label = "rail-enter-offset",
    )
    Column(
        modifier = modifier
            .fillMaxWidth()
            .graphicsLayer {
                alpha = enterAlpha
                translationY = enterOffset
            },
    ) {
        DiscoverRailHeader(title = rail.title, eyebrow = rail.eyebrow, onViewAll = onViewAll)
        LazyRow(
            contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = Spacing.lg),
            horizontalArrangement = Arrangement.spacedBy(Spacing.md),
        ) {
            items(rail.items, key = { it.id }) { item ->
                CollectionCard(
                    item = item,
                    onClick = { onTitleClick(item) },
                    onPlay = { onPlayClick(item) },
                )
            }
        }
        Spacer(Modifier.height(Spacing.xl))
    }
}

// ----------------------------------------------------------------------
// ROUND 2 (item 17) — the Running-in-Theatre rail with automatic paging:
// a trailing trigger composes as the row scrolls to its end and asks the
// ViewModel for the next rail page (deduped against the hero + on-screen
// items in the VM).
// ----------------------------------------------------------------------

@Composable
fun DiscoverTheatreRail(
    theatre: TheatreState,
    onTitleClick: (MediaCardData) -> Unit,
    onPlayClick: (MediaCardData) -> Unit,
    onViewAll: () -> Unit,
    onLoadMore: () -> Unit,
    modifier: Modifier = Modifier,
) {
    if (theatre.items.isEmpty()) return
    Column(modifier = modifier.fillMaxWidth()) {
        DiscoverRailHeader(
            title = "Running in Theatre",
            eyebrow = "NOW IN CINEMAS",
            onViewAll = onViewAll,
        )
        LazyRow(
            contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = Spacing.lg),
            horizontalArrangement = Arrangement.spacedBy(Spacing.md),
        ) {
            items(theatre.items, key = { it.id }) { item ->
                CollectionCard(
                    item = item,
                    onClick = { onTitleClick(item) },
                    onPlay = { onPlayClick(item) },
                )
            }
            if (theatre.hasNextPage) {
                // The pager trigger — composes as the end of the row comes
                // into view, firing the next-page fetch automatically.
                item(key = "theatre-load-more") {
                    LaunchedEffect(theatre.page) { onLoadMore() }
                    Box(
                        modifier = Modifier
                            .size(width = 64.dp, height = DiscoverCardWidth * 3f / 2f),
                        contentAlignment = Alignment.Center,
                    ) {
                        if (theatre.loadingMore) {
                            com.mavero.app.ui.components.ShimmerBox(
                                modifier = Modifier.fillMaxSize(),
                                cornerRadius = 14.dp,
                            )
                        } else {
                            LoadMoreTrigger(onLoadMore = onLoadMore)
                        }
                    }
                }
            }
        }
        Spacer(Modifier.height(Spacing.xl))
    }
}

// ----------------------------------------------------------------------
// ROUND 2 (item 15) — the New-on-OTT rail: header + OTT app tabs row +
// cards. A selected provider re-queries the rail (the rail endpoint's
// provider dimension); tapping the selected tab again deselects it. With a
// provider selected every card carries that app's logo chip (bottom-left).
// ----------------------------------------------------------------------

@Composable
fun DiscoverOttRail(
    ott: OttRailState,
    onTitleClick: (MediaCardData) -> Unit,
    onPlayClick: (MediaCardData) -> Unit,
    onViewAll: () -> Unit,
    onSelectProvider: (DiscoverProviderDto?) -> Unit,
    modifier: Modifier = Modifier,
) {
    if (ott.items.isEmpty() && !ott.loading) return
    Column(modifier = modifier.fillMaxWidth()) {
        DiscoverRailHeader(title = "New on OTT", eyebrow = "FRESH THIS WEEK", onViewAll = onViewAll)
        if (ott.providers.isNotEmpty()) {
            LazyRow(
                contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = Spacing.lg),
                horizontalArrangement = Arrangement.spacedBy(Spacing.sm),
            ) {
                items(ott.providers, key = { it.providerId }) { provider ->
                    OttProviderTab(
                        provider = provider,
                        selected = ott.selected?.providerId == provider.providerId,
                        onClick = {
                            onSelectProvider(
                                if (ott.selected?.providerId == provider.providerId) null else provider,
                            )
                        },
                    )
                }
            }
            Spacer(Modifier.height(Spacing.sm))
        }
        when {
            ott.loading -> SkeletonRail()
            else -> LazyRow(
                contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = Spacing.lg),
                horizontalArrangement = Arrangement.spacedBy(Spacing.md),
            ) {
                items(ott.items, key = { it.id }) { item ->
                    CollectionCard(
                        item = item,
                        onClick = { onTitleClick(item) },
                        onPlay = { onPlayClick(item) },
                        providerLogoUrl = ott.selected?.logoUrl?.takeIf { it.isNotBlank() },
                    )
                }
            }
        }
        Spacer(Modifier.height(Spacing.xl))
    }
}

/** One OTT app tab — ROUND 3 (item 5): ICON ONLY, bigger (~22 dp logo on a
 *  26 dp chip inside a 40 dp pill). Selected = the white pill, unselected =
 *  the muted pill; the logo keeps its white chip on the muted state so
 *  every provider logo stays legible. */
@Composable
internal fun OttProviderTab(
    provider: DiscoverProviderDto,
    selected: Boolean,
    onClick: () -> Unit,
) {
    Box(
        contentAlignment = Alignment.Center,
        modifier = Modifier
            .size(width = 48.dp, height = 40.dp)
            .clip(RoundedCornerShape(12.dp))
            .background(if (selected) Color.White else MaterialTheme.colorScheme.surfaceContainer)
            .border(
                width = if (selected) 1.5.dp else 1.dp,
                color = if (selected) Color.White else com.mavero.app.ui.theme.Outline,
                shape = RoundedCornerShape(12.dp),
            )
            .clickable(onClick = onClick),
    ) {
        if (provider.logoUrl.isNotBlank()) {
            Box(
                modifier = Modifier
                    .size(26.dp)
                    .clip(RoundedCornerShape(6.dp))
                    .background(if (selected) Color.Transparent else Color.White.copy(alpha = 0.94f))
                    .padding(2.dp),
                contentAlignment = Alignment.Center,
            ) {
                MaveroImage(
                    url = provider.logoUrl,
                    contentDescription = provider.name,
                    modifier = Modifier.fillMaxSize(),
                )
            }
        } else {
            Text(
                text = provider.name.take(2).uppercase(),
                color = if (selected) Color.Black else TextMuted,
                style = MaterialTheme.typography.labelMedium,
            )
        }
    }
}
