package com.mavero.app.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.mavero.app.ui.theme.Outline
import com.mavero.app.ui.theme.Spacing
import com.mavero.app.ui.theme.TextMuted

/**
 * R3.1 (POLISH) — the ONE poster card every rail and grid uses (the old
 * MediaCard, upgraded to the design contract):
 *  - 2:3 poster (width comes from the CALLER — rails pass
 *    `Modifier.width(Rail.cardWidth)` ≈116 dp; grids let the cell size it);
 *  - 10 dp corner radius;
 *  - title 1 line (14sp medium), meta 1 line (12sp muted);
 *  - D-pad focusable with a VISIBLE WHITE focus ring (the web focus look);
 *  - R6.3 — the poster loads through [MaveroImage] (shimmer placeholder,
 *    neutral error fallback, no layout jumps);
 *  - R5.3 — when the payload carries a SMALL poster variant
 *    ([posterSmallUrl]) a rail-sized card decodes THAT, never a full-size
 *    poster.
 */
@Composable
fun PosterCard(
    title: String,
    posterUrl: String,
    meta: String?,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    posterSmallUrl: String = "",
) {
    var focused by remember { mutableStateOf(false) }
    val shape = RoundedCornerShape(10.dp)

    Column(
        modifier = modifier
            .clip(shape)
            .border(
                width = if (focused) 2.dp else 1.dp,
                color = if (focused) Color.White else Outline,
                shape = shape,
            )
            .clickable(onClick = onClick)
            .focusable()
            .onFocusChanged { focused = it.isFocused }
            .padding(6.dp),
    ) {
        Box(
            modifier = Modifier
                .clip(RoundedCornerShape(8.dp))
                .fillMaxSize()
                .aspectRatio(2f / 3f)
                .background(MaterialTheme.colorScheme.surfaceContainer),
        ) {
            val effectiveUrl = posterSmallUrl.ifBlank { posterUrl }
            if (effectiveUrl.isNotBlank()) {
                MaveroImage(
                    url = effectiveUrl,
                    contentDescription = title,
                    modifier = Modifier.fillMaxSize(),
                )
            } else {
                // Poster placeholder — no artwork came with the payload.
                Box(
                    Modifier
                        .fillMaxSize()
                        .background(MaterialTheme.colorScheme.surfaceContainerHigh),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        "No artwork",
                        color = TextMuted,
                        style = MaterialTheme.typography.labelSmall,
                        textAlign = TextAlign.Center,
                    )
                }
            }
        }
        Text(
            text = title,
            color = MaterialTheme.colorScheme.onSurface,
            style = MaterialTheme.typography.titleSmall,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.padding(top = 6.dp),
        )
        if (!meta.isNullOrBlank()) {
            Text(
                text = meta,
                color = TextMuted,
                style = MaterialTheme.typography.bodySmall,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}
