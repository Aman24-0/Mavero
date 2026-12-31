package com.mavero.app.feature.discover

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.KeyboardArrowUp
import androidx.compose.material.icons.outlined.MoreHoriz
import androidx.compose.material.icons.outlined.Notifications
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material.icons.outlined.Shuffle
import androidx.compose.material.icons.outlined.Star
import androidx.compose.material.icons.outlined.Tune
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.mavero.app.data.content.DiscoverGridQuery
import com.mavero.app.ui.components.MaveroChip
import com.mavero.app.ui.components.MaveroImage
import com.mavero.app.ui.components.MediaCardData
import com.mavero.app.ui.components.SkeletonRail
import com.mavero.app.ui.theme.Spacing
import com.mavero.app.ui.theme.TextMuted

/**
 * DISCOVER REBUILD (spec §1) — the screen pieces the rebuilt Discover page is
 * composed from: the sticky glass header, the Continue Watching cards, the AI
 * Ask + filter rows, the filter sheet, the rail header (eyebrow + title +
 * View all), the collection card, the vibe block and the skeleton.
 *
 * Theme discipline: near-black + WHITE accent only — no orange/amber
 * anywhere. Every interactive element is clickable (D-pad focusable) and
 * keeps a visible focus ring.
 */

// ----------------------------------------------------------------------
// Header — sticky, glass gradient; MAVERO mark + wordmark + bell.
// ----------------------------------------------------------------------

@Composable
fun DiscoverHeader(modifier: Modifier = Modifier) {
    Row(
        modifier = modifier
            .fillMaxWidth()
            .background(
                Brush.verticalGradient(
                    listOf(Color.Black.copy(alpha = 0.85f), Color.Black.copy(alpha = 0.35f), Color.Transparent),
                ),
            )
            .statusBarsPadding()
            .padding(horizontal = Spacing.lg, vertical = Spacing.md),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        // The app-icon mark: dark rounded square + white M (the launcher mark).
        Box(
            modifier = Modifier
                .size(30.dp)
                .clip(RoundedCornerShape(8.dp))
                .background(Color(0xFF12171B))
                .border(1.dp, Color.White.copy(alpha = 0.18f), RoundedCornerShape(8.dp)),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                text = "M",
                color = Color.White,
                fontSize = 15.sp,
                fontWeight = FontWeight.ExtraBold,
            )
        }
        Spacer(Modifier.width(Spacing.sm))
        Text(
            text = "MAVERO",
            color = Color.White,
            fontSize = 17.sp,
            fontWeight = FontWeight.ExtraBold,
            letterSpacing = 2.sp,
        )
        Spacer(Modifier.weight(1f))
        // Notification bell — no notification sheet exists yet, so the button
        // acknowledges with a tiny local popup (honest no-op, spec §1).
        var bellMenuOpen by remember { mutableStateOf(false) }
        Box(
            modifier = Modifier
                .size(38.dp)
                .clip(CircleShape)
                .background(Color.Black.copy(alpha = 0.45f))
                .border(1.dp, Color.White.copy(alpha = 0.22f), CircleShape)
                .clickable { bellMenuOpen = !bellMenuOpen },
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                imageVector = Icons.Outlined.Notifications,
                contentDescription = "Notifications",
                tint = Color.White,
                modifier = Modifier.size(20.dp),
            )
            DropdownMenu(expanded = bellMenuOpen, onDismissRequest = { bellMenuOpen = false }) {
                Text(
                    text = "You're all caught up.",
                    color = MaterialTheme.colorScheme.onSurface,
                    style = MaterialTheme.typography.bodySmall,
                    modifier = Modifier.padding(horizontal = Spacing.lg, vertical = Spacing.sm),
                )
            }
        }
    }
}

// ----------------------------------------------------------------------
// Continue Watching rail (spec §3).
// ----------------------------------------------------------------------

@Composable
fun ContinueWatchingRail(
    cards: List<DiscoverViewModel.ContinueCard>,
    onResume: (DiscoverViewModel.ContinueCard) -> Unit,
    modifier: Modifier = Modifier,
) {
    if (cards.isEmpty()) return
    Column(modifier = modifier.fillMaxWidth()) {
        DiscoverRailHeader(title = "Continue watching", eyebrow = "PICK UP WHERE YOU LEFT OFF")
        LazyRow(
            contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = Spacing.lg),
            horizontalArrangement = Arrangement.spacedBy(Spacing.md),
        ) {
            items(cards, key = { it.id }) { card ->
                ContinueCard(card = card, onClick = { onResume(card) })
            }
        }
        Spacer(Modifier.height(Spacing.xl))
    }
}

@Composable
private fun ContinueCard(card: DiscoverViewModel.ContinueCard, onClick: () -> Unit) {
    var focused by remember { mutableStateOf(false) }
    Column(modifier = Modifier.width(232.dp)) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .aspectRatio(16f / 9f)
                .clip(RoundedCornerShape(14.dp))
                .background(MaterialTheme.colorScheme.surfaceContainer)
                .then(
                    if (focused) {
                        Modifier.border(2.dp, Color.White, RoundedCornerShape(14.dp))
                    } else {
                        Modifier
                    }
                )
                .clickable(onClick = onClick)
                .onFocusChanged { focused = it.isFocused },
        ) {
            MaveroImage(
                url = card.backdropUrl.ifBlank { card.posterUrl },
                contentDescription = card.title,
                modifier = Modifier.fillMaxSize(),
            )
            // Time-left badge (top-right).
            Text(
                text = card.badge,
                color = Color.White,
                style = MaterialTheme.typography.labelSmall,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .padding(6.dp)
                    .clip(RoundedCornerShape(6.dp))
                    .background(Color.Black.copy(alpha = 0.72f))
                    .padding(horizontal = 6.dp, vertical = 3.dp),
            )
            // Thin progress bar (bottom, inside the card) — white fill = % watched.
            Box(
                modifier = Modifier
                    .align(Alignment.BottomStart)
                    .fillMaxWidth()
                    .height(3.dp)
                    .background(Color.White.copy(alpha = 0.22f)),
            ) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth(card.progressFraction)
                        .height(3.dp)
                        .background(Color.White),
                )
            }
        }
        Text(
            text = card.title,
            color = MaterialTheme.colorScheme.onSurface,
            style = MaterialTheme.typography.titleSmall,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.padding(top = Spacing.sm),
        )
    }
}

// ----------------------------------------------------------------------
// Rail header — eyebrow + title + "View all →".
// ----------------------------------------------------------------------

@Composable
fun DiscoverRailHeader(
    title: String,
    eyebrow: String,
    modifier: Modifier = Modifier,
    onViewAll: (() -> Unit)? = null,
) {
    Column(modifier = modifier.fillMaxWidth().padding(horizontal = Spacing.lg)) {
        Text(
            text = eyebrow,
            color = TextMuted,
            style = MaterialTheme.typography.labelSmall,
            letterSpacing = 1.2.sp,
        )
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                text = title,
                color = MaterialTheme.colorScheme.onSurface,
                fontSize = 19.sp,
                lineHeight = 24.sp,
                fontWeight = FontWeight.Bold,
                modifier = Modifier.weight(1f),
            )
            if (onViewAll != null) {
                Text(
                    text = "View all →",
                    color = TextMuted,
                    style = MaterialTheme.typography.labelMedium,
                    modifier = Modifier.clickable(onClick = onViewAll).padding(Spacing.xs),
                )
            }
        }
        Spacer(Modifier.height(Spacing.sm))
    }
}

// ----------------------------------------------------------------------
// Collection card (spec §5) — 2:3 poster ≈132×198, tag + rating + ••• +
// play circle overlays, title + meta below.
// ----------------------------------------------------------------------

/** The Discover rail's poster card — 132 dp wide (2:3, radius 14). */
val DiscoverCardWidth = 132.dp

@Composable
fun CollectionCard(
    item: MediaCardData,
    onClick: () -> Unit,
    onPlay: () -> Unit,
    modifier: Modifier = Modifier,
) {
    var focused by remember { mutableStateOf(false) }
    var menuOpen by remember { mutableStateOf(false) }
    val shape = RoundedCornerShape(14.dp)

    Column(modifier = modifier.width(DiscoverCardWidth)) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .aspectRatio(2f / 3f)
                .clip(shape)
                .background(MaterialTheme.colorScheme.surfaceContainer)
                .then(
                    if (focused) {
                        Modifier.border(2.dp, Color.White, shape)
                    } else {
                        Modifier.border(1.dp, com.mavero.app.ui.theme.Outline, shape)
                    }
                )
                .clickable(onClick = onClick)
                .onFocusChanged { focused = it.isFocused },
        ) {
            val poster = item.posterSmall.ifBlank { item.posterUrl }
            if (poster.isNotBlank()) {
                MaveroImage(
                    url = poster,
                    contentDescription = item.title,
                    modifier = Modifier.fillMaxSize(),
                )
            } else {
                Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.surfaceContainerHigh))
            }

            // MOVIE / SERIES tag (top-left).
            val tag = if (item.type == "series") "SERIES" else "MOVIE"
            Text(
                text = tag,
                color = Color.White,
                style = MaterialTheme.typography.labelSmall,
                modifier = Modifier
                    .align(Alignment.TopStart)
                    .padding(6.dp)
                    .clip(RoundedCornerShape(6.dp))
                    .background(Color.Black.copy(alpha = 0.72f))
                    .padding(horizontal = 6.dp, vertical = 2.dp),
            )
            // ★ rating (top-right).
            if (item.meta?.contains("·") == true) {
                val rating = item.meta.substringAfterLast("·").trim()
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .padding(6.dp)
                        .clip(RoundedCornerShape(6.dp))
                        .background(Color.Black.copy(alpha = 0.72f))
                        .padding(horizontal = 5.dp, vertical = 2.dp),
                ) {
                    Icon(
                        imageVector = Icons.Outlined.Star,
                        contentDescription = null,
                        tint = Color.White,
                        modifier = Modifier.size(10.dp),
                    )
                    Spacer(Modifier.width(2.dp))
                    Text(text = rating, color = Color.White, style = MaterialTheme.typography.labelSmall)
                }
            }

            // ••• (bottom-left) — a small menu with the two card actions.
            Box(
                modifier = Modifier
                    .align(Alignment.BottomStart)
                    .padding(6.dp)
                    .size(26.dp)
                    .clip(CircleShape)
                    .background(Color.Black.copy(alpha = 0.62f))
                    .clickable { menuOpen = true },
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    imageVector = Icons.Outlined.MoreHoriz,
                    contentDescription = "More actions",
                    tint = Color.White,
                    modifier = Modifier.size(16.dp),
                )
                DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }) {
                    DropdownMenuItem(
                        text = { Text("See details") },
                        onClick = { menuOpen = false; onClick() },
                    )
                    DropdownMenuItem(
                        text = { Text("Play") },
                        onClick = { menuOpen = false; onPlay() },
                    )
                }
            }

            // White play circle (bottom-right).
            Box(
                modifier = Modifier
                    .align(Alignment.BottomEnd)
                    .padding(6.dp)
                    .size(30.dp)
                    .clip(CircleShape)
                    .background(Color.White)
                    .clickable(onClick = onPlay),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    imageVector = Icons.Outlined.PlayArrow,
                    contentDescription = "Play",
                    tint = Color.Black,
                    modifier = Modifier.size(18.dp),
                )
            }
        }
        Text(
            text = item.title,
            color = MaterialTheme.colorScheme.onSurface,
            style = MaterialTheme.typography.titleSmall,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.padding(top = 6.dp),
        )
        item.tagMeta?.let {
            Text(
                text = it,
                color = TextMuted,
                style = MaterialTheme.typography.bodySmall,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/** One titled rail of collection cards (the §5 pattern — every rail identical). */
@Composable
fun DiscoverCollectionRail(
    rail: DiscoverViewModel.DiscoverRail,
    onTitleClick: (MediaCardData) -> Unit,
    onPlayClick: (MediaCardData) -> Unit,
    onViewAll: (() -> Unit)?,
    modifier: Modifier = Modifier,
) {
    Column(modifier = modifier.fillMaxWidth()) {
        DiscoverRailHeader(title = rail.title, eyebrow = rail.eyebrow, onViewAll = onViewAll)
        LazyRow(
            contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = Spacing.lg),
            horizontalArrangement = Arrangement.spacedBy(Spacing.md),
        ) {
            items(rail.items, key = { it.id }) { item ->
                CollectionCard(
                    item = item,
                    onClick = { onTitleClick(item) },
                    onPlay = { onPlayClick(item) },
                )
            }
        }
        Spacer(Modifier.height(Spacing.xl))
    }
}

// ----------------------------------------------------------------------
// AI Ask row + filter row (spec §4).
// ----------------------------------------------------------------------

@Composable
fun AskAiRow(
    onAsk: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    var phrase by remember { mutableStateOf("") }
    Row(
        modifier = modifier.fillMaxWidth().padding(horizontal = Spacing.lg),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.sm),
    ) {
        OutlinedTextField(
            value = phrase,
            onValueChange = { phrase = it },
            placeholder = {
                Text("What do you feel like watching?", color = TextMuted, style = MaterialTheme.typography.bodySmall, maxLines = 1)
            },
            singleLine = true,
            shape = RoundedCornerShape(14.dp),
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            keyboardActions = KeyboardActions(onSearch = {
                if (phrase.trim().length >= 2) onAsk(phrase)
            }),
            colors = OutlinedTextFieldDefaults.colors(
                focusedBorderColor = Color.White,
                unfocusedBorderColor = com.mavero.app.ui.theme.Outline,
                focusedTextColor = Color.White,
                cursorColor = Color.White,
            ),
            textStyle = MaterialTheme.typography.bodySmall,
            modifier = Modifier.weight(1f),
        )
        Text(
            text = "Ask",
            color = MaterialTheme.colorScheme.onPrimary,
            style = MaterialTheme.typography.labelLarge,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier
                .clip(RoundedCornerShape(999.dp))
                .background(MaterialTheme.colorScheme.primary)
                .clickable(enabled = phrase.trim().length >= 2) { onAsk(phrase) }
                .padding(horizontal = 18.dp, vertical = 12.dp),
        )
    }
}

@Composable
fun FilterRow(
    activeFilterCount: Int,
    selectedType: String?,
    onOpenSheet: () -> Unit,
    onTypeSelect: (String?) -> Unit,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier = modifier
            .fillMaxWidth()
            .horizontalScroll(rememberScrollState())
            .padding(horizontal = Spacing.lg),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.sm),
    ) {
        // Filter button — sliders icon + active-filter count badge.
        Box(
            modifier = Modifier
                .clip(RoundedCornerShape(10.dp))
                .background(MaterialTheme.colorScheme.surfaceContainer)
                .border(1.dp, com.mavero.app.ui.theme.Outline, RoundedCornerShape(10.dp))
                .clickable(onClick = onOpenSheet)
                .padding(horizontal = 12.dp, vertical = 9.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(
                    imageVector = Icons.Outlined.Tune,
                    contentDescription = "Filters",
                    tint = MaterialTheme.colorScheme.onSurface,
                    modifier = Modifier.size(16.dp),
                )
                if (activeFilterCount > 0) {
                    Spacer(Modifier.width(6.dp))
                    Box(
                        modifier = Modifier
                            .size(18.dp)
                            .clip(CircleShape)
                            .background(Color.White),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            text = activeFilterCount.toString(),
                            color = Color.Black,
                            style = MaterialTheme.typography.labelSmall,
                        )
                    }
                }
            }
        }
        // Type chips — All · Movies · Shows · Anime (white selected state).
        MaveroChip(label = "All", selected = selectedType == null, onClick = { onTypeSelect(null) })
        MaveroChip(label = "Movies", selected = selectedType == DiscoverGridQuery.TYPE_MOVIE, onClick = { onTypeSelect(DiscoverGridQuery.TYPE_MOVIE) })
        MaveroChip(label = "Shows", selected = selectedType == DiscoverGridQuery.TYPE_TV, onClick = { onTypeSelect(DiscoverGridQuery.TYPE_TV) })
        MaveroChip(label = "Anime", selected = selectedType == DiscoverGridQuery.TYPE_ANIME, onClick = { onTypeSelect(DiscoverGridQuery.TYPE_ANIME) })
    }
}

// ----------------------------------------------------------------------
// The filter sheet (spec §3) — type + genres + language + sort, the
// /api/discover/filter dimensions. Apply → the grid screen.
// ----------------------------------------------------------------------

/** The closed TMDB genre list (mirrors DISCOVER_GENRES — id + kind). */
private data class GenreOption(val id: Int, val name: String, val kind: String)

private val GENRES = listOf(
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

private val LANGUAGES = listOf(
    "en" to "English", "hi" to "Hindi", "ko" to "Korean", "ja" to "Japanese",
    "es" to "Spanish", "tr" to "Turkish", "ta" to "Tamil", "te" to "Telugu",
)

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun DiscoverFilterSheet(
    sheet: DiscoverViewModel.FilterSheet,
    onUpdate: ((DiscoverViewModel.FilterSheet) -> DiscoverViewModel.FilterSheet) -> Unit,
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
                .padding(horizontal = Spacing.lg)
                .padding(bottom = Spacing.xl),
            verticalArrangement = Arrangement.spacedBy(Spacing.md),
        ) {
            Text(
                text = "Filters",
                color = MaterialTheme.colorScheme.onSurface,
                style = MaterialTheme.typography.titleMedium,
            )

            // TYPE — single select (null = All).
            SheetLabel("Type")
            FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.sm)) {
                MaveroChip(label = "All", selected = sheet.type == null, onClick = { onUpdate { it.copy(type = null) } })
                MaveroChip(label = "Movies", selected = sheet.type == DiscoverGridQuery.TYPE_MOVIE, onClick = { onUpdate { it.copy(type = DiscoverGridQuery.TYPE_MOVIE) } })
                MaveroChip(label = "Shows", selected = sheet.type == DiscoverGridQuery.TYPE_TV, onClick = { onUpdate { it.copy(type = DiscoverGridQuery.TYPE_TV) } })
                MaveroChip(label = "Anime", selected = sheet.type == DiscoverGridQuery.TYPE_ANIME, onClick = { onUpdate { it.copy(type = DiscoverGridQuery.TYPE_ANIME) } })
            }

            // GENRES — multi-select, narrowed by the selected type's kind
            // (the same discoverGenresForType rule the web sheet applies).
            SheetLabel("Genres")
            val visibleGenres = GENRES.filter { genre ->
                when (sheet.type) {
                    DiscoverGridQuery.TYPE_MOVIE -> genre.kind == "movie" || genre.kind == "both"
                    DiscoverGridQuery.TYPE_TV -> genre.kind == "tv" || genre.kind == "both"
                    DiscoverGridQuery.TYPE_ANIME -> genre.kind == "both"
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

            // SORT — the endpoint's real sort union.
            SheetLabel("Sort")
            FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.sm), modifier = Modifier.fillMaxWidth()) {
                MaveroChip(label = "Popularity", selected = sheet.sort == DiscoverGridQuery.SORT_POPULARITY, onClick = { onUpdate { it.copy(sort = DiscoverGridQuery.SORT_POPULARITY) } })
                MaveroChip(label = "Rating", selected = sheet.sort == DiscoverGridQuery.SORT_RATING, onClick = { onUpdate { it.copy(sort = DiscoverGridQuery.SORT_RATING) } })
                MaveroChip(label = "Newest", selected = sheet.sort == DiscoverGridQuery.SORT_NEWEST, onClick = { onUpdate { it.copy(sort = DiscoverGridQuery.SORT_NEWEST) } })
            }

            Spacer(Modifier.height(Spacing.sm))
            Row(horizontalArrangement = Arrangement.spacedBy(Spacing.sm)) {
                Text(
                    text = "Reset",
                    color = Color.White,
                    style = MaterialTheme.typography.labelLarge,
                    modifier = Modifier
                        .clip(RoundedCornerShape(12.dp))
                        .border(1.dp, com.mavero.app.ui.theme.Outline, RoundedCornerShape(12.dp))
                        .clickable { onUpdate { DiscoverViewModel.FilterSheet() } }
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

@Composable
private fun SheetLabel(label: String) {
    Text(
        text = label,
        color = TextMuted,
        style = MaterialTheme.typography.labelMedium,
    )
}

// ----------------------------------------------------------------------
// The AI Ask result block (the vibe rail).
// ----------------------------------------------------------------------

@Composable
fun VibeRailBlock(
    vibe: DiscoverViewModel.VibeState,
    onTitleClick: (MediaCardData) -> Unit,
    onClear: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(modifier = modifier.fillMaxWidth()) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = Spacing.lg),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f)) {
                Text(
                    text = "AI ASK",
                    color = TextMuted,
                    style = MaterialTheme.typography.labelSmall,
                    letterSpacing = 1.2.sp,
                )
                Text(
                    text = "You asked: “${vibe.phrase}”",
                    color = MaterialTheme.colorScheme.onSurface,
                    fontSize = 19.sp,
                    lineHeight = 24.sp,
                    fontWeight = FontWeight.Bold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            Text(
                text = "✕",
                color = TextMuted,
                style = MaterialTheme.typography.labelLarge,
                modifier = Modifier.clickable(onClick = onClear).padding(Spacing.xs),
            )
        }
        if (vibe.tokens.isNotEmpty()) {
            Text(
                text = "Understood: ${vibe.tokens.joinToString(" · ")}",
                color = TextMuted,
                style = MaterialTheme.typography.bodySmall,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(horizontal = Spacing.lg, vertical = Spacing.xs),
            )
        }
        Spacer(Modifier.height(Spacing.sm))
        when {
            vibe.loading -> SkeletonRail()
            vibe.failed -> Text(
                text = "Couldn't match that mood — try a genre or a vibe like “cozy anime nights”.",
                color = TextMuted,
                style = MaterialTheme.typography.bodySmall,
                modifier = Modifier.padding(horizontal = Spacing.lg),
            )
            vibe.cards.isEmpty() -> Text(
                text = "Nothing matched that mood.",
                color = TextMuted,
                style = MaterialTheme.typography.bodySmall,
                modifier = Modifier.padding(horizontal = Spacing.lg),
            )
            else -> LazyRow(
                contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = Spacing.lg),
                horizontalArrangement = Arrangement.spacedBy(Spacing.md),
            ) {
                items(vibe.cards, key = { it.id }) { item ->
                    CollectionCard(
                        item = item,
                        onClick = { onTitleClick(item) },
                        onPlay = { onTitleClick(item) },
                    )
                }
            }
        }
        Spacer(Modifier.height(Spacing.xl))
    }
}

// ----------------------------------------------------------------------
// Floating actions (spec §6) — Surprise me (bottom-left) + scroll-to-top
// (bottom-right, visible after scrolling).
// ----------------------------------------------------------------------

@Composable
fun DiscoverFloatingActions(
    showScrollTop: Boolean,
    onSurpriseMe: () -> Unit,
    onScrollTop: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Box(modifier = modifier.fillMaxSize()) {
        Row(
            modifier = Modifier
                .align(Alignment.BottomStart)
                .padding(horizontal = Spacing.lg, vertical = Spacing.md),
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier
                    .clip(RoundedCornerShape(999.dp))
                    .background(MaterialTheme.colorScheme.primary)
                    .clickable(onClick = onSurpriseMe)
                    .padding(horizontal = 16.dp, vertical = 10.dp),
            ) {
                Icon(
                    imageVector = Icons.Outlined.Shuffle,
                    contentDescription = null,
                    tint = Color.Black,
                    modifier = Modifier.size(14.dp),
                )
                Spacer(Modifier.width(6.dp))
                Text(
                    text = "Surprise me",
                    color = Color.Black,
                    style = MaterialTheme.typography.labelLarge,
                    fontWeight = FontWeight.SemiBold,
                )
            }
        }
        if (showScrollTop) {
            Box(
                modifier = Modifier
                    .align(Alignment.BottomEnd)
                    .padding(horizontal = Spacing.lg, vertical = Spacing.md)
                    .size(44.dp)
                    .clip(CircleShape)
                    .background(Color.Black.copy(alpha = 0.62f))
                    .border(1.dp, Color.White.copy(alpha = 0.28f), CircleShape)
                    .clickable(onClick = onScrollTop),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    imageVector = Icons.Outlined.KeyboardArrowUp,
                    contentDescription = "Back to top",
                    tint = Color.White,
                    modifier = Modifier.size(20.dp),
                )
            }
        }
    }
}

// ----------------------------------------------------------------------
// Skeletons — hero + two rails.
// ----------------------------------------------------------------------

@Composable
fun SkeletonDiscover(heroHeight: Dp) {
    Column(Modifier.fillMaxSize()) {
        com.mavero.app.ui.components.ShimmerBox(
            modifier = Modifier
                .fillMaxWidth()
                .height(heroHeight),
            cornerRadius = 0.dp,
        )
        Spacer(Modifier.height(Spacing.xl))
        SkeletonRail()
        SkeletonRail()
    }
}
