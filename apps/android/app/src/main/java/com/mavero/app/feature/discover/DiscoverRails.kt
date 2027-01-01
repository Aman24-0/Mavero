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
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.mavero.app.data.network.dto.DiscoverProviderDto
import com.mavero.app.ui.components.MaveroImage
import com.mavero.app.ui.components.MediaCardData
import com.mavero.app.ui.components.SkeletonRail
import com.mavero.app.ui.theme.Spacing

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

/** One titled rail of collection cards (the §5 pattern — every rail identical).
 *  ROUND 4 (item 3) — every rail paginates: a trailing trigger composes at
 *  the row's end and asks the ViewModel for the next page (the SAME UX the
 *  theatre rail has had since round 2). */
@Composable
fun DiscoverCollectionRail(
    rail: DiscoverRail,
    onTitleClick: (MediaCardData) -> Unit,
    onPlayClick: (MediaCardData) -> Unit,
    onViewAll: (() -> Unit)?,
    onLoadMore: () -> Unit,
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
            if (rail.hasNextPage) {
                item(key = "${rail.id}-load-more") {
                    RailLoadMoreTrigger(page = rail.page, loading = rail.loadingMore, onLoadMore = onLoadMore)
                }
            }
        }
        Spacer(Modifier.height(Spacing.xl))
    }
}

// ----------------------------------------------------------------------
// ROUND 2 (item 17) — the Running-in-Theatre rail with automatic paging.
// ROUND 4 (item 3) — the trailing trigger is now the SHARED
// [RailLoadMoreTrigger]; every rail (theatre / OTT / the 11 collections)
// gets the same one-shot trigger + shimmer placeholder UX.
// ----------------------------------------------------------------------

/**
 * ROUND 4 (item 3) — the shared rail load-more: composes as the row's end
 * comes into view and fires the next-page fetch ONCE per page change; a
 * shimmer placeholder card sits in its place while the fetch runs.
 */
@Composable
internal fun RailLoadMoreTrigger(page: Int, loading: Boolean, onLoadMore: () -> Unit) {
    LaunchedEffect(page) { onLoadMore() }
    Box(
        modifier = Modifier
            .size(width = 64.dp, height = DiscoverCardWidth * 3f / 2f),
        contentAlignment = Alignment.Center,
    ) {
        if (loading) {
            com.mavero.app.ui.components.ShimmerBox(
                modifier = Modifier.fillMaxSize(),
                cornerRadius = 14.dp,
            )
        } else {
            LoadMoreTrigger(onLoadMore = onLoadMore)
        }
    }
}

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
                // The pager trigger (the shared item-3 trigger).
                item(key = "theatre-load-more") {
                    RailLoadMoreTrigger(page = theatre.page, loading = theatre.loadingMore, onLoadMore = onLoadMore)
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
// ROUND 4 (item 3) — the rail PAGINATES (with and without a provider tab)
// through the same shared trigger.
// ----------------------------------------------------------------------

@Composable
fun DiscoverOttRail(
    ott: OttRailState,
    onTitleClick: (MediaCardData) -> Unit,
    onPlayClick: (MediaCardData) -> Unit,
    onViewAll: () -> Unit,
    onSelectProvider: (DiscoverProviderDto?) -> Unit,
    onLoadMore: () -> Unit,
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
                if (ott.hasNextPage) {
                    item(key = "ott-load-more") {
                        RailLoadMoreTrigger(page = ott.page, loading = ott.loadingMore, onLoadMore = onLoadMore)
                    }
                }
            }
        }
        Spacer(Modifier.height(Spacing.xl))
    }
}

/** One OTT app tab — ROUND 4 (item 2): icon ONLY on a transparent 48 dp tap
 *  target — no pill, no border, no white chip. ROUND 5 (A1): dark provider
 *  logos (Netflix N, prime, …) used to disappear on the black page (unselected
 *  alpha 0.6 on a transparent background), so the contrast now comes from
 *  LIGHTING: a soft radial white glow behind the logo (≈12 % at the centre →
 *  0 at the edge — no hard edges, no visible rectangle), on BOTH states.
 *  Logo full size (~36 dp); selected = the glow + a 2 dp white ring + full
 *  opacity; unselected = the glow at ~85 % opacity. Providers without a
 *  logo keep the two-letter mark, same states. */
@Composable
internal fun OttProviderTab(
    provider: DiscoverProviderDto,
    selected: Boolean,
    onClick: () -> Unit,
) {
    Box(
        contentAlignment = Alignment.Center,
        modifier = Modifier
            .size(48.dp)
            .clickable(onClick = onClick),
    ) {
        // A1 — the soft radial light glow behind the logo: white ~12 % at
        // the centre fading to fully transparent at the circle's edge (a
        // radial gradient never paints a hard edge or a rectangle).
        Box(
            modifier = Modifier
                .size(46.dp)
                .graphicsLayer { alpha = if (selected) 1f else 0.85f }
                .background(
                    Brush.radialGradient(
                        colors = listOf(
                            Color.White.copy(alpha = 0.12f),
                            Color.White.copy(alpha = 0.04f),
                            Color.Transparent,
                        ),
                    ),
                ),
        )
        if (provider.logoUrl.isNotBlank()) {
            Box(
                modifier = Modifier
                    .size(36.dp)
                    .clip(RoundedCornerShape(9.dp))
                    .then(
                        if (selected) {
                            Modifier.border(2.dp, Color.White, RoundedCornerShape(9.dp))
                        } else {
                            Modifier
                        }
                    )
                    .graphicsLayer { alpha = if (selected) 1f else 0.85f },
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
                color = Color.White.copy(alpha = if (selected) 1f else 0.85f),
                style = MaterialTheme.typography.labelMedium,
                fontWeight = FontWeight.SemiBold,
            )
        }
    }
}
