package com.mavero.app.ui.components

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

/**
 * ANDROID PHASE 2 (C1) — a titled horizontal row of [MediaCard]s, the same
 * rail pattern the web Discover page uses.
 */
@Composable
fun MediaRail(
    title: String,
    items: List<MediaCardData>,
    onItemClick: (MediaCardData) -> Unit,
    modifier: Modifier = Modifier,
) {
    if (items.isEmpty()) return

    Column(modifier = modifier.fillMaxWidth()) {
        Text(
            text = title,
            color = MaterialTheme.colorScheme.onSurface,
            style = MaterialTheme.typography.titleMedium,
            modifier = Modifier.padding(horizontal = 16.dp),
        )
        Spacer(Modifier.height(10.dp))
        LazyRow(
            contentPadding = PaddingValues(horizontal = 16.dp),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            verticalAlignment = Alignment.Top,
        ) {
            items(items, key = { it.id }) { item ->
                MediaCard(
                    title = item.title,
                    posterUrl = item.posterUrl,
                    meta = item.meta,
                    onClick = { onItemClick(item) },
                    modifier = Modifier.width(112.dp),
                )
            }
        }
        Spacer(Modifier.height(16.dp))
    }
}

/** Render-agnostic card payload so every screen can feed [MediaRail]/[MediaCard]. */
data class MediaCardData(
    val id: String,
    val title: String,
    val posterUrl: String,
    /** Wide image, used by hero surfaces; falls back to [posterUrl]. */
    val backdropUrl: String = "",
    val meta: String?,
    /** Navigation identity: the detail route type ("movie" | "series" | "anime"). */
    val type: String,
    /** Navigation identity: the numeric TMDB id. */
    val tmdbId: String,
)
