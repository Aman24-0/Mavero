package com.mavero.app.feature.discover

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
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
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowForward
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material.icons.outlined.Star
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
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.mavero.app.ui.components.MaveroImage
import com.mavero.app.ui.components.MediaCardData
import com.mavero.app.ui.theme.Spacing
import com.mavero.app.ui.theme.TextMuted

// ----------------------------------------------------------------------
// Rail header — eyebrow + title + "View all →".
// ----------------------------------------------------------------------

@Composable
fun DiscoverRailHeader(
    title: String,
    eyebrow: String,
    modifier: Modifier = Modifier,
    onViewAll: (() -> Unit)? = null,
) {
    Column(modifier = modifier.fillMaxWidth().padding(horizontal = Spacing.lg)) {
        Text(
            text = eyebrow,
            color = TextMuted,
            style = MaterialTheme.typography.labelSmall,
            letterSpacing = 1.2.sp,
        )
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                text = title,
                color = MaterialTheme.colorScheme.onSurface,
                fontSize = 19.sp,
                lineHeight = 24.sp,
                fontWeight = FontWeight.Bold,
                modifier = Modifier.weight(1f),
            )
            if (onViewAll != null) {
                Text(
                    text = "View all →",
                    color = TextMuted,
                    style = MaterialTheme.typography.labelMedium,
                    modifier = Modifier.clickable(onClick = onViewAll).padding(Spacing.xs),
                )
            }
        }
        Spacer(Modifier.height(Spacing.sm))
    }
}

// ----------------------------------------------------------------------
// Collection card — 2:3 poster ≈132×198, rating pill + play circle only
// (ROUND 2 items 12/13: the ••• menu and the MOVIE/SERIES tag are GONE),
// title + "2026 · Movie" meta below; optional OTT logo chip (item 15).
// ----------------------------------------------------------------------

/** The Discover rail's poster card — 132 dp wide (2:3, radius 14). */
val DiscoverCardWidth = 132.dp

@Composable
fun CollectionCard(
    item: MediaCardData,
    onClick: () -> Unit,
    onPlay: () -> Unit,
    modifier: Modifier = Modifier,
    /** ROUND 2 (item 15) — OTT app logo chip (bottom-left), New on OTT only. */
    providerLogoUrl: String? = null,
) {
    var focused by remember { mutableStateOf(false) }
    val shape = RoundedCornerShape(14.dp)
    // ROUND 3 (item 14) — a pressed scale state on the poster (≤120 ms).
    val pressSource = remember { MutableInteractionSource() }
    val pressed by pressSource.collectIsPressedAsState()
    val pressScale by animateFloatAsState(
        targetValue = if (pressed) 0.97f else 1f,
        animationSpec = tween(120),
        label = "card-press",
    )

    Column(modifier = modifier.width(DiscoverCardWidth)) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .aspectRatio(2f / 3f)
                .graphicsLayer {
                    scaleX = pressScale
                    scaleY = pressScale
                }
                .clip(shape)
                .background(MaterialTheme.colorScheme.surfaceContainer)
                .then(
                    if (focused) {
                        Modifier.border(2.dp, Color.White, shape)
                    } else {
                        Modifier.border(1.dp, com.mavero.app.ui.theme.Outline, shape)
                    }
                )
                .clickable(interactionSource = pressSource, indication = null, onClick = onClick)
                .onFocusChanged { focused = it.isFocused },
        ) {
            val poster = item.posterSmall.ifBlank { item.posterUrl }
            if (poster.isNotBlank()) {
                MaveroImage(
                    url = poster,
                    contentDescription = item.title,
                    modifier = Modifier.fillMaxSize(),
                )
            } else {
                Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.surfaceContainerHigh))
            }

            // ★ rating (top-right) — the card's only overlay tag.
            if (item.meta?.contains("·") == true) {
                val rating = item.meta.substringAfterLast("·").trim()
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .padding(6.dp)
                        .clip(RoundedCornerShape(6.dp))
                        .background(Color.Black.copy(alpha = 0.72f))
                        .padding(horizontal = 5.dp, vertical = 2.dp),
                ) {
                    Icon(
                        imageVector = Icons.Outlined.Star,
                        contentDescription = null,
                        tint = Color.White,
                        modifier = Modifier.size(10.dp),
                    )
                    Spacer(Modifier.width(2.dp))
                    Text(text = rating, color = Color.White, style = MaterialTheme.typography.labelSmall)
                }
            }

            // ROUND 2 (item 15) — the OTT app logo (bottom-left): only
            // on the New-on-OTT rail WITH a selected provider (that is when
            // the rail actually knows which app carries the title — the
            // mixed list does not, and per-card provider lookups would be
            // exactly the per-card network calls this page must never make).
            // ROUND 5 (A2) — the bordered chip is GONE (no background box,
            // no white border): just the logo on the poster, with a soft
            // radial dark vignette behind it so a light logo stays readable
            // on a bright poster — a radial gradient again, never a chip
            // with edges.
            if (providerLogoUrl != null) {
                Box(
                    modifier = Modifier
                        .align(Alignment.BottomStart)
                        .padding(6.dp)
                        .size(34.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Box(
                        modifier = Modifier
                            .size(34.dp)
                            .background(
                                Brush.radialGradient(
                                    colors = listOf(
                                        Color.Black.copy(alpha = 0.55f),
                                        Color.Black.copy(alpha = 0.25f),
                                        Color.Transparent,
                                    ),
                                ),
                            ),
                    )
                    MaveroImage(
                        url = providerLogoUrl,
                        contentDescription = "OTT app",
                        modifier = Modifier.size(24.dp),
                    )
                }
            }

            // White play circle (bottom-right).
            Box(
                modifier = Modifier
                    .align(Alignment.BottomEnd)
                    .padding(6.dp)
                    .size(30.dp)
                    .clip(CircleShape)
                    .background(Color.White)
                    .clickable(onClick = onPlay),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    imageVector = Icons.Outlined.PlayArrow,
                    contentDescription = "Play",
                    tint = Color.Black,
                    modifier = Modifier.size(18.dp),
                )
            }
        }
        Text(
            text = item.title,
            color = MaterialTheme.colorScheme.onSurface,
            style = MaterialTheme.typography.titleSmall,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.padding(top = 6.dp),
        )
        item.tagMeta?.let {
            Text(
                text = it,
                color = TextMuted,
                style = MaterialTheme.typography.bodySmall,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/** The little "•••" circle that fires the next theatre page when visible. */
@Composable
internal fun LoadMoreTrigger(onLoadMore: () -> Unit) {
    Box(
        modifier = Modifier
            .size(34.dp)
            .clip(CircleShape)
            .background(MaterialTheme.colorScheme.surfaceContainer)
            .border(1.dp, com.mavero.app.ui.theme.Outline, CircleShape)
            .clickable(onClick = onLoadMore),
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            imageVector = Icons.AutoMirrored.Outlined.ArrowForward,
            contentDescription = "Load more",
            tint = TextMuted,
            modifier = Modifier.size(16.dp),
        )
    }
}
