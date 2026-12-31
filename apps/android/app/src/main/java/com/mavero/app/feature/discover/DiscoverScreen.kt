package com.mavero.app.feature.discover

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
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.mavero.app.ui.components.EmptyState
import com.mavero.app.ui.components.ErrorState
import com.mavero.app.ui.components.MaveroImage
import com.mavero.app.ui.components.MediaCardData
import com.mavero.app.ui.components.MediaRail
import com.mavero.app.ui.components.MaveroChip
import com.mavero.app.ui.components.ScreenScaffold
import com.mavero.app.ui.components.SkeletonRail
import com.mavero.app.ui.theme.Spacing
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch

/**
 * R3.2 (POLISH) — the REAL Discover screen, rebuilt like the web home:
 *
 *  - HERO CAROUSEL: the top 3–5 discover items, swipeable (HorizontalPager),
 *    auto-advancing every ~6 s (paused while the user is dragging), with a
 *    dots indicator; each page is backdrop + gradient + title + short meta
 *    + Play / Details;
 *  - RAILS below (MediaRail + SectionHeader): "Popular now" (page 1 beyond
 *    the hero), "More to explore" (page 2), "Discover more" (page 3) —
 *    honest labels over REAL endpoint pages only;
 *  - type chips (Movies · TV Shows · Anime) on top, white selected state;
 *  - skeleton shimmer while loading; error + retry; empty state.
 *
 * Tap a card → detail/{type}/{tmdbId} (numeric id — R1 fix). Every control
 * is clickable → D-pad focusable.
 */
@Composable
fun DiscoverScreen(
    onTitleClick: (type: String, tmdbId: String) -> Unit,
    onPlayClick: (type: String, tmdbId: String) -> Unit,
    modifier: Modifier = Modifier,
    viewModel: DiscoverViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val type by viewModel.type.collectAsStateWithLifecycle()

    ScreenScaffold(title = "Discover", modifier = modifier) {
        when (val current = state) {
            is DiscoverViewModel.DiscoverState.Loading -> SkeletonDiscover()
            is DiscoverViewModel.DiscoverState.Error -> ErrorState("Could not load the catalog.", onRetry = viewModel::load)
            is DiscoverViewModel.DiscoverState.Loaded -> {
                // R6.2 — pull-to-refresh: the cached copy stays on screen while
                // the network refresh runs (stale-while-revalidate, R5.1).
                PullToRefreshBox(
                    isRefreshing = current.refreshing,
                    onRefresh = viewModel::refresh,
                    modifier = Modifier.fillMaxSize(),
                ) {
                    DiscoverLoadedBody(
                        current = current,
                        type = type,
                        onSelectType = viewModel::selectType,
                        onPlayClick = onPlayClick,
                        onTitleClick = onTitleClick,
                    )
                }
            }
        }
    }
}

@Composable
private fun DiscoverLoadedBody(
    current: DiscoverViewModel.DiscoverState.Loaded,
    type: String,
    onSelectType: (String) -> Unit,
    onPlayClick: (type: String, tmdbId: String) -> Unit,
    onTitleClick: (type: String, tmdbId: String) -> Unit,
) {
    LazyColumn(Modifier.fillMaxSize()) {
        item {
            // Type chips — single line, white selected state.
            Row(
                horizontalArrangement = Arrangement.spacedBy(Spacing.sm),
                modifier = Modifier.padding(horizontal = Spacing.lg),
            ) {
                MaveroChip(label = "Movies", selected = type == "movie", onClick = { onSelectType("movie") })
                MaveroChip(label = "TV Shows", selected = type == "series", onClick = { onSelectType("series") })
                MaveroChip(label = "Anime", selected = type == "anime", onClick = { onSelectType("anime") })
            }
            Spacer(Modifier.height(Spacing.md))
        }

        // Hero carousel (3–5 items).
        if (current.hero.isNotEmpty()) {
            item(key = "hero") {
                DiscoverHeroCarousel(
                    hero = current.hero,
                    onPlay = { onPlayClick(it.type, it.tmdbId) },
                    onDetails = { onTitleClick(it.type, it.tmdbId) },
                )
                Spacer(Modifier.height(Spacing.sm))
            }
        }

        current.rails.forEach { rail ->
            item(key = rail.title) {
                MediaRail(
                    title = rail.title,
                    items = rail.items,
                    onItemClick = { onTitleClick(it.type, it.tmdbId) },
                )
            }
        }

        if (current.hero.isEmpty() && current.rails.isEmpty()) {
            item { EmptyState("Nothing to show right now.") }
        }
        item { Spacer(Modifier.height(Spacing.xl)) }
    }
}

/** Skeleton loading state: chip row + two shimmer rails. */
@Composable
private fun SkeletonDiscover() {
    Column(Modifier.fillMaxSize()) {
        Row(
            horizontalArrangement = Arrangement.spacedBy(Spacing.sm),
            modifier = Modifier.padding(horizontal = Spacing.lg, vertical = Spacing.sm),
        ) {
            com.mavero.app.ui.components.ShimmerBox(modifier = Modifier.width(72.dp).height(34.dp), cornerRadius = 10.dp)
            com.mavero.app.ui.components.ShimmerBox(modifier = Modifier.width(84.dp).height(34.dp), cornerRadius = 10.dp)
            com.mavero.app.ui.components.ShimmerBox(modifier = Modifier.width(64.dp).height(34.dp), cornerRadius = 10.dp)
        }
        com.mavero.app.ui.components.ShimmerBox(
            modifier = Modifier
                .padding(horizontal = Spacing.lg)
                .fillMaxWidth()
                .aspectRatio(16f / 9f),
            cornerRadius = 0.dp,
        )
        Spacer(Modifier.height(Spacing.xl))
        SkeletonRail()
        SkeletonRail()
    }
}

/**
 * The hero carousel — swipeable pages + dots + ~6 s auto-advance that pauses
 * while the user drags.
 */
@Composable
private fun DiscoverHeroCarousel(
    hero: List<MediaCardData>,
    onPlay: (MediaCardData) -> Unit,
    onDetails: (MediaCardData) -> Unit,
) {
    val pagerState = rememberPagerState(pageCount = { hero.size })
    val scope = rememberCoroutineScope()

    // Auto-advance every ~6 s — paused whenever the pager is scrolled by the
    // user (drag) or a page animation is running; restarts when it settles.
    LaunchedEffect(pagerState, hero.size) {
        snapshotFlow { pagerState.isScrollInProgress }
            .collectLatest { dragging ->
                if (!dragging) {
                    delay(6_000)
                    if (hero.isNotEmpty()) {
                        val next = (pagerState.currentPage + 1) % hero.size
                        pagerState.animateScrollToPage(next)
                    }
                }
            }
    }

    Column {
        HorizontalPager(
            state = pagerState,
            modifier = Modifier.fillMaxWidth(),
        ) { page ->
            val item = hero[page]
            DiscoverHero(hero = item, onPlay = { onPlay(item) }, onDetails = { onDetails(item) })
        }
        // Dots indicator.
        Row(
            horizontalArrangement = Arrangement.Center,
            modifier = Modifier
                .fillMaxWidth()
                .padding(top = Spacing.sm, bottom = Spacing.xs),
        ) {
            repeat(hero.size) { index ->
                val selected = pagerState.currentPage == index
                Box(
                    modifier = Modifier
                        .padding(horizontal = 4.dp)
                        .size(width = if (selected) 16.dp else 6.dp, height = 6.dp)
                        .clip(CircleShape)
                        .background(if (selected) Color.White else Color.White.copy(alpha = 0.35f))
                        .clickable { scope.launch { pagerState.animateScrollToPage(index) } },
                )
            }
        }
    }
}

@Composable
private fun DiscoverHero(
    hero: MediaCardData,
    onPlay: () -> Unit,
    onDetails: () -> Unit,
) {
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .aspectRatio(16f / 9f)
            .background(MaterialTheme.colorScheme.surfaceContainer),
    ) {
        val imageUrl = hero.backdropUrl.ifBlank { hero.posterUrl }
        // R6.3 — shimmer while the backdrop loads, neutral fallback on error.
        MaveroImage(
            url = imageUrl,
            contentDescription = hero.title,
            modifier = Modifier.fillMaxSize(),
        )
        // Bottom scrim + title + short meta + actions (web hero treatment).
        Column(
            modifier = Modifier
                .align(Alignment.BottomStart)
                .fillMaxWidth()
                .background(
                    Brush.verticalGradient(listOf(Color.Transparent, Color.Black.copy(alpha = 0.85f))),
                )
                .padding(horizontal = Spacing.lg, vertical = Spacing.md),
        ) {
            Text(
                text = hero.title,
                color = Color.White,
                style = MaterialTheme.typography.titleLarge,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            hero.meta?.let {
                Spacer(Modifier.height(2.dp))
                Text(
                    text = it,
                    color = Color.White.copy(alpha = 0.75f),
                    style = MaterialTheme.typography.bodySmall,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            Spacer(Modifier.height(Spacing.sm))
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                HeroButton(label = "Play", filled = true, onClick = onPlay)
                HeroButton(label = "Details", filled = false, onClick = onDetails)
            }
        }
    }
}

@Composable
private fun HeroButton(label: String, filled: Boolean, onClick: () -> Unit) {
    Text(
        text = label,
        color = if (filled) MaterialTheme.colorScheme.onPrimary else Color.White,
        style = MaterialTheme.typography.labelLarge,
        fontWeight = FontWeight.SemiBold,
        modifier = Modifier
            .clip(RoundedCornerShape(10.dp))
            .background(if (filled) MaterialTheme.colorScheme.primary else Color.Black.copy(alpha = 0.55f))
            .then(
                if (filled) {
                    Modifier
                } else {
                    Modifier.border(1.dp, MaterialTheme.colorScheme.outline, RoundedCornerShape(10.dp))
                }
            )
            .clickable(onClick = onClick)
            .padding(horizontal = 18.dp, vertical = 9.dp),
    )
}
