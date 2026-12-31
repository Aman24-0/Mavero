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
 * (Detail, Player and Sign-in are pushed on top, never part of the bottom bar).
 *
 * ANDROID PHASE 1: Detail and Player carry their REAL route patterns with
 * arguments (detail/{type}/{tmdbId}, player/{type}/{tmdbId}?season=&episode=).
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
    Detail("detail/{type}/{tmdbId}", "Detail", Icons.Outlined.Info, false),
    Player("player/{type}/{tmdbId}?season={season}&episode={episode}", "Player", Icons.Outlined.PlayCircle, false),
    /** DISCOVER REBUILD — the multi-filter grid ("View all" / sheet / type chips). */
    DiscoverFilterGrid("discover/filter/{params}", "Discover filter", Icons.Outlined.Explore, false),
    SignIn("signin", "Sign in", Icons.Outlined.Settings, false),
    ;

    companion object {
        val bottomBarDestinations: List<MaveroDestination>
            get() = entries.filter { it.isBottomBarDestination }
    }
}
