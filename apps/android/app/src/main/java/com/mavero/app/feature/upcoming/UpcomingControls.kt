package com.mavero.app.feature.upcoming

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Notifications
import androidx.compose.material.icons.outlined.Tune
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.mavero.app.ui.theme.Outline
import com.mavero.app.ui.theme.Spacing
import com.mavero.app.ui.theme.TextMuted

/**
 * UPCOMING REBUILD — the screen's CONTROLS + STATES (the web filters-bar and
 * body states): the filter row ([Filters (N)] + the three EQUAL-WIDTH type
 * chips + the My-reminders bell), the quick-date chip strip, the removable
 * active-filter chips row + Clear all, and the honest states (empty window
 * "No releases found" + Reset to today / "No titles match" + the loaded-count
 * line + Clear filters / reminders "No reminders yet" + Browse releases /
 * the pagination sentinel "Loading more… / error + Retry / You're all caught
 * up."). Wording mirrors the web page exactly.
 */

// ----------------------------------------------------------------------
// Filter row — [Filters (N)] + the three type chips + the bell chip.
// ----------------------------------------------------------------------

@Composable
internal fun FilterRow(
    current: UpcomingViewModel.UpcomingState.Loaded,
    activeCount: Int,
    onOpenSheet: () -> Unit,
    onSetType: (UpcomingTypeOption) -> Unit,
    onToggleReminders: () -> Unit,
) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.sm),
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = Spacing.lg, vertical = Spacing.xs),
    ) {
        // Filters button with the active-filter count badge.
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier
                .clip(RoundedCornerShape(10.dp))
                .background(MaterialTheme.colorScheme.surfaceContainer)
                .border(1.dp, Outline, RoundedCornerShape(10.dp))
                .clickable(onClick = onOpenSheet)
                .padding(horizontal = 10.dp, vertical = 8.dp),
        ) {
            Icon(
                imageVector = Icons.Outlined.Tune,
                contentDescription = "Filters",
                tint = TextMuted,
                modifier = Modifier.size(15.dp),
            )
            Spacer(Modifier.width(6.dp))
            Text(
                text = "Filters",
                color = MaterialTheme.colorScheme.onSurface,
                style = MaterialTheme.typography.labelMedium,
                fontWeight = FontWeight.Bold,
            )
            if (activeCount > 0) {
                Spacer(Modifier.width(5.dp))
                Text(
                    text = activeCount.toString(),
                    color = Color.Black,
                    style = MaterialTheme.typography.labelSmall,
                    fontWeight = FontWeight.ExtraBold,
                    textAlign = TextAlign.Center,
                    modifier = Modifier
                        .clip(CircleShape)
                        .background(Color.White)
                        .padding(horizontal = 6.dp, vertical = 1.dp),
                )
            }
        }
        // Type chips — Movies · Shows · Anime, EQUAL WIDTH filling the row
        // (no All — the web F7 rule; the white selected state).
        UpcomingTypeOption.entries.forEach { option ->
            TypeSegmentChip(
                label = option.label,
                selected = current.server.type == option,
                onClick = { onSetType(option) },
                modifier = Modifier.weight(1f),
            )
        }
        // The bell chip — "My reminders" toggle (on = white/primary).
        val remindersOn = current.client.reminders
        Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier
                .size(38.dp)
                .clip(RoundedCornerShape(10.dp))
                .background(if (remindersOn) Color.White else MaterialTheme.colorScheme.surfaceContainer)
                .border(1.dp, if (remindersOn) Color.White else Outline, RoundedCornerShape(10.dp))
                .clickable(onClick = onToggleReminders),
        ) {
            Icon(
                imageVector = Icons.Outlined.Notifications,
                contentDescription = "My reminders",
                tint = if (remindersOn) Color.Black else TextMuted,
                modifier = Modifier.size(17.dp),
            )
        }
    }
}

/** One equal-width type segment (selected = white fill + dark text). */
@Composable
private fun TypeSegmentChip(
    label: String,
    selected: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Box(
        contentAlignment = Alignment.Center,
        modifier = modifier
            .clip(RoundedCornerShape(10.dp))
            .background(if (selected) Color.White else MaterialTheme.colorScheme.surfaceContainer)
            .border(1.dp, if (selected) Color.White else Outline, RoundedCornerShape(10.dp))
            .clickable(onClick = onClick)
            .padding(vertical = 8.dp),
    ) {
        Text(
            text = label,
            color = if (selected) Color.Black else TextMuted,
            style = MaterialTheme.typography.labelMedium,
            fontWeight = if (selected) FontWeight.Bold else FontWeight.Normal,
            maxLines = 1,
        )
    }
}

// ----------------------------------------------------------------------
// Quick-date strip + active-filter chips
// ----------------------------------------------------------------------

@Composable
internal fun QuickDateStrip(
    current: UpcomingViewModel.UpcomingState.Loaded,
    today: String,
    onPick: (UpcomingWhen) -> Unit,
) {
    LazyRow(
        contentPadding = PaddingValues(horizontal = Spacing.lg),
        horizontalArrangement = Arrangement.spacedBy(Spacing.sm),
        modifier = Modifier.padding(vertical = Spacing.xs),
    ) {
        items(UpcomingWhen.entries.size) { index ->
            val option = UpcomingWhen.entries[index]
            val selected = whenChipActive(option, current, today)
            Text(
                text = option.label,
                color = if (selected) Color.Black else TextMuted,
                style = MaterialTheme.typography.labelMedium,
                fontWeight = if (selected) FontWeight.Bold else FontWeight.Normal,
                maxLines = 1,
                modifier = Modifier
                    .clip(RoundedCornerShape(999.dp))
                    .background(if (selected) Color.White else MaterialTheme.colorScheme.surfaceContainer)
                    .border(1.dp, if (selected) Color.White else Outline, RoundedCornerShape(999.dp))
                    .clickable { onPick(option) }
                    .padding(horizontal = 12.dp, vertical = 6.dp),
            )
        }
    }
}

/** The web's whenChipActive: 'Next 30 days' active = no zoom AND startDate == today. */
private fun whenChipActive(
    option: UpcomingWhen,
    current: UpcomingViewModel.UpcomingState.Loaded,
    today: String,
): Boolean {
    val zoom = current.client.whenKey
    return if (option == UpcomingWhen.NONE) {
        zoom == UpcomingWhen.NONE && current.server.startDate == today
    } else {
        zoom == option
    }
}

/** One removable active-filter chip (the web's activeChips + Clear all). */
data class UpcomingActiveChip(val kind: UpcomingViewModel.ClearFilterKind, val label: String)

internal fun buildActiveChips(
    server: UpcomingServerFilters,
    client: UpcomingClientFilters,
    providerOptions: List<UpcomingProviderOption>,
    today: String,
): List<UpcomingActiveChip> {
    val chips = mutableListOf<UpcomingActiveChip>()
    if (client.whenKey != UpcomingWhen.NONE) {
        chips.add(UpcomingActiveChip(UpcomingViewModel.ClearFilterKind.WHEN, client.whenKey.label))
    }
    if (client.kind != UpcomingKind.ANY) {
        chips.add(UpcomingActiveChip(UpcomingViewModel.ClearFilterKind.KIND, client.kind.label))
    }
    if (client.providerId.isNotEmpty()) {
        val name = providerOptions.firstOrNull { it.id.toString() == client.providerId }?.name
            ?: "Provider ${client.providerId}"
        chips.add(UpcomingActiveChip(UpcomingViewModel.ClearFilterKind.PROVIDER, name))
    }
    if (client.genre.isNotEmpty()) {
        chips.add(UpcomingActiveChip(UpcomingViewModel.ClearFilterKind.GENRE, client.genre))
    }
    if (client.q.isNotEmpty()) {
        chips.add(UpcomingActiveChip(UpcomingViewModel.ClearFilterKind.Q, "\u201C${client.q}\u201D"))
    }
    if (server.language != "all") {
        chips.add(UpcomingActiveChip(UpcomingViewModel.ClearFilterKind.LANGUAGE, upcomingLanguageLabel(server.language)))
    }
    if (client.reminders) {
        chips.add(UpcomingActiveChip(UpcomingViewModel.ClearFilterKind.REMINDERS, "My reminders"))
    }
    return chips
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun ActiveChipsRow(
    chips: List<UpcomingActiveChip>,
    onClear: (UpcomingViewModel.ClearFilterKind) -> Unit,
    onClearAll: () -> Unit,
) {
    FlowRow(
        horizontalArrangement = Arrangement.spacedBy(Spacing.sm),
        verticalArrangement = Arrangement.spacedBy(Spacing.xs),
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = Spacing.lg, vertical = Spacing.xs),
    ) {
        chips.forEach { chip ->
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier
                    .clip(RoundedCornerShape(999.dp))
                    .background(MaterialTheme.colorScheme.surfaceContainerHigh)
                    .border(1.dp, Outline, RoundedCornerShape(999.dp))
                    .clickable { onClear(chip.kind) }
                    .padding(horizontal = 10.dp, vertical = 5.dp),
            ) {
                Text(
                    text = chip.label,
                    color = MaterialTheme.colorScheme.onSurface,
                    style = MaterialTheme.typography.labelMedium,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.widthIn(max = 120.dp),
                )
                Spacer(Modifier.width(4.dp))
                Icon(
                    imageVector = Icons.Outlined.Close,
                    contentDescription = "Remove filter ${chip.label}",
                    tint = TextMuted,
                    modifier = Modifier.size(12.dp),
                )
            }
        }
        Text(
            text = "Clear all",
            color = TextMuted,
            style = MaterialTheme.typography.labelMedium,
            fontWeight = FontWeight.Bold,
            modifier = Modifier
                .clip(RoundedCornerShape(999.dp))
                .clickable(onClick = onClearAll)
                .padding(horizontal = 10.dp, vertical = 5.dp),
        )
    }
}

// ----------------------------------------------------------------------
// States
// ----------------------------------------------------------------------

/** Empty window (no items, no filters) — "No releases found" + Reset to today. */
@Composable
internal fun EmptyStateBlock(typeLabel: String, startDate: String, language: String, onReset: () -> Unit) {
    Column(
        modifier = Modifier.fillMaxSize().padding(Spacing.xl),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Text(
            text = "No releases found",
            color = MaterialTheme.colorScheme.onSurface,
            style = MaterialTheme.typography.titleMedium,
        )
        Spacer(Modifier.height(Spacing.sm))
        Text(
            text = "No $typeLabel releases in the 30-day window from ${longDateLabel(startDate)}" +
                (if (language != "all") " · ${upcomingLanguageLabel(language)}" else "") + ".",
            color = TextMuted,
            style = MaterialTheme.typography.bodySmall,
            textAlign = TextAlign.Center,
        )
        Spacer(Modifier.height(Spacing.lg))
        EmptyActionButton("Reset to today", onReset)
    }
}

/** Filtered-empty — "No titles match" + the honest loaded-count line. */
@Composable
internal fun FilteredEmptyState(loadedCount: Int, onClear: () -> Unit) {
    Column(
        modifier = Modifier.fillMaxWidth().padding(horizontal = Spacing.xl, vertical = Spacing.xl),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(
            text = "No titles match",
            color = MaterialTheme.colorScheme.onSurface,
            style = MaterialTheme.typography.titleMedium,
        )
        Spacer(Modifier.height(Spacing.sm))
        Text(
            text = "$loadedCount loaded ${if (loadedCount == 1) "title matches" else "titles match"} " +
                "the window, but none match the active filters.",
            color = TextMuted,
            style = MaterialTheme.typography.bodySmall,
            textAlign = TextAlign.Center,
        )
        Spacer(Modifier.height(Spacing.lg))
        EmptyActionButton("Clear filters", onClear)
    }
}

/** Reminders mode with nothing to show — "No reminders yet" + Browse releases. */
@Composable
internal fun RemindersEmptyState(onBrowse: () -> Unit) {
    Column(
        modifier = Modifier.fillMaxSize().padding(Spacing.xl),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Icon(
            imageVector = Icons.Outlined.Notifications,
            contentDescription = null,
            tint = TextMuted,
            modifier = Modifier.size(24.dp),
        )
        Spacer(Modifier.height(Spacing.sm))
        Text(
            text = "No reminders yet",
            color = MaterialTheme.colorScheme.onSurface,
            style = MaterialTheme.typography.titleMedium,
        )
        Spacer(Modifier.height(Spacing.sm))
        Text(
            text = "Tap the bell on any release card to get a same-day heads-up here. " +
                "Reminders stay on this device only.",
            color = TextMuted,
            style = MaterialTheme.typography.bodySmall,
            textAlign = TextAlign.Center,
        )
        Spacer(Modifier.height(Spacing.lg))
        EmptyActionButton("Browse releases", onBrowse)
    }
}

@Composable
private fun EmptyActionButton(label: String, onClick: () -> Unit) {
    Text(
        text = label,
        color = MaterialTheme.colorScheme.onPrimary,
        style = MaterialTheme.typography.labelLarge,
        fontWeight = FontWeight.Bold,
        modifier = Modifier
            .clip(RoundedCornerShape(12.dp))
            .background(MaterialTheme.colorScheme.primary)
            .border(1.dp, MaterialTheme.colorScheme.primary, RoundedCornerShape(12.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 20.dp, vertical = 10.dp),
    )
}

/** The pagination sentinel: Loading more… / error + Retry / "You're all caught up." */
@Composable
internal fun SentinelRow(
    loadingMore: Boolean,
    error: String?,
    hasNextPage: Boolean,
    onRetry: () -> Unit,
) {
    Box(
        contentAlignment = Alignment.Center,
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = Spacing.md),
    ) {
        when {
            loadingMore -> Text(
                text = "Loading more…",
                color = TextMuted,
                style = MaterialTheme.typography.labelMedium,
            )
            error != null -> Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    text = error,
                    color = TextMuted,
                    style = MaterialTheme.typography.labelMedium,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f, fill = false),
                )
                Spacer(Modifier.width(Spacing.sm))
                Text(
                    text = "Retry",
                    color = MaterialTheme.colorScheme.onPrimary,
                    style = MaterialTheme.typography.labelMedium,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier
                        .clip(RoundedCornerShape(10.dp))
                        .background(MaterialTheme.colorScheme.primary)
                        .clickable(onClick = onRetry)
                        .padding(horizontal = 14.dp, vertical = 7.dp),
                )
            }
            !hasNextPage -> Text(
                text = "You're all caught up.",
                color = TextMuted,
                style = MaterialTheme.typography.labelMedium,
            )
        }
    }
}
