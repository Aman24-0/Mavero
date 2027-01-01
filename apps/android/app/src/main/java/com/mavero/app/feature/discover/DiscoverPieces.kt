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
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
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
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowForward
import androidx.compose.material.icons.outlined.KeyboardArrowUp
import androidx.compose.material.icons.outlined.Notifications
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material.icons.outlined.Shuffle
import androidx.compose.material.icons.outlined.Star
import androidx.compose.material.icons.outlined.Tune
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.mavero.app.data.network.dto.DiscoverProviderDto
import com.mavero.app.ui.components.MaveroChip
import com.mavero.app.ui.components.MaveroImage
import com.mavero.app.ui.components.MediaCardData
import com.mavero.app.ui.components.SkeletonRail
import com.mavero.app.ui.theme.Spacing
import com.mavero.app.ui.theme.TextMuted

/**
 * DISCOVER REBUILD — the screen pieces the Discover page is composed from.
 * ROUND 2 changes:
 *  - the header is TRANSPARENT (it overlays the full-bleed hero) and sits a
 *    bit higher (item 1/14/2); the screen places it INSIDE the hero item so
 *    it scrolls away with the content (never sticky, item 2);
 *  - CollectionCard lost the ••• menu and the MOVIE/SERIES tag (items 12/13)
 *    and gained an optional OTT-logo chip (item 15, New on OTT only); the
 *    meta line carries the REAL type word (item 14, built in [DiscoverViewModel.toCard]);
 *  - the filter button lives at the END of the AI Ask row (item 9) — the
 *    separate type-chips row is GONE; Ask closes the keyboard (item 15→11);
 *  - the filter sheet scrolls ITSELF and keeps Apply/Clear in a sticky
 *    footer (item 10);
 *  - the AI result rail carries "View all →" (item 16);
 *  - NEW: the OTT app tabs (item 15), the theatre rail with its load-more
 *    trigger (item 17), the surprise mini sheet (item 20) and the ambient
 *    wash behind the page (item 13).
 *
 * Theme discipline: near-black + WHITE accent only — no orange/amber
 * anywhere. Every interactive element is clickable (D-pad focusable) and
 * keeps a visible focus ring.
 */

// ----------------------------------------------------------------------
// Header — TRANSPARENT overlay (no glass gradient); MAVERO mark + bell.
// The screen places it INSIDE the hero item so it scrolls away (item 2).
// ----------------------------------------------------------------------

@Composable
fun DiscoverHeader(modifier: Modifier = Modifier) {
    Row(
        modifier = modifier
            .fillMaxWidth()
            .statusBarsPadding()
            .padding(horizontal = Spacing.lg, vertical = Spacing.sm),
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
            androidx.compose.material3.DropdownMenu(expanded = bellMenuOpen, onDismissRequest = { bellMenuOpen = false }) {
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
// Continue Watching rail (spec §3) — unchanged in round 2.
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
// Collection card — 2:3 poster ≈132×198, rating pill + play circle only
// (ROUND 2 items 12/13: the ••• menu and the MOVIE/SERIES tag are GONE),
// title + "2026 · Movie" meta below; optional OTT logo chip (item 15).
// ----------------------------------------------------------------------

/** The Discover rail's poster card — 132 dp wide (2:3, radius 14). */
val DiscoverCardWidth = 132.dp

@Composable
fun CollectionCard(
    item: MediaCardData,
    onClick: () -> Unit,
    onPlay: () -> Unit,
    modifier: Modifier = Modifier,
    /** ROUND 2 (item 15) — OTT app logo chip (bottom-left), New on OTT only. */
    providerLogoUrl: String? = null,
) {
    var focused by remember { mutableStateOf(false) }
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

            // ★ rating (top-right) — the card's only overlay tag.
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

            // ROUND 2 (item 15) — the OTT app logo chip (bottom-left): only
            // on the New-on-OTT rail WITH a selected provider (that is when
            // the rail actually knows which app carries the title — the
            // mixed list does not, and per-card provider lookups would be
            // exactly the per-card network calls this page must never make).
            if (providerLogoUrl != null) {
                Box(
                    modifier = Modifier
                        .align(Alignment.BottomStart)
                        .padding(6.dp)
                        .size(24.dp)
                        .clip(RoundedCornerShape(6.dp))
                        .background(Color.Black.copy(alpha = 0.72f))
                        .border(0.5.dp, Color.White.copy(alpha = 0.25f), RoundedCornerShape(6.dp))
                        .padding(3.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    MaveroImage(
                        url = providerLogoUrl,
                        contentDescription = "OTT app",
                        modifier = Modifier.fillMaxSize(),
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
// ROUND 2 (item 17) — the Running-in-Theatre rail with automatic paging:
// a trailing trigger composes as the row scrolls to its end and asks the
// ViewModel for the next rail page (deduped against the hero + on-screen
// items in the VM).
// ----------------------------------------------------------------------

@Composable
fun DiscoverTheatreRail(
    theatre: DiscoverViewModel.TheatreState,
    onTitleClick: (MediaCardData) -> Unit,
    onPlayClick: (MediaCardData) -> Unit,
    onViewAll: () -> Unit,
    onLoadMore: () -> Unit,
    modifier: Modifier = Modifier,
) {
    if (theatre.items.isEmpty()) return
    Column(modifier = modifier.fillMaxWidth()) {
        DiscoverRailHeader(
            title = "Running in Theatre",
            eyebrow = "NOW IN CINEMAS",
            onViewAll = onViewAll,
        )
        LazyRow(
            contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = Spacing.lg),
            horizontalArrangement = Arrangement.spacedBy(Spacing.md),
        ) {
            items(theatre.items, key = { it.id }) { item ->
                CollectionCard(
                    item = item,
                    onClick = { onTitleClick(item) },
                    onPlay = { onPlayClick(item) },
                )
            }
            if (theatre.hasNextPage) {
                // The pager trigger — composes as the end of the row comes
                // into view, firing the next-page fetch automatically.
                item(key = "theatre-load-more") {
                    LaunchedEffect(theatre.page) { onLoadMore() }
                    Box(
                        modifier = Modifier
                            .size(width = 64.dp, height = DiscoverCardWidth * 3f / 2f),
                        contentAlignment = Alignment.Center,
                    ) {
                        if (theatre.loadingMore) {
                            com.mavero.app.ui.components.ShimmerBox(
                                modifier = Modifier.fillMaxSize(),
                                cornerRadius = 14.dp,
                            )
                        } else {
                            LoadMoreTrigger(onLoadMore = onLoadMore)
                        }
                    }
                }
            }
        }
        Spacer(Modifier.height(Spacing.xl))
    }
}

/** The little "•••" circle that fires the next theatre page when visible. */
@Composable
private fun LoadMoreTrigger(onLoadMore: () -> Unit) {
    Box(
        modifier = Modifier
            .size(34.dp)
            .clip(CircleShape)
            .background(MaterialTheme.colorScheme.surfaceContainer)
            .border(1.dp, com.mavero.app.ui.theme.Outline, CircleShape)
            .clickable(onClick = onLoadMore),
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            imageVector = Icons.AutoMirrored.Outlined.ArrowForward,
            contentDescription = "Load more",
            tint = TextMuted,
            modifier = Modifier.size(16.dp),
        )
    }
}

// ----------------------------------------------------------------------
// ROUND 2 (item 15) — the New-on-OTT rail: header + OTT app tabs row +
// cards. A selected provider re-queries the rail (the rail endpoint's
// provider dimension); tapping the selected tab again deselects it. With a
// provider selected every card carries that app's logo chip (bottom-left).
// ----------------------------------------------------------------------

@Composable
fun DiscoverOttRail(
    ott: DiscoverViewModel.OttRailState,
    onTitleClick: (MediaCardData) -> Unit,
    onPlayClick: (MediaCardData) -> Unit,
    onViewAll: () -> Unit,
    onSelectProvider: (DiscoverProviderDto?) -> Unit,
    modifier: Modifier = Modifier,
) {
    if (ott.items.isEmpty() && !ott.loading) return
    Column(modifier = modifier.fillMaxWidth()) {
        DiscoverRailHeader(title = "New on OTT", eyebrow = "FRESH THIS WEEK", onViewAll = onViewAll)
        if (ott.providers.isNotEmpty()) {
            LazyRow(
                contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = Spacing.lg),
                horizontalArrangement = Arrangement.spacedBy(Spacing.sm),
            ) {
                items(ott.providers, key = { it.providerId }) { provider ->
                    OttProviderTab(
                        provider = provider,
                        selected = ott.selected?.providerId == provider.providerId,
                        onClick = {
                            onSelectProvider(
                                if (ott.selected?.providerId == provider.providerId) null else provider,
                            )
                        },
                    )
                }
            }
            Spacer(Modifier.height(Spacing.sm))
        }
        when {
            ott.loading -> SkeletonRail()
            else -> LazyRow(
                contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = Spacing.lg),
                horizontalArrangement = Arrangement.spacedBy(Spacing.md),
            ) {
                items(ott.items, key = { it.id }) { item ->
                    CollectionCard(
                        item = item,
                        onClick = { onTitleClick(item) },
                        onPlay = { onPlayClick(item) },
                        providerLogoUrl = ott.selected?.logoUrl?.takeIf { it.isNotBlank() },
                    )
                }
            }
        }
        Spacer(Modifier.height(Spacing.xl))
    }
}

/** One OTT app tab: logo + name pill; selected = white ring + white text. */
@Composable
private fun OttProviderTab(
    provider: DiscoverProviderDto,
    selected: Boolean,
    onClick: () -> Unit,
) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier
            .clip(RoundedCornerShape(999.dp))
            .background(MaterialTheme.colorScheme.surfaceContainer)
            .border(
                width = if (selected) 1.5.dp else 1.dp,
                color = if (selected) Color.White else com.mavero.app.ui.theme.Outline,
                shape = RoundedCornerShape(999.dp),
            )
            .clickable(onClick = onClick)
            .padding(horizontal = 10.dp, vertical = 6.dp),
    ) {
        if (provider.logoUrl.isNotBlank()) {
            Box(
                modifier = Modifier
                    .size(20.dp)
                    .clip(RoundedCornerShape(5.dp))
                    .background(Color.White.copy(alpha = 0.92f))
                    .padding(2.dp),
                contentAlignment = Alignment.Center,
            ) {
                MaveroImage(
                    url = provider.logoUrl,
                    contentDescription = provider.name,
                    modifier = Modifier.fillMaxSize(),
                )
            }
            Spacer(Modifier.width(6.dp))
        }
        Text(
            text = provider.name,
            color = if (selected) Color.White else TextMuted,
            style = MaterialTheme.typography.labelMedium,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.width(96.dp),
        )
    }
}

// ----------------------------------------------------------------------
// AI Ask row (item 9) — input · Ask · FILTER button (sliders icon + the
// active-filter count badge). The separate type-chips row is GONE — type
// filtering lives in the sheet only. Ask (or IME Search) closes the
// keyboard (item 11).
// ----------------------------------------------------------------------

@Composable
fun AskAiRow(
    onAsk: (String) -> Unit,
    activeFilterCount: Int,
    onOpenSheet: () -> Unit,
    modifier: Modifier = Modifier,
) {
    var phrase by remember { mutableStateOf("") }
    val keyboard = LocalSoftwareKeyboardController.current
    val focusManager = androidx.compose.ui.platform.LocalFocusManager.current

    fun submit() {
        val text = phrase.trim()
        if (text.length < 2) return
        keyboard?.hide()
        focusManager.clearFocus()
        onAsk(text)
    }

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
            keyboardActions = KeyboardActions(onSearch = { submit() }),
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
                .clickable { submit() }
                .padding(horizontal = 18.dp, vertical = 12.dp),
        )
        // The filter button — end of the ask row, sliders icon + count badge.
        Box(
            modifier = Modifier
                .size(46.dp)
                .clip(RoundedCornerShape(14.dp))
                .background(MaterialTheme.colorScheme.surfaceContainer)
                .border(1.dp, com.mavero.app.ui.theme.Outline, RoundedCornerShape(14.dp))
                .clickable(onClick = onOpenSheet),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                imageVector = Icons.Outlined.Tune,
                contentDescription = "Filters",
                tint = MaterialTheme.colorScheme.onSurface,
                modifier = Modifier.size(18.dp),
            )
            if (activeFilterCount > 0) {
                Box(
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .padding(2.dp)
                        .size(16.dp)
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
}

// ----------------------------------------------------------------------
// The filter sheet (item 10) — the content is ITS OWN scrollable column
// (bottom options reachable) and Apply/Clear sit in a STICKY footer; the
// page behind cannot scroll while the sheet is open (the screen disables
// its LazyColumn's scroll input, and this sheet consumes its own drags).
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
                .heightIn(max = 520.dp),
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

                // TYPE — single select (null = All).
                SheetLabel("Type")
                FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.sm)) {
                    MaveroChip(label = "All", selected = sheet.type == null, onClick = { onUpdate { it.copy(type = null) } })
                    MaveroChip(label = "Movies", selected = sheet.type == com.mavero.app.data.content.DiscoverGridQuery.TYPE_MOVIE, onClick = { onUpdate { it.copy(type = com.mavero.app.data.content.DiscoverGridQuery.TYPE_MOVIE) } })
                    MaveroChip(label = "Shows", selected = sheet.type == com.mavero.app.data.content.DiscoverGridQuery.TYPE_TV, onClick = { onUpdate { it.copy(type = com.mavero.app.data.content.DiscoverGridQuery.TYPE_TV) } })
                    MaveroChip(label = "Anime", selected = sheet.type == com.mavero.app.data.content.DiscoverGridQuery.TYPE_ANIME, onClick = { onUpdate { it.copy(type = com.mavero.app.data.content.DiscoverGridQuery.TYPE_ANIME) } })
                }

                // GENRES — multi-select, narrowed by the selected type's kind
                // (the same discoverGenresForType rule the web sheet applies).
                SheetLabel("Genres")
                val visibleGenres = GENRES.filter { genre ->
                    when (sheet.type) {
                        com.mavero.app.data.content.DiscoverGridQuery.TYPE_MOVIE -> genre.kind == "movie" || genre.kind == "both"
                        com.mavero.app.data.content.DiscoverGridQuery.TYPE_TV -> genre.kind == "tv" || genre.kind == "both"
                        com.mavero.app.data.content.DiscoverGridQuery.TYPE_ANIME -> genre.kind == "both"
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
                    MaveroChip(label = "Popularity", selected = sheet.sort == com.mavero.app.data.content.DiscoverGridQuery.SORT_POPULARITY, onClick = { onUpdate { it.copy(sort = com.mavero.app.data.content.DiscoverGridQuery.SORT_POPULARITY) } })
                    MaveroChip(label = "Rating", selected = sheet.sort == com.mavero.app.data.content.DiscoverGridQuery.SORT_RATING, onClick = { onUpdate { it.copy(sort = com.mavero.app.data.content.DiscoverGridQuery.SORT_RATING) } })
                    MaveroChip(label = "Newest", selected = sheet.sort == com.mavero.app.data.content.DiscoverGridQuery.SORT_NEWEST, onClick = { onUpdate { it.copy(sort = com.mavero.app.data.content.DiscoverGridQuery.SORT_NEWEST) } })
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
// The AI Ask result block (the vibe rail) — ROUND 2 (item 16): 12-15 cards
// (the VM caps the page-1 slice) + "View all →" that opens the full-screen
// grid WITH the applied AI filter.
// ----------------------------------------------------------------------

@Composable
fun VibeRailBlock(
    vibe: DiscoverViewModel.VibeState,
    onTitleClick: (MediaCardData) -> Unit,
    onViewAll: (() -> Unit)?,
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
            if (onViewAll != null && !vibe.loading && vibe.cards.isNotEmpty()) {
                Text(
                    text = "View all →",
                    color = TextMuted,
                    style = MaterialTheme.typography.labelMedium,
                    modifier = Modifier
                        .clickable(onClick = onViewAll)
                        .padding(horizontal = Spacing.xs, vertical = Spacing.sm),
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
                text = "Couldn't read that — try a genre or a vibe like “cozy anime nights”.",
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
// ROUND 2 (item 20) — the SURPRISE mini sheet: the pick is PRESENTED
// (poster · title · meta · Play / Details / Another one), NEVER
// auto-navigated — the exact behaviour of the web app's surprise sheet.
// ----------------------------------------------------------------------

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SurpriseSheet(
    pick: MediaCardData,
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
                        text = pick.tagMeta?.substringAfterLast("·")?.trim().takeIf { !it.isNullOrBlank() } ?: "Movie",
                        color = TextMuted,
                        style = MaterialTheme.typography.labelMedium,
                    )
                    Text(
                        text = pick.title,
                        color = MaterialTheme.colorScheme.onSurface,
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.Bold,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                    if (pick.meta?.contains("·") == true) {
                        Text(
                            text = "★ ${pick.meta.substringAfterLast("·").trim()}",
                            color = Color.White,
                            style = MaterialTheme.typography.bodySmall,
                        )
                    }
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(Spacing.sm)) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .clip(RoundedCornerShape(12.dp))
                        .background(MaterialTheme.colorScheme.primary)
                        .clickable(onClick = onPlay)
                        .padding(horizontal = 20.dp, vertical = 11.dp),
                ) {
                    Icon(
                        imageVector = Icons.Outlined.PlayArrow,
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.onPrimary,
                        modifier = Modifier.size(15.dp),
                    )
                    Spacer(Modifier.width(5.dp))
                    Text(
                        text = "Play",
                        color = MaterialTheme.colorScheme.onPrimary,
                        style = MaterialTheme.typography.labelLarge,
                        fontWeight = FontWeight.SemiBold,
                    )
                }
                Text(
                    text = "Full details",
                    color = Color.White,
                    style = MaterialTheme.typography.labelLarge,
                    modifier = Modifier
                        .clip(RoundedCornerShape(12.dp))
                        .border(1.dp, com.mavero.app.ui.theme.Outline, RoundedCornerShape(12.dp))
                        .clickable(onClick = onDetails)
                        .padding(horizontal = 16.dp, vertical = 11.dp),
                )
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .clip(RoundedCornerShape(12.dp))
                        .border(1.dp, com.mavero.app.ui.theme.Outline, RoundedCornerShape(12.dp))
                        .clickable(onClick = onAnotherOne)
                        .padding(horizontal = 14.dp, vertical = 11.dp),
                ) {
                    Icon(
                        imageVector = Icons.Outlined.Shuffle,
                        contentDescription = null,
                        tint = TextMuted,
                        modifier = Modifier.size(14.dp),
                    )
                    Spacer(Modifier.width(5.dp))
                    Text(
                        text = "Another one",
                        color = TextMuted,
                        style = MaterialTheme.typography.labelLarge,
                    )
                }
            }
        }
    }
}

// ----------------------------------------------------------------------
// Floating actions (spec §6) — Surprise me (bottom-left) + scroll-to-top
// (bottom-right, visible after scrolling). ROUND 2 (item 19): the
// scroll-to-top button draws a REAL outer ring (1.5 dp, clearly visible).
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
            // A visible OUTER RING (item 19): 1.5 dp white-ish circle around
            // the round glass button, arrow inside — the mockup's look.
            Box(
                modifier = Modifier
                    .align(Alignment.BottomEnd)
                    .padding(horizontal = Spacing.lg, vertical = Spacing.md)
                    .size(46.dp)
                    .clip(CircleShape)
                    .background(Color.Black.copy(alpha = 0.58f))
                    .border(1.5.dp, Color.White.copy(alpha = 0.62f), CircleShape)
                    .clickable(onClick = onScrollTop),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    imageVector = Icons.Outlined.KeyboardArrowUp,
                    contentDescription = "Back to top",
                    tint = Color.White,
                    modifier = Modifier.size(22.dp),
                )
            }
        }
    }
}

// ----------------------------------------------------------------------
// ROUND 2 (item 13) — the AMBIENT WASH behind the page: the active hero
// backdrop's dominant colour, darkened (see [sampleAmbientColor]), as a
// low-alpha vertical gradient over the base #050708, animated on slide
// change. Base stays #050708 → text keeps its contrast.
// ----------------------------------------------------------------------

@Composable
fun DiscoverAmbientWash(ambientArgb: Int?, modifier: Modifier = Modifier) {
    val target = ambientArgb?.let { Color(it) } ?: com.mavero.app.ui.theme.Background
    val animated by androidx.compose.animation.animateColorAsState(
        targetValue = target,
        animationSpec = androidx.compose.animation.core.tween(durationMillis = 700),
        label = "ambient-wash",
    )
    Box(
        modifier = modifier
            .fillMaxSize()
            .background(
                androidx.compose.ui.graphics.Brush.verticalGradient(
                    0f to animated.copy(alpha = 0.5f),
                    0.42f to animated.copy(alpha = 0.16f),
                    1f to com.mavero.app.ui.theme.Background,
                ),
            ),
    )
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
