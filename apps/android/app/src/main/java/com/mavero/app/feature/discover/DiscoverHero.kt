package com.mavero.app.feature.discover

import android.graphics.BitmapFactory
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
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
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
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.palette.graphics.Palette
import com.mavero.app.ui.components.MaveroImage
import com.mavero.app.ui.theme.Spacing
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * DISCOVER REBUILD (spec §2) + ROUND 2 — the HERO carousel, the premium
 * (Nuvio-style) pass:
 *  - the backdrop starts at y = 0 (the caller makes the page full-bleed —
 *    no top padding, the header overlays it);
 *  - INSIDE the slide, bottom-CENTERED and calm (item 3): the TMDB title
 *    LOGO (Coil, max height 72 dp, centred — item 2) with the styled-text
 *    fallback ONLY when the logo is null, ONE meta line (item 4: type ·
 *    first genre · REAL runtime from the detail payload · year — never the
 *    server's "Feature length"), the outlined status chip + ★ rating, and
 *    the Play (white pill) / See More (glass pill) buttons;
 *  - the DOTS sit BELOW the hero image, in the page area, centred (item 5)
 *    — active dot = white pill, others small grey dots, tappable;
 *  - auto-advance every ~5 s that ACTUALLY advances (item 6): a plain loop
 *    that waits for the drag to finish, delays, then animates — the old
 *    snapshotFlow+collectLatest version cancelled its own
 *    animateScrollToPage mid-flight every cycle (the scroll start cancelled
 *    the coroutine that was running it), which is why the carousel never
 *    moved. Infinite loop: last → first.
 */
@Composable
fun DiscoverHeroCarousel(
    hero: List<HeroSlide>,
    heroHeight: Dp,
    heroExtras: Map<String, HeroExtras>,
    /** The animated ambient colour — drives the bottom fade (item 1). */
    ambientColor: Color,
    onActivePage: (HeroSlide) -> Unit,
    onAmbientColor: (Int?) -> Unit,
    onPlay: (HeroSlide) -> Unit,
    onDetails: (HeroSlide) -> Unit,
    modifier: Modifier = Modifier,
) {
    if (hero.isEmpty()) return
    val pagerState = rememberPagerState(pageCount = { hero.size })
    val scope = rememberCoroutineScope()

    // Auto-advance — the FIX for "never auto-advances" (item 6). A plain
    // loop: wait until no drag is in flight → 5 s → advance (last → first).
    // Dragging during the delay simply skips one beat (re-checked before
    // the animate); the pager's own drag cancels a mid-flight animate
    // WITHOUT killing this loop.
    LaunchedEffect(pagerState, hero.size) {
        while (true) {
            snapshotFlow { pagerState.isScrollInProgress }.first { !it }
            delay(AUTO_ADVANCE_MS)
            if (hero.isEmpty()) break
            if (!pagerState.isScrollInProgress) {
                val next = (pagerState.currentPage + 1).mod(hero.size)
                runCatching { pagerState.animateScrollToPage(next) }
            }
        }
    }

    // The ACTIVE slide drives the hero extras (logo + real runtime, item 2/4)
    // and the ambient wash (item 13) — one callback to the screen/VM.
    LaunchedEffect(pagerState, hero) {
        snapshotFlow { pagerState.currentPage }.collectLatest { index ->
            val slide = hero.getOrNull(index) ?: return@collectLatest
            onActivePage(slide)
            val url = slide.dto.backdropSmall?.takeIf { it.isNotBlank() }
                ?: slide.dto.backdrop.ifBlank { slide.dto.posterSmall ?: slide.dto.poster }
            onAmbientColor(sampleAmbientColor(url))
        }
    }

    Column(modifier = modifier.fillMaxWidth()) {
        HorizontalPager(
            state = pagerState,
            modifier = Modifier.fillMaxWidth(),
        ) { page ->
            // ROUND 3 (item 14) — the card-swap feel: each slide scales from
            // 0.94 → 1, fades in and rotates slightly as it settles into
            // place. R6 (POLISH 6.2) — the page offset is read INSIDE the
            // graphicsLayer lambda (DRAW phase): dragging a frame only
            // re-runs the layer block, never recomposes the visible pages
            // (the old composition-level `pageOffset` value recomposed every
            // visible slide per drag frame).
            Box(
                modifier = Modifier.graphicsLayer {
                    val pageOffset = (pagerState.currentPage - page) + pagerState.currentPageOffsetFraction
                    val normalized = pageOffset.coerceIn(-1f, 1f)
                    val absOffset = kotlin.math.abs(normalized)
                    alpha = 1f - (absOffset * 0.45f)
                    val scale = 1f - (absOffset * 0.06f)
                    scaleX = scale
                    scaleY = scale
                    rotationZ = normalized * -1.6f
                },
            ) {
                HeroSlideContent(
                    slide = hero[page],
                    heroHeight = heroHeight,
                    extras = heroExtras[hero[page].dto.id],
                    ambientColor = ambientColor,
                    onPlay = { onPlay(hero[page]) },
                    onDetails = { onDetails(hero[page]) },
                )
            }
        }

        // Dots BELOW the hero image (item 5) — page area, centred, tappable.
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(top = Spacing.sm),
            horizontalArrangement = Arrangement.Center,
        ) {
            HeroDots(
                count = hero.size,
                current = pagerState.currentPage,
                onDotClick = { index -> scope.launch { pagerState.animateScrollToPage(index) } },
            )
        }
    }
}

@Composable
private fun HeroSlideContent(
    slide: HeroSlide,
    heroHeight: Dp,
    extras: HeroExtras?,
    ambientColor: Color,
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

        // ROUND 4 (item 1) — the LIGHT legibility scrim: a short ~140 dp
        // gradient behind the text block, max alpha 0.35. The content
        // column's own heavy gradient (Transparent → Black 0.66 → 0.92 —
        // the "inner dark shadow" band inside the poster) is GONE; this
        // scrim keeps the text readable without ever reading as a band.
        Box(
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .fillMaxWidth()
                .height(140.dp)
                .background(
                    Brush.verticalGradient(
                        listOf(Color.Transparent, Color.Black.copy(alpha = 0.35f)),
                    ),
                ),
        )

        // Top scrim — keeps the transparent overlay header readable over
        // bright art (item 1: the header is transparent, so the slide owns
        // the legibility).
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(120.dp)
                .background(
                    Brush.verticalGradient(
                        listOf(Color.Black.copy(alpha = 0.42f), Color.Transparent),
                    ),
                ),
        )

        // The SINGLE, taller bottom fade (item 1) — drawn OVER the scrim so
        // its last stop fully owns the bottom edge: Transparent → the slide's
        // ambient colour (alpha 0.55) → the page colour at the hero's edge
        // (ambient composited over #050708, [ambientPageEdgeColor]). The fade
        // ends exactly where the page background begins — no hard line, and
        // the wash below continues in the same colour (item 7). The text
        // column draws AFTER it, so the buttons never dim under the fade.
        Box(
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .fillMaxWidth()
                .height(130.dp)
                .background(
                    Brush.verticalGradient(
                        0f to Color.Transparent,
                        0.5f to ambientColor.copy(alpha = 0.55f),
                        1f to ambientPageEdgeColor(ambientColor),
                    ),
                ),
        )

        // Bottom-aligned block — logo/title · ONE meta line · chip + rating ·
        // buttons (item 3: icon + label). Everything CENTRED: the calm
        // premium composition. NO background of its own (item 1 — the
        // legibility scrim + the bottom fade behind it do the work).
        Column(
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .fillMaxWidth()
                .padding(horizontal = Spacing.lg)
                .padding(bottom = Spacing.lg, top = 56.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(Spacing.sm),
        ) {
            // The title LOGO (item 2) — the TMDB transparent PNG, max 72 dp,
            // centred; the styled text title ONLY when the logo is null.
            val logoUrl = extras?.logoUrl
            if (logoUrl != null) {
                MaveroImage(
                    url = logoUrl,
                    contentDescription = slide.card.title,
                    contentScale = ContentScale.Fit,
                    modifier = Modifier
                        .fillMaxWidth(0.72f)
                        .heightIn(max = 72.dp),
                )
            } else {
                Text(
                    text = slide.card.title.uppercase(),
                    color = Color.White,
                    fontSize = 30.sp,
                    lineHeight = 34.sp,
                    fontWeight = FontWeight.ExtraBold,
                    textAlign = TextAlign.Center,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }

            // ONE meta line — Movie · Sci-Fi · 2h 34m · 2026 (item 4: the REAL
            // runtime from the detail payload; "Feature length" never prints).
            Text(
                text = slide.dto.heroMetaLine(extras?.runtime),
                color = Color.White.copy(alpha = 0.78f),
                style = MaterialTheme.typography.bodySmall,
                textAlign = TextAlign.Center,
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

            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                HeroPillButton(label = "Play", filled = true, icon = Icons.Outlined.PlayArrow, onClick = onPlay)
                HeroPillButton(label = "See More", filled = false, icon = Icons.Outlined.Info, onClick = onDetails)
            }
        }

        // ROUND 4 (item 1) — the OLD 64 dp fade box (Transparent →
        // Background) is GONE — the single 130 dp ambient fade above owns
        // the bottom edge, and the dots below the hero stay clear of it.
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

/** Play (white pill) / See More (glass pill) — INSIDE the slide, at its
 *  bottom. ROUND 3 (item 3): an ICON beside the label — same pill size,
 *  same shape, icon + text aligned; the Play pill gets the play triangle,
 *  See More the info glyph. */
@Composable
private fun HeroPillButton(label: String, filled: Boolean, icon: ImageVector, onClick: () -> Unit) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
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
            .padding(horizontal = 18.dp, vertical = 10.dp),
    ) {
        Icon(
            imageVector = icon,
            contentDescription = null,
            tint = if (filled) MaterialTheme.colorScheme.onPrimary else Color.White,
            modifier = Modifier.size(14.dp),
        )
        Spacer(Modifier.width(6.dp))
        Text(
            text = label,
            color = if (filled) MaterialTheme.colorScheme.onPrimary else Color.White,
            style = MaterialTheme.typography.labelLarge,
            fontWeight = FontWeight.SemiBold,
        )
    }
}

/**
 * The hero meta line — "Movie · Sci-Fi · 2h 34m · 2026", dot-separated from
 * the DTO's own fields (type label · first genre · runtime · year). The
 * runtime is the DETAIL payload's real value (item 4) — when it has not
 * arrived yet the line simply omits it; the server's "Feature length"
 * placeholder NEVER prints.
 */
fun com.mavero.app.data.network.dto.MediaListItemDto.heroMetaLine(realRuntime: String?): String {
    val typeLabel = when {
        isAnime == true -> "Anime"
        type == "series" -> "Series"
        else -> "Movie"
    }
    return listOfNotNull(
        typeLabel,
        genres.firstOrNull()?.takeIf { it.isNotBlank() },
        realRuntime,
        year.takeIf { it > 0 }?.toString(),
    ).joinToString("  ·  ")
}

/** One shared client for the tiny ambient fetches (a few KB each). */
private val ambientHttpClient by lazy { okhttp3.OkHttpClient() }

/**
 * ROUND 2 (item 13) — the ambient colour: the backdrop's dominant colour,
 * pushed DARK (saturation ≤ 0.45, brightness ≤ 0.22) so the wash behind the
 * page stays subtle and premium — never bright, never muddy. Sampled from a
 * w92-sized TMDB variant (a few KB — the size segment of the served URL is
 * rewritten, so no full-size decode); any failure → null (the wash simply
 * keeps the base background).
 */
suspend fun sampleAmbientColor(imageUrl: String): Int? = withContext(Dispatchers.IO) {
    runCatching {
        val tinyUrl = imageUrl.replace(Regex("/(w\\d+|h\\d+|original)/"), "/w92/")
        val request = okhttp3.Request.Builder().url(tinyUrl).build()
        ambientHttpClient.newCall(request).execute().use { response ->
            if (!response.isSuccessful) return@runCatching null
            val bytes = response.body?.bytes() ?: return@runCatching null
            val bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
                ?: return@runCatching null
            val palette = Palette.from(bitmap).maximumColorCount(16).generate()
            val swatch = palette.vibrantSwatch
                ?: palette.darkVibrantSwatch
                ?: palette.mutedSwatch
                ?: palette.darkMutedSwatch
                ?: palette.dominantSwatch
                ?: return@runCatching null
            val hsv = FloatArray(3)
            android.graphics.Color.colorToHSV(swatch.rgb, hsv)
            hsv[1] = hsv[1].coerceAtMost(0.45f)
            hsv[2] = hsv[2].coerceAtMost(0.22f)
            android.graphics.Color.HSVToColor(hsv)
        }
    }.getOrNull()
}

private const val AUTO_ADVANCE_MS = 5_000L
