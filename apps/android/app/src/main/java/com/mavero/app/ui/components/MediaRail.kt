package com.mavero.app.ui.components

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import com.mavero.app.ui.theme.Rail
import com.mavero.app.ui.theme.SectionGap
import com.mavero.app.ui.theme.Spacing

/**
 * A titled horizontal row of [PosterCard]s — the same rail pattern the web
 * Discover page uses. R3.1 (POLISH): it is built from the shared design
 * system (SectionHeader + PosterCard, 116 dp cards, 12 dp item gap, 24 dp
 * section gap).
 */
@Composable
fun MediaRail(
    title: String,
    items: List<MediaCardData>,
    onItemClick: (MediaCardData) -> Unit,
    modifier: Modifier = Modifier,
    onSeeAll: (() -> Unit)? = null,
) {
    if (items.isEmpty()) return

    Column(modifier = modifier.fillMaxWidth()) {
        SectionHeader(title = title, onSeeAll = onSeeAll)
        LazyRow(
            contentPadding = PaddingValues(horizontal = Spacing.lg),
            horizontalArrangement = Arrangement.spacedBy(Rail.itemGap),
            verticalAlignment = Alignment.Top,
        ) {
            items(items, key = { it.id }) { item ->
                PosterCard(
                    title = item.title,
                    posterUrl = item.posterUrl,
                    posterSmallUrl = item.posterSmall,
                    meta = item.meta,
                    onClick = { onItemClick(item) },
                    modifier = Modifier.width(Rail.cardWidth),
                )
            }
        }
        Spacer(Modifier.height(SectionGap))
    }
}

/** Render-agnostic card payload so every screen can feed [MediaRail]/[PosterCard]. */
data class MediaCardData(
    val id: String,
    val title: String,
    val posterUrl: String,
    /** R5.3 — the small poster variant (rail cards decode THIS, not [posterUrl]). */
    val posterSmall: String = "",
    /** Wide image, used by hero surfaces; falls back to [posterUrl]. */
    val backdropUrl: String = "",
    val meta: String?,
    /**
     * DISCOVER REBUILD — the "2026 · Movie" / "2021 · Series" / "2025 ·
     * Anime Series" line under the collection cards (round 2: the REAL type
     * word, never the server's "Feature length" placeholder; null on
     * payloads that never built it — every other screen keeps rendering
     * [meta]).
     */
    val tagMeta: String? = null,
    /** Navigation identity: the detail route type ("movie" | "series" | "anime"). */
    val type: String,
    /** Navigation identity: the numeric TMDB id. */
    val tmdbId: String,
    /**
     * ROUND 3 (item 8) — the title's overview (the list DTO's description),
     * for the Surprise mini-sheet's 2–3-line blurb. Null on payloads that
     * never carried one; never rendered on the poster cards themselves.
     */
    val overview: String? = null,
)
