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
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.Movie
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.mavero.app.data.network.dto.EpisodeDto
import com.mavero.app.data.network.dto.MediaItemDto
import com.mavero.app.data.network.dto.WatchProgressRecordDto
import com.mavero.app.ui.components.MaveroImage
import com.mavero.app.ui.theme.Outline
import com.mavero.app.ui.theme.OutlineVariant
import com.mavero.app.ui.theme.Spacing
import com.mavero.app.ui.theme.TextMuted

/**
 * R7 (detail redesign) — the EPISODES section (series / anime only):
 *
 *  - header row: "Episodes" + a season DROPDOWN pill ("Season 1 · 13 ep ▾")
 *    replacing the old S1/S2/S3 chip row; the menu lists every season with
 *    its episode count and a tick on the selected one;
 *  - a "N of M watched" line + thin progress bar (completed episodes of the
 *    selected season, from the local progress records);
 *  - episode rows: 16:9 thumbnail with a thin progress bar at its bottom
 *    edge when in-progress, a ✓ tick when completed; "E5 · title" (+ a
 *    RESUME tag on the last-watched episode), date · runtime, 2-line
 *    overview, and the per-episode Download icon (unchanged behaviour).
 */
@Composable
internal fun DetailEpisodesHeader(
    item: MediaItemDto,
    selectedSeason: Int?,
    onSelectSeason: (Int) -> Unit,
    modifier: Modifier = Modifier,
) {
    var expanded by remember { mutableStateOf(false) }
    val season = item.seasonsData.firstOrNull { it.number == selectedSeason }
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = modifier
            .fillMaxWidth()
            .padding(horizontal = Spacing.lg),
    ) {
        Text(
            "Episodes",
            color = MaterialTheme.colorScheme.onSurface,
            fontSize = 17.sp,
            fontWeight = FontWeight.ExtraBold,
            modifier = Modifier.weight(1f),
        )
        if (season != null) {
            Box {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .height(32.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .background(MaterialTheme.colorScheme.surfaceContainer)
                        .border(1.dp, Outline, RoundedCornerShape(10.dp))
                        .clickable { expanded = true }
                        .padding(horizontal = 12.dp),
                ) {
                    Text(
                        "Season ${season.number} · ${season.episodeCount} ep",
                        color = MaterialTheme.colorScheme.onSurface,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Bold,
                    )
                    Spacer(Modifier.width(6.dp))
                    Icon(
                        Icons.Filled.KeyboardArrowDown,
                        contentDescription = "Choose season",
                        tint = TextMuted,
                        modifier = Modifier.size(16.dp),
                    )
                }
                DropdownMenu(
                    expanded = expanded,
                    onDismissRequest = { expanded = false },
                    containerColor = MaterialTheme.colorScheme.surfaceContainerHigh,
                ) {
                    item.seasonsData.forEach { s ->
                        DropdownMenuItem(
                            text = {
                                Text(
                                    "Season ${s.number} · ${s.episodeCount} ep",
                                    color = MaterialTheme.colorScheme.onSurface,
                                    fontSize = 13.sp,
                                )
                            },
                            trailingIcon = {
                                if (s.number == selectedSeason) {
                                    Icon(
                                        Icons.Filled.Check,
                                        contentDescription = "Selected",
                                        tint = MaterialTheme.colorScheme.onSurface,
                                        modifier = Modifier.size(18.dp),
                                    )
                                }
                            },
                            onClick = {
                                onSelectSeason(s.number)
                                expanded = false
                            },
                        )
                    }
                }
            }
        }
    }
}

/** "N of M watched" + the thin completion bar (hidden without episodes). */
@Composable
internal fun DetailWatchedBar(
    episodes: List<EpisodeDto>,
    episodeRecords: Map<String, WatchProgressRecordDto>,
    selectedSeason: Int?,
    modifier: Modifier = Modifier,
) {
    if (episodes.isEmpty()) return
    val completed = episodes.count {
        episodeRecords["$selectedSeason:${it.number}"]?.completionState == "completed"
    }
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        modifier = modifier
            .fillMaxWidth()
            .padding(horizontal = Spacing.lg, vertical = 0.dp),
    ) {
        Text(
            "$completed of ${episodes.size} watched",
            color = TextMuted,
            fontSize = 11.5.sp,
        )
        Box(
            modifier = Modifier
                .weight(1f)
                .height(3.dp)
                .clip(CircleShape)
                .background(OutlineVariant),
        ) {
            if (completed > 0) {
                Box(
                    modifier = Modifier
                        .fillMaxHeight()
                        .fillMaxWidth(completed.toFloat() / episodes.size)
                        .background(Color.White),
                )
            }
        }
    }
}

/**
 * One episode row (web episode guide): still, E-number + title (+ RESUME
 * tag on the last-watched episode), air date · runtime, 2-line overview,
 * ✓ tick / progress bar on the thumb, and a Download icon on the right.
 * Tap the row → the player; tap Download → the sheet scoped to THIS episode.
 */
@Composable
internal fun DetailEpisodeRow(
    episode: EpisodeDto,
    record: WatchProgressRecordDto?,
    isResume: Boolean,
    onPlay: () -> Unit,
    onDownload: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val completion = record?.completionState
    val progressFraction = if (completion == "in_progress" && record != null) {
        watchedFraction(record)
    } else {
        null
    }
    Row(
        modifier = modifier
            .fillMaxWidth()
            .clickable(onClick = onPlay)
            .padding(horizontal = Spacing.lg, vertical = Spacing.sm),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        // 16:9 thumbnail (~104 dp) with progress/tick overlays.
        Box(
            modifier = Modifier
                .width(104.dp)
                .aspectRatio(16f / 9f)
                .clip(RoundedCornerShape(9.dp)),
        ) {
            if (episode.still?.isNotBlank() == true) {
                MaveroImage(
                    url = episode.still ?: "",
                    contentDescription = null,
                    modifier = Modifier.matchParentSize(),
                )
            } else {
                Box(
                    Modifier
                        .fillMaxWidth()
                        .aspectRatio(16f / 9f)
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
            // ✓ tick when the episode is completed.
            if (completion == "completed") {
                Box(
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .padding(6.dp)
                        .size(16.dp)
                        .clip(CircleShape)
                        .background(Color.White),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        Icons.Filled.Check,
                        contentDescription = "Watched",
                        tint = Color(0xFF050708),
                        modifier = Modifier.size(11.dp),
                    )
                }
            }
            // Thin progress bar at the thumb's bottom edge when in-progress.
            if (progressFraction != null) {
                Box(
                    Modifier
                        .align(Alignment.BottomStart)
                        .fillMaxWidth()
                        .height(3.dp)
                        .background(Color.White.copy(alpha = 0.15f)),
                ) {
                    Box(
                        Modifier
                            .fillMaxHeight()
                            .fillMaxWidth(progressFraction)
                            .background(Color.White),
                    )
                }
            }
        }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    "E${episode.number} · ${episode.title}",
                    color = MaterialTheme.colorScheme.onSurface,
                    fontSize = 13.5.sp,
                    fontWeight = FontWeight.Bold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f, fill = false),
                )
                if (isResume) {
                    Spacer(Modifier.width(6.dp))
                    Text(
                        "RESUME",
                        color = Color(0xFF050708),
                        fontSize = 9.5.sp,
                        fontWeight = FontWeight.ExtraBold,
                        letterSpacing = 0.6.sp,
                        modifier = Modifier
                            .clip(RoundedCornerShape(5.dp))
                            .background(Color.White)
                            .padding(horizontal = 6.dp, vertical = 2.dp),
                    )
                }
            }
            val meta = listOfNotNull(
                episode.airDate?.takeIf { it.isNotBlank() },
                episode.runtime?.takeIf { it.isNotBlank() },
            ).joinToString("  ·  ")
            if (meta.isNotBlank()) {
                Text(
                    meta,
                    color = TextMuted,
                    fontSize = 11.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            if (episode.overview?.isNotBlank() == true) {
                Spacer(Modifier.height(4.dp))
                Text(
                    episode.overview ?: "",
                    color = TextMuted,
                    fontSize = 11.5.sp,
                    lineHeight = 16.sp,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        // Per-episode Download (R1.1.3) — unchanged.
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
