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
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material.icons.outlined.Shuffle
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.mavero.app.ui.components.MaveroImage
import com.mavero.app.ui.components.MediaCardData
import com.mavero.app.ui.theme.Spacing
import com.mavero.app.ui.theme.TextMuted

// ----------------------------------------------------------------------
// ROUND 2 (item 20) + ROUND 3 (item 8) — the SURPRISE mini sheet: the pick
// is PRESENTED (poster · title · meta line · 2–3-line overview · Play /
// Details / Another one — the three buttons EQUAL width/height/radius),
// NEVER auto-navigated — the exact behaviour of the web app's surprise
// sheet.
// ----------------------------------------------------------------------

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SurpriseSheet(
    pick: MediaCardData,
    /** The REAL runtime from the cached detail payload ("2h 34m"), if loaded. */
    runtime: String?,
    onPlay: () -> Unit,
    onDetails: () -> Unit,
    onAnotherOne: () -> Unit,
    onDismiss: () -> Unit,
) {
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        containerColor = MaterialTheme.colorScheme.surface,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = Spacing.lg)
                .padding(bottom = Spacing.xl),
            verticalArrangement = Arrangement.spacedBy(Spacing.md),
        ) {
            Row(horizontalArrangement = Arrangement.spacedBy(Spacing.md)) {
                Box(
                    modifier = Modifier
                        .width(92.dp)
                        .aspectRatio(2f / 3f)
                        .clip(RoundedCornerShape(12.dp))
                        .background(MaterialTheme.colorScheme.surfaceContainer),
                ) {
                    val poster = pick.posterSmall.ifBlank { pick.posterUrl }
                    if (poster.isNotBlank()) {
                        MaveroImage(
                            url = poster,
                            contentDescription = pick.title,
                            modifier = Modifier.fillMaxSize(),
                        )
                    } else {
                        Icon(
                            imageVector = Icons.Outlined.Shuffle,
                            contentDescription = null,
                            tint = TextMuted,
                            modifier = Modifier.align(Alignment.Center).size(22.dp),
                        )
                    }
                }
                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(
                        text = pick.title,
                        color = MaterialTheme.colorScheme.onSurface,
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.Bold,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                    // The meta line (item 8): year · type · ★ rating · runtime.
                    val year = pick.tagMeta?.substringBefore("·")?.trim().orEmpty()
                    val typeWord = pick.tagMeta?.substringAfterLast("·")?.trim().orEmpty()
                    val rating = pick.meta?.substringAfterLast("·")?.trim().orEmpty()
                    val metaLine = listOfNotNull(
                        year.takeIf { it.isNotBlank() && it.any(Char::isDigit) },
                        typeWord.takeIf { it.isNotBlank() },
                        rating.takeIf { it.isNotBlank() && it.any(Char::isDigit) }?.let { "★ $it" },
                        runtime?.takeIf { it.isNotBlank() },
                    ).joinToString(" · ")
                    if (metaLine.isNotBlank()) {
                        Text(
                            text = metaLine,
                            color = Color.White,
                            style = MaterialTheme.typography.bodySmall,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                    // The overview (item 8) — 2–3 lines, ellipsised.
                    pick.overview?.takeIf { it.isNotBlank() }?.let { overview ->
                        Text(
                            text = overview,
                            color = TextMuted,
                            style = MaterialTheme.typography.bodySmall,
                            maxLines = 3,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
            }
            // The three buttons — EQUAL width (weight 1f each), EQUAL height
            // (44 dp) and the SAME corner radius (item 8).
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(Spacing.sm),
            ) {
                SurpriseSheetButton(
                    label = "Play",
                    icon = Icons.Outlined.PlayArrow,
                    filled = true,
                    onClick = onPlay,
                    modifier = Modifier.weight(1f),
                )
                SurpriseSheetButton(
                    label = "Details",
                    icon = Icons.Outlined.Info,
                    filled = false,
                    onClick = onDetails,
                    modifier = Modifier.weight(1f),
                )
                SurpriseSheetButton(
                    label = "Another one",
                    icon = Icons.Outlined.Shuffle,
                    filled = false,
                    onClick = onAnotherOne,
                    modifier = Modifier.weight(1f),
                )
            }
        }
    }
}

/** The surprise sheet's equal button (item 8): fixed height, same radius. */
@Composable
internal fun SurpriseSheetButton(
    label: String,
    icon: ImageVector,
    filled: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.Center,
        modifier = modifier
            .heightIn(min = 44.dp)
            .clip(RoundedCornerShape(12.dp))
            .then(
                if (filled) {
                    Modifier.background(MaterialTheme.colorScheme.primary)
                } else {
                    Modifier
                        .background(MaterialTheme.colorScheme.surfaceContainer)
                        .border(1.dp, com.mavero.app.ui.theme.Outline, RoundedCornerShape(12.dp))
                }
            )
            .clickable(onClick = onClick)
            .padding(horizontal = 10.dp, vertical = 10.dp),
    ) {
        Icon(
            imageVector = icon,
            contentDescription = null,
            tint = if (filled) MaterialTheme.colorScheme.onPrimary else Color.White,
            modifier = Modifier.size(15.dp),
        )
        Spacer(Modifier.width(5.dp))
        Text(
            text = label,
            color = if (filled) MaterialTheme.colorScheme.onPrimary else Color.White,
            style = MaterialTheme.typography.labelLarge,
            fontWeight = FontWeight.SemiBold,
            maxLines = 1,
        )
    }
}
