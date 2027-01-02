package com.mavero.app.feature.upcoming

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.mavero.app.ui.components.MaveroChip
import com.mavero.app.ui.components.MaveroImage
import com.mavero.app.ui.theme.Outline
import com.mavero.app.ui.theme.Spacing
import com.mavero.app.ui.theme.TextMuted
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset

/**
 * UPCOMING REBUILD — the FILTER SHEET (the web's UpcomingFilterSheet.svelte
 * in the app's sheet style: own scrollable column + sticky footer).
 *
 * Groups, in order:
 *   Dates        — the five quick windows + a From date picker with ‹ / ›
 *                  arrows shifting the 30-day window by ±30 days;
 *   Type         — Movies / Shows / Anime (server filter);
 *   Language     — the closed 15-code ORIGINAL-language list (server filter);
 *   Release kind — Any · Theatrical · OTT (movies only);
 *   Provider     — India flatrate providers in the LOADED items (top ~12),
 *                  logo + name;
 *   Genre        — genres in the LOADED items (top ~14);
 *   Search       — "title contains" text field.
 * Footer: [Reset] [Apply filters] — sticky.
 *
 * DRAFT STATE: cloned from the applied state when the sheet opens; Apply
 * hands the draft to the screen, which routes it (server filters reload
 * page 1, the rest re-filters instantly — same as the web).
 */

/** The one chip/control height in this sheet — every control matches it. */
private val SheetChipHeight = 38.dp

/**
 * R6 (POLISH) — the sheet's GROUP RHYTHM: one [SheetGroup] = the uppercase
 * label + the optional helper line + the chips, all at a 6 dp gap; the
 * outer column keeps a 12 dp gap BETWEEN groups. Every FlowRow wraps with
 * the same 8 dp horizontal AND vertical spacing (no more touching rows),
 * and every chip/control in the sheet shares one height (~38 dp) and one
 * 10 dp corner radius — chips keep their natural width (never stretched).
 */
@Composable
private fun SheetGroup(label: String, hint: String? = null, content: @Composable ColumnScope.() -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(
            text = label.uppercase(),
            color = TextMuted,
            style = MaterialTheme.typography.labelMedium,
        )
        if (hint != null) {
            Text(
                text = hint,
                color = TextMuted.copy(alpha = 0.7f),
                style = MaterialTheme.typography.labelSmall,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        content()
    }
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun UpcomingFilterSheet(
    appliedServer: UpcomingServerFilters,
    appliedClient: UpcomingClientFilters,
    providerOptions: List<UpcomingProviderOption>,
    genreOptions: List<String>,
    todayDate: String,
    onApply: (UpcomingServerFilters, UpcomingClientFilters) -> Unit,
    onDismiss: () -> Unit,
) {
    var draftServer by remember { mutableStateOf(appliedServer) }
    var draftClient by remember { mutableStateOf(appliedClient) }
    var datePickerOpen by remember { mutableStateOf(false) }

    ModalBottomSheet(onDismissRequest = onDismiss, containerColor = MaterialTheme.colorScheme.surface) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(max = 560.dp),
            verticalArrangement = Arrangement.spacedBy(Spacing.md),
        ) {
            // The scrollable option column — the sheet consumes its own drags
            // (the same structure the Discover filter sheet uses).
            Column(
                modifier = Modifier
                    .weight(1f, fill = false)
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = Spacing.lg),
                verticalArrangement = Arrangement.spacedBy(Spacing.md),
            ) {
                Text(
                    text = "Filters",
                    color = MaterialTheme.colorScheme.onSurface,
                    style = MaterialTheme.typography.titleMedium,
                )

                // Dates — the quick chips + the From picker with ±30-day arrows.
                SheetGroup("Dates", "quick windows move the 30-day view with them") {
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    UpcomingWhen.entries.forEach { option ->
                        MaveroChip(
                            label = option.label,
                            selected = draftClient.whenKey == option,
                            onClick = {
                                // Each chip normalizes BOTH the zoom key and
                                // the server startDate (quickDateTarget).
                                val (key, startDate) = quickDateTarget(option, todayDate)
                                draftClient = draftClient.copy(whenKey = key)
                                draftServer = draftServer.copy(startDate = startDate)
                            },
                        )
                    }
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    SheetArrow("‹") {
                        draftServer = draftServer.copy(startDate = shiftUtcDate(draftServer.startDate, -30))
                        draftClient = draftClient.copy(whenKey = UpcomingWhen.NONE)
                    }
                    Text(
                        text = "From  ${draftServer.startDate}",
                        color = MaterialTheme.colorScheme.onSurface,
                        style = MaterialTheme.typography.labelLarge,
                        modifier = Modifier
                            .weight(1f)
                            .clip(RoundedCornerShape(10.dp))
                            .background(MaterialTheme.colorScheme.surfaceContainer)
                            .border(1.dp, Outline, RoundedCornerShape(10.dp))
                            .clickable { datePickerOpen = true }
                            .padding(horizontal = 12.dp, vertical = 9.dp),
                    )
                    Spacer(Modifier.width(Spacing.sm))
                    SheetArrow("›") {
                        draftServer = draftServer.copy(startDate = shiftUtcDate(draftServer.startDate, 30))
                        draftClient = draftClient.copy(whenKey = UpcomingWhen.NONE)
                    }
                }
                }

                // Type (server filter).
                SheetGroup("Type") {
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    UpcomingTypeOption.entries.forEach { option ->
                        MaveroChip(
                            label = option.label,
                            selected = draftServer.type == option,
                            onClick = { draftServer = draftServer.copy(type = option) },
                        )
                    }
                }
                }

                // Language (original language — the closed server-side list).
                SheetGroup("Language", "original language, not dub audio") {
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    UPCOMING_LANGUAGES.forEach { option ->
                        MaveroChip(
                            label = option.label,
                            selected = draftServer.language == option.code,
                            onClick = { draftServer = draftServer.copy(language = option.code) },
                        )
                    }
                }
                }

                // Release kind (movies only).
                SheetGroup("Release kind", "movies only — series and anime always stream") {
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    UpcomingKind.entries.forEach { option ->
                        MaveroChip(
                            label = option.label,
                            selected = draftClient.kind == option,
                            onClick = { draftClient = draftClient.copy(kind = option) },
                        )
                    }
                }
                }

                // Provider (India flatrate, from the LOADED items — honest).
                if (providerOptions.isNotEmpty()) {
                    SheetGroup("Provider", "India streaming apps in the loaded window") {
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        providerOptions.forEach { option ->
                            val selected = draftClient.providerId == option.id.toString()
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                modifier = Modifier
                                    .defaultMinSize(minHeight = SheetChipHeight)
                                    .clip(RoundedCornerShape(10.dp))
                                    .background(MaterialTheme.colorScheme.surfaceContainer)
                                    .border(1.dp, if (selected) Color.White else Outline, RoundedCornerShape(10.dp))
                                    .clickable {
                                        draftClient = draftClient.copy(
                                            providerId = if (selected) "" else option.id.toString(),
                                        )
                                    }
                                    .padding(horizontal = 12.dp, vertical = 6.dp),
                            ) {
                                if (option.logo.isNotBlank()) {
                                    MaveroImage(
                                        url = option.logo,
                                        contentDescription = option.name,
                                        modifier = Modifier
                                            .size(16.dp)
                                            .clip(RoundedCornerShape(4.dp)),
                                    )
                                    Spacer(Modifier.width(6.dp))
                                }
                                Text(
                                    text = option.name,
                                    color = MaterialTheme.colorScheme.onSurface,
                                    style = MaterialTheme.typography.labelMedium,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.width(110.dp),
                                )
                            }
                        }
                    }
                    }
                }

                // Genre (from the LOADED items).
                if (genreOptions.isNotEmpty()) {
                    SheetGroup("Genre", "genres in the loaded window — tap again to clear") {
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        genreOptions.forEach { genre ->
                            MaveroChip(
                                label = genre,
                                selected = draftClient.genre == genre,
                                onClick = {
                                    draftClient = draftClient.copy(
                                        genre = if (draftClient.genre == genre) "" else genre,
                                    )
                                },
                            )
                        }
                    }
                    }
                }

                // Search — "title contains" (the same 38 dp control height).
                SheetGroup("Search", "title contains") {
                BasicTextField(
                    value = draftClient.q,
                    onValueChange = { draftClient = draftClient.copy(q = it.take(80)) },
                    singleLine = true,
                    textStyle = MaterialTheme.typography.bodyMedium.copy(color = MaterialTheme.colorScheme.onSurface),
                    cursorBrush = SolidColor(Color.White),
                    modifier = Modifier.fillMaxWidth(),
                    decorationBox = { inner ->
                        Box(
                            contentAlignment = Alignment.CenterStart,
                            modifier = Modifier
                                .fillMaxWidth()
                                .defaultMinSize(minHeight = SheetChipHeight)
                                .clip(RoundedCornerShape(10.dp))
                                .background(MaterialTheme.colorScheme.surfaceContainer)
                                .border(1.dp, Outline, RoundedCornerShape(10.dp))
                                .padding(horizontal = 12.dp, vertical = 9.dp),
                        ) {
                            if (draftClient.q.isEmpty()) {
                                Text(
                                    text = "e.g. season finale",
                                    color = TextMuted,
                                    style = MaterialTheme.typography.bodyMedium,
                                )
                            }
                            inner
                        }
                    },
                )
                }
            }

            // STICKY FOOTER — Reset + Apply filters always reachable.
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = Spacing.lg)
                    .padding(bottom = Spacing.xl),
                horizontalArrangement = Arrangement.spacedBy(Spacing.sm),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = "Reset",
                    color = TextMuted,
                    style = MaterialTheme.typography.labelLarge,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier
                        .clip(RoundedCornerShape(12.dp))
                        .border(1.dp, Outline, RoundedCornerShape(12.dp))
                        .clickable {
                            draftServer = UpcomingServerFilters(startDate = todayDate)
                            draftClient = UpcomingClientFilters()
                        }
                        .padding(horizontal = 20.dp, vertical = 12.dp),
                )
                Text(
                    text = "Apply filters",
                    color = MaterialTheme.colorScheme.onPrimary,
                    style = MaterialTheme.typography.labelLarge,
                    fontWeight = FontWeight.Bold,
                    textAlign = TextAlign.Center,
                    modifier = Modifier
                        .weight(1f)
                        .clip(RoundedCornerShape(12.dp))
                        .background(MaterialTheme.colorScheme.primary)
                        .clickable { onApply(draftServer, draftClient) }
                        .padding(vertical = 12.dp),
                )
            }
        }
    }

    if (datePickerOpen) {
        val initialMillis = runCatching {
            LocalDate.parse(draftServer.startDate)
                .atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli()
        }.getOrDefault(System.currentTimeMillis())
        val pickerState = rememberDatePickerState(initialSelectedDateMillis = initialMillis)
        DatePickerDialog(
            onDismissRequest = { datePickerOpen = false },
            confirmButton = {
                TextButton(onClick = {
                    pickerState.selectedDateMillis?.let { millis ->
                        draftServer = draftServer.copy(
                            startDate = Instant.ofEpochMilli(millis)
                                .atZone(ZoneOffset.UTC).toLocalDate().toString(),
                        )
                        // An explicit From date owns the window — clear the zoom
                        // (the web's setStartDate rule).
                        draftClient = draftClient.copy(whenKey = UpcomingWhen.NONE)
                    }
                    datePickerOpen = false
                }) { Text("OK", color = Color.White) }
            },
            dismissButton = {
                TextButton(onClick = { datePickerOpen = false }) { Text("Cancel", color = TextMuted) }
            },
        ) {
            DatePicker(state = pickerState)
        }
    }
}

/** The ‹ / › window-shift arrow button. */
@Composable
private fun SheetArrow(glyph: String, onClick: () -> Unit) {
    Box(
        contentAlignment = Alignment.Center,
        modifier = Modifier
            .size(34.dp)
            .clip(RoundedCornerShape(10.dp))
            .background(MaterialTheme.colorScheme.surfaceContainer)
            .border(1.dp, Outline, RoundedCornerShape(10.dp))
            .clickable(onClick = onClick),
    ) {
        Text(
            text = glyph,
            color = MaterialTheme.colorScheme.onSurface,
            style = MaterialTheme.typography.titleMedium,
        )
    }
}
