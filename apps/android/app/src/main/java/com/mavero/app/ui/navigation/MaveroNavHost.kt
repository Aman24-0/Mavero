package com.mavero.app.ui.navigation

import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import com.mavero.app.feature.auth.SignInScreen
import com.mavero.app.feature.detail.DetailScreen
import com.mavero.app.feature.discover.DiscoverScreen
import com.mavero.app.feature.library.LibraryScreen
import com.mavero.app.feature.player.PlayerScreen
import com.mavero.app.feature.search.SearchScreen
import com.mavero.app.feature.settings.SettingsScreen
import com.mavero.app.feature.upcoming.UpcomingScreen

/**
 * App scaffold: bottom bar (Discover / Search / Upcoming / Library / Settings)
 * plus the pushed Detail, Player and Sign-in routes.
 *
 * ANDROID PHASE 2 wiring:
 *  - PART B1: the Player route renders OUTSIDE the bottom-nav scaffold —
 *    full-screen, edge-to-edge, no bottom bar, no app chrome. The NavHost
 *    padding is dropped for that route so the video surface owns the window.
 *  - PART C6: all five bottom-nav destinations are REAL screens now, every
 *    one navigating to detail/{type}/{tmdbId} with the payload's canonical
 *    identity. The Detail season/episode → Play flow is unchanged.
 *
 * TV / D-pad notes:
 *  - NavigationBarItems and every interactive element on the real screens use
 *    `clickable`/`focusable`, which makes them focusable with DPAD_CENTER
 *    activation out of the box.
 */
@Composable
fun MaveroNavHost() {
    val navController = rememberNavController()
    val backStackEntry by navController.currentBackStackEntryAsState()
    val currentRoute = backStackEntry?.destination?.route

    // PART B1: the player is full-screen — no bottom nav while it is visible.
    val isFullScreenRoute = currentRoute == MaveroDestination.Player.route

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        bottomBar = {
            if (!isFullScreenRoute) {
                // PART A: dark surface, active icon+label WHITE, inactive
                // #A7A29A — explicit tokens (no M3 pill behind the active item).
                NavigationBar(containerColor = MaterialTheme.colorScheme.surface) {
                    MaveroDestination.bottomBarDestinations.forEach { destination ->
                        NavigationBarItem(
                            selected = currentRoute == destination.route,
                            colors = NavigationBarItemDefaults.colors(
                                selectedIconColor = MaterialTheme.colorScheme.primary,
                                selectedTextColor = MaterialTheme.colorScheme.primary,
                                indicatorColor = Color.Transparent,
                                unselectedIconColor = MaterialTheme.colorScheme.onSurfaceVariant,
                                unselectedTextColor = MaterialTheme.colorScheme.onSurfaceVariant,
                                disabledIconColor = MaterialTheme.colorScheme.onSurfaceVariant,
                                disabledTextColor = MaterialTheme.colorScheme.onSurfaceVariant,
                            ),
                            onClick = {
                                navController.navigate(destination.route) {
                                    popUpTo(navController.graph.findStartDestination().id) {
                                        saveState = true
                                    }
                                    launchSingleTop = true
                                    restoreState = true
                                }
                            },
                            icon = { Icon(destination.icon, contentDescription = destination.label) },
                            label = { Text(destination.label) },
                        )
                    }
                }
            }
        },
    ) { innerPadding ->
        NavHost(
            navController = navController,
            startDestination = MaveroDestination.Discover.route,
            // The player takes the whole window (edge-to-edge); every other
            // route sits above the bottom bar.
            modifier = if (isFullScreenRoute) Modifier else Modifier.padding(innerPadding),
        ) {
            composable(MaveroDestination.Discover.route) {
                DiscoverScreen(
                    onTitleClick = { type, tmdbId -> navController.navigate("detail/$type/$tmdbId") },
                    onPlayClick = { type, tmdbId ->
                        // Movies go straight to the player; series/anime need a
                        // season+episode context — route through Detail.
                        if (type == "movie") {
                            navController.navigate("player/$type/$tmdbId")
                        } else {
                            navController.navigate("detail/$type/$tmdbId")
                        }
                    },
                )
            }
            composable(MaveroDestination.Search.route) {
                SearchScreen(
                    onTitleClick = { type, tmdbId -> navController.navigate("detail/$type/$tmdbId") },
                )
            }
            composable(MaveroDestination.Upcoming.route) {
                UpcomingScreen(
                    onTitleClick = { type, tmdbId -> navController.navigate("detail/$type/$tmdbId") },
                )
            }
            composable(MaveroDestination.Library.route) {
                LibraryScreen(
                    onTitleClick = { type, tmdbId -> navController.navigate("detail/$type/$tmdbId") },
                    onSignInClick = { navController.navigate(MaveroDestination.SignIn.route) },
                )
            }
            composable(MaveroDestination.Settings.route) {
                SettingsScreen(
                    onSignInClick = { navController.navigate(MaveroDestination.SignIn.route) },
                )
            }
            composable(
                route = MaveroDestination.Detail.route,
                arguments = listOf(
                    navArgument("type") { type = NavType.StringType },
                    navArgument("tmdbId") { type = NavType.StringType },
                ),
            ) { entry ->
                val type = entry.arguments?.getString("type") ?: "movie"
                val tmdbId = entry.arguments?.getString("tmdbId") ?: ""
                DetailScreen(
                    type = type,
                    tmdbId = tmdbId,
                    onBack = { navController.popBackStack() },
                    // R2.8 — "You may like" rail taps push ANOTHER detail.
                    onRelatedClick = { relatedType, relatedTmdbId ->
                        navController.navigate("detail/$relatedType/$relatedTmdbId")
                    },
                    onPlayClick = { season, episode ->
                        val query = buildString {
                            if (season != null) append("?season=$season")
                            if (episode != null) append(if (season != null) "&episode=$episode" else "?episode=$episode")
                        }
                        navController.navigate("player/$type/$tmdbId$query")
                    },
                )
            }
            composable(
                route = MaveroDestination.Player.route,
                arguments = listOf(
                    navArgument("type") { type = NavType.StringType },
                    navArgument("tmdbId") { type = NavType.StringType },
                    navArgument("season") { type = NavType.IntType; defaultValue = 0 },
                    navArgument("episode") { type = NavType.IntType; defaultValue = 0 },
                ),
            ) { entry ->
                val type = entry.arguments?.getString("type") ?: "movie"
                val tmdbId = entry.arguments?.getString("tmdbId") ?: ""
                val season = entry.arguments?.getInt("season") ?: 0
                val episode = entry.arguments?.getInt("episode") ?: 0
                PlayerScreen(
                    type = type,
                    tmdbId = tmdbId,
                    season = season.takeIf { it > 0 },
                    episode = episode.takeIf { it > 0 },
                    onBack = { navController.popBackStack() },
                )
            }
            composable(MaveroDestination.SignIn.route) {
                SignInScreen(onClose = { navController.popBackStack() })
            }
        }
    }
}
