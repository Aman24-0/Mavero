package com.mavero.app.feature.detail

import android.content.Intent
import android.net.Uri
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
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Bookmark
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Movie
import androidx.compose.material.icons.filled.Share
import androidx.compose.material.icons.filled.SmartDisplay
import androidx.compose.material.icons.outlined.BookmarkBorder
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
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
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.mavero.app.data.content.detailWebPath
import com.mavero.app.data.network.dto.EpisodeDto
import com.mavero.app.data.network.dto.MediaItemDto
import com.mavero.app.feature.discover.toCard
import com.mavero.app.ui.components.ErrorState
import com.mavero.app.ui.components.MaveroImage
import com.mavero.app.ui.components.MediaRail
import com.mavero.app.ui.components.MaveroChip
import com.mavero.app.ui.components.SectionHeader
import com.mavero.app.ui.components.SkeletonDetailHero
import com.mavero.app.ui.components.SkeletonEpisodeRows
import com.mavero.app.ui.theme.Background
import com.mavero.app.ui.theme.SectionGap
import com.mavero.app.ui.theme.Spacing
import com.mavero.app.ui.theme.TextMuted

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
private fun DetailTopBar(onBack: () -> Unit, transparent: Boolean, modifier: Modifier = Modifier) {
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

@Composable
private fun DetailBody(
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

/** One icon button in the action row (Trailer / Download / Share). */
@Composable
private fun ActionIconButton(icon: @Composable () -> Unit, onClick: () -> Unit) {
    Box(
        modifier = Modifier
            .clip(RoundedCornerShape(14.dp))
            .background(MaterialTheme.colorScheme.surfaceContainer)
            .border(1.dp, MaterialTheme.colorScheme.outline, RoundedCornerShape(14.dp))
            .clickable(onClick = onClick)
            .padding(13.dp),
        contentAlignment = Alignment.Center,
    ) {
        icon()
    }
}

/** Metadata rows — muted label, normal value, only REAL payload fields. */
@Composable
private fun MetadataRows(item: MediaItemDto) {
    val rows = buildList {
        item.status?.takeIf { it.isNotBlank() }?.let { add("Status" to it) }
        item.director?.takeIf { it.isNotBlank() }?.let { add("Director" to it) }
        if (item.creators.isNotEmpty()) add("Created by" to item.creators.joinToString(", "))
        item.originalLanguage?.takeIf { it.isNotBlank() }?.let { add("Original language" to it.uppercase()) }
        item.rating.takeIf { it > 0.0 }?.let { add("Rating" to String.format(java.util.Locale.ROOT, "%.1f / 10", it)) }
        item.runtime.takeIf { it.isNotBlank() && it != "Unknown" }?.let { add("Runtime" to it) }
        item.releaseDate?.takeIf { it.isNotBlank() }?.let { add("Release date" to it) }
        item.maturity?.takeIf { it.isNotBlank() }?.let { add("Maturity" to it) }
    }
    if (rows.isEmpty()) return
    Column(Modifier.padding(horizontal = Spacing.lg, vertical = Spacing.sm)) {
        rows.forEach { (label, value) ->
            Row(Modifier.padding(vertical = 3.dp)) {
                Text(
                    label,
                    color = TextMuted,
                    style = MaterialTheme.typography.bodySmall,
                    modifier = Modifier.width(132.dp),
                )
                Text(
                    value,
                    color = MaterialTheme.colorScheme.onSurface,
                    style = MaterialTheme.typography.bodySmall,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

/** One cast card: circular photo (initial fallback) + name + character. */
@Composable
private fun CastCard(member: com.mavero.app.data.network.dto.CastMemberDto) {
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        modifier = Modifier.width(76.dp),
    ) {
        val photo = member.photo
        if (!photo.isNullOrBlank()) {
            MaveroImage(
                url = photo,
                contentDescription = member.name,
                modifier = Modifier
                    .size(64.dp)
                    .clip(CircleShape)
                    .background(MaterialTheme.colorScheme.surfaceContainer),
            )
        } else {
            Box(
                modifier = Modifier
                    .size(64.dp)
                    .clip(CircleShape)
                    .background(MaterialTheme.colorScheme.surfaceContainerHigh),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    member.name.trim().take(1).uppercase().ifBlank { "?" },
                    color = TextMuted,
                    style = MaterialTheme.typography.titleMedium,
                )
            }
        }
        Spacer(Modifier.height(Spacing.xs))
        Text(
            member.name,
            color = MaterialTheme.colorScheme.onSurface,
            style = MaterialTheme.typography.bodySmall,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        member.character?.takeIf { it.isNotBlank() }?.let {
            Text(
                it,
                color = TextMuted,
                style = MaterialTheme.typography.labelSmall,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/**
 * One episode row (web episode guide): still, E-number + title, air date ·
 * runtime, 2-line overview, and a Download icon on the right. Tap the row →
 * the player; tap the Download icon → the sheet scoped to THIS episode.
 */
@Composable
private fun EpisodeRow(
    episode: EpisodeDto,
    onPlay: () -> Unit,
    onDownload: () -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onPlay)
            .padding(horizontal = Spacing.lg, vertical = Spacing.sm),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (episode.still?.isNotBlank() == true) {
            MaveroImage(
                url = episode.still ?: "",
                contentDescription = null,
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
                    .background(MaterialTheme.colorScheme.surfaceContainer),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    Icons.Filled.Movie,
                    contentDescription = null,
                    tint = TextMuted,
                    modifier = Modifier.size(20.dp),
                )
            }
        }
        Spacer(Modifier.width(Spacing.md))
        Column(Modifier.weight(1f)) {
            Text(
                "E${episode.number} · ${episode.title}",
                color = MaterialTheme.colorScheme.onSurface,
                style = MaterialTheme.typography.bodyMedium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            val meta = listOfNotNull(
                episode.airDate?.takeIf { it.isNotBlank() },
                episode.runtime?.takeIf { it.isNotBlank() },
            ).joinToString("  ·  ")
            if (meta.isNotBlank()) {
                Text(meta, color = TextMuted, style = MaterialTheme.typography.bodySmall)
            }
            if (episode.overview?.isNotBlank() == true) {
                Text(
                    episode.overview ?: "",
                    color = TextMuted,
                    style = MaterialTheme.typography.bodySmall,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        // Per-episode Download (R1.1.3).
        IconButton(onClick = onDownload) {
            Icon(
                Icons.Filled.Download,
                contentDescription = "Download episode ${episode.number}",
                tint = MaterialTheme.colorScheme.onSurface,
                modifier = Modifier.size(20.dp),
            )
        }
    }
}
