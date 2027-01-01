package com.mavero.app.feature.detail

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.Share
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.mavero.app.ui.components.ErrorState
import com.mavero.app.ui.components.SkeletonDetailHero
import com.mavero.app.ui.theme.Spacing

/**
 * POLISH R2 — the Detail screen rebuilt to web parity (phone layout, same
 * order): backdrop hero (16:9, gradient into the page background) → poster +
 * title block (title, year · runtime · rating · maturity, genres) → action
 * row (Play · Trailer · Download movie-only · Share) → metadata rows →
 * overview (4 lines + Read more) → cast rail → EPISODE GUIDE (R1.1: season
 * chips + episode rows loaded from the season endpoint, every row tappable
 * with its own Download action) → "You may like" rail.
 *
 * R1.1.4 — the Play button for series/anime ALWAYS carries season+episode
 * (last-watched episode when a progress record exists, else the selected
 * season's first episode). R1.1.5 — for series/anime the top-level Download
 * button is GONE: downloads are per-episode.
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
                onBack = onBack,
                selectedSeason = selectedSeason,
                seasonGuides = seasonGuides,
                recommendations = recommendations,
                libraryState = libraryState,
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

        // The One Click download sheet overlay (R1.2).
        if (downloadState != DetailViewModel.DownloadSheetState.Closed) {
            val loadedItem = (state as? DetailViewModel.DetailState.Loaded)?.item
            val sheetSeason = (downloadState as? DetailViewModel.DownloadSheetState.Available)?.season
                ?: selectedSeason
            val guide = sheetSeason?.let { seasonGuides[it] }
            val seasons = loadedItem?.seasonsData?.map { it.number } ?: emptyList()
            val episodes = (guide as? DetailViewModel.SeasonGuideState.Loaded)
                ?.season?.episodes?.map { it.number }?.sorted()
                ?: emptyList()
            DownloadSheet(
                state = downloadState,
                seasons = seasons,
                episodes = episodes,
                showPickers = loadedItem?.seasonsData?.isNotEmpty() == true,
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

/** Translucent top bar over the hero: Back + (optional) screen title. */
@Composable
internal fun DetailTopBar(onBack: () -> Unit, transparent: Boolean, modifier: Modifier = Modifier) {
    Row(
        modifier = modifier
            .fillMaxWidth()
            .then(
                if (transparent) {
                    Modifier
                } else {
                    Modifier.background(MaterialTheme.colorScheme.background)
                },
            )
            .padding(horizontal = Spacing.xs, vertical = Spacing.xs),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        IconButton(onClick = onBack) {
            Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back", tint = MaterialTheme.colorScheme.onSurface)
        }
    }
}
