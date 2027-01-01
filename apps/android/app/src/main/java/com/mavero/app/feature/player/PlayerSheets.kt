package com.mavero.app.feature.player

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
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
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.mavero.app.data.network.dto.AddonSummaryDto
import com.mavero.app.data.network.dto.EmbedDto
import com.mavero.app.data.network.dto.StreamDto
import com.mavero.app.ui.theme.OutlineVariant
import com.mavero.app.ui.theme.Surface
import com.mavero.app.ui.theme.TextMuted
import java.util.Locale

// ---------------------------------------------------------------------------
// Sheets (B3 — clean layout, theme tokens, white selected states)
// ---------------------------------------------------------------------------

/** Source sheet (owner's exact UX): addons on the left, quality tabs + streams on the right. */
@Composable
internal fun SourceSheet(
    viewModel: PlayerViewModel,
    onDismiss: () -> Unit,
    onPicked: () -> Unit,
) {
    val addons by viewModel.addons.collectAsStateWithLifecycle()
    val candidates by viewModel.candidates.collectAsStateWithLifecycle()
    val currentStream by viewModel.currentStream.collectAsStateWithLifecycle()
    // PHASE 3 (Part B1) — the "Embeds" section at the bottom.
    val embeds by viewModel.embeds.collectAsStateWithLifecycle()
    val activeEmbed by viewModel.activeEmbed.collectAsStateWithLifecycle()

    var selectedAddon by remember(addons) { mutableStateOf(addons.firstOrNull()) }
    val addonStreams = candidates.filter { it.addonId == selectedAddon?.id }
    val addonQualities = remember(addonStreams) {
        // The payload's own quality order (already ranked server-side) — the
        // tabs never re-order the streams; "Auto" sits in front.
        addonStreams.map { it.quality }.distinct()
    }
    var selectedQuality by remember(selectedAddon) { mutableStateOf<String?>(null) }
    val shownStreams = if (selectedQuality == null) addonStreams else addonStreams.filter { it.quality == selectedQuality }

    SheetScaffold(title = "Source", onDismiss = onDismiss) {
        Column(Modifier.fillMaxWidth().height(if (embeds.isEmpty()) 340.dp else 470.dp)) {
            Row(Modifier.fillMaxWidth().weight(1f)) {
                // Left column: fixed ~120dp, addon chips with counts.
                LazyColumn(
                    modifier = Modifier.width(120.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    items(addons, key = { it.id }) { addon: AddonSummaryDto ->
                        AddonChip(
                            text = "${addon.name} (${addon.count})",
                            selected = addon.id == selectedAddon?.id,
                            onSelect = {
                                selectedAddon = addon
                                selectedQuality = null
                            },
                        )
                    }
                }
                Spacer(Modifier.width(12.dp))
                // Right side: quality tabs (horizontally scrollable, never wrap) + stream rows.
                Column(Modifier.weight(1f)) {
                    LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        item {
                            SheetChip(label = "Auto", highlighted = selectedQuality == null, onClick = { selectedQuality = null })
                        }
                        items(addonQualities.drop(1), key = { it }) { quality ->
                            SheetChip(
                                label = quality,
                                highlighted = quality == selectedQuality,
                                onClick = { selectedQuality = quality },
                            )
                        }
                    }
                    Spacer(Modifier.height(8.dp))
                    LazyColumn(
                        modifier = Modifier.weight(1f),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        items(shownStreams, key = { it.id }) { stream: StreamDto ->
                            SheetRow(
                                text = stream.title,
                                selected = stream.id == currentStream?.id,
                                subText = listOfNotNull(
                                    stream.audio.firstOrNull()?.replaceFirstChar { it.uppercase(Locale.ROOT) },
                                    stream.sizeBytes?.let { formatSize(it) },
                                ).joinToString(" · "),
                                onSelect = {
                                    viewModel.playStream(stream)
                                    onPicked()
                                },
                            )
                        }
                    }
                }
            }

            // PHASE 3 (Part B1) — the second section: the Mavero embeds, in
            // server order. Picking one switches the player to embed mode.
            if (embeds.isNotEmpty()) {
                Spacer(Modifier.height(10.dp))
                Text(
                    text = "Embeds",
                    color = MaterialTheme.colorScheme.onSurface,
                    style = MaterialTheme.typography.titleSmall,
                )
                Spacer(Modifier.height(6.dp))
                LazyColumn(
                    modifier = Modifier.fillMaxWidth().height(120.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    items(embeds, key = { it.id }) { embed: EmbedDto ->
                        SheetRow(
                            text = embed.name,
                            selected = embed.id == activeEmbed?.id,
                            subText = listOfNotNull(
                                when (embed.badge) {
                                    "ad-free" -> "ad-free"
                                    "ads" -> "contains ads"
                                    else -> null
                                },
                            ).joinToString(" · ").takeIf { it.isNotBlank() },
                            onSelect = {
                                viewModel.playEmbed(embed)
                                onPicked()
                            },
                        )
                    }
                }
            }
        }
    }
}

@Composable
internal fun OptionSheet(title: String, onDismiss: () -> Unit, content: @Composable () -> Unit) {
    SheetScaffold(title = title, onDismiss = onDismiss) {
        Column(Modifier.height(300.dp)) { content() }
    }
}

/**
 * Sheet chrome: #080B0D surface, #1A1E21 border, 20dp radius, WHITE title and
 * Close (never amber) — PART A token rules.
 */
@Composable
internal fun SheetScaffold(title: String, onDismiss: () -> Unit, content: @Composable () -> Unit) {
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color.Black.copy(alpha = 0.5f))
            .clickable { onDismiss() },
    ) {
        Column(
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .fillMaxWidth()
                .clip(RoundedCornerShape(topStart = 20.dp, topEnd = 20.dp))
                .background(Surface)
                .border(1.dp, OutlineVariant, RoundedCornerShape(topStart = 20.dp, topEnd = 20.dp))
                .clickable(enabled = false) { }
                .navigationBarsPadding()
                .padding(16.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(title, color = MaterialTheme.colorScheme.onSurface, style = MaterialTheme.typography.titleMedium)
                Spacer(Modifier.weight(1f))
                Text(
                    text = "Close",
                    color = MaterialTheme.colorScheme.onSurface,
                    style = MaterialTheme.typography.labelLarge,
                    modifier = Modifier
                        .clip(RoundedCornerShape(8.dp))
                        .clickable { onDismiss() }
                        .padding(8.dp),
                )
            }
            Spacer(Modifier.height(12.dp))
            content()
        }
    }
}

/** Left-column addon chip: selected = white border + white text, maxLines 1. */
@Composable
internal fun AddonChip(text: String, selected: Boolean, onSelect: () -> Unit) {
    Text(
        text = text,
        color = if (selected) MaterialTheme.colorScheme.onSurface else TextMuted,
        style = MaterialTheme.typography.labelMedium,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
        softWrap = false,
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(10.dp))
            .background(MaterialTheme.colorScheme.surfaceContainer)
            .border(
                width = 1.dp,
                color = if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outline,
                shape = RoundedCornerShape(10.dp),
            )
            .clickable(onClick = onSelect)
            .padding(horizontal = 10.dp, vertical = 10.dp),
    )
}

/** Right-side quality tab chip: sized to content in a LazyRow — never wraps. */
@Composable
internal fun SheetChip(label: String, highlighted: Boolean, onClick: () -> Unit) {
    Text(
        text = label,
        color = if (highlighted) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurface,
        style = MaterialTheme.typography.labelLarge,
        maxLines = 1,
        softWrap = false,
        overflow = TextOverflow.Ellipsis,
        modifier = Modifier
            .clip(RoundedCornerShape(10.dp))
            .background(if (highlighted) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surfaceContainerHigh)
            .border(
                width = 1.dp,
                color = if (highlighted) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outline,
                shape = RoundedCornerShape(10.dp),
            )
            .clickable(onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 8.dp),
    )
}

@Composable
internal fun SheetRow(
    text: String,
    selected: Boolean,
    onSelect: () -> Unit,
    enabled: Boolean = true,
    subText: String? = null,
) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(MaterialTheme.colorScheme.surfaceContainer)
            .border(
                width = 1.dp,
                color = if (selected) MaterialTheme.colorScheme.primary else Color.Transparent,
                shape = RoundedCornerShape(12.dp),
            )
            .clickable(enabled = enabled, onClick = onSelect)
            .padding(horizontal = 12.dp, vertical = 10.dp),
    ) {
        Text(
            text = text,
            color = if (enabled) MaterialTheme.colorScheme.onSurface else TextMuted,
            style = MaterialTheme.typography.bodyMedium,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        if (subText != null && subText.isNotBlank()) {
            Text(
                subText,
                color = TextMuted,
                fontSize = 12.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

@Composable
internal fun SheetButton(label: String, onClick: () -> Unit, highlighted: Boolean = false) {
    Text(
        text = label,
        color = MaterialTheme.colorScheme.onSurface,
        style = MaterialTheme.typography.labelLarge,
        maxLines = 1,
        softWrap = false,
        modifier = Modifier
            .clip(RoundedCornerShape(10.dp))
            .background(MaterialTheme.colorScheme.surfaceContainerHigh)
            .border(
                width = 1.dp,
                color = if (highlighted) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outline,
                shape = RoundedCornerShape(10.dp),
            )
            .clickable(onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 8.dp),
    )
}
