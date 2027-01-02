package com.mavero.app.feature.upcoming

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Notifications
import androidx.compose.material.icons.outlined.Star
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.mavero.app.ui.components.MaveroImage
import com.mavero.app.ui.theme.Outline

/**
 * UPCOMING REBUILD — the COMPACT RAIL CARD, ported from the web's
 * UpcomingCard.svelte: a vertical poster card for the date rails.
 *
 * Poster overlays: type badge (top-left, "Movie/Series/Anime Movie/Anime
 * Series"), the remind-me BELL (top-right — a SIBLING tap target that NEVER
 * opens the detail), the countdown pill ("Today / Tomorrow / In 4 days",
 * bottom-left) and the release date (bottom-right). Body: title, the
 * Theatrical (solid white) / OTT (outlined) badges from releaseKinds,
 * S01 · E02 (or Episode N), the ★ rating, the episode title when present,
 * provider logos (up to 2 + "+N") and the genres line ("Drama · Thriller").
 *
 * Tap anywhere else → the detail page (the screen's onTitleClick).
 */
val UpcomingCardWidth = 150.dp

@Composable
fun UpcomingCard(
    item: UpcomingCardModel,
    reminded: Boolean,
    countdown: String,
    onClick: () -> Unit,
    onToggleReminder: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Box(modifier = modifier.width(UpcomingCardWidth)) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(12.dp))
                .background(MaterialTheme.colorScheme.surface)
                .border(1.dp, Outline, RoundedCornerShape(12.dp))
                .clickable(onClick = onClick),
        ) {
            PosterWithOverlays(item, countdown)
            CardBody(item)
        }
        // The bell — a SIBLING of the card content (own tap target; toggling
        // a reminder never opens the detail).
        UpcomingBellButton(
            reminded = reminded,
            onClick = onToggleReminder,
            modifier = Modifier
                .align(Alignment.TopEnd)
                .padding(6.dp),
        )
    }
}

@Composable
private fun PosterWithOverlays(item: UpcomingCardModel, countdown: String) {
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .aspectRatio(2f / 3f)
            .background(MaterialTheme.colorScheme.surfaceContainer),
    ) {
        if (item.poster.isNotBlank()) {
            MaveroImage(
                url = item.poster,
                contentDescription = item.title,
                modifier = Modifier.fillMaxSize(),
            )
        }
        // Type badge (top-left) — "MOVIE / SERIES / ANIME MOVIE / ANIME SERIES".
        Text(
            text = item.typeBadge().uppercase(),
            color = Color.White,
            style = MaterialTheme.typography.labelSmall,
            fontSize = 8.sp,
            maxLines = 1,
            modifier = Modifier
                .align(Alignment.TopStart)
                .padding(6.dp)
                .clip(RoundedCornerShape(4.dp))
                .background(Color.Black.copy(alpha = 0.72f))
                .padding(horizontal = 6.dp, vertical = 2.dp),
        )
        // Countdown pill (bottom-left) — white accent, never cyan.
        if (countdown.isNotEmpty()) {
            Text(
                text = countdown,
                color = Color.White,
                style = MaterialTheme.typography.labelSmall,
                maxLines = 1,
                modifier = Modifier
                    .align(Alignment.BottomStart)
                    .padding(6.dp)
                    .clip(RoundedCornerShape(999.dp))
                    .background(Color.Black.copy(alpha = 0.72f))
                    .border(1.dp, Color.White.copy(alpha = 0.55f), RoundedCornerShape(999.dp))
                    .padding(horizontal = 7.dp, vertical = 2.dp),
            )
        }
        // Release date (bottom-right).
        Text(
            text = item.date,
            color = Color.White,
            style = MaterialTheme.typography.labelSmall,
            maxLines = 1,
            modifier = Modifier
                .align(Alignment.BottomEnd)
                .padding(6.dp)
                .clip(RoundedCornerShape(4.dp))
                .background(Color.Black.copy(alpha = 0.72f))
                .padding(horizontal = 5.dp, vertical = 2.dp),
        )
    }
}

/** The remind-me bell — filled (white circle + dark bell) when reminded. */
@Composable
private fun UpcomingBellButton(
    reminded: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Box(
        modifier = modifier
            .size(28.dp)
            .clip(CircleShape)
            .background(if (reminded) Color.White else Color.Black.copy(alpha = 0.72f))
            .border(
                1.dp,
                if (reminded) Color.White else Color.White.copy(alpha = 0.45f),
                CircleShape,
            )
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            imageVector = Icons.Outlined.Notifications,
            contentDescription = if (reminded) "Reminder set" else "Remind me",
            tint = if (reminded) Color.Black else Color.White,
            modifier = Modifier.size(14.dp),
        )
    }
}

@Composable
private fun CardBody(item: UpcomingCardModel) {
    Column(Modifier.fillMaxWidth().padding(horizontal = 9.dp, vertical = 8.dp)) {
        Text(
            text = item.title,
            color = MaterialTheme.colorScheme.onSurface,
            style = MaterialTheme.typography.titleSmall,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
        )
        Spacer(Modifier.height(5.dp))
        // Meta row: Theatrical/OTT · S01·E02 / Episode N · ★ rating.
        Row(verticalAlignment = Alignment.CenterVertically) {
            item.releaseKinds.takeIf { item.type == "movie" }?.forEach { kind ->
                val theatrical = kind == "theatrical"
                Text(
                    text = if (theatrical) "Theatrical" else "OTT",
                    color = if (theatrical) Color.Black else Color.White,
                    style = MaterialTheme.typography.labelSmall,
                    maxLines = 1,
                    modifier = Modifier
                        .clip(RoundedCornerShape(4.dp))
                        .then(
                            if (theatrical) {
                                Modifier.background(Color.White)
                            } else {
                                Modifier.border(1.dp, Color.White.copy(alpha = 0.5f), RoundedCornerShape(4.dp))
                            }
                        )
                        .padding(horizontal = 6.dp, vertical = 2.dp),
                )
                Spacer(Modifier.width(4.dp))
            }
            val episodeTag = episodeLabel(item)
            if (episodeTag != null) {
                Text(
                    text = episodeTag,
                    color = Color.White,
                    style = MaterialTheme.typography.labelSmall,
                    maxLines = 1,
                    modifier = Modifier
                        .clip(RoundedCornerShape(4.dp))
                        .background(Color.White.copy(alpha = 0.12f))
                        .border(1.dp, Color.White.copy(alpha = 0.3f), RoundedCornerShape(4.dp))
                        .padding(horizontal = 6.dp, vertical = 2.dp),
                )
            }
            if (item.rating != null && item.rating > 0) {
                Spacer(Modifier.width(5.dp))
                Icon(
                    imageVector = Icons.Outlined.Star,
                    contentDescription = null,
                    tint = Color.White,
                    modifier = Modifier.size(10.dp),
                )
                Spacer(Modifier.width(2.dp))
                Text(
                    text = "%.1f".format(item.rating),
                    color = Color.White,
                    style = MaterialTheme.typography.labelSmall,
                    fontWeight = FontWeight.Bold,
                )
            }
        }
        item.episodeTitle?.takeIf { it.isNotBlank() }?.let {
            Spacer(Modifier.height(4.dp))
            Text(
                text = it,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                style = MaterialTheme.typography.bodySmall,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        if (item.providers.isNotEmpty()) {
            Spacer(Modifier.height(5.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                item.providers.take(2).forEachIndexed { index, provider ->
                    if (index > 0) Spacer(Modifier.width(6.dp))
                    MaveroImage(
                        url = provider.logo,
                        contentDescription = provider.name,
                        modifier = Modifier
                            .size(16.dp)
                            .clip(RoundedCornerShape(4.dp)),
                    )
                    Spacer(Modifier.width(3.dp))
                    Text(
                        text = provider.name,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        style = MaterialTheme.typography.labelSmall,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.width(width = 56.dp),
                    )
                }
                if (item.providers.size > 2) {
                    Spacer(Modifier.width(4.dp))
                    Text(
                        text = "+${item.providers.size - 2}",
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        style = MaterialTheme.typography.labelSmall,
                    )
                }
            }
        }
        if (item.genres.isNotEmpty()) {
            Spacer(Modifier.height(4.dp))
            Text(
                text = item.genres.joinToString(" · "),
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                style = MaterialTheme.typography.labelSmall,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/** "S01 · E02" for series, "Episode 12" for anime episodes; null otherwise. */
private fun episodeLabel(item: UpcomingCardModel): String? = when {
    item.type == "series" && item.season != null && item.episode != null ->
        "S%02d · E%02d".format(item.season, item.episode)
    item.type == "anime" && item.episode != null ->
        "Episode ${item.episode}"
    else -> null
}
