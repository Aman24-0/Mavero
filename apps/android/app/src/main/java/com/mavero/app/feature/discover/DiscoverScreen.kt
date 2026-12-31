package com.mavero.app.feature.discover

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.Dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.mavero.app.data.content.DiscoverGridQuery
import com.mavero.app.ui.components.EmptyState
import com.mavero.app.ui.components.ErrorState
import com.mavero.app.ui.theme.Spacing
import kotlinx.coroutines.launch

/**
 * DISCOVER REBUILD (page 1 of the page-by-page polish) — the approved mockup
 * layout, top → bottom inside the bottom-nav scaffold:
 *
 *  1. HEADER (sticky, glass gradient) — MAVERO mark + wordmark, bell button;
 *  2. HERO carousel — full-bleed ~58 % of the screen, buttons INSIDE the
 *     slide at its bottom, dots under the badges, ~5 s auto-advance;
 *  3. CONTINUE WATCHING rail (only when there are progress records) — 16:9
 *     cards with the time-left badge + thin white progress bar;
 *  4. AI ASK row + filter row (filter sheet + type chips);
 *  5. the 10 RAILS in the owner's exact order (eyebrow + title + View all);
 *  6. FLOATING actions above the dock — Surprise me + scroll-to-top;
 *  7. the bottom dock itself lives in MaveroNavHost (iPhone-style pill).
 *
 * Data: ONE /api/discover/batch + EIGHT collection rails (rail=1) — all
 * cached through the CatalogCache (SWR), skeletons while loading, empty rails
 * hidden, pull-to-refresh re-runs the flow.
 */
@Composable
fun DiscoverScreen(
    onTitleClick: (type: String, tmdbId: String) -> Unit,
    onPlayMovie: (type: String, tmdbId: String) -> Unit,
    onPlayEpisode: (type: String, tmdbId: String, season: Int, episode: Int) -> Unit,
    onOpenFilterGrid: (encodedQuery: String) -> Unit,
    modifier: Modifier = Modifier,
    viewModel: DiscoverViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val sheet by viewModel.sheet.collectAsStateWithLifecycle()
    var sheetOpen by remember { mutableStateOf(false) }
    val listState = rememberLazyListState()
    val scope = rememberCoroutineScope()

    // R6 — the LOCAL continue-watching rail refreshes when the screen resumes
    // (returning from the player changed the progress records).
    val lifecycleOwner = androidx.compose.ui.platform.LocalLifecycleOwner.current
    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) viewModel.onScreenResumed()
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    BoxWithConstraints(modifier = modifier.fillMaxSize()) {
        // Spec §2: the hero is ~58 % of the screen height (full-bleed).
        val heroHeight = maxHeight * 0.58f

        when (val current = state) {
            is DiscoverViewModel.DiscoverState.Loading -> SkeletonDiscover(heroHeight)
            is DiscoverViewModel.DiscoverState.Error -> ErrorState("Could not load Discover.", onRetry = viewModel::load)
            is DiscoverViewModel.DiscoverState.Loaded -> {
                // R6.2 — pull-to-refresh: the cached copy stays on screen while
                // the network refresh runs (stale-while-revalidate, R5.1).
                PullToRefreshBox(
                    isRefreshing = current.refreshing,
                    onRefresh = viewModel::refresh,
                    modifier = Modifier.fillMaxSize(),
                ) {
                    Box(Modifier.fillMaxSize()) {
                        DiscoverLoadedBody(
                            current = current,
                            heroHeight = heroHeight,
                            listState = listState,
                            onTitleClick = onTitleClick,
                            onPlayMovie = onPlayMovie,
                            onPlayEpisode = onPlayEpisode,
                            onOpenFilterGrid = onOpenFilterGrid,
                            onOpenSheet = { sheetOpen = true },
                            onAsk = viewModel::askAi,
                            onClearVibe = viewModel::clearVibe,
                            typeChipSelect = { type ->
                                viewModel.typeChipQuery(type)?.let { onOpenFilterGrid(it.encode()) }
                            },
                            sheetState = sheet,
                        )

                        // Sticky glass header — floats OVER the hero.
                        DiscoverHeader()

                        // Floating actions above the dock (spec §6).
                        DiscoverFloatingActions(
                            showScrollTop = listState.firstVisibleItemIndex >= 2,
                            onSurpriseMe = {
                                viewModel.surpriseMe()?.let { onTitleClick(it.type, it.tmdbId) }
                            },
                            onScrollTop = {
                                scope.launch { listState.animateScrollToItem(0) }
                            },
                        )
                    }
                }
            }
        }

        if (sheetOpen) {
            DiscoverFilterSheet(
                sheet = sheet,
                onUpdate = viewModel::updateSheet,
                onApply = {
                    sheetOpen = false
                    viewModel.applySheet()?.let { onOpenFilterGrid(it.encode()) }
                },
                onDismiss = { sheetOpen = false },
            )
        }
    }
}

@Composable
private fun DiscoverLoadedBody(
    current: DiscoverViewModel.DiscoverState.Loaded,
    heroHeight: Dp,
    listState: LazyListState,
    onTitleClick: (type: String, tmdbId: String) -> Unit,
    onPlayMovie: (type: String, tmdbId: String) -> Unit,
    onPlayEpisode: (type: String, tmdbId: String, season: Int, episode: Int) -> Unit,
    onOpenFilterGrid: (encodedQuery: String) -> Unit,
    onOpenSheet: () -> Unit,
    onAsk: (String) -> Unit,
    onClearVibe: () -> Unit,
    typeChipSelect: (String?) -> Unit,
    sheetState: DiscoverViewModel.FilterSheet,
) {
    LazyColumn(state = listState, modifier = Modifier.fillMaxSize()) {
        // 2 — the hero carousel (full-bleed; the header floats over it).
        if (current.hero.isNotEmpty()) {
            item(key = "hero") {
                DiscoverHeroCarousel(
                    hero = current.hero,
                    heroHeight = heroHeight,
                    onPlay = { slide ->
                        // Spec §2 — Play: movie → player; series → player S1E1.
                        if (slide.card.type == "movie") {
                            onPlayMovie(slide.card.type, slide.card.tmdbId)
                        } else {
                            onPlayEpisode(slide.card.type, slide.card.tmdbId, 1, 1)
                        }
                    },
                    onDetails = { slide -> onTitleClick(slide.card.type, slide.card.tmdbId) },
                )
            }
        }

        // 3 — Continue Watching (only when there are progress records).
        if (current.continueWatching.isNotEmpty()) {
            item(key = "continue") {
                Spacer(Modifier.height(Spacing.lg))
                ContinueWatchingRail(
                    cards = current.continueWatching,
                    onResume = { card ->
                        if (card.season != null && card.episode != null) {
                            onPlayEpisode(card.type, card.tmdbId, card.season, card.episode)
                        } else {
                            onPlayMovie(card.type, card.tmdbId)
                        }
                    },
                )
            }
        } else {
            item(key = "continue-gap") { Spacer(Modifier.height(Spacing.lg)) }
        }

        // 4 — AI Ask row + filter row.
        item(key = "ask-row") { AskAiRow(onAsk = onAsk) }
        item(key = "filter-row") {
            Spacer(Modifier.height(Spacing.sm))
            FilterRow(
                activeFilterCount = sheetState.activeCount,
                selectedType = sheetState.type,
                onOpenSheet = onOpenSheet,
                onTypeSelect = typeChipSelect,
            )
            Spacer(Modifier.height(Spacing.md))
        }

        // The AI Ask result rail (when a vibe session is active).
        current.vibe?.let { vibe ->
            item(key = "vibe") {
                VibeRailBlock(
                    vibe = vibe,
                    onTitleClick = { onTitleClick(it.type, it.tmdbId) },
                    onClear = onClearVibe,
                )
            }
        }

        // 5 — the 10 rails, in the owner's exact order (empty rails hidden).
        current.rails.forEach { rail ->
            item(key = rail.id) {
                DiscoverCollectionRail(
                    rail = rail,
                    onTitleClick = { onTitleClick(it.type, it.tmdbId) },
                    onPlayClick = { card ->
                        if (card.type == "movie") {
                            onPlayMovie(card.type, card.tmdbId)
                        } else {
                            onPlayEpisode(card.type, card.tmdbId, 1, 1)
                        }
                    },
                    onViewAll = {
                        val query = when {
                            rail.isCollection -> DiscoverGridQuery(collection = rail.id)
                            rail.isSection -> DiscoverGridQuery(section = rail.id)
                            else -> null
                        }
                        query?.let { onOpenFilterGrid(it.encode()) }
                    },
                )
            }
        }

        if (current.hero.isEmpty() && current.rails.isEmpty()) {
            item { EmptyState("Nothing to show right now.") }
        }
        item { Spacer(Modifier.height(Spacing.xl)) }
    }
}
