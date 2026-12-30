package com.mavero.app.feature.player

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import com.mavero.app.ui.components.PlaceholderScreen

/**
 * Phase 0 placeholder — NO player logic yet. The Media3 ExoPlayer dependencies
 * are already declared in the version catalog; the native player screen
 * (Stremio addon streams first, embed sources as fallback) lands in a later task.
 */
@Composable
fun PlayerScreen(modifier: Modifier = Modifier) {
    PlaceholderScreen(
        title = "Player",
        subtitle = "Native ExoPlayer playback (Stremio addon streams first, embeds as fallback) will live here.",
        modifier = modifier,
    )
}
