package com.mavero.app.ui.navigation

import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import com.mavero.app.feature.auth.SignInScreen
import com.mavero.app.feature.detail.DetailScreen
import com.mavero.app.feature.discover.DiscoverFilterGridScreen
import com.mavero.app.feature.discover.DiscoverScreen
import com.mavero.app.feature.library.LibraryScreen
import com.mavero.app.feature.player.PlayerScreen
import com.mavero.app.feature.search.SearchScreen
import com.mavero.app.feature.settings.SettingsScreen
import com.mavero.app.feature.upcoming.UpcomingScreen
import com.mavero.app.ui.theme.TextMuted

/**
 * App scaffold: the floating dock (Discover / Search / Upcoming / Library /
 * Settings) plus the pushed Detail, Player, Sign-in and Discover-filter-grid
 * routes.
 *
 * ANDROID PHASE 2 wiring:
 *  - PART B1: the Player route renders OUTSIDE the bottom-nav scaffold —
 *    full-screen, edge-to-edge, no bottom bar, no app chrome. The NavHost
 *    padding is dropped for that route so the video surface owns the window.
 *  - PART C6: all five bottom-nav destinations are REAL screens, every one
 *    navigating to detail/{type}/{tmdbId} with the payload's canonical
 *    identity. The Detail season/episode → Play flow is unchanged.
 *
 * R6 (POLISH):
 *  - TRANSITIONS: the pushed routes (Detail / Player / Sign-in) animate with
 *    a subtle fade + slide (~200 ms); the bottom-tab switches are INSTANT
 *    (no enter/exit animation).
 *  - DOUBLE-TAP GUARD: detail/player navigations use launchSingleTop so a
 *    double tap on a card cannot push the same screen twice.
 *
 * DISCOVER REBUILD (page 1 of the page-by-page polish):
 *  - the bottom bar is now the mockup's iPhone-style FLOATING DOCK: a glass
 *    pill (translucent near-black, 1 px white-ish border, 34 dp radius,
 *    ~68 dp tall) floating above the content — the active tab gets a white
 *    icon + a soft white pill highlight, inactive tabs stay muted. The five
 *    tabs and their navigation behavior are UNCHANGED;
 *  - the Discover screen grows the hero + rails + filter flow; "View all",
 *    the filter sheet and the type chips push discover/filter/{params} (the
 *    multi-filter grid), animated with the same subtle push transition.
 *
 * ROUND 2 (owner device-test fixes):
 *  - ITEM 21 — the bottom-tab ROOT bug: after opening a detail (or player)
 *    from Discover and switching tabs and back, the app re-opened the old
 *    detail. CAUSE: the classic saveState/restoreState tab pattern — tapping
 *    a tab POPPED to the start destination WITH saveState, then RESTORED
 *    that saved stack (which included the detail) on return. FIX: tapping a
 *    tab now POPS THAT TAB'S STACK TO ITS ROOT — navigate(route) {
 *    popUpTo(route) { inclusive = false; saveState = false } +
 *    launchSingleTop } — and nothing is saved/restored, so a tab tap ALWAYS
 *    lands on the tab's root screen while back from a root behaves normally
 *    (all five tabs use the same navigate call).
 *  - ITEM 1 — the Discover page is FULL-BLEED: the NavHost only pads the
 *    BOTTOM (the dock) — the Discover route's hero starts at y = 0 behind
 *    the status bar. The other tab screens (Search/Upcoming/Library/
 *    Settings) are wrapped in a statusBarsPadding box INSIDE the nav host
 *    (their own code is untouched); Detail/FilterGrid/SignIn already pad
 *    themselves and the Player is intentionally full-screen.
 *
 * TV / D-pad notes:
 *  - dock items and every interactive element on the real screens use
 *    `clickable`/`focusable`, which makes them focusable with DPAD_CENTER
 *    activation out of the box.
 */

/**
 * ROUND 3 (item 14) — the pushed routes (Discover-filter-grid / Detail /
 * Player / Sign-in) animate with a shared-axis-style transition: fade +
 * scale 0.94 → 1 + a short slide from the trailing edge, ~280 ms ease — a
 * real transition for "View all →" instead of the default pop. Bottom-tab
 * switches stay INSTANT (the NavHost-level default below).
 */
private const val PUSH_ANIM_MS = 280

private fun pushEnter(): EnterTransition =
    fadeIn(tween(PUSH_ANIM_MS)) +
        scaleIn(initialScale = 0.94f, animationSpec = tween(PUSH_ANIM_MS)) +
        slideInHorizontally(tween(PUSH_ANIM_MS)) { it / 6 }

private fun pushExit(): ExitTransition = fadeOut(tween(PUSH_ANIM_MS))

private fun pushPopEnter(): EnterTransition = fadeIn(tween(PUSH_ANIM_MS))

private fun pushPopExit(): ExitTransition =
    fadeOut(tween(PUSH_ANIM_MS)) +
        scaleOut(targetScale = 0.94f, animationSpec = tween(PUSH_ANIM_MS)) +
        slideOutHorizontally(tween(PUSH_ANIM_MS)) { it / 6 }

@Composable
fun MaveroNavHost() {
    val navController = rememberNavController()
    val backStackEntry by navController.currentBackStackEntryAsState()
    val currentRoute = backStackEntry?.destination?.route

    // PART B1: the player is full-screen — no dock while it is visible.
    // R7 — the DETAIL page joins it: the redesigned page owns the whole
    // window (its hero starts at y = 0 behind the status bar) and back still
    // works from the hero button / sticky mini bar / system back.
    val isFullScreenRoute = currentRoute == MaveroDestination.Player.route ||
        currentRoute == MaveroDestination.Detail.route

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        bottomBar = {
            if (!isFullScreenRoute) {
                DiscoverDock(
                    currentRoute = currentRoute,
                    onTabClick = { destination ->
                        // ROUND 2 (item 21) — tapping a tab ALWAYS lands on
                        // that tab's ROOT: pop everything above the tab root
                        // (no saved state, nothing restored) + launchSingleTop.
                        // Back from a root behaves normally.
                        navController.navigate(destination.route) {
                            popUpTo(destination.route) { inclusive = false; saveState = false }
                            launchSingleTop = true
                        }
                    },
                )
            }
        },
    ) { innerPadding ->
        NavHost(
            navController = navController,
            startDestination = MaveroDestination.Discover.route,
            // R6.1 — the DEFAULT is INSTANT (bottom-tab switches never
            // animate); the pushed routes below override with the subtle
            // fade + slide. The params take transition LAMBDAS (navigation
            // 2.10 signature) — never bare transition values.
            enterTransition = { EnterTransition.None },
            exitTransition = { ExitTransition.None },
            popEnterTransition = { EnterTransition.None },
            popExitTransition = { ExitTransition.None },
            // The player AND the R7 detail page take the whole window
            // (edge-to-edge); every other route sits above the floating dock.
            // ROUND 2 (item 1): only the BOTTOM inset is padded here — the
            // Discover hero is full-bleed (behind the status bar); the other
            // tab screens wrap themselves in a statusBarsPadding box below.
            modifier = if (isFullScreenRoute) {
                Modifier
            } else {
                Modifier.padding(bottom = innerPadding.calculateBottomPadding())
            },
        ) {
            composable(MaveroDestination.Discover.route) {
                // Full-bleed on purpose — the hero starts at y = 0 (item 1).
                DiscoverScreen(
                    onTitleClick = { type, tmdbId -> navigateToDetail(navController, type, tmdbId) },
                    onPlayMovie = { type, tmdbId ->
                        navController.navigate("player/$type/$tmdbId") { launchSingleTop = true }
                    },
                    onPlayEpisode = { type, tmdbId, season, episode ->
                        navController.navigate("player/$type/$tmdbId?season=$season&episode=$episode") {
                            launchSingleTop = true
                        }
                    },
                    onOpenFilterGrid = { encodedQuery ->
                        navController.navigate("discover/filter/$encodedQuery") { launchSingleTop = true }
                    },
                )
            }
            composable(MaveroDestination.Search.route) {
                androidx.compose.foundation.layout.Box(Modifier.fillMaxSize().statusBarsPadding()) {
                    SearchScreen(
                        onTitleClick = { type, tmdbId -> navigateToDetail(navController, type, tmdbId) },
                        // B4 (round 5) — the Discover-style result cards carry a
                        // play circle; it plays through the SAME routes the
                        // Discover rails use.
                        onPlayMovie = { type, tmdbId ->
                            navController.navigate("player/$type/$tmdbId") { launchSingleTop = true }
                        },
                        onPlayEpisode = { type, tmdbId, season, episode ->
                            navController.navigate("player/$type/$tmdbId?season=$season&episode=$episode") {
                                launchSingleTop = true
                            }
                        },
                    )
                }
            }
            composable(MaveroDestination.Upcoming.route) {
                androidx.compose.foundation.layout.Box(Modifier.fillMaxSize().statusBarsPadding()) {
                    UpcomingScreen(
                        onTitleClick = { type, tmdbId -> navigateToDetail(navController, type, tmdbId) },
                    )
                }
            }
            composable(MaveroDestination.Library.route) {
                androidx.compose.foundation.layout.Box(Modifier.fillMaxSize().statusBarsPadding()) {
                    LibraryScreen(
                        onTitleClick = { type, tmdbId -> navigateToDetail(navController, type, tmdbId) },
                        onSignInClick = { navController.navigate(MaveroDestination.SignIn.route) { launchSingleTop = true } },
                    )
                }
            }
            composable(MaveroDestination.Settings.route) {
                androidx.compose.foundation.layout.Box(Modifier.fillMaxSize().statusBarsPadding()) {
                    SettingsScreen(
                        onSignInClick = { navController.navigate(MaveroDestination.SignIn.route) { launchSingleTop = true } },
                    )
                }
            }
            composable(
                route = MaveroDestination.DiscoverFilterGrid.route,
                arguments = listOf(navArgument("params") { type = NavType.StringType }),
                enterTransition = { pushEnter() },
                exitTransition = { pushExit() },
                popEnterTransition = { pushPopEnter() },
                popExitTransition = { pushPopExit() },
            ) {
                DiscoverFilterGridScreen(
                    onTitleClick = { type, tmdbId -> navigateToDetail(navController, type, tmdbId) },
                    onPlayMovie = { type, tmdbId ->
                        navController.navigate("player/$type/$tmdbId") { launchSingleTop = true }
                    },
                    onPlayEpisode = { type, tmdbId, season, episode ->
                        navController.navigate("player/$type/$tmdbId?season=$season&episode=$episode") {
                            launchSingleTop = true
                        }
                    },
                    onBack = { navController.popBackStack() },
                )
            }
            composable(
                route = MaveroDestination.Detail.route,
                arguments = listOf(
                    navArgument("type") { type = NavType.StringType },
                    navArgument("tmdbId") { type = NavType.StringType },
                ),
                enterTransition = { pushEnter() },
                exitTransition = { pushExit() },
                popEnterTransition = { pushPopEnter() },
                popExitTransition = { pushPopExit() },
            ) { entry ->
                val type = entry.arguments?.getString("type") ?: "movie"
                val tmdbId = entry.arguments?.getString("tmdbId") ?: ""
                DetailScreen(
                    type = type,
                    tmdbId = tmdbId,
                    onBack = { navController.popBackStack() },
                    // R2.8 — "You may like" rail taps push ANOTHER detail.
                    onRelatedClick = { relatedType, relatedTmdbId ->
                        navigateToDetail(navController, relatedType, relatedTmdbId)
                    },
                    onPlayClick = { season, episode ->
                        val query = buildString {
                            if (season != null) append("?season=$season")
                            if (episode != null) append(if (season != null) "&episode=$episode" else "?episode=$episode")
                        }
                        navController.navigate("player/$type/$tmdbId$query") { launchSingleTop = true }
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
                enterTransition = { pushEnter() },
                exitTransition = { pushExit() },
                popEnterTransition = { pushPopEnter() },
                popExitTransition = { pushPopExit() },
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
            composable(
                route = MaveroDestination.SignIn.route,
                enterTransition = { pushEnter() },
                exitTransition = { pushExit() },
                popEnterTransition = { pushPopEnter() },
                popExitTransition = { pushPopExit() },
            ) {
                SignInScreen(onClose = { navController.popBackStack() })
            }
        }
    }
}

/**
 * DISCOVER REBUILD (spec §7) — the iPhone-style floating dock: a glass pill
 * (translucent near-black fill, 1 px white-ish border, 34 dp radius, ~68 dp
 * tall) floating above the content with the five tabs; the ACTIVE tab is a
 * white icon on a soft white pill highlight, inactive tabs stay muted.
 */
@Composable
private fun DiscoverDock(
    currentRoute: String?,
    onTabClick: (MaveroDestination) -> Unit,
) {
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .navigationBarsPadding()
            .padding(horizontal = 16.dp)
            .padding(bottom = 10.dp),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .height(68.dp)
                .clip(RoundedCornerShape(34.dp))
                .background(DOCK_GLASS)
                .border(1.dp, Color.White.copy(alpha = 0.14f), RoundedCornerShape(34.dp)),
            horizontalArrangement = Arrangement.SpaceEvenly,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            MaveroDestination.bottomBarDestinations.forEach { destination ->
                val selected = currentRoute == destination.route
                Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    modifier = Modifier
                        .clip(RoundedCornerShape(20.dp))
                        .clickable { onTabClick(destination) }
                        .padding(horizontal = 10.dp, vertical = 6.dp),
                ) {
                    Box(
                        modifier = Modifier
                            .size(width = 44.dp, height = 30.dp)
                            .clip(RoundedCornerShape(15.dp))
                            .background(if (selected) Color.White.copy(alpha = 0.18f) else Color.Transparent),
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(
                            imageVector = destination.icon,
                            contentDescription = destination.label,
                            tint = if (selected) Color.White else TextMuted,
                            modifier = Modifier.size(20.dp),
                        )
                    }
                    Text(
                        text = destination.label,
                        color = if (selected) Color.White else TextMuted,
                        fontSize = 9.sp,
                        lineHeight = 11.sp,
                    )
                }
            }
        }
    }
}

/**
 * The dock glass — a translucent near-black (the content scrolls behind it;
 * the 1 px white-ish border + pill highlight do the "glass" work without a
 * backdrop-blur pass, which Compose has no cheap primitive for).
 */
private val DOCK_GLASS = Color(0xD90D1114)

/**
 * R6 — one guarded detail navigation: launchSingleTop keeps a double tap on
 * a rail card from stacking two identical Detail destinations.
 */
private fun navigateToDetail(navController: androidx.navigation.NavController, type: String, tmdbId: String) {
    navController.navigate("detail/$type/$tmdbId") { launchSingleTop = true }
}
