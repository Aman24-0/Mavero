package com.mavero.app.ui.components

import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.gestures.animateScrollBy
import androidx.compose.foundation.lazy.LazyListState

/**
 * R6 (POLISH 6.3) — the ONE smooth, BOUNDED scroll-to-top for every page
 * (Discover, Upcoming; shared here so any LazyColumn/LazyGrid can adopt it):
 *
 *  - far from the top (index > [JUMP_INDEX]) → an instant `scrollToItem`
 *    jump to a NEAR-TOP item (no multi-thousand-pixel animation — the old
 *    `animateScrollToItem(0)` from deep in the list was the jank), then;
 *  - one SHORT animated leg finishes the job (~450 ms ease over the remaining
 *    offset) instead of a long unbounded tween.
 *
 * The two legs never run concurrently (the second cancels the first if a
 * new tap arrives mid-scroll — launch/cancel via the calling scope's job).
 */
suspend fun LazyListState.smoothScrollToTop() {
    if (firstVisibleItemIndex > JUMP_INDEX) {
        scrollToItem(NEAR_TOP_INDEX)
    }
    if (firstVisibleItemIndex == 0) {
        // Within the first item — tween the partial offset (bounded, short).
        animateScrollBy(
            -firstVisibleItemScrollOffset.toFloat(),
            tween(durationMillis = ANIM_MS, easing = FastOutSlowInEasing),
        )
    } else {
        // A few items remain — a short animated hop to item 0 (bounded).
        animateScrollToItem(0)
    }
}

/** 0 = top, 1 = bottom over the not-yet-visible items (the ring's fill). */
fun LazyListState.scrollProgressFraction(): Float {
    val info = layoutInfo
    val visible = info.visibleItemsInfo
    if (info.totalItemsCount <= 1 || visible.isEmpty()) return 0f
    val first = visible.first()
    val itemSize = first.size.coerceAtLeast(1).toFloat()
    val scrolled = first.index + (-first.offset.toFloat() / itemSize)
    val denominator = (info.totalItemsCount - visible.size).coerceAtLeast(1)
    return (scrolled / denominator).coerceIn(0f, 1f)
}

private const val JUMP_INDEX = 6
private const val NEAR_TOP_INDEX = 4
private const val ANIM_MS = 450
