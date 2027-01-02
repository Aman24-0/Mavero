package com.mavero.app.feature.detail

import android.content.Intent
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Movie
import androidx.compose.material.icons.outlined.Star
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.mavero.app.data.content.detailWebPath
import com.mavero.app.data.network.dto.MediaItemDto
import com.mavero.app.data.network.dto.WatchProgressRecordDto
import com.mavero.app.feature.discover.toCard
import com.mavero.app.ui.components.MediaCardData
import com.mavero.app.ui.components.MaveroImage
import com.mavero.app.ui.components.SectionHeader
import com.mavero.app.ui.components.SkeletonEpisodeRows
import com.mavero.app.ui.theme.Background
import com.mavero.app.ui.theme.Outline
import com.mavero.app.ui.theme.SectionGap
import com.mavero.app.ui.theme.Spacing
import com.mavero.app.ui.theme.TextMuted

/**
 * R7 (detail redesign) — the page orchestrator. Section order (mockup §2):
 * hero → poster+title+actions → Story → More details (fact grid) → Cast →
 * Episodes (series/anime: season dropdown + watched line + rows) → You may
 * like (Discover-style cards) → bottom. The old intent-based trailer and the
 * action-row Share are gone (inline WebView trailer + hero Share instead).
 */
@Composable
internal fun DetailBody(
    item: MediaItemDto,
    listState: LazyListState,
    trailerActive: Boolean,
    onToggleTrailer: () -> Unit,
    onBack: () -> Unit,
    onShare: () -> Unit,
    selectedSeason: Int?,
    seasonGuides: Map<Int, DetailViewModel.SeasonGuideState>,
    recommendations: DetailViewModel.RecommendationsState,
    libraryState: DetailViewModel.LibraryState,
    lastWatched: DetailViewModel.SeasonEpisode?,
    movieProgress: WatchProgressRecordDto?,
    episodeProgress: Map<String, WatchProgressRecordDto>,
    onSelectSeason: (Int) -> Unit,
    onRetrySeasonGuide: (Int) -> Unit,
    onPlay: (Int?, Int?) -> Unit,
    onPlaySeries: () -> Unit,
    onDownloadClick: () -> Unit,
    onEpisodeDownloadClick: (Int, Int) -> Unit,
    onToggleLibrary: () -> Unit,
    onRelatedClick: (type: String, tmdbId: String) -> Unit,
) {
    val isSeries = item.seasonsData.isNotEmpty()
    LazyColumn(
        state = listState,
        modifier = Modifier.fillMaxWidth().navigationBarsPadding(),
    ) {
        // 1. Hero — full-bleed backdrop + glass controls (+ inline trailer).
        item(key = "hero") {
            DetailHero(
                item = item,
                trailerActive = trailerActive,
                onToggleTrailer = onToggleTrailer,
                onBack = onBack,
                onShare = onShare,
            )
        }

        // 2. Poster + title block (overlaps the hero) + the action row.
        item(key = "head") {
            val resume = lastWatched
            val playModel = buildPlayButtonModel(
                isSeries = isSeries,
                movieRecord = movieProgress,
                resumeSeason = resume?.season,
                resumeEpisode = resume?.episode,
                resumeEpisodeRecord = resume?.let { episodeProgress["${it.season}:${it.episode}"] },
            )
            DetailHead(
                item = item,
                playModel = playModel,
                inLibrary = libraryState.inLibrary,
                onPlay = { if (isSeries) onPlaySeries() else onPlay(null, null) },
                onDownload = onDownloadClick,
                onToggleLibrary = onToggleLibrary,
            )
        }

        // 3. Story — BEFORE the details (existing 4-line + Read more behaviour).
        if (item.description.isNotBlank()) {
            item(key = "story") {
                StorySection(
                    description = item.description,
                    modifier = Modifier.padding(top = Spacing.xl),
                )
            }
        }

        // 4. More details — the 2-column fact grid.
        item(key = "facts") {
            Column(Modifier.padding(top = SectionGap)) {
                SectionHeader("More details")
                DetailFacts(item = item)
            }
        }

        // 5. Cast rail.
        if (item.cast.isNotEmpty()) {
            item(key = "cast-header") {
                SectionHeader("Cast", modifier = Modifier.padding(top = SectionGap))
            }
            item(key = "cast-rail") {
                DetailCast(members = item.cast)
            }
        }

        // 6. Episodes (series/anime) — season dropdown + watched + rows.
        if (isSeries) {
            item(key = "episodes-header") {
                DetailEpisodesHeader(
                    item = item,
                    selectedSeason = selectedSeason,
                    onSelectSeason = onSelectSeason,
                    modifier = Modifier.padding(top = SectionGap),
                )
            }
            val guide = selectedSeason?.let { seasonGuides[it] }
            when (guide) {
                null, is DetailViewModel.SeasonGuideState.Loading -> item(key = "episodes-skeleton") {
                    SkeletonEpisodeRows()
                }
                is DetailViewModel.SeasonGuideState.Error -> item(key = "episodes-error") {
                    SeasonErrorRow(
                        onRetry = { onRetrySeasonGuide(selectedSeason ?: 0) },
                        modifier = Modifier.padding(horizontal = Spacing.lg, vertical = Spacing.sm),
                    )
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
                        item(key = "watched-bar") {
                            DetailWatchedBar(
                                episodes = episodes,
                                episodeRecords = episodeProgress,
                                selectedSeason = selectedSeason,
                                modifier = Modifier.padding(top = Spacing.xs),
                            )
                        }
                        items(episodes, key = { it.id }) { episode ->
                            DetailEpisodeRow(
                                episode = episode,
                                record = episodeProgress["${episode.season}:${episode.number}"],
                                isResume = lastWatched != null &&
                                    lastWatched.season == episode.season &&
                                    lastWatched.episode == episode.number,
                                onPlay = { onPlay(episode.season, episode.number) },
                                onDownload = { onEpisodeDownloadClick(episode.season, episode.number) },
                            )
                        }
                    }
                }
            }
        }

        // 7. You may like — the Discover-style cards (same data as before).
        if (recommendations is DetailViewModel.RecommendationsState.Loaded && recommendations.items.isNotEmpty()) {
            item(key = "related") {
                Column(Modifier.padding(top = SectionGap)) {
                    SectionHeader("You may like")
                    RelatedRail(
                        cards = recommendations.items.map { it.toCard() },
                        onItemClick = onRelatedClick,
                    )
                }
            }
        }

        item(key = "bottom-space") { Spacer(Modifier.height(SectionGap)) }
    }
}

/** Story: heading + 4 lines + Read more / Show less (behaviour unchanged). */
@Composable
private fun StorySection(description: String, modifier: Modifier = Modifier) {
    var expanded by remember { mutableStateOf(false) }
    Column(modifier = modifier.padding(horizontal = Spacing.lg)) {
        SectionHeader("Story")
        Text(
            description,
            color = TextMuted,
            fontSize = 13.5.sp,
            lineHeight = 21.sp,
            maxLines = if (expanded) Int.MAX_VALUE else 4,
            overflow = TextOverflow.Ellipsis,
        )
        Text(
            text = if (expanded) "Show less" else "Read more",
            color = MaterialTheme.colorScheme.onSurface,
            style = MaterialTheme.typography.labelMedium,
            fontWeight = FontWeight.Bold,
            modifier = Modifier
                .clickable { expanded = !expanded }
                .padding(top = Spacing.sm),
        )
    }
}

/** The season guide's inline error + retry (behaviour unchanged from R1.1). */
@Composable
private fun SeasonErrorRow(onRetry: () -> Unit, modifier: Modifier = Modifier) {
    Row(modifier = modifier, verticalAlignment = Alignment.CenterVertically) {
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
                .clickable(onClick = onRetry)
                .padding(horizontal = Spacing.md, vertical = Spacing.xs),
        )
    }
}

/**
 * "You may like" — the Discover card look on the SAME recommendation data:
 * 2:3 poster with the ★ badge top-right, 1-line title, "2023 · Movie" meta.
 * Tap still opens that title's detail (unchanged); no play circle here.
 */
@Composable
private fun RelatedRail(cards: List<MediaCardData>, onItemClick: (type: String, tmdbId: String) -> Unit) {
    LazyRow(
        contentPadding = PaddingValues(horizontal = Spacing.lg),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        items(cards, key = { it.id }) { card ->
            RelatedCard(card = card, onClick = { onItemClick(card.type, card.tmdbId) })
        }
    }
}

@Composable
private fun RelatedCard(card: MediaCardData, onClick: () -> Unit) {
    Column(Modifier.width(104.dp)) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .aspectRatio(2f / 3f)
                .clip(RoundedCornerShape(10.dp))
                .background(MaterialTheme.colorScheme.surfaceContainer)
                .border(1.dp, Outline, RoundedCornerShape(10.dp))
                .clickable(onClick = onClick),
        ) {
            val poster = card.posterSmall.ifBlank { card.posterUrl }
            if (poster.isNotBlank()) {
                MaveroImage(url = poster, contentDescription = card.title, modifier = Modifier.matchParentSize())
            } else {
                Box(Modifier.matchParentSize(), contentAlignment = Alignment.Center) {
                    Icon(Icons.Filled.Movie, contentDescription = null, tint = TextMuted)
                }
            }
            // ★ badge top-right (the rating half of meta "2023 · 7.3").
            card.meta?.substringAfterLast("·")?.trim()?.let { rating ->
                if (rating.isNotEmpty()) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier
                            .align(Alignment.TopEnd)
                            .padding(6.dp)
                            .clip(RoundedCornerShape(6.dp))
                            .background(Background.copy(alpha = 0.72f))
                            .padding(horizontal = 5.dp, vertical = 2.dp),
                    ) {
                        Icon(
                            Icons.Outlined.Star,
                            contentDescription = null,
                            tint = Color.White,
                            modifier = Modifier.size(10.dp),
                        )
                        Spacer(Modifier.width(2.dp))
                        Text(rating, color = Color.White, fontSize = 10.sp)
                    }
                }
            }
        }
        Text(
            card.title,
            color = MaterialTheme.colorScheme.onSurface,
            fontSize = 11.5.sp,
            fontWeight = FontWeight.Medium,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.padding(top = 6.dp),
        )
        card.tagMeta?.let {
            Text(
                it,
                color = TextMuted,
                fontSize = 10.5.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/** The share intent for the hero / mini bar (same message as before R7). */
@Composable
internal fun rememberDetailShare(item: MediaItemDto): () -> Unit {
    val context = LocalContext.current
    return remember(item.id, context) {
        {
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
    }
}
