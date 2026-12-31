package com.mavero.app.ui.navigation

import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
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
 * ANDROID PHASE 1 wiring (B6):
 *   - Detail loads REAL data: detail/{type}/{tmdbId};
 *   - Player plays addon streams: player/{type}/{tmdbId}?season=&episode=;
 *   - Sign-in is reachable from Settings; browsing/playback stay guest-first.
 *
 * Discover / Search / Upcoming / Library remain Phase 0 placeholders and
 * navigate to a sample detail route until their real data lands (next phase).
 *
 * TV / D-pad notes:
 *  - NavigationBarItems and every interactive element on the real screens use
 *    `clickable`, which makes them focusable with DPAD_CENTER activation.
 */
@Composable
fun MaveroNavHost() {
    val navController = rememberNavController()
    val backStackEntry by navController.currentBackStackEntryAsState()
    val currentRoute = backStackEntry?.destination?.route

    Scaffold(
        bottomBar = {
            NavigationBar {
                MaveroDestination.bottomBarDestinations.forEach { destination ->
                    NavigationBarItem(
                        selected = currentRoute == destination.route,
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
        },
    ) { innerPadding ->
        NavHost(
            navController = navController,
            startDestination = MaveroDestination.Discover.route,
            modifier = Modifier.padding(innerPadding),
        ) {
            composable(MaveroDestination.Discover.route) {
                // Placeholder — next phase. Navigates to a sample title.
                DiscoverScreen(onTitleClick = { navController.navigate("detail/movie/27205") })
            }
            composable(MaveroDestination.Search.route) {
                SearchScreen(onTitleClick = { navController.navigate("detail/movie/27205") })
            }
            composable(MaveroDestination.Upcoming.route) {
                UpcomingScreen(onTitleClick = { navController.navigate("detail/movie/27205") })
            }
            composable(MaveroDestination.Library.route) {
                LibraryScreen(onTitleClick = { navController.navigate("detail/movie/27205") })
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
