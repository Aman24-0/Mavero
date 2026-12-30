package com.mavero.app.feature.search

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import com.mavero.app.ui.components.PlaceholderScreen

/** Phase 0 placeholder — query input with All / Movie / TV Show scopes comes later. */
@Composable
fun SearchScreen(onTitleClick: () -> Unit, modifier: Modifier = Modifier) {
    PlaceholderScreen(
        title = "Search",
        subtitle = "Query input with All / Movie / TV Show scopes will live here.",
        actionLabel = "Open a title (placeholder)",
        onAction = onTitleClick,
        modifier = modifier,
    )
}
