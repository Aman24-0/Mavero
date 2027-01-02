package com.mavero.app.feature.upcoming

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
import androidx.compose.foundation.layout.widthIn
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
 * UpcomingCard.svelte (R6 declutter — same info, calmer hierarchy):
 *
 *  - Poster overlays are ONLY two: the type badge (top-left,
 *    "MOVIE / SERIES / ANIME MOVIE / ANIME SERIES") and the remind-me BELL
 *    (top-right — a SIBLING tap target that NEVER opens the detail). The
 *    countdown and the release date no longer sit on the poster — the
 *    day-group header owns the date and the countdown.
 *  - Body: 1) the title on ONE line (the strongest text); 2) ONE meta line —
 *    the Theatrical/OTT badge as a small OUTLINED chip (movies only), the
 *    S01 · E02 / Episode N tag and the ★ rating; 3) the episode title, one
 *    muted line, only when present; 4) ONE provider row — up to 2 logo+name
 *    pairs, "+N" for the rest (never wraps); 5) the genres, ONE muted line,
 *    max 2 ("Drama · Mystery").
 *  - Spacing rhythm: 4–6 dp gaps, white as the only accent, muted for the
 *    rest; every outlined chip shares one 4 dp radius + 2 dp vertical
 *    padding; the card keeps one 12 dp radius and one 9/8 dp inner padding —
 *    no doubled borders (the card owns the single outline).
 *
 * Tap anywhere else → the detail page (the screen's onTitleClick).
 */
val UpcomingCardWidth = 150.dp

@Composable
fun UpcomingCard(
    item: UpcomingCardModel,
    reminded: Boolean,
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
            PosterWithOverlays(item)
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
private fun PosterWithOverlays(item: UpcomingCardModel) {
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

/**
 * The card body — the calm five-line hierarchy: title / one meta line /
 * episode title / providers / genres, 4–6 dp gaps, muted over one white
 * accent.
 */
@Composable
private fun CardBody(item: UpcomingCardModel) {
    Column(Modifier.fillMaxWidth().padding(horizontal = 9.dp, vertical = 8.dp)) {
        // 1 — the title: one line, the strongest text on the card.
        Text(
            text = item.title,
            color = MaterialTheme.colorScheme.onSurface,
            style = MaterialTheme.typography.titleSmall,
            fontWeight = FontWeight.SemiBold,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )

        // 2 — ONE meta line: Theatrical/OTT (outlined, movies only) ·
        // S01·E02 / Episode N · ★ rating.
        Spacer(Modifier.height(5.dp))
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            if (item.type == "movie") {
                item.releaseKinds.forEach { kind ->
                    OutlinedMiniChip(text = if (kind == "theatrical") "Theatrical" else "OTT")
                }
            }
            episodeLabel(item)?.let { tag -> OutlinedMiniChip(text = tag) }
            if (item.rating != null && item.rating > 0) {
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
                    fontWeight = FontWeight.SemiBold,
                )
            }
        }

        // 3 — the episode title: one muted line, only when present.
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

        // 4 — providers: ONE row, up to 2 logo+name pairs, "+N" (no wrap).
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
                        modifier = Modifier.widthIn(max = 56.dp),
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

        // 5 — genres: one muted line, max 2 ("Drama · Mystery").
        if (item.genres.isNotEmpty()) {
            Spacer(Modifier.height(4.dp))
            Text(
                text = item.genres.take(2).joinToString(" · "),
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                style = MaterialTheme.typography.labelSmall,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/** The small OUTLINED chip used for Theatrical/OTT and the S/E tag. */
@Composable
private fun OutlinedMiniChip(text: String) {
    Text(
        text = text,
        color = Color.White,
        style = MaterialTheme.typography.labelSmall,
        maxLines = 1,
        modifier = Modifier
            .clip(RoundedCornerShape(4.dp))
            .border(1.dp, Color.White.copy(alpha = 0.4f), RoundedCornerShape(4.dp))
            .padding(horizontal = 6.dp, vertical = 2.dp),
    )
}

/** "S01 · E02" for series, "Episode 12" for anime episodes; null otherwise. */
private fun episodeLabel(item: UpcomingCardModel): String? = when {
    item.type == "series" && item.season != null && item.episode != null ->
        "S%02d · E%02d".format(item.season, item.episode)
    item.type == "anime" && item.episode != null ->
        "Episode ${item.episode}"
    else -> null
}
