package com.mavero.app.feature.discover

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
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import coil3.compose.AsyncImage
import com.mavero.app.ui.components.EmptyState
import com.mavero.app.ui.components.ErrorState
import com.mavero.app.ui.components.LoadingState
import com.mavero.app.ui.components.MediaCardData
import com.mavero.app.ui.components.MediaRail
import com.mavero.app.ui.components.MaveroChip
import com.mavero.app.ui.components.ScreenScaffold

/**
 * ANDROID PHASE 2 (C2) — the REAL Discover screen.
 *
 * Type chips (Movies · TV Shows · Anime) switch the {type} path of
 * GET /api/content/discover/{type}. The first ranked item renders as a simple
 * hero (backdrop + title + Play / Details); the rest render as MediaRails.
 * Tap a card → detail/{type}/{id}. Every control is clickable → D-pad focusable.
 */
@Composable
fun DiscoverScreen(
    onTitleClick: (type: String, tmdbId: String) -> Unit,
    onPlayClick: (type: String, tmdbId: String) -> Unit,
    modifier: Modifier = Modifier,
    viewModel: DiscoverViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val type by viewModel.type.collectAsStateWithLifecycle()

    ScreenScaffold(title = "Discover", modifier = modifier) {
        when (val current = state) {
            is DiscoverViewModel.DiscoverState.Loading -> LoadingState("Loading the catalog…")
            is DiscoverViewModel.DiscoverState.Error -> ErrorState("Could not load the catalog.", onRetry = viewModel::load)
            is DiscoverViewModel.DiscoverState.Loaded -> {
                LazyColumn(Modifier.fillMaxSize()) {
                    item {
                        // Type chips — single line, white selected state.
                        Row(
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            modifier = Modifier.padding(horizontal = 16.dp),
                        ) {
                            MaveroChip(label = "Movies", selected = type == "movie", onClick = { viewModel.selectType("movie") })
                            MaveroChip(label = "TV Shows", selected = type == "series", onClick = { viewModel.selectType("series") })
                            MaveroChip(label = "Anime", selected = type == "anime", onClick = { viewModel.selectType("anime") })
                        }
                        Spacer(Modifier.height(14.dp))
                    }

                    // Hero — first item of the payload (keep it simple).
                    current.hero?.let { hero ->
                        item(key = "hero") {
                            DiscoverHero(
                                hero = hero,
                                onPlay = { onPlayClick(hero.type, hero.tmdbId) },
                                onDetails = { onTitleClick(hero.type, hero.tmdbId) },
                            )
                            Spacer(Modifier.height(8.dp))
                        }
                    }

                    current.rails.forEach { (railTitle, railItems) ->
                        item(key = railTitle) {
                            MediaRail(
                                title = railTitle,
                                items = railItems,
                                onItemClick = { onTitleClick(it.type, it.tmdbId) },
                            )
                        }
                    }

                    if (current.hero == null && current.rails.isEmpty()) {
                        item { EmptyState("Nothing to show right now.") }
                    }
                    item { Spacer(Modifier.height(24.dp)) }
                }
            }
        }
    }
}

@Composable
private fun DiscoverHero(
    hero: MediaCardData,
    onPlay: () -> Unit,
    onDetails: () -> Unit,
) {
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .aspectRatio(16f / 9.5f)
            .background(MaterialTheme.colorScheme.surfaceContainer),
    ) {
        val imageUrl = hero.backdropUrl.ifBlank { hero.posterUrl }
        if (imageUrl.isNotBlank()) {
            AsyncImage(
                model = imageUrl,
                contentDescription = hero.title,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize(),
            )
        }
        // Bottom scrim + title + actions (web hero treatment).
        Column(
            modifier = Modifier
                .align(Alignment.BottomStart)
                .fillMaxWidth()
                .background(
                    Brush.verticalGradient(listOf(Color.Transparent, Color.Black.copy(alpha = 0.85f))),
                )
                .padding(horizontal = 16.dp, vertical = 12.dp),
        ) {
            Text(
                text = hero.title,
                color = Color.White,
                style = MaterialTheme.typography.titleLarge,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                HeroButton(label = "Play", filled = true, onClick = onPlay)
                HeroButton(label = "Details", filled = false, onClick = onDetails)
            }
        }
    }
}

@Composable
private fun HeroButton(label: String, filled: Boolean, onClick: () -> Unit) {
    Text(
        text = label,
        color = if (filled) MaterialTheme.colorScheme.onPrimary else Color.White,
        style = MaterialTheme.typography.labelLarge,
        fontWeight = FontWeight.SemiBold,
        modifier = Modifier
            .clip(RoundedCornerShape(10.dp))
            .background(if (filled) MaterialTheme.colorScheme.primary else Color.Black.copy(alpha = 0.55f))
            .then(
                if (filled) {
                    Modifier
                } else {
                    Modifier.border(1.dp, MaterialTheme.colorScheme.outline, RoundedCornerShape(10.dp))
                }
            )
            .clickable(onClick = onClick)
            .padding(horizontal = 18.dp, vertical = 9.dp),
    )
}
