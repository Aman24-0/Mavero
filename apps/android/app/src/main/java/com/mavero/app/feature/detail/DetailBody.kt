package com.mavero.app.feature.detail

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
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
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Bookmark
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Share
import androidx.compose.material.icons.filled.SmartDisplay
import androidx.compose.material.icons.outlined.BookmarkBorder
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.mavero.app.data.content.detailWebPath
import com.mavero.app.data.network.dto.MediaItemDto
import com.mavero.app.feature.discover.toCard
import com.mavero.app.ui.components.MaveroChip
import com.mavero.app.ui.components.MaveroImage
import com.mavero.app.ui.components.MediaRail
import com.mavero.app.ui.components.SectionHeader
import com.mavero.app.ui.components.SkeletonEpisodeRows
import com.mavero.app.ui.theme.Background
import com.mavero.app.ui.theme.SectionGap
import com.mavero.app.ui.theme.Spacing
import com.mavero.app.ui.theme.TextMuted

@Composable
internal fun DetailBody(
    item: MediaItemDto,
    onBack: () -> Unit,
    selectedSeason: Int?,
    seasonGuides: Map<Int, DetailViewModel.SeasonGuideState>,
    recommendations: DetailViewModel.RecommendationsState,
    libraryState: DetailViewModel.LibraryState,
    onSelectSeason: (Int) -> Unit,
    onRetrySeasonGuide: (Int) -> Unit,
    onPlay: (Int?, Int?) -> Unit,
    onPlaySeries: () -> Unit,
    onDownloadClick: () -> Unit,
    onEpisodeDownloadClick: (Int, Int) -> Unit,
    onToggleLibrary: () -> Unit,
    onRelatedClick: (type: String, tmdbId: String) -> Unit,
) {
    val context = LocalContext.current
    var overviewExpanded by remember(item.id) { mutableStateOf(false) }

    fun openTrailer(key: String) {
        // YouTube app FIRST (vnd.youtube:), browser fallback (R2.3).
        runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("vnd.youtube:$key"))) }
            .onFailure {
                runCatching {
                    context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://www.youtube.com/watch?v=$key")))
                }
            }
    }

    fun share() {
        val url = detailWebPath(
            type = item.type,
            tmdbId = item.numericTmdbId,
            isAnime = item.isAnime,
            animeFormat = item.animeFormat,
        )
        val send = Intent(Intent.ACTION_SEND).apply {
            this.type = "text/plain"
            putExtra(Intent.EXTRA_TEXT, "Watch ${item.title} on Mavero: $url")
        }
        runCatching { context.startActivity(Intent.createChooser(send, "Share")) }
    }

    LazyColumn(Modifier.fillMaxSize()) {
        // 1. Backdrop hero (16:9) with the page-background gradient + Back.
        item(key = "hero") {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .aspectRatio(16f / 9f)
                    .background(MaterialTheme.colorScheme.surfaceContainer),
            ) {
                val heroArt = item.backdropHero ?: item.backdrop
                // R6.3 — shimmer while the hero loads, neutral fallback.
                MaveroImage(
                    url = heroArt,
                    contentDescription = null,
                    modifier = Modifier.fillMaxSize(),
                )
                // Gradient into the page background (web hero treatment).
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(
                            Brush.verticalGradient(
                                0f to Color.Transparent,
                                0.55f to Color.Transparent,
                                1f to Background,
                            ),
                        ),
                )
                DetailTopBar(
                    onBack = { onBack() },
                    transparent = true,
                    // R6.4 — the hero is full-bleed: keep the Back button below
                    // the status bar (the Loading branch pads its own column).
                    modifier = Modifier
                        .align(Alignment.TopStart)
                        .statusBarsPadding(),
                )
            }
        }

        // 2. Poster + title block.
        item(key = "title-block") {
            Column(Modifier.padding(horizontal = Spacing.lg)) {
                Row(verticalAlignment = Alignment.Top) {
                    // R6.3 — the 2:3 poster: shimmer placeholder, no jumps.
                    MaveroImage(
                        url = item.poster,
                        contentDescription = null,
                        modifier = Modifier
                            .width(110.dp)
                            .aspectRatio(2f / 3f)
                            .clip(RoundedCornerShape(10.dp)),
                    )
                    Spacer(Modifier.width(Spacing.md))
                    Column(Modifier.weight(1f)) {
                        Text(
                            item.title,
                            color = MaterialTheme.colorScheme.onSurface,
                            style = MaterialTheme.typography.headlineSmall,
                        )
                        Spacer(Modifier.height(Spacing.xs))
                        val meta = listOfNotNull(
                            item.year.takeIf { it > 0 }?.toString(),
                            item.runtime.takeIf { it.isNotBlank() },
                            item.rating.takeIf { it > 0.0 }?.let { String.format(java.util.Locale.ROOT, "%.1f", it) },
                            item.maturity?.takeIf { it.isNotBlank() },
                        ).joinToString("  ·  ")
                        if (meta.isNotBlank()) {
                            Text(meta, color = TextMuted, style = MaterialTheme.typography.bodySmall)
                        }
                        if (item.genres.isNotEmpty()) {
                            Spacer(Modifier.height(Spacing.xs))
                            Text(
                                item.genres.joinToString("  ·  "),
                                color = TextMuted,
                                style = MaterialTheme.typography.bodySmall,
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                }

                // 3. Action row: Play (primary) · Trailer · Download (movie only) · Share.
                Spacer(Modifier.height(Spacing.md))
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.sm)) {
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .clip(RoundedCornerShape(14.dp))
                            .background(MaterialTheme.colorScheme.primary)
                            .clickable {
                                if (item.seasonsData.isEmpty()) onPlay(null, null) else onPlaySeries()
                            }
                            .padding(vertical = Spacing.md),
                        contentAlignment = Alignment.Center,
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            Icon(
                                Icons.Filled.PlayArrow,
                                contentDescription = null,
                                tint = MaterialTheme.colorScheme.onPrimary,
                                modifier = Modifier.size(20.dp),
                            )
                            Text("Play", color = MaterialTheme.colorScheme.onPrimary, style = MaterialTheme.typography.labelLarge)
                        }
                    }
                    item.trailerKey?.takeIf { it.isNotBlank() }?.let { key ->
                        ActionIconButton(
                            icon = { Icon(Icons.Filled.SmartDisplay, contentDescription = "Trailer", tint = MaterialTheme.colorScheme.onSurface) },
                            onClick = { openTrailer(key) },
                        )
                    }
                    // R1.1.5 — the top-level Download button exists for MOVIES
                    // only; series/anime download per episode below.
                    if (item.seasonsData.isEmpty()) {
                        ActionIconButton(
                            icon = { Icon(Icons.Filled.Download, contentDescription = "Download", tint = MaterialTheme.colorScheme.onSurface) },
                            onClick = onDownloadClick,
                        )
                    }
                    // R4.1.2 — Add to Library (EVERY type; guests save too).
                    // In-library = filled bookmark, out = outline.
                    ActionIconButton(
                        icon = {
                            Icon(
                                if (libraryState.inLibrary) Icons.Filled.Bookmark else Icons.Outlined.BookmarkBorder,
                                contentDescription = if (libraryState.inLibrary) "In your library" else "Add to library",
                                tint = MaterialTheme.colorScheme.onSurface,
                            )
                        },
                        onClick = onToggleLibrary,
                    )
                    ActionIconButton(
                        icon = { Icon(Icons.Filled.Share, contentDescription = "Share", tint = MaterialTheme.colorScheme.onSurface) },
                        onClick = { share() },
                    )
                }
            }
        }

        // 4. Metadata rows (label → value; only what the payload really carries).
        item(key = "metadata") {
            MetadataRows(item = item)
        }

        // 5. Overview — 4 lines + Read more.
        if (item.description.isNotBlank()) {
            item(key = "overview") {
                Column(Modifier.padding(horizontal = Spacing.lg)) {
                    SectionHeader("Story")
                    Text(
                        item.description,
                        color = TextMuted,
                        style = MaterialTheme.typography.bodyMedium,
                        maxLines = if (overviewExpanded) Int.MAX_VALUE else 4,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Text(
                        text = if (overviewExpanded) "Show less" else "Read more",
                        color = MaterialTheme.colorScheme.onSurface,
                        style = MaterialTheme.typography.labelMedium,
                        modifier = Modifier
                            .clickable { overviewExpanded = !overviewExpanded }
                            .padding(vertical = Spacing.xs),
                    )
                }
            }
        }

        // 6. Cast rail.
        if (item.cast.isNotEmpty()) {
            item(key = "cast-header") { SectionHeader("Cast") }
            item(key = "cast-rail") {
                LazyRow(
                    contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = Spacing.lg),
                    horizontalArrangement = Arrangement.spacedBy(Spacing.md),
                ) {
                    items(item.cast, key = { it.id.ifBlank { it.name } }) { member ->
                        CastCard(member = member)
                    }
                }
            }
        }

        // 7. Episodes (series/anime) — the season guide from the season endpoint.
        if (item.seasonsData.isNotEmpty()) {
            item(key = "episodes-header") {
                Column {
                    SectionHeader("Episodes")
                    LazyRow(
                        contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = Spacing.lg),
                        horizontalArrangement = Arrangement.spacedBy(Spacing.sm),
                    ) {
                        items(item.seasonsData, key = { it.number }) { season ->
                            MaveroChip(
                                label = "S${season.number}",
                                selected = season.number == selectedSeason,
                                onClick = { onSelectSeason(season.number) },
                            )
                        }
                    }
                    Spacer(Modifier.height(Spacing.sm))
                }
            }
            val guide = selectedSeason?.let { seasonGuides[it] }
            when (guide) {
                null, is DetailViewModel.SeasonGuideState.Loading -> item(key = "episodes-skeleton") {
                    SkeletonEpisodeRows()
                }
                is DetailViewModel.SeasonGuideState.Error -> item(key = "episodes-error") {
                    Row(
                        modifier = Modifier.padding(horizontal = Spacing.lg, vertical = Spacing.sm),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            "This season's episodes could not be loaded.",
                            color = TextMuted,
                            style = MaterialTheme.typography.bodySmall,
                            modifier = Modifier.weight(1f),
                        )
                        Text(
                            "Retry",
                            color = MaterialTheme.colorScheme.onPrimary,
                            style = MaterialTheme.typography.labelMedium,
                            modifier = Modifier
                                .clip(RoundedCornerShape(8.dp))
                                .background(MaterialTheme.colorScheme.primary)
                                .clickable { onRetrySeasonGuide(selectedSeason ?: 0) }
                                .padding(horizontal = Spacing.md, vertical = Spacing.xs),
                        )
                    }
                }
                is DetailViewModel.SeasonGuideState.Loaded -> {
                    val episodes = guide.season.episodes.sortedBy { it.number }
                    if (episodes.isEmpty()) {
                        item(key = "episodes-empty") {
                            Text(
                                "No episodes have aired for this season yet.",
                                color = TextMuted,
                                style = MaterialTheme.typography.bodySmall,
                                modifier = Modifier.padding(horizontal = Spacing.lg, vertical = Spacing.sm),
                            )
                        }
                    } else {
                        items(episodes, key = { it.id }) { episode ->
                            EpisodeRow(
                                episode = episode,
                                onPlay = { onPlay(episode.season, episode.number) },
                                onDownload = { onEpisodeDownloadClick(episode.season, episode.number) },
                            )
                        }
                    }
                }
            }
        }

        // 8. You may like — the classified recommendations rail.
        if (recommendations is DetailViewModel.RecommendationsState.Loaded && recommendations.items.isNotEmpty()) {
            item(key = "related") {
                MediaRail(
                    title = "You may like",
                    items = recommendations.items.map { it.toCard() },
                    onItemClick = { onRelatedClick(it.type, it.tmdbId) },
                    modifier = Modifier.padding(top = Spacing.sm),
                )
            }
        }

        item(key = "bottom-space") { Spacer(Modifier.height(SectionGap)) }
    }
}
