package com.mavero.app.feature.discover

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import com.mavero.app.ui.components.PlaceholderScreen

/** Phase 0 placeholder — rails, mood chips, AI Ask, Surprise me and filters come later. */
@Composable
fun DiscoverScreen(onTitleClick: () -> Unit, modifier: Modifier = Modifier) {
    PlaceholderScreen(
        title = "Discover",
        subtitle = "Rails, mood chips, AI Ask (vibe search), Surprise me and filters will live here.",
        actionLabel = "Open a title (placeholder)",
        onAction = onTitleClick,
        modifier = modifier,
    )
}
