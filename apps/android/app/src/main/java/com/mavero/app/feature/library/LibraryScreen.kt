package com.mavero.app.feature.library

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import com.mavero.app.ui.components.PlaceholderScreen

/** Phase 0 placeholder — watchlist + progress with type/sort/search controls comes later. */
@Composable
fun LibraryScreen(onTitleClick: () -> Unit, modifier: Modifier = Modifier) {
    PlaceholderScreen(
        title = "Library",
        subtitle = "Watchlist and continue-watching rows with type, sort and search controls will live here.",
        actionLabel = "Open a title (placeholder)",
        onAction = onTitleClick,
        modifier = modifier,
    )
}
