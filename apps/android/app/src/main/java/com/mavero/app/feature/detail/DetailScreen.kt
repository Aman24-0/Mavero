package com.mavero.app.feature.detail

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Download
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip

import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import coil3.compose.AsyncImage
import com.mavero.app.data.network.dto.EpisodeDto
import com.mavero.app.data.network.dto.MediaItemDto
import com.mavero.app.ui.theme.Surface
import com.mavero.app.ui.theme.TextMuted

/**
 * ANDROID PHASE 1 — the real Detail screen (B3).
 *
 * Backdrop/poster (Coil), title, year, rating, genres, overview; for series:
 * season chips + episode list from the same payload. A big Play button
 * navigates to the player route (movies without episode context, series with
 * the selected season's first episode). Every row/chip/button is clickable →
 * D-pad focusable.
 *
 * ANDROID PHASE 3 (Part D) — a Download icon button next to Play opens the
 * One Click download sheet (bottom overlay, same sheet language as the
 * player's).
 */
@Composable
fun DetailScreen(
    type: String,
    tmdbId: String,
    onBack: () -> Unit,
    onPlayClick: (season: Int?, episode: Int?) -> Unit,
    modifier: Modifier = Modifier,
    viewModel: DetailViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val selectedSeason by viewModel.selectedSeason.collectAsStateWithLifecycle()
    val downloadState by viewModel.downloadState.collectAsStateWithLifecycle()

    Box(modifier = modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        Column(Modifier.fillMaxSize()) {
            Row(
                modifier = Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                IconButton(onClick = onBack) {
                    Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back", tint = MaterialTheme.colorScheme.onSurface)
                }
                Text("Details", color = MaterialTheme.colorScheme.onSurface, style = MaterialTheme.typography.titleMedium)
            }

            when (val current = state) {
                is DetailViewModel.DetailState.Loading -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator(color = MaterialTheme.colorScheme.primary)
                }
                is DetailViewModel.DetailState.Error -> Box(Modifier.fillMaxSize().padding(24.dp), contentAlignment = Alignment.Center) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        Text("This title could not be loaded.", color = MaterialTheme.colorScheme.onSurface, style = MaterialTheme.typography.bodyLarge)
                        Spacer(Modifier.height(12.dp))
                        Text(
                            "Retry",
                            color = MaterialTheme.colorScheme.onPrimary,
                            style = MaterialTheme.typography.labelLarge,
                            modifier = Modifier
                                .clip(RoundedCornerShape(12.dp))
                                .background(MaterialTheme.colorScheme.primary)
                                .border(1.dp, MaterialTheme.colorScheme.primary, RoundedCornerShape(12.dp))
                                .clickable { viewModel.load() }
                                .padding(horizontal = 24.dp, vertical = 12.dp),
                        )
                    }
                }
                is DetailViewModel.DetailState.Loaded -> DetailBody(
                    item = current.item,
                    selectedSeason = selectedSeason,
                    onSelectSeason = { viewModel.selectSeason(it) },
                    onPlay = { season, episode -> onPlayClick(season, episode) },
                    onDownloadClick = { viewModel.openDownloadSheet() },
                )
            }
        }

        // PHASE 3 (Part D) — the One Click download sheet overlay.
        if (downloadState != DetailViewModel.DownloadSheetState.Closed) {
            val loadedItem = (state as? DetailViewModel.DetailState.Loaded)?.item
            val sheetSeason = (downloadState as? DetailViewModel.DownloadSheetState.Available)?.season
                ?: selectedSeason
            val seasons = loadedItem?.seasonsData?.map { it.number } ?: emptyList()
            val episodes = loadedItem?.seasonsData
                ?.firstOrNull { it.number == sheetSeason }
                ?.episodes?.map { it.number }
                ?: emptyList()
            DownloadSheet(
                state = downloadState,
                seasons = seasons,
                episodes = episodes,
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

@Composable
private fun DetailBody(
    item: MediaItemDto,
    selectedSeason: Int?,
    onSelectSeason: (Int) -> Unit,
    onPlay: (Int?, Int?) -> Unit,
    onDownloadClick: () -> Unit,
) {
    LazyColumn(Modifier.fillMaxSize()) {
        item {
            // Backdrop
            if (item.backdrop.isNotBlank()) {
                AsyncImage(
                    model = item.backdrop,
                    contentDescription = null,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxWidth().aspectRatio(16f / 9f),
                )
            } else {
                Box(Modifier.fillMaxWidth().aspectRatio(16f / 9f).background(Surface))
            }

            Column(Modifier.padding(16.dp)) {
                Row(verticalAlignment = Alignment.Top) {
                    if (item.poster.isNotBlank()) {
                        AsyncImage(
                            model = item.poster,
                            contentDescription = null,
                            contentScale = ContentScale.Crop,
                            modifier = Modifier
                                .width(92.dp)
                                .aspectRatio(2f / 3f)
                                .clip(RoundedCornerShape(10.dp)),
                        )
                    }
                    Spacer(Modifier.width(14.dp))
                    Column(Modifier.weight(1f)) {
                        Text(item.title, color = MaterialTheme.colorScheme.onSurface, style = MaterialTheme.typography.titleLarge)
                        Spacer(Modifier.height(4.dp))
                        val meta = listOfNotNull(
                            item.year.takeIf { it > 0 }?.toString(),
                            item.runtime.takeIf { it.isNotBlank() },
                            item.rating.takeIf { it > 0.0 }?.let { String.format(java.util.Locale.ROOT, "%.1f", it) },
                            item.maturity,
                        ).joinToString("  ·  ")
                        if (meta.isNotBlank()) Text(meta, color = TextMuted, style = MaterialTheme.typography.labelMedium)
                        if (item.genres.isNotEmpty()) {
                            Spacer(Modifier.height(4.dp))
                            Text(item.genres.take(4).joinToString("  ·  "), color = TextMuted, style = MaterialTheme.typography.labelSmall)
                        }
                    }
                }

                if (item.description.isNotBlank()) {
                    Spacer(Modifier.height(14.dp))
                    Text(item.description, color = TextMuted, style = MaterialTheme.typography.bodySmall, maxLines = 6, overflow = TextOverflow.Ellipsis)
                }

                Spacer(Modifier.height(18.dp))
                // PHASE 3 (Part D): the Play button + the Download action.
                Row(verticalAlignment = Alignment.CenterVertically) {
                    // Big Play button — white fill + dark ink (the web primary).
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .clip(RoundedCornerShape(14.dp))
                            .background(MaterialTheme.colorScheme.primary)
                            .clickable {
                                if (item.seasonsData.isEmpty()) {
                                    onPlay(null, null)
                                } else {
                                    val season = selectedSeason ?: item.seasonsData.first().number
                                    val episodeNumber = item.seasonsData
                                        .firstOrNull { it.number == season }
                                        ?.episodes?.firstOrNull()?.number
                                    onPlay(season, episodeNumber)
                                }
                            }
                            .padding(vertical = 14.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text("▶  Play", color = MaterialTheme.colorScheme.onPrimary, style = MaterialTheme.typography.titleMedium)
                    }
                    Spacer(Modifier.width(10.dp))
                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(14.dp))
                            .background(MaterialTheme.colorScheme.surfaceContainer)
                            .border(1.dp, MaterialTheme.colorScheme.outline, RoundedCornerShape(14.dp))
                            .clickable(onClick = onDownloadClick)
                            .padding(14.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(
                            Icons.Filled.Download,
                            contentDescription = "Download",
                            tint = MaterialTheme.colorScheme.onSurface,
                        )
                    }
                }
            }
        }

        // Season chips + episodes (series/anime only).
        if (item.seasonsData.isNotEmpty()) {
            item {
                Text(
                    "Seasons",
                    color = MaterialTheme.colorScheme.onSurface,
                    style = MaterialTheme.typography.titleMedium,
                    modifier = Modifier.padding(horizontal = 16.dp),
                )
                Spacer(Modifier.height(8.dp))
                LazyRow(
                    contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 16.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    items(item.seasonsData, key = { it.number }) { season ->
                        val selected = season.number == selectedSeason
                        Text(
                            text = "S${season.number}",
                            color = if (selected) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurface,
                            style = MaterialTheme.typography.labelLarge,
                            modifier = Modifier
                                .clip(RoundedCornerShape(10.dp))
                                .background(if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surfaceContainer)
                                .border(1.dp, if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outline, RoundedCornerShape(10.dp))
                                .clickable { onSelectSeason(season.number) }
                                .padding(horizontal = 14.dp, vertical = 8.dp),
                        )
                    }
                }
                Spacer(Modifier.height(8.dp))
            }

            val seasonData = item.seasonsData.firstOrNull { it.number == selectedSeason } ?: item.seasonsData.first()
            val episodes = seasonData.episodes
            if (episodes.isNotEmpty()) {
                items(episodes, key = { it.id }) { episode ->
                    EpisodeRow(episode = episode, onPlay = { onPlay(episode.season, episode.number) })
                }
            } else {
                item {
                    Text(
                        "No episode list available for this season.",
                        color = TextMuted,
                        style = MaterialTheme.typography.bodySmall,
                        modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
                    )
                }
            }
        }
        item { Spacer(Modifier.height(24.dp)) }
    }
}

@Composable
private fun EpisodeRow(episode: EpisodeDto, onPlay: () -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable { onPlay() }
            .padding(horizontal = 16.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (episode.still?.isNotBlank() == true) {
            AsyncImage(
                model = episode.still,
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier
                    .width(96.dp)
                    .aspectRatio(16f / 9f)
                    .clip(RoundedCornerShape(8.dp)),
            )
        } else {
            Box(
                Modifier
                    .width(96.dp)
                    .aspectRatio(16f / 9f)
                    .clip(RoundedCornerShape(8.dp))
                    .background(Surface),
            )
        }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(
                "E${episode.number} · ${episode.title}",
                color = MaterialTheme.colorScheme.onSurface,
                style = MaterialTheme.typography.bodyMedium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            val meta = listOfNotNull(
                episode.airDate,
                episode.runtime?.takeIf { it.isNotBlank() },
            ).joinToString("  ·  ")
            if (meta.isNotBlank()) Text(meta, color = TextMuted, style = MaterialTheme.typography.labelSmall)
            if (episode.overview?.isNotBlank() == true) {
                Text(episode.overview ?: "", color = TextMuted, style = MaterialTheme.typography.labelSmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
        }
        Text("▶", color = MaterialTheme.colorScheme.onSurface, style = MaterialTheme.typography.titleMedium, modifier = Modifier.size(24.dp))
    }
}
