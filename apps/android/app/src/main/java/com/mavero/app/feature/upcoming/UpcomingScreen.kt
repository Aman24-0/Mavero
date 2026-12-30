package com.mavero.app.feature.upcoming

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import com.mavero.app.ui.components.PlaceholderScreen

/** Phase 0 placeholder — the release calendar with device-local reminders comes later. */
@Composable
fun UpcomingScreen(onTitleClick: () -> Unit, modifier: Modifier = Modifier) {
    PlaceholderScreen(
        title = "Upcoming",
        subtitle = "Release calendar with device-local reminders will live here.",
        actionLabel = "Open a title (placeholder)",
        onAction = onTitleClick,
        modifier = modifier,
    )
}
