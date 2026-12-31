package com.mavero.app.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.dp
import coil3.compose.SubcomposeAsyncImage
import com.mavero.app.ui.theme.TextMuted

/**
 * R6.3 (POLISH) — the ONE image treatment for every poster/still/backdrop:
 *  - a SHIMMER block while the image loads (the R3 shimmer, reused — never a
 *    bare grey box, never a layout jump: the caller owns the fixed size);
 *  - a NEUTRAL placeholder on error (muted surface, optional icon);
 *  - no crossfade (the app-wide Coil loader sets crossfade(false) — the
 *    shimmer-to-image switch is the only transition).
 */
@Composable
fun MaveroImage(
    url: String,
    contentDescription: String?,
    modifier: Modifier = Modifier,
    contentScale: ContentScale = ContentScale.Crop,
    errorIcon: ImageVector? = null,
) {
    if (url.isBlank()) {
        ErrorPlaceholder(modifier = modifier, icon = errorIcon)
        return
    }
    SubcomposeAsyncImage(
        model = url,
        contentDescription = contentDescription,
        contentScale = contentScale,
        modifier = modifier,
        loading = {
            // The shimmer atom fills the caller-owned box exactly.
            ShimmerBox(modifier = Modifier.fillMaxSize(), cornerRadius = 0.dp)
        },
        error = {
            ErrorPlaceholder(modifier = Modifier.fillMaxSize(), icon = errorIcon)
        },
    )
}

@Composable
private fun ErrorPlaceholder(modifier: Modifier = Modifier, icon: ImageVector? = null) {
    Box(
        modifier = modifier.background(MaterialTheme.colorScheme.surfaceContainerHigh),
        contentAlignment = Alignment.Center,
    ) {
        if (icon != null) {
            Icon(icon, contentDescription = null, tint = TextMuted)
        }
    }
}
