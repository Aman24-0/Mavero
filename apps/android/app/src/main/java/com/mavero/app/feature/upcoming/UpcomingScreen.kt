package com.mavero.app.feature.upcoming

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.KeyboardArrowUp
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.mavero.app.ui.components.ErrorState
import com.mavero.app.ui.theme.Spacing
import com.mavero.app.ui.theme.TextMuted
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * UPCOMING REBUILD — the screen, top → bottom (the web Upcoming page):
 * header · filter row (Filters (N) + Movies/Shows/Anime + My-reminders bell,
 * [UpcomingControls.kt]) · quick-date strip · active-filter chips + Clear
 * all · the 30-day range heading · ONE rail per release date (SAT, JAN 02 +
 * Today pill + N titles, [UpcomingRails.kt]; cards [UpcomingCards.kt]) · the
 * sentinel (auto-load more, error retry, "You're all caught up.") · the
 * states (skeleton / error / empty / filtered-empty / reminders mode /
 * partial warning) · the scroll-to-top ring + the once-per-open
 * "out today" banner (this file's chrome).
 *
 * The filter sheet lives in [UpcomingFilterSheet.kt]; the state machine in
 * [UpcomingViewModel.kt].
 */
@Composable
fun UpcomingScreen(
    onTitleClick: (type: String, tmdbId: String) -> Unit,
    modifier: Modifier = Modifier,
    viewModel: UpcomingViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val reminders by viewModel.reminders.collectAsStateWithLifecycle()
    val announcement by viewModel.announcement.collectAsStateWithLifecycle()
    var sheetOpen by remember { mutableStateOf(false) }
    val listState = rememberLazyListState()
    val scope = rememberCoroutineScope()

    Box(modifier = modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize()) {
            Text(
                text = "Upcoming",
                color = MaterialTheme.colorScheme.onSurface,
                style = MaterialTheme.typography.headlineSmall,
                modifier = Modifier.padding(horizontal = Spacing.lg, vertical = Spacing.md),
            )
            when (val current = state) {
                is UpcomingViewModel.UpcomingState.Loading -> SkeletonUpcomingDayRails()
                is UpcomingViewModel.UpcomingState.Error -> ErrorState(current.message, onRetry = viewModel::load)
                is UpcomingViewModel.UpcomingState.Loaded -> PullToRefreshBox(
                    // Pull-to-refresh: the cached copy stays on screen while
                    // the page-1 refresh runs (stale-while-revalidate).
                    isRefreshing = current.refreshing,
                    onRefresh = viewModel::refresh,
                    modifier = Modifier.fillMaxSize(),
                ) {
                    UpcomingLoadedBody(
                        current = current,
                        reminders = reminders,
                        today = viewModel.today,
                        listState = listState,
                        userScrollEnabled = !sheetOpen,
                        viewModel = viewModel,
                        onTitleClick = onTitleClick,
                        onOpenSheet = { sheetOpen = true },
                    )
                }
            }
        }

        // The scroll-to-top ring (the Discover one) once scrolled.
        UpcomingScrollTopButton(
            show = listState.firstVisibleItemIndex >= 2,
            scrollProgress = upcomingScrollProgress(listState),
            onClick = { scope.launch { listState.animateScrollToItem(0) } },
            modifier = Modifier.align(Alignment.BottomEnd),
        )

        // The once-per-open announcement ("<Title> is out today").
        AnnouncementBanner(
            message = announcement,
            onConsumed = viewModel::consumeAnnouncement,
            modifier = Modifier.align(Alignment.TopCenter),
        )

        // The filter sheet — its own scrollable column + sticky footer; the
        // page behind cannot scroll while it is open. Provider/genre options
        // come from the LOADED items (honest — never invented values).
        val loadedState = state as? UpcomingViewModel.UpcomingState.Loaded
        if (sheetOpen && loadedState != null) {
            UpcomingFilterSheet(
                appliedServer = loadedState.server,
                appliedClient = loadedState.client,
                providerOptions = extractProviderOptions(loadedState.items),
                genreOptions = extractGenreOptions(loadedState.items),
                todayDate = viewModel.today,
                onApply = { server, client ->
                    sheetOpen = false
                    viewModel.applyState(server, client)
                },
                onDismiss = { sheetOpen = false },
            )
        }
    }
}

// ----------------------------------------------------------------------
// The loaded body — filter controls + states + the day rails
// ----------------------------------------------------------------------

@Composable
internal fun UpcomingLoadedBody(
    current: UpcomingViewModel.UpcomingState.Loaded,
    reminders: List<UpcomingReminder>,
    today: String,
    listState: LazyListState,
    userScrollEnabled: Boolean,
    viewModel: UpcomingViewModel,
    onTitleClick: (type: String, tmdbId: String) -> Unit,
    onOpenSheet: () -> Unit,
) {
    // ---- the visible list (the web's activeItems derivation) ----
    val loadedById = remember(current.items) { current.items.associateBy { it.id } }
    val remindedIds = remember(reminders) { reminders.mapTo(HashSet()) { it.id } }
    val visibleItems = remember(current.items, current.client, reminders, today) {
        if (current.client.reminders) {
            // Reminders mode replaces the list with the DEVICE reminders,
            // merged with the loaded items when present (the richer card);
            // a reminder outside the window still renders from its payload.
            reminders.map { reminder -> loadedById[reminder.id] ?: reminder.toCardModel() }
        } else {
            current.items.filter { matchesClientFilters(it, current.client, today) }
        }
    }
    val dayGroups = remember(visibleItems) { groupUpcomingByDay(visibleItems) }
    val providerOptions = remember(current.items) { extractProviderOptions(current.items) }
    val genreOptions = remember(current.items) { extractGenreOptions(current.items) }
    val activeChips = remember(current.server, current.client, providerOptions, today) {
        buildActiveChips(current.server, current.client, providerOptions, today)
    }

    // Sentinel auto-load: fetch the next page when the list end is near.
    // The loadingMore/cursor keys keep it going while the sentinel stays on
    // screen (short pages / tall viewports); the ViewModel gates concurrency,
    // retries and end-of-results.
    val nearEnd by remember {
        derivedStateOf {
            val info = listState.layoutInfo
            val last = info.visibleItemsInfo.lastOrNull()?.index ?: 0
            info.totalItemsCount > 0 && last >= info.totalItemsCount - 2
        }
    }
    LaunchedEffect(nearEnd, current.loadingMore, current.cursor) {
        if (nearEnd && !current.loadingMore) viewModel.loadMore()
    }

    Column(Modifier.fillMaxSize()) {
        // The filter controls stay visible in every content state.
        FilterRow(
            current = current,
            activeCount = activeChips.size,
            onOpenSheet = onOpenSheet,
            onSetType = viewModel::setType,
            onToggleReminders = viewModel::toggleRemindersMode,
        )
        QuickDateStrip(current = current, today = today, onPick = viewModel::setQuickDate)
        if (activeChips.isNotEmpty()) {
            ActiveChipsRow(
                chips = activeChips,
                onClear = viewModel::clearClientFilter,
                onClearAll = viewModel::clearAllFilters,
            )
        }

        when {
            // Filter change in flight — a rail-shaped skeleton replaces the
            // stale list (never old content under the new selection).
            current.filterPending -> Box(Modifier.fillMaxSize()) { SkeletonUpcomingDayRails() }
            // Reminders mode with nothing to show — honest + recoverable.
            current.client.reminders && visibleItems.isEmpty() -> RemindersEmptyState(
                onBrowse = { viewModel.toggleRemindersMode() },
            )
            // The loaded window has titles but NONE match the active filters.
            current.items.isNotEmpty() && visibleItems.isEmpty() -> FilteredEmptyState(
                loadedCount = current.items.size,
                onClear = viewModel::clearAllFilters,
            )
            // Nothing in the window at all (no client filters active).
            current.items.isEmpty() -> EmptyStateBlock(
                typeLabel = current.server.type.label,
                startDate = current.server.startDate,
                language = current.server.language,
                onReset = { viewModel.setQuickDate(UpcomingWhen.NONE) },
            )
            else -> LazyColumn(
                state = listState,
                userScrollEnabled = userScrollEnabled,
                contentPadding = PaddingValues(bottom = Spacing.xl),
                modifier = Modifier.fillMaxSize(),
            ) {
                // Partial source failures — a small warning line (web wording).
                if (current.warnings.isNotEmpty()) {
                    item(key = "partial-warning") {
                        Text(
                            text = "Some sources were unavailable: " + current.warnings.joinToString("; "),
                            color = TextMuted,
                            style = MaterialTheme.typography.labelSmall,
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = Spacing.lg, vertical = Spacing.xs),
                        )
                    }
                }
                // Range heading — "Jan 02, 2027 – Jan 31, 2027" / "My reminders".
                item(key = "heading") {
                    Text(
                        text = if (current.client.reminders) {
                            "My reminders"
                        } else {
                            longDateLabel(current.server.startDate) + " – " + windowEndLabel(current.server.startDate)
                        },
                        color = MaterialTheme.colorScheme.onSurface,
                        style = MaterialTheme.typography.titleMedium,
                        modifier = Modifier.padding(horizontal = Spacing.lg, vertical = Spacing.sm),
                    )
                }
                dayGroups.forEach { group ->
                    item(key = "day-" + group.date) {
                        UpcomingDayRail(
                            group = group,
                            todayDate = today,
                            remindedIds = remindedIds,
                            onCardClick = { onTitleClick(it.type, it.tmdbId) },
                            onToggleReminder = viewModel::toggleReminder,
                        )
                    }
                }
                // The sentinel — never in reminders mode (no pagination
                // semantics there); content reflects the pagination state.
                if (!current.client.reminders) {
                    item(key = "sentinel") {
                        SentinelRow(
                            loadingMore = current.loadingMore,
                            error = current.loadMoreError,
                            hasNextPage = current.hasNextPage,
                            onRetry = viewModel::retryLoadMore,
                        )
                    }
                }
            }
        }
    }
}

// ----------------------------------------------------------------------
// Scroll-to-top ring (the Discover one) + the announcement banner
// ----------------------------------------------------------------------

/** 0 = top, 1 = bottom — the same draw-phase derivation Discover uses. */
private fun upcomingScrollProgress(listState: LazyListState): Float {
    val info = listState.layoutInfo
    val visible = info.visibleItemsInfo
    if (info.totalItemsCount <= 1 || visible.isEmpty()) return 0f
    val first = visible.first()
    val itemSize = first.size.coerceAtLeast(1).toFloat()
    val scrolled = first.index + (-first.offset.toFloat() / itemSize)
    val denominator = (info.totalItemsCount - visible.size).coerceAtLeast(1)
    return (scrolled / denominator).coerceIn(0f, 1f)
}

@Composable
private fun UpcomingScrollTopButton(
    show: Boolean,
    scrollProgress: Float,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    AnimatedVisibility(
        visible = show,
        enter = fadeIn(tween(200)),
        exit = fadeOut(tween(200)),
        modifier = modifier,
    ) {
        val animatedProgress by animateFloatAsState(
            targetValue = scrollProgress.coerceIn(0f, 1f),
            animationSpec = tween(200, easing = FastOutSlowInEasing),
            label = "upcoming-scroll-ring",
        )
        Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier
                .padding(horizontal = Spacing.lg, vertical = Spacing.md)
                .size(46.dp)
                .clip(CircleShape)
                .background(Color.Black.copy(alpha = 0.58f))
                .clickable(onClick = onClick),
        ) {
            Canvas(Modifier.fillMaxSize()) {
                val stroke = 3.dp.toPx()
                val inset = stroke / 2
                val arcSize = androidx.compose.ui.geometry.Size(size.width - stroke, size.height - stroke)
                val topLeft = androidx.compose.ui.geometry.Offset(inset, inset)
                drawArc(
                    color = Color.White.copy(alpha = 0.18f),
                    startAngle = -90f,
                    sweepAngle = 360f,
                    useCenter = false,
                    topLeft = topLeft,
                    size = arcSize,
                    style = Stroke(width = stroke, cap = StrokeCap.Round),
                )
                if (animatedProgress > 0.01f) {
                    drawArc(
                        color = Color.White.copy(alpha = 0.92f),
                        startAngle = -90f,
                        sweepAngle = 360f * animatedProgress,
                        useCenter = false,
                        topLeft = topLeft,
                        size = arcSize,
                        style = Stroke(width = stroke, cap = StrokeCap.Round),
                    )
                }
            }
            Icon(
                imageVector = Icons.Outlined.KeyboardArrowUp,
                contentDescription = "Back to top",
                tint = Color.White,
                modifier = Modifier.size(22.dp),
            )
        }
    }
}

/** The once-per-open banner: "<Title> is out today" (auto-dismiss ~4 s). */
@Composable
private fun AnnouncementBanner(
    message: String?,
    onConsumed: () -> Unit,
    modifier: Modifier = Modifier,
) {
    LaunchedEffect(message) {
        if (message != null) {
            delay(4000)
            onConsumed()
        }
    }
    AnimatedVisibility(
        visible = message != null,
        enter = slideInVertically(tween(250)) { -it } + fadeIn(tween(250)),
        exit = slideOutVertically(tween(250)) { -it } + fadeOut(tween(250)),
        modifier = modifier,
    ) {
        Text(
            text = message.orEmpty(),
            color = Color.Black,
            style = MaterialTheme.typography.labelLarge,
            fontWeight = FontWeight.Bold,
            modifier = Modifier
                .padding(horizontal = Spacing.lg, vertical = Spacing.sm)
                .clip(RoundedCornerShape(12.dp))
                .background(Color.White)
                .padding(horizontal = 16.dp, vertical = 10.dp),
        )
    }
}
