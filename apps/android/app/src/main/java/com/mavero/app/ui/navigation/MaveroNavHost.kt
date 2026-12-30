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
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import com.mavero.app.feature.detail.DetailScreen
import com.mavero.app.feature.discover.DiscoverScreen
import com.mavero.app.feature.library.LibraryScreen
import com.mavero.app.feature.player.PlayerScreen
import com.mavero.app.feature.search.SearchScreen
import com.mavero.app.feature.settings.SettingsScreen
import com.mavero.app.feature.upcoming.UpcomingScreen

/**
 * App scaffold: bottom bar (Discover / Search / Upcoming / Library / Settings)
 * plus pushed Detail and Player routes.
 *
 * TV / D-pad notes (Phase 0):
 *  - Every [NavigationBarItem] is clickable, which makes it focusable by the
 *    Compose focus system — D-pad arrows move focus across the bottom bar and
 *    DPAD_CENTER activates the focused item out of the box.
 *  - Interactive placeholder items on the screens use
 *    [androidx.compose.foundation.focusable] with a visible focus highlight
 *    (see [com.mavero.app.ui.components.PlaceholderScreen]).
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
                DiscoverScreen(onTitleClick = { navController.navigate(MaveroDestination.Detail.route) })
            }
            composable(MaveroDestination.Search.route) {
                SearchScreen(onTitleClick = { navController.navigate(MaveroDestination.Detail.route) })
            }
            composable(MaveroDestination.Upcoming.route) {
                UpcomingScreen(onTitleClick = { navController.navigate(MaveroDestination.Detail.route) })
            }
            composable(MaveroDestination.Library.route) {
                LibraryScreen(onTitleClick = { navController.navigate(MaveroDestination.Detail.route) })
            }
            composable(MaveroDestination.Settings.route) {
                SettingsScreen()
            }
            composable(MaveroDestination.Detail.route) {
                DetailScreen(onPlayClick = { navController.navigate(MaveroDestination.Player.route) })
            }
            composable(MaveroDestination.Player.route) {
                PlayerScreen()
            }
        }
    }
}
