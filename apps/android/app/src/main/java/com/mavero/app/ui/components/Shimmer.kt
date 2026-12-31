package com.mavero.app.ui.components

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.mavero.app.ui.theme.Rail
import com.mavero.app.ui.theme.Spacing

/**
 * R3.1 (POLISH) — skeleton SHIMMER loading states (pure Compose, no library).
 * Every content screen loads as skeletons instead of a bare spinner:
 * rails, the detail hero, episode rows, the search grid, upcoming rows.
 *
 * The shimmer is a translating diagonal gradient over the muted surface
 * color — quiet, on-brand, and readable as "content is coming".
 */

/** A shimmering rounded box — the atom every skeleton is built from. */
@Composable
fun ShimmerBox(modifier: Modifier = Modifier, cornerRadius: Dp = 8.dp) {
    Box(
        modifier = modifier
            .clip(RoundedCornerShape(cornerRadius))
            .shimmerBackground(),
    )
}

private fun Modifier.shimmerBackground(): Modifier = composed {
    val baseColor = MaterialTheme.colorScheme.surfaceContainer
    val highlightColor = MaterialTheme.colorScheme.surfaceContainerHigh
    val transition = rememberInfiniteTransition(label = "mavero-shimmer")
    val progress by transition.animateFloat(
        initialValue = 0f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 1200, easing = LinearEasing),
            repeatMode = RepeatMode.Restart,
        ),
        label = "mavero-shimmer-progress",
    )
    val startX = -400f + (progress * 1400f)
    background(
        Brush.linearGradient(
            colors = listOf(baseColor, highlightColor, baseColor),
            start = Offset(startX, 0f),
            end = Offset(startX + 400f, 260f),
        ),
    )
}

/** A rail placeholder: a row of shimmering poster cards (title line under each). */
@Composable
fun SkeletonRail(cards: Int = 4, modifier: Modifier = Modifier) {
    Column(modifier = modifier.fillMaxWidth()) {
        ShimmerBox(
            modifier = Modifier
                .padding(horizontal = Spacing.lg)
                .width(150.dp)
                .height(20.dp),
            cornerRadius = 6.dp,
        )
        Spacer(Modifier.height(Spacing.md))
        LazyRow(
            contentPadding = PaddingValues(horizontal = Spacing.lg),
            horizontalArrangement = Arrangement.spacedBy(Rail.itemGap),
        ) {
            items(cards) {
                SkeletonPosterCard()
            }
        }
    }
}

@Composable
fun SkeletonPosterCard(modifier: Modifier = Modifier.width(Rail.cardWidth)) {
    Column(modifier = modifier) {
        ShimmerBox(modifier = Modifier.fillMaxWidth().aspectRatio(2f / 3f), cornerRadius = 10.dp)
        Spacer(Modifier.height(Spacing.xs + 2.dp))
        ShimmerBox(modifier = Modifier.fillMaxWidth().height(12.dp), cornerRadius = 4.dp)
        Spacer(Modifier.height(4.dp))
        ShimmerBox(modifier = Modifier.width(64.dp).height(10.dp), cornerRadius = 4.dp)
    }
}

/** The detail hero placeholder: 16:9 artwork + the poster/meta rows below it. */
@Composable
fun SkeletonDetailHero(modifier: Modifier = Modifier) {
    Column(modifier = modifier.fillMaxWidth()) {
        ShimmerBox(modifier = Modifier.fillMaxWidth().aspectRatio(16f / 9f), cornerRadius = 0.dp)
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(Spacing.lg),
            horizontalArrangement = Arrangement.spacedBy(Spacing.md),
        ) {
            ShimmerBox(modifier = Modifier.width(110.dp).aspectRatio(2f / 3f), cornerRadius = 10.dp)
            Column(modifier = Modifier.weight(1f)) {
                ShimmerBox(modifier = Modifier.fillMaxWidth().height(22.dp), cornerRadius = 6.dp)
                Spacer(Modifier.height(Spacing.sm))
                ShimmerBox(modifier = Modifier.fillMaxWidth(0.7f).height(14.dp), cornerRadius = 4.dp)
                Spacer(Modifier.height(Spacing.sm))
                ShimmerBox(modifier = Modifier.fillMaxWidth(0.5f).height(14.dp), cornerRadius = 4.dp)
            }
        }
    }
}

/** Episode-row placeholders (still + two text lines each). */
@Composable
fun SkeletonEpisodeRows(rows: Int = 3, modifier: Modifier = Modifier) {
    Column(modifier = modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Spacing.md)) {
        repeat(rows) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = Spacing.lg),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                ShimmerBox(modifier = Modifier.width(96.dp).aspectRatio(16f / 9f), cornerRadius = 8.dp)
                Spacer(Modifier.width(Spacing.md))
                Column(Modifier.weight(1f)) {
                    ShimmerBox(modifier = Modifier.fillMaxWidth().height(14.dp), cornerRadius = 4.dp)
                    Spacer(Modifier.height(6.dp))
                    ShimmerBox(modifier = Modifier.fillMaxWidth(0.8f).height(12.dp), cornerRadius = 4.dp)
                }
            }
        }
    }
}

/** Search-grid placeholders (3 columns of poster cards). */
@Composable
fun SkeletonPosterGrid(columns: Int = 3, rows: Int = 2, modifier: Modifier = Modifier) {
    Column(modifier = modifier.fillMaxWidth().padding(horizontal = Spacing.lg)) {
        repeat(rows) {
            Row(
                modifier = Modifier.fillMaxWidth().padding(bottom = Spacing.md),
                horizontalArrangement = Arrangement.spacedBy(Spacing.md),
            ) {
                repeat(columns) {
                    Box(Modifier.weight(1f)) { SkeletonPosterCard(modifier = Modifier.fillMaxWidth()) }
                }
            }
        }
    }
}

/** Upcoming-row placeholders (small poster + text lines). */
@Composable
fun SkeletonUpcomingRows(rows: Int = 4, modifier: Modifier = Modifier) {
    Column(modifier = modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Spacing.md)) {
        repeat(rows) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = Spacing.lg),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                ShimmerBox(modifier = Modifier.width(64.dp).aspectRatio(2f / 3f), cornerRadius = 8.dp)
                Spacer(Modifier.width(Spacing.md))
                Column(Modifier.weight(1f)) {
                    ShimmerBox(modifier = Modifier.fillMaxWidth(0.75f).height(14.dp), cornerRadius = 4.dp)
                    Spacer(Modifier.height(6.dp))
                    ShimmerBox(modifier = Modifier.width(110.dp).height(12.dp), cornerRadius = 4.dp)
                }
                ShimmerBox(modifier = Modifier.size(20.dp), cornerRadius = 4.dp)
            }
        }
    }
}

/** A small circular avatar placeholder (the cast rail). */
@Composable
fun SkeletonAvatar(size: Dp, modifier: Modifier = Modifier) {
    ShimmerBox(modifier = modifier.size(size), cornerRadius = 0.dp)
}
