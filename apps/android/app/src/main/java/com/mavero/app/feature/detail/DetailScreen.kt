package com.mavero.app.feature.detail

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import com.mavero.app.ui.components.PlaceholderScreen

/** Phase 0 placeholder — title details, seasons/episodes, watch state and resume come later. */
@Composable
fun DetailScreen(onPlayClick: () -> Unit, modifier: Modifier = Modifier) {
    PlaceholderScreen(
        title = "Detail",
        subtitle = "Title details with seasons/episodes, watch state and resume will live here.",
        actionLabel = "Play (placeholder)",
        onAction = onPlayClick,
        modifier = modifier,
    )
}
