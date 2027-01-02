package com.mavero.app.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

/**
 * ANDROID PHASE 2 (PART A rule) — the one shared chip treatment:
 *   selected / active = WHITE fill + #050708 text
 *   unselected        = transparent fill + white text + #2A2F33 border
 * No orange-filled or orange-outlined chips anywhere.
 *
 * R6 (POLISH) — [centerLabel] for EQUAL-WIDTH chips (a weighted segment
 * inside a Row): the label fills the chip and CENTERS, so "All / Movie /
 * Series" no longer sit hard-left inside their equal segments. Natural-width
 * chips (the default) keep start alignment and their content-based size.
 */
@Composable
fun MaveroChip(
    label: String,
    selected: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    centerLabel: Boolean = false,
) {
    Text(
        text = label,
        color = if (selected) {
            MaterialTheme.colorScheme.onPrimary
        } else {
            MaterialTheme.colorScheme.onSurface
        },
        style = MaterialTheme.typography.labelLarge,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
        textAlign = if (centerLabel) TextAlign.Center else null,
        modifier = modifier
            .clip(RoundedCornerShape(10.dp))
            .background(
                when {
                    !enabled -> MaterialTheme.colorScheme.surfaceContainer
                    selected -> MaterialTheme.colorScheme.primary
                    else -> MaterialTheme.colorScheme.surfaceContainer
                }
            )
            .border(
                width = 1.dp,
                color = when {
                    selected -> MaterialTheme.colorScheme.primary
                    else -> MaterialTheme.colorScheme.outline
                },
                shape = RoundedCornerShape(10.dp),
            )
            .clickable(enabled = enabled, onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 9.dp)
            .then(if (centerLabel) Modifier.fillMaxWidth() else Modifier),
    )
}
