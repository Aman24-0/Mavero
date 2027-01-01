package com.mavero.app.feature.discover

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.mavero.app.data.content.DiscoverGridQuery
import com.mavero.app.data.network.dto.DiscoverProviderDto
import com.mavero.app.ui.components.MaveroChip
import com.mavero.app.ui.theme.Spacing
import com.mavero.app.ui.theme.TextMuted

// ----------------------------------------------------------------------
// The filter sheet (item 10) — the content is ITS OWN scrollable column
// (bottom options reachable) and Apply/Clear sit in a STICKY footer; the
// page behind cannot scroll while the sheet is open (the screen disables
// its LazyColumn's scroll input, and this sheet consumes its own drags).
// ----------------------------------------------------------------------

/** The closed TMDB genre list (mirrors DISCOVER_GENRES — id + kind). */
internal data class GenreOption(val id: Int, val name: String, val kind: String)

internal val GENRES = listOf(
    GenreOption(28, "Action", "movie"), GenreOption(10759, "Action & Adventure", "tv"),
    GenreOption(12, "Adventure", "movie"), GenreOption(16, "Animation", "both"),
    GenreOption(35, "Comedy", "both"), GenreOption(80, "Crime", "both"),
    GenreOption(99, "Documentary", "both"), GenreOption(18, "Drama", "both"),
    GenreOption(10751, "Family", "both"), GenreOption(14, "Fantasy", "movie"),
    GenreOption(36, "History", "movie"), GenreOption(27, "Horror", "movie"),
    GenreOption(10762, "Kids", "tv"), GenreOption(10402, "Music", "movie"),
    GenreOption(9648, "Mystery", "both"), GenreOption(10763, "News", "tv"),
    GenreOption(10764, "Reality", "tv"), GenreOption(10749, "Romance", "movie"),
    GenreOption(878, "Science Fiction", "movie"), GenreOption(10765, "Sci-Fi & Fantasy", "tv"),
    GenreOption(10766, "Soap", "tv"), GenreOption(10767, "Talk", "tv"),
    GenreOption(10770, "TV Movie", "movie"), GenreOption(53, "Thriller", "movie"),
    GenreOption(10768, "War & Politics", "tv"), GenreOption(10752, "War", "movie"),
    GenreOption(37, "Western", "both"),
)

internal val LANGUAGES = listOf(
    "en" to "English", "hi" to "Hindi", "ko" to "Korean", "ja" to "Japanese",
    "es" to "Spanish", "tr" to "Turkish", "ta" to "Tamil", "te" to "Telugu",
)

/**
 * ROUND 3 (item 7) — the TAGS mirror: the SAME closed list the vibe uses
 * (DISCOVER_TAGS in apps/web/src/lib/shared/discover-taxonomy.ts — verified
 * TMDB keyword ids). Multi-select in the sheet; the ids are what the filter
 * endpoint's `keywords` param accepts.
 */
internal val TAGS = listOf(
    12339 to "Slasher", 10714 to "Serial killer", 163053 to "Found footage",
    12565 to "Psychological thriller", 6152 to "Supernatural", 207268 to "Neo-noir",
    10051 to "Heist", 10854 to "Time loop", 9748 to "Revenge",
    10683 to "Coming of age", 10349 to "Survival", 161176 to "Space opera",
    12190 to "Cyberpunk", 359337 to "Post-apocalyptic", 12377 to "Zombie",
    3133 to "Vampire", 779 to "Martial arts", 33519 to "Courtroom",
    13116 to "One-man army", 378 to "Prison", 7312 to "Road trip",
    240 to "Underdog", 4379 to "Time travel", 4565 to "Dystopia",
    470 to "Spy", 381354 to "Whodunit", 158126 to "Creature feature",
    283085 to "Body horror", 11800 to "Mockumentary", 9706 to "Anthology",
    237451 to "Isekai", 388864 to "Shonen", 206437 to "Shojo",
    195668 to "Seinen", 384065 to "Mecha", 9914 to "Slice of life",
    6075 to "Sports", 287664 to "Idol", 10873 to "School",
    292887 to "Magical girl", 12380 to "Tournament",
    10292 to "Gore", 344603 to "Splatter", 284439 to "Blood",
    312898 to "Violence", 9826 to "Murder", 14546 to "Massacre",
    13006 to "Torture", 14895 to "Cannibal", 6259 to "Psychopath",
    1299 to "Monster", 162846 to "Ghost", 3358 to "Haunted house",
    9712 to "Possession", 2626 to "Exorcism", 15001 to "Demon",
    616 to "Witch", 156174 to "Occult", 10541 to "Curse",
    12332 to "Apocalypse", 188973 to "Pandemic", 50009 to "Survival horror",
    14903 to "Home invasion", 1930 to "Kidnapping", 6844 to "Stalker",
    10391 to "Mafia", 10175 to "Drug cartel", 15363 to "Bank robbery",
    10453 to "Con artist", 2708 to "Hitman", 2157 to "Hacker",
    14544 to "Robot", 9951 to "Alien", 14909 to "Alien invasion",
    12616 to "Dinosaur", 9715 to "Superhero",
)

/** The rating chips (item 7): 6+ / 7+ / 8+ / any. */
internal val RATING_CHOICES = listOf(6.0, 7.0, 8.0)

/** The runtime chips (item 7): <90m / <120m / <150m / any. */
internal val RUNTIME_CHOICES = listOf(90, 120, 150)

/** The year picker's floor (the server accepts 1900+). */
internal const val YEAR_FLOOR = 1970

/** The year dropdown's list — newest first (current year + 1 down to the floor). */
internal val YEARS: List<Int> by lazy {
    val cap = java.util.Calendar.getInstance().get(java.util.Calendar.YEAR) + 1
    (YEAR_FLOOR..cap).toList().reversed()
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun DiscoverFilterSheet(
    sheet: FilterSheet,
    providers: List<DiscoverProviderDto>,
    onUpdate: ((FilterSheet) -> FilterSheet) -> Unit,
    onApply: () -> Unit,
    onDismiss: () -> Unit,
) {
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        containerColor = MaterialTheme.colorScheme.surface,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(max = 560.dp),
            verticalArrangement = Arrangement.spacedBy(Spacing.md),
        ) {
            // The scrollable option column — the sheet consumes its own
            // vertical drags (the fix for "dragging scrolls the page behind").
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

                // TYPE — single select (null = All). ROUND 3 (item 6): picking
                // Anime FORCES language = Japanese (the server's anime
                // definition IS ja — the app state agrees now); switching away
                // clears the forced language. A manually-set language on other
                // types is never touched.
                SheetLabel("Type")
                FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.sm)) {
                    TypeChip("All", sheet.type == null, null, sheet, onUpdate)
                    TypeChip("Movies", sheet.type == DiscoverGridQuery.TYPE_MOVIE, DiscoverGridQuery.TYPE_MOVIE, sheet, onUpdate)
                    TypeChip("Shows", sheet.type == DiscoverGridQuery.TYPE_TV, DiscoverGridQuery.TYPE_TV, sheet, onUpdate)
                    TypeChip("Anime", sheet.type == DiscoverGridQuery.TYPE_ANIME, DiscoverGridQuery.TYPE_ANIME, sheet, onUpdate)
                }

                // GENRES — multi-select, narrowed by the selected type's kind
                // (the same discoverGenresForType rule the web sheet applies).
                // ROUND 3 (item 4): the ANIME list is the TV-SIDE genre set
                // (kind tv + both — the anime catalog IS TMDB TV genre 16 + ja;
                // the TV-side genres actually match anime now, and the server
                // puts the user genre INTO the query), not the kind==both
                // handful that emptied anime + genre.
                SheetLabel("Genres")
                val visibleGenres = GENRES.filter { genre ->
                    when (sheet.type) {
                        DiscoverGridQuery.TYPE_MOVIE -> genre.kind == "movie" || genre.kind == "both"
                        DiscoverGridQuery.TYPE_TV -> genre.kind == "tv" || genre.kind == "both"
                        DiscoverGridQuery.TYPE_ANIME -> genre.kind == "tv" || genre.kind == "both"
                        else -> true
                    }
                }
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(Spacing.sm),
                    verticalArrangement = Arrangement.spacedBy(Spacing.sm),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    visibleGenres.forEach { genre ->
                        MaveroChip(
                            label = genre.name,
                            selected = genre.id in sheet.genres,
                            onClick = {
                                onUpdate {
                                    it.copy(
                                        genres = if (genre.id in it.genres) it.genres - genre.id else it.genres + genre.id,
                                    )
                                }
                            },
                        )
                    }
                }

                // LANGUAGE — single select from the closed 8-code list.
                // ROUND 3 (item 6): HIDDEN when type = anime (the language is
                // then FORCED to Japanese — see the type chips above).
                if (sheet.type != DiscoverGridQuery.TYPE_ANIME) {
                    SheetLabel("Language")
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.sm), modifier = Modifier.fillMaxWidth()) {
                        MaveroChip(label = "Any", selected = sheet.language == null, onClick = { onUpdate { it.copy(language = null) } })
                        LANGUAGES.forEach { (code, label) ->
                            MaveroChip(
                                label = label,
                                selected = sheet.language == code,
                                onClick = { onUpdate { it.copy(language = code) } },
                            )
                        }
                    }
                } else {
                    SheetLabel("Language")
                    Text(
                        text = "Japanese — the anime catalog is Japanese by definition.",
                        color = TextMuted,
                        style = MaterialTheme.typography.bodySmall,
                    )
                }

                // RATING — ROUND 3 (item 7): minRating chips (the server's
                // 0-10 vote_average.gte).
                SheetLabel("Rating")
                FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.sm), modifier = Modifier.fillMaxWidth()) {
                    MaveroChip(label = "Any", selected = sheet.minRating == null, onClick = { onUpdate { it.copy(minRating = null) } })
                    RATING_CHOICES.forEach { rating ->
                        MaveroChip(
                            label = "${rating.toInt()}+",
                            selected = sheet.minRating == rating,
                            onClick = { onUpdate { it.copy(minRating = if (it.minRating == rating) null else rating) } },
                        )
                    }
                }

                // RELEASE YEAR — ROUND 3 (item 7): from/to dropdown pickers
                // (yearFrom / yearTo — the server's release-window params).
                SheetLabel("Release year")
                Row(horizontalArrangement = Arrangement.spacedBy(Spacing.sm), verticalAlignment = Alignment.CenterVertically) {
                    YearPicker(label = "From: ${sheet.yearFrom ?: "any"}", selected = sheet.yearFrom) { picked ->
                        onUpdate { it.copy(yearFrom = picked) }
                    }
                    YearPicker(label = "To: ${sheet.yearTo ?: "any"}", selected = sheet.yearTo) { picked ->
                        onUpdate { it.copy(yearTo = picked) }
                    }
                }

                // RUNTIME — ROUND 3 (item 7): runtimeMax chips (movies-only
                // server-side — the chips read as the honest ceiling).
                SheetLabel("Runtime")
                FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.sm), modifier = Modifier.fillMaxWidth()) {
                    MaveroChip(label = "Any", selected = sheet.runtimeMax == null, onClick = { onUpdate { it.copy(runtimeMax = null) } })
                    RUNTIME_CHOICES.forEach { minutes ->
                        MaveroChip(
                            label = "<${minutes}m",
                            selected = sheet.runtimeMax == minutes,
                            onClick = { onUpdate { it.copy(runtimeMax = if (it.runtimeMax == minutes) null else minutes) } },
                        )
                    }
                }

                // TAGS — ROUND 3 (item 7): multi-select from the DISCOVER_TAGS
                // mirror (the closed keyword vocabulary the vibe uses).
                SheetLabel("Tags")
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(Spacing.sm),
                    verticalArrangement = Arrangement.spacedBy(Spacing.sm),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    TAGS.forEach { (id, label) ->
                        MaveroChip(
                            label = label,
                            selected = id in sheet.keywords,
                            onClick = {
                                onUpdate {
                                    it.copy(keywords = if (id in it.keywords) it.keywords - id else it.keywords + id)
                                }
                            },
                        )
                    }
                }

                // OTT APP — ROUND 3 (item 7): the provider filter (the SAME
                // /api/discover/providers vocabulary the New-on-OTT tabs use;
                // the filter endpoint now parses `provider` too).
                if (providers.isNotEmpty()) {
                    SheetLabel("OTT app")
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(Spacing.sm),
                        verticalArrangement = Arrangement.spacedBy(Spacing.sm),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        MaveroChip(label = "Any", selected = sheet.providerKey == null, onClick = { onUpdate { it.copy(providerKey = null) } })
                        providers.forEach { provider ->
                            MaveroChip(
                                label = provider.name,
                                selected = sheet.providerKey == provider.key,
                                onClick = {
                                    onUpdate {
                                        it.copy(providerKey = if (it.providerKey == provider.key) null else provider.key)
                                    }
                                },
                            )
                        }
                    }
                }

                // SORT — the endpoint's real sort union.
                SheetLabel("Sort")
                FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.sm), modifier = Modifier.fillMaxWidth()) {
                    MaveroChip(label = "Popularity", selected = sheet.sort == DiscoverGridQuery.SORT_POPULARITY, onClick = { onUpdate { it.copy(sort = DiscoverGridQuery.SORT_POPULARITY) } })
                    MaveroChip(label = "Rating", selected = sheet.sort == DiscoverGridQuery.SORT_RATING, onClick = { onUpdate { it.copy(sort = DiscoverGridQuery.SORT_RATING) } })
                    MaveroChip(label = "Newest", selected = sheet.sort == DiscoverGridQuery.SORT_NEWEST, onClick = { onUpdate { it.copy(sort = DiscoverGridQuery.SORT_NEWEST) } })
                }
            }

            // STICKY FOOTER — Reset + Apply always reachable (item 10).
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = Spacing.lg)
                    .padding(bottom = Spacing.xl),
                horizontalArrangement = Arrangement.spacedBy(Spacing.sm),
            ) {
                Text(
                    text = "Reset",
                    color = Color.White,
                    style = MaterialTheme.typography.labelLarge,
                    modifier = Modifier
                        .clip(RoundedCornerShape(12.dp))
                        .border(1.dp, com.mavero.app.ui.theme.Outline, RoundedCornerShape(12.dp))
                        .clickable { onUpdate { FilterSheet() } }
                        .padding(horizontal = 20.dp, vertical = 12.dp),
                )
                Text(
                    text = "Apply",
                    color = if (sheet.activeCount > 0) MaterialTheme.colorScheme.onPrimary else TextMuted,
                    style = MaterialTheme.typography.labelLarge,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier
                        .clip(RoundedCornerShape(12.dp))
                        .background(if (sheet.activeCount > 0) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surfaceContainer)
                        .clickable(enabled = sheet.activeCount > 0, onClick = onApply)
                        .padding(horizontal = 24.dp, vertical = 12.dp),
                )
            }
        }
    }
}

/** A type chip with the ROUND-3 (item 6) anime language rule baked in. */
@Composable
internal fun TypeChip(
    label: String,
    selected: Boolean,
    target: String?,
    sheet: FilterSheet,
    onUpdate: ((FilterSheet) -> FilterSheet) -> Unit,
) {
    MaveroChip(
        label = label,
        selected = selected,
        onClick = {
            onUpdate { current ->
                val language = when {
                    target == DiscoverGridQuery.TYPE_ANIME -> "ja"
                    current.type == DiscoverGridQuery.TYPE_ANIME -> null // leaving anime clears the forced ja
                    else -> current.language
                }
                current.copy(type = target, language = language)
            }
        },
    )
}

/** One end of the release-year window — a chip-triggered dropdown (item 7). */
@Composable
internal fun YearPicker(label: String, selected: Int?, onPick: (Int?) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box {
        Text(
            text = label,
            color = if (selected != null) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurface,
            style = MaterialTheme.typography.labelLarge,
            modifier = Modifier
                .clip(RoundedCornerShape(10.dp))
                .background(if (selected != null) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surfaceContainer)
                .border(
                    1.dp,
                    if (selected != null) MaterialTheme.colorScheme.primary else com.mavero.app.ui.theme.Outline,
                    RoundedCornerShape(10.dp),
                )
                .clickable { open = true }
                .padding(horizontal = 14.dp, vertical = 9.dp),
        )
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            Column(modifier = Modifier.heightIn(max = 300.dp).verticalScroll(rememberScrollState())) {
                DropdownMenuItem(
                    text = { Text("Any year") },
                    onClick = {
                        onPick(null)
                        open = false
                    },
                )
                YEARS.forEach { year ->
                    DropdownMenuItem(
                        text = { Text(year.toString()) },
                        onClick = {
                            onPick(year)
                            open = false
                        },
                    )
                }
            }
        }
    }
}

@Composable
internal fun SheetLabel(label: String) {
    Text(
        text = label,
        color = TextMuted,
        style = MaterialTheme.typography.labelMedium,
    )
}
