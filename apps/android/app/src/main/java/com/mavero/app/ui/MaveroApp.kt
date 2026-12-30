package com.mavero.app.ui

import androidx.compose.runtime.Composable
import com.mavero.app.ui.navigation.MaveroNavHost
import com.mavero.app.ui.theme.MaveroTheme

/** Root composable: dark-only theme wrapping the navigation scaffold. */
@Composable
fun MaveroApp() {
    MaveroTheme {
        MaveroNavHost()
    }
}
