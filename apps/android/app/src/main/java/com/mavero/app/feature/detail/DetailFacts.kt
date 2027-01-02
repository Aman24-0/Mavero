package com.mavero.app.feature.detail

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.mavero.app.data.network.dto.MediaItemDto
import com.mavero.app.ui.theme.Spacing
import com.mavero.app.ui.theme.TextMuted

/**
 * R7 (detail redesign) — "More details": the old long label→value list
 * becomes a 2-COLUMN FACT GRID (small muted uppercase label, value below).
 * Only rows with REAL payload data render — nothing is ever invented:
 *   Director (movie) / Created by (series) · Original language (the NAME,
 *   mapped from the TMDB code, falling back to the code) · Rating ·
 *   Runtime (movie) / Seasons (series) · Release date (formatted
 *   "15 Dec 2026" when parseable, else the raw string) · Status · Maturity.
 */
@Composable
internal fun DetailFacts(item: MediaItemDto, modifier: Modifier = Modifier) {
    val facts = buildList {
        if (item.seasonsData.isEmpty()) {
            item.director?.takeIf { it.isNotBlank() }?.let { add(Fact("Director", it)) }
        } else if (item.creators.isNotEmpty()) {
            add(Fact("Created by", item.creators.joinToString(", ")))
        }
        item.originalLanguage?.takeIf { it.isNotBlank() }?.let { code ->
            add(Fact("Original language", languageName(code)))
        }
        item.rating.takeIf { it > 0.0 }?.let {
            add(Fact("Rating", String.format(java.util.Locale.ROOT, "%.1f / 10", it)))
        }
        if (item.seasonsData.isEmpty()) {
            item.runtime.takeIf { it.isNotBlank() && it != "Unknown" }?.let { add(Fact("Runtime", it)) }
        } else {
            val seasons = item.seasonsData.size.takeIf { it > 0 } ?: item.seasons
            seasons?.takeIf { it > 0 }?.let { add(Fact("Seasons", it.toString())) }
        }
        item.releaseDate?.takeIf { it.isNotBlank() }?.let { add(Fact("Release date", formattedDate(it))) }
        item.status?.takeIf { it.isNotBlank() }?.let { add(Fact("Status", it)) }
        item.maturity?.takeIf { it.isNotBlank() }?.let { add(Fact("Maturity", it)) }
    }
    if (facts.isEmpty()) return
    Column(
        verticalArrangement = Arrangement.spacedBy(14.dp),
        modifier = modifier.fillMaxWidth().padding(horizontal = Spacing.lg),
    ) {
        facts.chunked(2).forEach { rowFacts ->
            Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                rowFacts.forEach { fact ->
                    Column(Modifier.weight(1f)) {
                        Text(
                            fact.label.uppercase(),
                            color = TextMuted.copy(alpha = 0.65f),
                            fontSize = 11.sp,
                            letterSpacing = 0.5.sp,
                            fontWeight = FontWeight.Medium,
                        )
                        Spacer(Modifier.height(3.dp))
                        Text(
                            fact.value,
                            color = MaterialTheme.colorScheme.onSurface,
                            fontSize = 13.sp,
                            lineHeight = 17.sp,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
                // Keep the grid aligned when a row has a single cell.
                if (rowFacts.size == 1) Spacer(Modifier.weight(1f))
            }
        }
    }
}

private data class Fact(val label: String, val value: String)

/**
 * "15 Dec 2026" from an ISO "2026-12-15" (the payload's release-date
 * shape); anything else falls back to the raw string — never invented.
 */
internal fun formattedDate(raw: String): String {
    val match = Regex("""^(\d{4})-(\d{2})-(\d{2})""").find(raw.trim()) ?: return raw
    val (year, month, day) = match.destructured
    val monthInt = month.toIntOrNull() ?: return raw
    val dayInt = day.toIntOrNull() ?: return raw
    if (monthInt !in 1..12 || dayInt !in 1..31) return raw
    val months = listOf(
        "Jan", "Feb", "Mar", "Apr", "May", "Jun",
        "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
    )
    return "$dayInt ${months[monthInt - 1]} $year"
}

/**
 * TMDB original_language code → the LANGUAGE NAME ("en" → "English").
 * Unknown / unmapped codes fall back to the code itself — never invented.
 */
internal fun languageName(code: String): String = languageNames[code.lowercase()] ?: code

private val languageNames = mapOf(
    "en" to "English",
    "hi" to "Hindi",
    "ta" to "Tamil",
    "te" to "Telugu",
    "ml" to "Malayalam",
    "kn" to "Kannada",
    "mr" to "Marathi",
    "bn" to "Bengali",
    "pa" to "Punjabi",
    "gu" to "Gujarati",
    "ja" to "Japanese",
    "ko" to "Korean",
    "zh" to "Chinese",
    "th" to "Thai",
    "fr" to "French",
    "de" to "German",
    "es" to "Spanish",
    "it" to "Italian",
    "pt" to "Portuguese",
    "ru" to "Russian",
    "ar" to "Arabic",
    "tr" to "Turkish",
    "id" to "Indonesian",
    "sv" to "Swedish",
    "no" to "Norwegian",
    "da" to "Danish",
    "nl" to "Dutch",
    "pl" to "Polish",
)
