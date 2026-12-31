package com.mavero.app.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.platform.LocalContext
import com.mavero.app.MaveroApplication
import com.mavero.app.ui.navigation.MaveroNavHost
import com.mavero.app.ui.theme.MaveroTheme

/** Root composable: dark-only theme wrapping the navigation scaffold. */
@Composable
fun MaveroApp() {
    val appContext = LocalContext.current.applicationContext
    MaveroTheme {
        // R5.2 — the APP-START WARM-UP runs once the FIRST frame is drawn
        // (withFrameNanos resumes on the frame after composition): Upcoming
        // page 1 + Discover page 1 for the default type are fetched in the
        // background so the first tab switch paints instantly. Never streams/
        // player data.
        LaunchedEffect(Unit) {
            androidx.compose.runtime.withFrameNanos { }
            (appContext as? MaveroApplication)?.warmUpAfterFirstFrame()
        }
        MaveroNavHost()
    }
}
