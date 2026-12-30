package com.mavero.app.ui.navigation

import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Event
import androidx.compose.material.icons.outlined.Explore
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.outlined.PlayCircle
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.VideoLibrary
import androidx.compose.ui.graphics.vector.ImageVector

/**
 * Every screen of the app as a navigation destination.
 *
 * [isBottomBarDestination] distinguishes the five top-level tabs shown in the
 * Material 3 [androidx.compose.material3.NavigationBar] from pushed routes
 * (Detail and Player are pushed on top, never part of the bottom bar).
 */
enum class MaveroDestination(
    val route: String,
    val label: String,
    val icon: ImageVector,
    val isBottomBarDestination: Boolean,
) {
    Discover("discover", "Discover", Icons.Outlined.Explore, true),
    Search("search", "Search", Icons.Outlined.Search, true),
    Upcoming("upcoming", "Upcoming", Icons.Outlined.Event, true),
    Library("library", "Library", Icons.Outlined.VideoLibrary, true),
    Settings("settings", "Settings", Icons.Outlined.Settings, true),
    Detail("detail", "Detail", Icons.Outlined.Info, false),
    Player("player", "Player", Icons.Outlined.PlayCircle, false),
    ;

    companion object {
        val bottomBarDestinations: List<MaveroDestination>
            get() = entries.filter { it.isBottomBarDestination }
    }
}
