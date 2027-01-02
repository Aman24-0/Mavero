package com.mavero.app.feature.detail

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.mavero.app.ui.components.ErrorState
import com.mavero.app.ui.components.SkeletonDetailHero
import com.mavero.app.ui.theme.Spacing

/**
 * POLISH R2 — the Detail screen rebuilt to web parity. R7 — REDESIGNED to
 * the approved mockup: the page owns the whole window (NO bottom dock — the
 * NavHost full-screen branch covers this route), the hero is full-bleed with
 * glass Back/Share/Trailer controls, the trailer plays INLINE in the hero
 * ([DetailTrailerPlayer], no YouTube app), and a sticky mini bar appears
 * once the hero scrolls away (derivedStateOf boolean — no per-frame
 * recomposition).
 *
 * Behaviour kept unchanged: Play resume (R1.1.4), per-episode download +
 * the One Click sheet (R1.2), library bookmark (R4.1.2), share, error/
 * loading skeleton states, "You may like" rail (R2.8).
 */
@Composable
fun DetailScreen(
    type: String,
    tmdbId: String,
    onBack: () -> Unit,
    onRelatedClick: (type: String, tmdbId: String) -> Unit,
    onPlayClick: (season: Int?, episode: Int?) -> Unit,
    modifier: Modifier = Modifier,
    viewModel: DetailViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val selectedSeason by viewModel.selectedSeason.collectAsStateWithLifecycle()
    val seasonGuides by viewModel.seasonGuides.collectAsStateWithLifecycle()
    val recommendations by viewModel.recommendations.collectAsStateWithLifecycle()
    val downloadState by viewModel.downloadState.collectAsStateWithLifecycle()
    val libraryState by viewModel.library.collectAsStateWithLifecycle()
    val lastWatched by viewModel.lastWatched.collectAsStateWithLifecycle()
    val movieProgress by viewModel.movieProgress.collectAsStateWithLifecycle()
    val episodeProgress by viewModel.episodeProgress.collectAsStateWithLifecycle()

    // The page's scroll state + the inline-trailer toggle (R7).
    val listState = rememberLazyListState()
    var trailerActive by remember { mutableStateOf(false) }
    val loadedItem = (state as? DetailViewModel.DetailState.Loaded)?.item
    val share = loadedItem?.let { rememberDetailShare(it) }

    Box(modifier = modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        when (val current = state) {
            is DetailViewModel.DetailState.Loading -> Column(Modifier.fillMaxSize().statusBarsPadding()) {
                DetailTopBar(onBack = onBack, transparent = true)
                SkeletonDetailHero()
            }
            is DetailViewModel.DetailState.Error -> Box(Modifier.fillMaxSize().padding(Spacing.xl), contentAlignment = Alignment.Center) {
                ErrorState("This title could not be loaded.", onRetry = { viewModel.load() })
            }
            is DetailViewModel.DetailState.Loaded -> DetailBody(
                item = current.item,
                listState = listState,
                trailerActive = trailerActive,
                onToggleTrailer = { trailerActive = !trailerActive },
                onBack = onBack,
                onShare = share ?: {},
                selectedSeason = selectedSeason,
                seasonGuides = seasonGuides,
                recommendations = recommendations,
                libraryState = libraryState,
                lastWatched = lastWatched,
                movieProgress = movieProgress,
                episodeProgress = episodeProgress,
                onSelectSeason = { viewModel.selectSeason(it) },
                onRetrySeasonGuide = { viewModel.retrySeasonGuide(it) },
                onPlay = { season, episode -> onPlayClick(season, episode) },
                onPlaySeries = {
                    // R1.1.4 — series/anime NEVER navigate without S+E.
                    viewModel.playContext()?.let { onPlayClick(it.season, it.episode) }
                },
                onDownloadClick = { viewModel.openDownloadSheet() },
                onEpisodeDownloadClick = { season, episode -> viewModel.openDownloadSheet(season, episode) },
                onToggleLibrary = { viewModel.toggleLibrary() },
                onRelatedClick = onRelatedClick,
            )
        }

        // Sticky mini bar — appears once the hero item has fully scrolled
        // away, hides again on the way up. The predicate only FLIPS the
        // composition twice per crossing (draw-cheap, no per-frame work).
        if (loadedItem != null && share != null) {
            val showMiniBar by remember {
                derivedStateOf {
                    val hero = listState.layoutInfo.visibleItemsInfo.firstOrNull { it.index == 0 }
                    hero == null || hero.offset + hero.size <= 0
                }
            }
            AnimatedVisibility(
                visible = showMiniBar,
                enter = fadeIn(),
                exit = fadeOut(),
                modifier = Modifier.align(Alignment.TopCenter),
            ) {
                DetailMiniBar(title = loadedItem.title, onBack = onBack, onShare = share)
            }
        }

        // The One Click download sheet overlay (R1.2 + R7 poster backdrop).
        if (downloadState != DownloadSheetState.Closed) {
            val sheetSeason = (downloadState as? DownloadSheetState.Available)?.season
                ?: selectedSeason
            val sheetEpisode = (downloadState as? DownloadSheetState.Available)?.episode
            val guide = sheetSeason?.let { seasonGuides[it] }
            val seasons = loadedItem?.seasonsData?.map { it.number } ?: emptyList()
            val episodes = (guide as? DetailViewModel.SeasonGuideState.Loaded)
                ?.season?.episodes?.map { it.number }?.sorted()
                ?: emptyList()
            // R7 backdrop: the EPISODE still for an episode sheet when the
            // payload carries one, else the title's poster (small variant
            // first — the sheet decodes a small image, never the hero size).
            val backdropUrl = sheetEpisode
                ?.let { episode ->
                    (guide as? DetailViewModel.SeasonGuideState.Loaded)
                        ?.season?.episodes
                        ?.firstOrNull { it.number == episode }?.still
                }
                ?.takeIf { it.isNotBlank() }
                ?: loadedItem?.posterSmall?.takeIf { it.isNotBlank() }
                ?: loadedItem?.poster
            DownloadSheet(
                state = downloadState,
                seasons = seasons,
                episodes = episodes,
                showPickers = loadedItem?.seasonsData?.isNotEmpty() == true,
                backdropUrl = backdropUrl,
                onDismiss = { viewModel.closeDownloadSheet() },
                onSelectSeason = { viewModel.selectDownloadSeason(it) },
                onSelectEpisode = { viewModel.selectDownloadEpisode(it) },
                onRetry = { viewModel.retryDownloads() },
                onPickCard = { viewModel.prepareDownload(it) },
                onPreparedReady = { viewModel.launchPreparedDownload() },
            )
        }
    }
}
