package com.mavero.app.feature.discover

import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Casino
import androidx.compose.material.icons.outlined.KeyboardArrowUp
import androidx.compose.material.icons.outlined.Notifications
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.mavero.app.ui.components.SkeletonRail
import com.mavero.app.ui.theme.Spacing

/**
 * DISCOVER REBUILD — the screen pieces the Discover page is composed from.
 * ROUND 2 changes:
 *  - the header is TRANSPARENT (it overlays the full-bleed hero) and sits a
 *    bit higher (item 1/14/2); the screen places it INSIDE the hero item so
 *    it scrolls away with the content (never sticky, item 2);
 *  - CollectionCard lost the ••• menu and the MOVIE/SERIES tag (items 12/13)
 *    and gained an optional OTT-logo chip (item 15, New on OTT only); the
 *    meta line carries the REAL type word (item 14, built in [DiscoverViewModel.toCard]);
 *  - the filter button lives at the END of the AI Ask row (item 9) — the
 *    separate type-chips row is GONE; Ask closes the keyboard (item 15→11);
 *  - the filter sheet scrolls ITSELF and keeps Apply/Clear in a sticky
 *    footer (item 10);
 *  - the AI result rail carries "View all →" (item 16);
 *  - NEW: the OTT app tabs (item 15), the theatre rail with its load-more
 *    trigger (item 17), the surprise mini sheet (item 20) and the ambient
 *    wash behind the page (item 13).
 *
 * Theme discipline: near-black + WHITE accent only — no orange/amber
 * anywhere. Every interactive element is clickable (D-pad focusable) and
 * keeps a visible focus ring.
 */

// ----------------------------------------------------------------------
// Header — TRANSPARENT overlay (no glass gradient); MAVERO mark + bell.
// The screen places it INSIDE the hero item so it scrolls away (item 2).
// ----------------------------------------------------------------------

@Composable
fun DiscoverHeader(modifier: Modifier = Modifier) {
    Row(
        modifier = modifier
            .fillMaxWidth()
            .statusBarsPadding()
            .padding(horizontal = Spacing.lg, vertical = Spacing.sm),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        // The app-icon mark: dark rounded square + white M (the launcher mark).
        Box(
            modifier = Modifier
                .size(30.dp)
                .clip(RoundedCornerShape(8.dp))
                .background(Color(0xFF12171B))
                .border(1.dp, Color.White.copy(alpha = 0.18f), RoundedCornerShape(8.dp)),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                text = "M",
                color = Color.White,
                fontSize = 15.sp,
                fontWeight = FontWeight.ExtraBold,
            )
        }
        Spacer(Modifier.width(Spacing.sm))
        Text(
            text = "MAVERO",
            color = Color.White,
            fontSize = 17.sp,
            fontWeight = FontWeight.ExtraBold,
            letterSpacing = 2.sp,
        )
        Spacer(Modifier.weight(1f))
        // Notification bell — no notification sheet exists yet, so the button
        // acknowledges with a tiny local popup (honest no-op, spec §1).
        var bellMenuOpen by remember { mutableStateOf(false) }
        Box(
            modifier = Modifier
                .size(38.dp)
                .clip(CircleShape)
                .background(Color.Black.copy(alpha = 0.45f))
                .border(1.dp, Color.White.copy(alpha = 0.22f), CircleShape)
                .clickable { bellMenuOpen = !bellMenuOpen },
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                imageVector = Icons.Outlined.Notifications,
                contentDescription = "Notifications",
                tint = Color.White,
                modifier = Modifier.size(20.dp),
            )
            androidx.compose.material3.DropdownMenu(expanded = bellMenuOpen, onDismissRequest = { bellMenuOpen = false }) {
                Text(
                    text = "You're all caught up.",
                    color = MaterialTheme.colorScheme.onSurface,
                    style = MaterialTheme.typography.bodySmall,
                    modifier = Modifier.padding(horizontal = Spacing.lg, vertical = Spacing.sm),
                )
            }
        }
    }
}

// ----------------------------------------------------------------------
// Floating actions (spec §6) — ROUND 3 (item 12): the Surprise me button
// is an ICON-ONLY FAB (the dice, same 46 dp height as the scroll-to-top)
// at the bottom-left. ROUND 3 (item 10): the scroll-to-top's outer ring is
// the SCROLL PROGRESS — it grows with scroll depth (full ring at the
// bottom, empty at the top) and animates smoothly.
// ----------------------------------------------------------------------

@Composable
fun DiscoverFloatingActions(
    showScrollTop: Boolean,
    /** 0 = top, 1 = bottom — the scroll-progress ring's fill (item 10). */
    scrollProgress: Float,
    onSurpriseMe: () -> Unit,
    onScrollTop: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Box(modifier = modifier.fillMaxSize()) {
        // ROUND 3 (item 12) — the icon-only dice FAB (bottom-left), the same
        // 46 dp circle as the scroll-to-top button.
        Box(
            modifier = Modifier
                .align(Alignment.BottomStart)
                .padding(horizontal = Spacing.lg, vertical = Spacing.md)
                .size(46.dp)
                .clip(CircleShape)
                .background(MaterialTheme.colorScheme.primary)
                .clickable(onClick = onSurpriseMe),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                imageVector = Icons.Outlined.Casino,
                contentDescription = "Surprise me",
                tint = Color.Black,
                modifier = Modifier.size(22.dp),
            )
        }
        if (showScrollTop) {
            // The ring (item 10) — a Canvas arc that fills with scroll depth
            // over a faint full-circle track, animated smoothly (200 ms).
            val animatedProgress by animateFloatAsState(
                targetValue = scrollProgress.coerceIn(0f, 1f),
                animationSpec = tween(200, easing = FastOutSlowInEasing),
                label = "scroll-ring",
            )
            Box(
                modifier = Modifier
                    .align(Alignment.BottomEnd)
                    .padding(horizontal = Spacing.lg, vertical = Spacing.md)
                    .size(46.dp)
                    .clip(CircleShape)
                    .background(Color.Black.copy(alpha = 0.58f))
                    .clickable(onClick = onScrollTop),
                contentAlignment = Alignment.Center,
            ) {
                androidx.compose.foundation.Canvas(Modifier.fillMaxSize()) {
                    val stroke = 3.dp.toPx()
                    val inset = stroke / 2
                    val arcSize = androidx.compose.ui.geometry.Size(size.width - stroke, size.height - stroke)
                    val topLeft = androidx.compose.ui.geometry.Offset(inset, inset)
                    // The faint track ring (the old static border, now the
                    // progress background).
                    drawArc(
                        color = Color.White.copy(alpha = 0.18f),
                        startAngle = -90f,
                        sweepAngle = 360f,
                        useCenter = false,
                        topLeft = topLeft,
                        size = arcSize,
                        style = androidx.compose.ui.graphics.drawscope.Stroke(width = stroke, cap = androidx.compose.ui.graphics.StrokeCap.Round),
                    )
                    // The progress arc — grows with scroll depth.
                    if (animatedProgress > 0.01f) {
                        drawArc(
                            color = Color.White.copy(alpha = 0.92f),
                            startAngle = -90f,
                            sweepAngle = 360f * animatedProgress,
                            useCenter = false,
                            topLeft = topLeft,
                            size = arcSize,
                            style = androidx.compose.ui.graphics.drawscope.Stroke(width = stroke, cap = androidx.compose.ui.graphics.StrokeCap.Round),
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
}

// ----------------------------------------------------------------------
// ROUND 2 (item 13) + ROUND 4 (item 7) — the AMBIENT WASH behind the page:
// the active hero backdrop's dominant colour, darkened (see
// [sampleAmbientColor]), as ONE long, gentle vertical gradient across the
// FULL page height (the old gradient collapsed to the base background by
// ~42 % of the screen, leaving pure black below). The wash is a FIXED
// layer behind the content — it never scrolls with the list and sits
// behind every card, so card backgrounds are never tinted by it. The
// colour is animated on slide change (the animation lives at the screen —
// the same animated colour drives the hero's bottom fade, item 1, so the
// two layers stay perfectly in sync).
// ----------------------------------------------------------------------

/**
 * ROUND 4 (items 1/7) — the wash's alpha where the hero's bottom edge meets
 * the page (the hero ends ~58 % down the screen — between the 55 % and 80 %
 * stops, ≈ 0.14). The hero's bottom fade ends in the SAME composited colour
 * so the hero → page transition is seamless (no dark step at the edge).
 */
internal const val AMBIENT_ALPHA_AT_HERO_EDGE = 0.14f

/**
 * The page colour at the hero's bottom edge: the app background with the
 * ambient wash composited over it at [AMBIENT_ALPHA_AT_HERO_EDGE] — the
 * exact colour the page shows just below the hero. The hero's bottom fade
 * ends in THIS colour (item 1: the fade must end exactly where the page
 * background begins — no hard line; item 7: it must end in the ambient).
 */
internal fun ambientPageEdgeColor(ambient: Color): Color =
    androidx.compose.ui.graphics.lerp(com.mavero.app.ui.theme.Background, ambient, AMBIENT_ALPHA_AT_HERO_EDGE)

/** The wash stops (item 7): 0.45 @ 0% → 0.30 @ 25% → 0.16 @ 55% → 0.07 @
 *  80% → 0 @ 100% of the FULL page height. */
@Composable
fun DiscoverAmbientWash(color: Color, modifier: Modifier = Modifier) {
    Box(
        modifier = modifier
            .fillMaxSize()
            .background(
                androidx.compose.ui.graphics.Brush.verticalGradient(
                    0f to color.copy(alpha = 0.45f),
                    0.25f to color.copy(alpha = 0.30f),
                    0.55f to color.copy(alpha = 0.16f),
                    0.80f to color.copy(alpha = 0.07f),
                    1f to color.copy(alpha = 0f),
                ),
            ),
    )
}

// ----------------------------------------------------------------------
// Skeletons — hero + two rails.
// ----------------------------------------------------------------------

@Composable
fun SkeletonDiscover(heroHeight: Dp) {
    Column(Modifier.fillMaxSize()) {
        com.mavero.app.ui.components.ShimmerBox(
            modifier = Modifier
                .fillMaxWidth()
                .height(heroHeight),
            cornerRadius = 0.dp,
        )
        Spacer(Modifier.height(Spacing.xl))
        SkeletonRail()
        SkeletonRail()
    }
}
