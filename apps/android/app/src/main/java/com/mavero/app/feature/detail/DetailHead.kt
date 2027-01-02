package com.mavero.app.feature.detail

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Bookmark
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.outlined.BookmarkBorder
import androidx.compose.material.icons.outlined.Star
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.layout
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.mavero.app.data.network.dto.MediaItemDto
import com.mavero.app.data.network.dto.WatchProgressRecordDto
import com.mavero.app.ui.components.MaveroImage
import com.mavero.app.ui.theme.Outline
import com.mavero.app.ui.theme.Spacing
import com.mavero.app.ui.theme.TextMuted
import kotlin.math.roundToInt

/**
 * R7 (detail redesign) — the POSTER + TITLE block and the ACTION ROW.
 *
 * The 2:3 poster (~104 dp, rounded 12, subtle border) overlaps the hero's
 * bottom (pulled up ~44 dp — a negative-margin layout modifier, no
 * composition-level hacks). To its right: title (max 2 lines) → one meta
 * row (year · runtime-or-"N seasons" · ★ rating · maturity chip) → up to 3
 * outlined genre pills.
 *
 * The action row is THREE controls only (Share moved to the hero): the wide
 * white Play/Continue button — with the watched fraction drawn INSIDE it as
 * a translucent band and, when a progress record exists, a sub-label like
 * "Resume · S1 E4 · 42% left" (series: the resume episode's OWN progress;
 * movie: the movie's) — plus Download (movies only) and Bookmark.
 */

/** Poster height overlap onto the hero (mockup: pulled up 44–46 dp). */
internal val DetailHeadOverlap = 44.dp

/**
 * Negative top margin: measures normally, reports a [overlap]-shorter height
 * and draws shifted UP by [overlap] — so the poster rides over the hero
 * while everything below keeps a tight, correct flow.
 */
private fun Modifier.overlapUp(overlap: Dp): Modifier = layout { measurable, constraints ->
    val placeable = measurable.measure(constraints)
    val shift = overlap.roundToPx()
    layout(placeable.width, (placeable.height - shift).coerceAtLeast(0)) {
        placeable.placeRelative(0, -shift)
    }
}

/** The watched fraction (0..1) when the record is RESUMABLE, else null —
 * the same 10s / 95% rules as ProgressRepository.resumePositionMs. */
internal fun watchedFraction(record: WatchProgressRecordDto?): Float? {
    record ?: return null
    val duration = record.duration
    val position = record.currentTime
    if (duration <= 0.0 || position <= 10.0) return null
    val fraction = (position / duration).toFloat()
    if (fraction >= 0.95f) return null
    return fraction.coerceIn(0f, 1f)
}

/** Everything the Play button renders, derived from the progress records. */
internal data class PlayButtonModel(
    val label: String,
    val subLabel: String? = null,
    val fillFraction: Float? = null,
)

internal fun buildPlayButtonModel(
    isSeries: Boolean,
    movieRecord: WatchProgressRecordDto?,
    resumeSeason: Int?,
    resumeEpisode: Int?,
    resumeEpisodeRecord: WatchProgressRecordDto?,
): PlayButtonModel = if (isSeries) {
    if (resumeSeason != null && resumeEpisode != null) {
        // The resume episode's OWN progress drives the fill + "% left".
        val fraction = watchedFraction(resumeEpisodeRecord)
        PlayButtonModel(
            label = "Continue",
            subLabel = buildString {
                append("Resume · S").append(resumeSeason).append(" E").append(resumeEpisode)
                if (fraction != null) {
                    append(" · ").append(((1f - fraction) * 100f).roundToInt().coerceAtLeast(1)).append("% left")
                }
            },
            fillFraction = fraction,
        )
    } else {
        PlayButtonModel(label = "Play")
    }
} else {
    val fraction = watchedFraction(movieRecord)
    if (fraction != null) {
        PlayButtonModel(
            label = "Continue",
            subLabel = "Resume · " +
                ((1f - fraction) * 100f).roundToInt().coerceAtLeast(1) + "% left",
            fillFraction = fraction,
        )
    } else {
        PlayButtonModel(label = "Play")
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun DetailHead(
    item: MediaItemDto,
    playModel: PlayButtonModel,
    inLibrary: Boolean,
    onPlay: () -> Unit,
    onDownload: () -> Unit,
    onToggleLibrary: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val isSeries = item.seasonsData.isNotEmpty()
    Column(modifier = modifier.overlapUp(DetailHeadOverlap).padding(horizontal = Spacing.lg)) {
        Row(verticalAlignment = Alignment.Top) {
            // 2:3 poster, rounded 12, subtle border (mockup .poster).
            Box(
                modifier = Modifier
                    .width(106.dp)
                    .clip(RoundedCornerShape(12.dp))
                    .border(1.dp, Color.White.copy(alpha = 0.10f), RoundedCornerShape(12.dp)),
            ) {
                MaveroImage(
                    url = item.poster,
                    contentDescription = item.title,
                    modifier = Modifier
                        .width(106.dp)
                        .height(159.dp),
                )
            }
            Spacer(Modifier.width(Spacing.md))
            Column(
                modifier = Modifier
                    .weight(1f)
                    .padding(top = 6.dp),
            ) {
                Text(
                    item.title,
                    color = MaterialTheme.colorScheme.onSurface,
                    style = MaterialTheme.typography.headlineSmall,
                    fontWeight = FontWeight.ExtraBold,
                    lineHeight = 26.sp,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
                Spacer(Modifier.height(Spacing.sm))
                // One meta row: year · runtime("N seasons") · ★ rating · maturity.
                Row(verticalAlignment = Alignment.CenterVertically) {
                    val seasonCount = item.seasonsData.size.takeIf { it > 0 }
                        ?: item.seasons?.takeIf { it > 0 }
                    val meta = listOfNotNull(
                        item.year.takeIf { it > 0 }?.toString(),
                        if (isSeries) seasonCount?.let { "$it season${if (it == 1) "" else "s"}" }
                        else item.runtime.takeIf { it.isNotBlank() && it != "Unknown" },
                        item.rating.takeIf { it > 0.0 }
                            ?.let { String.format(java.util.Locale.ROOT, "%.1f", it) },
                    )
                    Text(
                        meta.joinToString("  ·  "),
                        color = TextMuted,
                        style = MaterialTheme.typography.bodySmall,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f, fill = false),
                    )
                    if (item.rating > 0.0) {
                        Spacer(Modifier.width(4.dp))
                        Icon(
                            Icons.Outlined.Star,
                            contentDescription = null,
                            tint = MaterialTheme.colorScheme.onSurface,
                            modifier = Modifier.size(12.dp),
                        )
                    }
                    item.maturity?.takeIf { it.isNotBlank() }?.let { maturity ->
                        Spacer(Modifier.width(8.dp))
                        Text(
                            maturity,
                            color = TextMuted,
                            style = MaterialTheme.typography.labelSmall,
                            modifier = Modifier
                                .clip(RoundedCornerShape(6.dp))
                                .border(1.dp, Outline, RoundedCornerShape(6.dp))
                                .padding(horizontal = 6.dp, vertical = 2.dp),
                        )
                    }
                }
                // Genre pills — max 3 (mockup .chips).
                if (item.genres.isNotEmpty()) {
                    Spacer(Modifier.height(Spacing.sm))
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        item.genres.take(3).forEach { genre ->
                            Text(
                                genre,
                                color = TextMuted,
                                style = MaterialTheme.typography.labelSmall,
                                modifier = Modifier
                                    .clip(CircleShape)
                                    .border(1.dp, Outline, CircleShape)
                                    .padding(horizontal = 10.dp, vertical = 4.dp),
                            )
                        }
                    }
                }
            }
        }

        // ---- Action row: Play/Continue · Download (movies) · Bookmark ----
        Spacer(Modifier.height(Spacing.lg))
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            modifier = Modifier.padding(bottom = 6.dp),
        ) {
            PlayButton(model = playModel, onClick = onPlay, modifier = Modifier.weight(1f))
            // R1.1.5 kept — the top-level Download exists for MOVIES only.
            if (!isSeries) {
                DetailActionIconButton(onClick = onDownload) {
                    Icon(
                        Icons.Filled.Download,
                        contentDescription = "Download",
                        tint = MaterialTheme.colorScheme.onSurface,
                    )
                }
            }
            // R4.1.2 kept — library toggle on every type.
            DetailActionIconButton(onClick = onToggleLibrary) {
                Icon(
                    if (inLibrary) Icons.Filled.Bookmark else Icons.Outlined.BookmarkBorder,
                    contentDescription = if (inLibrary) "In your library" else "Add to library",
                    tint = MaterialTheme.colorScheme.onSurface,
                )
            }
        }
    }
}

/**
 * The mockup's wide white Play/Continue button: 52 dp, radius 14, the
 * watched fraction drawn INSIDE as a translucent band from the left, glyph +
 * label + (optional) "Resume · …" sub-label — all over the fill.
 */
@Composable
private fun PlayButton(model: PlayButtonModel, onClick: () -> Unit, modifier: Modifier = Modifier) {
    Box(
        modifier = modifier
            .height(52.dp)
            .clip(RoundedCornerShape(14.dp))
            .background(MaterialTheme.colorScheme.primary)
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        model.fillFraction?.let { fraction ->
            // The in-button progress band (ink on white, mockup .play .fill).
            Box(
                modifier = Modifier
                    .align(Alignment.CenterStart)
                    .fillMaxHeight()
                    .fillMaxWidth(fraction.coerceIn(0.02f, 0.98f))
                    .background(Color(0xFF050708).copy(alpha = 0.12f)),
            )
        }
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(9.dp),
            modifier = Modifier.padding(horizontal = 14.dp),
        ) {
            Icon(
                Icons.Filled.PlayArrow,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.onPrimary,
                modifier = Modifier.size(20.dp),
            )
            Column(verticalArrangement = Arrangement.spacedBy(1.dp)) {
                Text(
                    model.label,
                    color = MaterialTheme.colorScheme.onPrimary,
                    fontSize = 15.sp,
                    fontWeight = FontWeight.ExtraBold,
                    lineHeight = 16.sp,
                )
                model.subLabel?.let { sub ->
                    Text(
                        sub,
                        color = MaterialTheme.colorScheme.onPrimary.copy(alpha = 0.70f),
                        fontSize = 10.5.sp,
                        fontWeight = FontWeight.SemiBold,
                        lineHeight = 12.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }
    }
}

/** One 52 dp icon button (Download / Bookmark) — surface + hairline border. */
@Composable
internal fun DetailActionIconButton(onClick: () -> Unit, icon: @Composable () -> Unit) {
    Box(
        modifier = Modifier
            .size(52.dp)
            .clip(RoundedCornerShape(14.dp))
            .background(MaterialTheme.colorScheme.surfaceContainer)
            .border(1.dp, MaterialTheme.colorScheme.outline, RoundedCornerShape(14.dp))
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        icon()
    }
}
