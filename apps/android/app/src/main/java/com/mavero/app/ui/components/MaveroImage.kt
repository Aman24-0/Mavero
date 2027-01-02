package com.mavero.app.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import coil3.compose.AsyncImage
import com.mavero.app.ui.theme.TextMuted

/**
 * R6 (POLISH 6.1) — the ONE image treatment for every poster/still/backdrop,
 * rebuilt for SCROLL SMOOTHNESS:
 *  - coil3.compose.AsyncImage (NOT SubcomposeAsyncImage): no subcomposition
 *    per image, no loading slot composable — every card no longer spins up
 *    its own infinite transition while it loads;
 *  - the loading state is a STATIC placeholder colour (surfaceContainer)
 *    drawn BEHIND the image by the wrapper Box — zero animations per item;
 *  - on error the static neutral placeholder (muted surface, optional icon)
 *    replaces the content;
 *  - no crossfade (the app-wide Coil loader sets crossfade(false));
 *  - the real SHIMMER is reserved for skeleton screens ([ShimmerBox]) —
 *    never inside a loaded list item.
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
    // The static placeholder colour lives on the wrapper Box, so the image
    // paints straight over it (no recomposition of colour layers while the
    // request resolves; the failed flag flips once per request).
    var failed by remember(url) { mutableStateOf(false) }
    Box(modifier = modifier.background(MaterialTheme.colorScheme.surfaceContainer)) {
        if (failed) {
            ErrorPlaceholder(modifier = Modifier.fillMaxSize(), icon = errorIcon)
        } else {
            AsyncImage(
                model = url,
                contentDescription = contentDescription,
                contentScale = contentScale,
                onError = { _ -> failed = true },
                modifier = Modifier.fillMaxSize(),
            )
        }
    }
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
