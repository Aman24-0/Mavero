package com.mavero.app.feature.detail

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.Movie
import androidx.compose.material.icons.filled.Share
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.mavero.app.data.network.dto.EpisodeDto
import com.mavero.app.data.network.dto.MediaItemDto
import com.mavero.app.ui.components.MaveroImage
import com.mavero.app.ui.theme.Spacing
import com.mavero.app.ui.theme.TextMuted

/** One icon button in the action row (Trailer / Download / Share). */
@Composable
internal fun ActionIconButton(icon: @Composable () -> Unit, onClick: () -> Unit) {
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
internal fun MetadataRows(item: MediaItemDto) {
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
internal fun CastCard(member: com.mavero.app.data.network.dto.CastMemberDto) {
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
internal fun EpisodeRow(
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
