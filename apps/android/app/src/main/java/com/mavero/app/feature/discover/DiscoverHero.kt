package com.mavero.app.feature.discover

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.mavero.app.ui.components.MaveroImage
import com.mavero.app.ui.theme.Spacing
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch

/**
 * DISCOVER REBUILD (spec §2) — the HERO carousel:
 *  - full-bleed, ~58 % of the screen height (the caller passes the height);
 *  - backdrop art (the DTO's small backdrop variant → never a full-size
 *    decode) with a gradient into the page background at the bottom;
 *  - INSIDE the slide, bottom-aligned: uppercase title (30 sp, extra-bold,
 *    2 lines max), the dot-separated meta line (Movie · Sci-Fi · 2h 34m ·
 *    2026), a row with the outlined status chip (THEATRICAL / ONGOING /
 *    ENDED) + the IMDb-style ★ rating, the DOTS under those badges (active
 *    dot = white pill), and the Play (white pill) + See More (glass pill)
 *    buttons at its bottom (owner: "buttons slide ke andar bottom me rahe");
 *  - auto-advances every ~5 s (paused while dragging), swipeable, dots
 *    tappable.
 */
@Composable
fun DiscoverHeroCarousel(
    hero: List<DiscoverViewModel.HeroSlide>,
    heroHeight: Dp,
    onPlay: (DiscoverViewModel.HeroSlide) -> Unit,
    onDetails: (DiscoverViewModel.HeroSlide) -> Unit,
    modifier: Modifier = Modifier,
) {
    if (hero.isEmpty()) return
    val pagerState = rememberPagerState(pageCount = { hero.size })
    val scope = rememberCoroutineScope()

    // Auto-advance every ~5 s — paused whenever the user is dragging or a page
    // animation is running; restarts when the pager settles.
    LaunchedEffect(pagerState, hero.size) {
        snapshotFlow { pagerState.isScrollInProgress }
            .collectLatest { dragging ->
                if (!dragging) {
                    delay(AUTO_ADVANCE_MS)
                    if (hero.isNotEmpty()) {
                        val next = (pagerState.currentPage + 1) % hero.size
                        runCatching { pagerState.animateScrollToPage(next) }
                    }
                }
            }
    }

    HorizontalPager(
        state = pagerState,
        modifier = modifier.fillMaxWidth(),
    ) { page ->
        HeroSlideContent(
            slide = hero[page],
            heroHeight = heroHeight,
            dots = {
                HeroDots(
                    count = hero.size,
                    current = pagerState.currentPage,
                    onDotClick = { index -> scope.launch { pagerState.animateScrollToPage(index) } },
                )
            },
            onPlay = { onPlay(hero[page]) },
            onDetails = { onDetails(hero[page]) },
        )
    }
}

@Composable
private fun HeroSlideContent(
    slide: DiscoverViewModel.HeroSlide,
    heroHeight: Dp,
    dots: @Composable () -> Unit,
    onPlay: () -> Unit,
    onDetails: () -> Unit,
) {
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .height(heroHeight)
            .background(MaterialTheme.colorScheme.surfaceContainer),
    ) {
        // Backdrop art — the SMALL variant (R5.3: never a full-size decode).
        val imageUrl = slide.dto.backdropSmall
            ?.takeIf { it.isNotBlank() }
            ?: slide.dto.backdrop.ifBlank { slide.dto.posterSmall ?: slide.dto.poster }
        MaveroImage(
            url = imageUrl,
            contentDescription = slide.card.title,
            modifier = Modifier.fillMaxSize(),
        )

        // Bottom-aligned block: title → meta → chip+rating → dots → buttons.
        Column(
            modifier = Modifier
                .align(Alignment.BottomStart)
                .fillMaxWidth()
                .background(
                    Brush.verticalGradient(
                        listOf(Color.Transparent, Color.Black.copy(alpha = 0.72f), Color.Black.copy(alpha = 0.94f)),
                    ),
                )
                .padding(horizontal = Spacing.lg)
                .padding(bottom = Spacing.lg, top = 48.dp),
            verticalArrangement = Arrangement.spacedBy(Spacing.sm),
        ) {
            Text(
                text = slide.card.title.uppercase(),
                color = Color.White,
                fontSize = 30.sp,
                lineHeight = 34.sp,
                fontWeight = FontWeight.ExtraBold,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                text = slide.dto.heroMetaLine(),
                color = Color.White.copy(alpha = 0.78f),
                style = MaterialTheme.typography.bodySmall,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Spacing.sm),
            ) {
                slide.statusChip?.let { chip ->
                    HeroStatusChip(label = chip)
                }
                slide.dto.rating.takeIf { it > 0.0 }?.let { rating ->
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(
                            text = "★",
                            color = Color.White,
                            style = MaterialTheme.typography.labelMedium,
                        )
                        Spacer(Modifier.width(3.dp))
                        Text(
                            text = String.format(java.util.Locale.ROOT, "%.1f", rating),
                            color = Color.White,
                            style = MaterialTheme.typography.labelMedium,
                            fontWeight = FontWeight.SemiBold,
                        )
                    }
                }
            }

            // Dots — under the badges, active = white pill.
            dots()

            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                HeroPillButton(label = "Play", filled = true, onClick = onPlay)
                HeroPillButton(label = "See More", filled = false, onClick = onDetails)
            }
        }
    }
}

/** The outlined status chip (THEATRICAL / ONGOING / ENDED). */
@Composable
private fun HeroStatusChip(label: String) {
    Text(
        text = label,
        color = Color.White,
        style = MaterialTheme.typography.labelSmall,
        modifier = Modifier
            .clip(RoundedCornerShape(6.dp))
            .border(1.dp, Color.White.copy(alpha = 0.55f), RoundedCornerShape(6.dp))
            .padding(horizontal = 8.dp, vertical = 3.dp),
    )
}

/** Dots indicator — active dot = white pill, others small grey dots; tappable. */
@Composable
private fun HeroDots(count: Int, current: Int, onDotClick: (Int) -> Unit) {
    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        repeat(count) { index ->
            val selected = index == current
            Box(
                modifier = Modifier
                    .size(width = if (selected) 18.dp else 6.dp, height = 6.dp)
                    .clip(CircleShape)
                    .background(if (selected) Color.White else Color.White.copy(alpha = 0.35f))
                    .clickable { onDotClick(index) },
            )
        }
    }
}

/** Play (white pill) / See More (glass pill) — INSIDE the slide, at its bottom. */
@Composable
private fun HeroPillButton(label: String, filled: Boolean, onClick: () -> Unit) {
    Text(
        text = label,
        color = if (filled) MaterialTheme.colorScheme.onPrimary else Color.White,
        style = MaterialTheme.typography.labelLarge,
        fontWeight = FontWeight.SemiBold,
        modifier = Modifier
            .clip(RoundedCornerShape(999.dp))
            .background(if (filled) MaterialTheme.colorScheme.primary else Color.Black.copy(alpha = 0.45f))
            .then(
                if (filled) {
                    Modifier
                } else {
                    Modifier.border(1.dp, Color.White.copy(alpha = 0.35f), RoundedCornerShape(999.dp))
                }
            )
            .clickable(onClick = onClick)
            .padding(horizontal = 20.dp, vertical = 10.dp),
    )
}

/**
 * The hero meta line — "Movie · Sci-Fi · 2h 34m · 2026", dot-separated from
 * the DTO's own fields (type label · first genre · runtime · year). The
 * server's runtime string is already display-shaped ("2h 34m" / "2 seasons").
 */
fun com.mavero.app.data.network.dto.MediaListItemDto.heroMetaLine(): String {
    val typeLabel = when {
        isAnime == true -> "Anime"
        type == "series" -> "Series"
        else -> "Movie"
    }
    return listOfNotNull(
        typeLabel,
        genres.firstOrNull()?.takeIf { it.isNotBlank() },
        runtime.takeIf { it.isNotBlank() },
        year.takeIf { it > 0 }?.toString(),
    ).joinToString("  ·  ")
}

private const val AUTO_ADVANCE_MS = 5_000L
