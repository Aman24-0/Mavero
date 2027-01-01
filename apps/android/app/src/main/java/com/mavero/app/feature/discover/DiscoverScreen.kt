package com.mavero.app.feature.discover

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.gestures.animateScrollBy
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.Dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.mavero.app.data.content.DiscoverGridQuery
import com.mavero.app.data.network.dto.DiscoverProviderDto
import com.mavero.app.ui.components.EmptyState
import com.mavero.app.ui.components.ErrorState
import com.mavero.app.ui.components.MediaCardData
import com.mavero.app.ui.theme.Spacing
import kotlinx.coroutines.launch

/**
 * DISCOVER REBUILD + ROUND 2 — the Discover page, top → bottom:
 *
 *  1. FULL-BLEED hero from y = 0 (item 1): the hero backdrop starts behind
 *     the status bar (the nav host no longer pads the Discover route's
 *     top inset); the TRANSPARENT header (MAVERO mark + wordmark + bell)
 *     overlays the hero's top and — placed INSIDE the hero's lazy item —
 *     SCROLLS AWAY with the content (item 2: never sticky, never visible
 *     while scrolling);
 *  2. the hero slide keeps: logo/title · one meta line (REAL runtime) ·
 *     status chip + rating · Play / See More (item 3) — the DOTS sit BELOW
 *     the hero, in the page area (item 5);
 *  3. the AMBIENT WASH (item 13) — the active slide's darkened dominant
 *     colour behind the page, animated on slide change;
 *  4. Continue Watching (unchanged);
 *  5. the AI Ask row with the FILTER button at its end (item 9 — the type
 *     chips row is gone); Ask closes the keyboard (item 11);
 *  6. the AI Ask result rail (12-15 cards + View all, item 16);
 *  7. Running in Theatre (paginates automatically, item 17) + New on OTT
 *     (OTT app tabs + per-card logo chips, item 15) + the curated rails
 *     (space-opera / zombie-outbreak / courtroom-drama added, item 18);
 *  8. floating Surprise me (opens the mini sheet — item 20) + scroll-to-top
 *     with its visible ring (item 19);
 *  9. the filter sheet: own scrollable column + sticky footer (item 10),
 *     the page behind does not scroll while it is open.
 *
 * Data: ONE /api/discover/batch + the collection rails — all cached through
 * the CatalogCache (SWR), skeletons while loading, empty rails hidden,
 * pull-to-refresh re-runs the flow.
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
    val heroExtras by viewModel.heroExtras.collectAsStateWithLifecycle()
    val surpriseRuntime by viewModel.surpriseRuntime.collectAsStateWithLifecycle()
    var sheetOpen by remember { mutableStateOf(false) }
    var surprisePick by remember { mutableStateOf<MediaCardData?>(null) }
    var ambientArgb by remember { mutableStateOf<Int?>(null) }
    val listState = rememberLazyListState()
    val scope = rememberCoroutineScope()

    // ROUND 4 (items 1/7) — ONE animated ambient colour drives BOTH layers:
    // the full-page wash AND the hero's bottom fade (700 ms on slide
    // change, as before) — the two stay perfectly in sync so the hero →
    // page transition is seamless.
    val ambientTarget = ambientArgb?.let { Color(it) } ?: com.mavero.app.ui.theme.Background
    val washColor by animateColorAsState(
        targetValue = ambientTarget,
        animationSpec = tween(durationMillis = 700, easing = FastOutSlowInEasing),
        label = "ambient-wash",
    )

    // ROUND 4 (item 5) — EVERY navigation into the explore page from
    // Discover (a rail's "View all" / the AI rail's "View all") resets the
    // Discover-side sheet state, so backing out shows a clean sheet (no
    // stale badge). The explore page keeps its own query — this clears only
    // the PENDING sheet here. The sheet-Apply path does the same AFTER the
    // query was read out of the sheet (see DiscoverFilterSheet.onApply).
    val openExplore: (String) -> Unit = { encoded ->
        viewModel.clearFilters()
        onOpenFilterGrid(encoded)
    }

    // Item 8 — the surprise sheet fetches the pick's REAL runtime from the
    // cached detail payload (once per pick, VM-cached).
    LaunchedEffect(surprisePick?.id) {
        surprisePick?.let { viewModel.loadSurpriseRuntime(it) }
    }

    // ROUND 3 (item 10) — the scroll progress the scroll-to-top ring draws:
    // 0 = top, 1 = bottom. Fully-scrolled items + the first item's partial
    // offset, over the not-yet-visible item count (a draw-phase derivation —
    // no recomposition churn).
    val scrollProgress by remember {
        derivedStateOf {
            val info = listState.layoutInfo
            val visible = info.visibleItemsInfo
            if (info.totalItemsCount <= 1 || visible.isEmpty()) {
                0f
            } else {
                val first = visible.first()
                val itemSize = first.size.coerceAtLeast(1).toFloat()
                val scrolled = first.index + (-first.offset.toFloat() / itemSize)
                val denominator = (info.totalItemsCount - visible.size).coerceAtLeast(1)
                (scrolled / denominator).coerceIn(0f, 1f)
            }
        }
    }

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
            is DiscoverState.Loading -> SkeletonDiscover(heroHeight)
            is DiscoverState.Error -> ErrorState("Could not load Discover.", onRetry = viewModel::load)
            is DiscoverState.Loaded -> {
                // R6.2 — pull-to-refresh: the cached copy stays on screen while
                // the network refresh runs (stale-while-revalidate, R5.1).
                PullToRefreshBox(
                    isRefreshing = current.refreshing,
                    onRefresh = viewModel::refresh,
                    modifier = Modifier.fillMaxSize(),
                ) {
                    Box(Modifier.fillMaxSize()) {
                        // The ambient wash — the page's base layer (items 1/7).
                        DiscoverAmbientWash(color = washColor)

                        DiscoverLoadedBody(
                            current = current,
                            heroHeight = heroHeight,
                            heroExtras = heroExtras,
                            listState = listState,
                            ambientColor = washColor,
                            // The page behind the sheets must NOT scroll.
                            userScrollEnabled = !sheetOpen && surprisePick == null,
                            onHeroExtras = viewModel::loadHeroExtras,
                            onAmbientColor = { ambientArgb = it },
                            onTitleClick = onTitleClick,
                            onPlayMovie = onPlayMovie,
                            onPlayEpisode = onPlayEpisode,
                            onOpenFilterGrid = openExplore,
                            onOpenSheet = { sheetOpen = true },
                            onClearFilters = viewModel::clearFilters,
                            onAsk = viewModel::askAi,
                            onClearVibe = viewModel::clearVibe,
                            onSelectProvider = viewModel::selectOttProvider,
                            onTheatreLoadMore = viewModel::loadMoreTheatre,
                            onOttLoadMore = viewModel::loadMoreOtt,
                            onRailLoadMore = viewModel::loadMoreRail,
                            sheetState = sheet,
                        )

                        // Floating actions above the dock (spec §6) — the
                        // surprise pick opens the MINI SHEET (item 20), never
                        // a direct navigation. ROUND 3 (item 10/12): the dice
                        // FAB + the scroll-progress ring.
                        DiscoverFloatingActions(
                            showScrollTop = listState.firstVisibleItemIndex >= 2,
                            scrollProgress = scrollProgress,
                            onSurpriseMe = {
                                surprisePick = viewModel.surpriseMe()
                            },
                            onScrollTop = {
                                // ROUND 3 (item 14) — the scroll ANIMATES
                                // (~450 ms ease) instead of jumping. From
                                // within the first item it tweens the partial
                                // offset; from deeper it animates to item 0.
                                scope.launch {
                                    if (listState.firstVisibleItemIndex == 0) {
                                        listState.animateScrollBy(
                                            -listState.firstVisibleItemScrollOffset.toFloat(),
                                            tween(450, easing = FastOutSlowInEasing),
                                        )
                                    } else {
                                        listState.animateScrollToItem(0)
                                    }
                                }
                            },
                        )
                    }
                }
            }
        }

        // The filter sheet (item 10) — its own scrollable column + sticky
        // footer; the LazyColumn's scroll input is disabled while it is open.
        // ROUND 4 (items 4/5) — Apply opens the grid with the sheet's query
        // MERGED onto it (the grid VM merges) and resets the Discover-side
        // sheet state (a clean sheet + badge on return; the read happens
        // BEFORE the reset).
        if (sheetOpen) {
            DiscoverFilterSheet(
                sheet = sheet,
                providers = (state as? DiscoverState.Loaded)?.ott?.providers.orEmpty(),
                onUpdate = viewModel::updateSheet,
                onApply = {
                    sheetOpen = false
                    viewModel.applySheet()?.let { query -> openExplore(query.encode()) }
                },
                onDismiss = { sheetOpen = false },
            )
        }

        // The surprise mini sheet (item 20/8) — the pick is PRESENTED here;
        // Play / Full details navigate explicitly, "Another one" re-draws.
        surprisePick?.let { pick ->
            SurpriseSheet(
                pick = pick,
                runtime = surpriseRuntime[pick.id],
                onPlay = {
                    surprisePick = null
                    if (pick.type == "movie") {
                        onPlayMovie(pick.type, pick.tmdbId)
                    } else {
                        onPlayEpisode(pick.type, pick.tmdbId, 1, 1)
                    }
                },
                onDetails = {
                    surprisePick = null
                    onTitleClick(pick.type, pick.tmdbId)
                },
                onAnotherOne = {
                    surprisePick = viewModel.surpriseMe() ?: pick
                },
                onDismiss = { surprisePick = null },
            )
        }
    }
}

@Composable
private fun DiscoverLoadedBody(
    current: DiscoverState.Loaded,
    heroHeight: Dp,
    heroExtras: Map<String, HeroExtras>,
    listState: LazyListState,
    ambientColor: Color,
    userScrollEnabled: Boolean,
    onHeroExtras: (HeroSlide) -> Unit,
    onAmbientColor: (Int?) -> Unit,
    onTitleClick: (type: String, tmdbId: String) -> Unit,
    onPlayMovie: (type: String, tmdbId: String) -> Unit,
    onPlayEpisode: (type: String, tmdbId: String, season: Int, episode: Int) -> Unit,
    onOpenFilterGrid: (encodedQuery: String) -> Unit,
    onOpenSheet: () -> Unit,
    onClearFilters: () -> Unit,
    onAsk: (String) -> Unit,
    onClearVibe: () -> Unit,
    onSelectProvider: (DiscoverProviderDto?) -> Unit,
    onTheatreLoadMore: () -> Unit,
    onOttLoadMore: () -> Unit,
    onRailLoadMore: (String) -> Unit,
    sheetState: FilterSheet,
) {
    // ROUND 4 (item 6) — a scroll start releases the Ask field's focus.
    val isListScrolling = listState.isScrollInProgress
    LazyColumn(
        state = listState,
        userScrollEnabled = userScrollEnabled,
        modifier = Modifier
            .fillMaxSize()
            // ROUND 4 (item 6) — a tap on inert page background hides the
            // keyboard + clears the Ask field's focus.
            .clearFocusOnTapOutside(),
    ) {
        // 1 — the hero carousel, FULL-BLEED from y = 0 (item 1). The
        // transparent header is INSIDE this item, over the hero's top —
        // it scrolls away with the content (item 2: never sticky).
        if (current.hero.isNotEmpty()) {
            item(key = "hero") {
                Box {
                    DiscoverHeroCarousel(
                        hero = current.hero,
                        heroHeight = heroHeight,
                        heroExtras = heroExtras,
                        ambientColor = ambientColor,
                        onActivePage = onHeroExtras,
                        onAmbientColor = onAmbientColor,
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
                    DiscoverHeader(modifier = Modifier.align(Alignment.TopCenter))
                }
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

        // 4 — the AI Ask row with the FILTER BUTTON at its end (item 9).
        // ROUND 3 (item 13): a LONG-PRESS on the filter button clears every
        // active filter (haptic + toast).
        item(key = "ask-row") {
            AskAiRow(
                onAsk = onAsk,
                activeFilterCount = sheetState.activeCount,
                onOpenSheet = onOpenSheet,
                onClearFilters = onClearFilters,
                isListScrolling = isListScrolling,
            )
            Spacer(Modifier.height(Spacing.md))
        }

        // The AI Ask result rail (when a vibe session is active).
        current.vibe?.let { vibe ->
            item(key = "vibe") {
                VibeRailBlock(
                    vibe = vibe,
                    onTitleClick = { onTitleClick(it.type, it.tmdbId) },
                    onViewAll = vibe.query?.let { query -> { onOpenFilterGrid(query.encode()) } },
                    onClear = onClearVibe,
                    onSuggestion = onAsk,
                )
            }
        }

        // 5 — Running in Theatre (item 17: auto-paged).
        item(key = "theatre") {
            DiscoverTheatreRail(
                theatre = current.theatre,
                onTitleClick = { onTitleClick(it.type, it.tmdbId) },
                onPlayClick = { card ->
                    if (card.type == "movie") {
                        onPlayMovie(card.type, card.tmdbId)
                    } else {
                        onPlayEpisode(card.type, card.tmdbId, 1, 1)
                    }
                },
                onViewAll = {
                    onOpenFilterGrid(DiscoverGridQuery(section = "theatre").encode())
                },
                onLoadMore = onTheatreLoadMore,
            )
        }

        // 6 — New on OTT (item 15: provider tabs + logo chips; item 3:
        // paginated with and without a provider tab).
        item(key = "ott") {
            DiscoverOttRail(
                ott = current.ott,
                onTitleClick = { onTitleClick(it.type, it.tmdbId) },
                onPlayClick = { card ->
                    if (card.type == "movie") {
                        onPlayMovie(card.type, card.tmdbId)
                    } else {
                        onPlayEpisode(card.type, card.tmdbId, 1, 1)
                    }
                },
                onViewAll = {
                    onOpenFilterGrid(DiscoverGridQuery(section = "new-ott").encode())
                },
                onSelectProvider = onSelectProvider,
                onLoadMore = onOttLoadMore,
            )
        }

        // 7 — the curated rails, in the owner's exact order (empty rails
        // hidden; item 3 — every rail auto-paginates).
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
                        onOpenFilterGrid(DiscoverGridQuery(collection = rail.id).encode())
                    },
                    onLoadMore = { onRailLoadMore(rail.id) },
                )
            }
        }

        if (current.hero.isEmpty() && current.theatre.items.isEmpty() &&
            current.ott.items.isEmpty() && current.rails.isEmpty()
        ) {
            item { EmptyState("Nothing to show right now.") }
        }
        item { Spacer(Modifier.height(Spacing.xl)) }
    }
}
