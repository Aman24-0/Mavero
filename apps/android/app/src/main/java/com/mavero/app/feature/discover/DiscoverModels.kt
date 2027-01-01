package com.mavero.app.feature.discover

import com.mavero.app.data.content.DiscoverGridQuery
import com.mavero.app.data.network.dto.DiscoverProviderDto
import com.mavero.app.data.network.dto.MediaListItemDto
import com.mavero.app.data.network.dto.WatchProgressRecordDto
import com.mavero.app.ui.components.MediaCardData

/** One of the fixed rails under the hero (the curated collections).
 *  ROUND 4 (item 3) — every rail paginates: the initial rail=1 slice is
 *  page 1; the trailing trigger asks for the next filter-endpoint page.
 *  hasNextPage starts TRUE (the rail=1 response always forces false — the
 *  app cannot know from it whether more pages exist), so the trigger
 *  exists for every rail and the first empty/false page ends the paging. */
data class DiscoverRail(
    /** The collection id (grid prefill). */
    val id: String,
    val title: String,
    /** The small uppercase line above the title ("NOW IN CINEMAS"). */
    val eyebrow: String,
    val items: List<MediaCardData>,
    /** True when "View all" opens the filter grid pre-filled with collection=<id>. */
    val isCollection: Boolean = true,
    /** The last loaded filter-endpoint page (the rail=1 slice = page 1). */
    val page: Int = 1,
    val hasNextPage: Boolean = true,
    val loadingMore: Boolean = false,
)

/** One hero carousel slide. */
data class HeroSlide(
    val card: MediaCardData,
    /** THEATRICAL / ONGOING / ENDED outlined chip (null = no chip). */
    val statusChip: String?,
    /** The raw DTO — the slide composes its meta line + rating from it. */
    val dto: MediaListItemDto,
)

/**
 * ROUND 2 — per-slide extras, fetched for the ACTIVE slide only and
 * cached by content id: the TMDB title LOGO (the hero's title, item 2)
 * and the REAL runtime from the detail payload (item 4 — the list
 * payload's runtime is the server's "Feature length" placeholder; the
 * detail carries "2h 34m" / "5 seasons").
 */
data class HeroExtras(
    val logoUrl: String?,
    val runtime: String?,
)

/** One Continue Watching card (16:9, badge + thin progress bar). */
data class ContinueCard(
    val id: String,
    val title: String,
    val backdropUrl: String,
    val posterUrl: String,
    /** "2h 24m left" (movies) / "S2 · E4 · 18m left" (episodes). */
    val badge: String,
    /** 0..1 — the white fill of the thin progress bar. */
    val progressFraction: Float,
    val type: String,
    val tmdbId: String,
    val season: Int?,
    val episode: Int?,
)

/** The AI Ask block below the ask row. */
data class VibeState(
    val phrase: String,
    val loading: Boolean = false,
    /** The "I understood" labels from the vibe response. */
    val tokens: List<String> = emptyList(),
    val cards: List<MediaCardData> = emptyList(),
    /** The applied filter — "View all" opens the full grid with it (item 16). */
    val query: DiscoverGridQuery? = null,
    /**
     * True when the parse was NOT understood (the web's honest guard) or
     * the request failed — an inline note, never a dialog.
     */
    val failed: Boolean = false,
)

/** ROUND 2 (item 15) — the New-on-OTT rail's provider tabs + items.
 *  ROUND 4 (item 3) — the rail paginates (with and without a selected
 *  provider tab) through the rail endpoint; page 1 is the batch's mixed
 *  slice or the tab's own page-1 fetch. */
data class OttRailState(
    /** The curated ~15 India OTT apps (the web's known-first ordering). */
    val providers: List<DiscoverProviderDto> = emptyList(),
    /** The selected tab (null = the mixed list). */
    val selected: DiscoverProviderDto? = null,
    val items: List<MediaCardData> = emptyList(),
    val loading: Boolean = false,
    /** The last loaded rail-endpoint page. */
    val page: Int = 1,
    val hasNextPage: Boolean = false,
    val loadingMore: Boolean = false,
)

/** ROUND 2 (item 17) — the Running-in-Theatre rail's pagination state. */
data class TheatreState(
    val items: List<MediaCardData> = emptyList(),
    val page: Int = 1,
    val hasNextPage: Boolean = false,
    val loadingMore: Boolean = false,
)

sealed interface DiscoverState {
    data object Loading : DiscoverState
    data object Error : DiscoverState
    data class Loaded(
        val hero: List<HeroSlide>,
        val continueWatching: List<ContinueCard>,
        /** "Running in Theatre" (paginated, item 17). */
        val theatre: TheatreState,
        /** "New on OTT" (provider tabs, item 15). */
        val ott: OttRailState,
        /** The curated collection rails, in the owner's fixed order. */
        val rails: List<DiscoverRail>,
        /** True while the background network refresh runs (pull-to-refresh). */
        val refreshing: Boolean = false,
        val vibe: VibeState? = null,
    ) : DiscoverState
}

/**
 * The hero slide's outlined status chip (THEATRICAL / ONGOING / ENDED).
 * Honest mapping: a MOVIE from the theatre (now-playing) section is
 * THEATRICAL; a series carries the REAL TMDB status (Returning Series →
 * ONGOING, Ended/Canceled → ENDED); anything else shows NO chip.
 */
fun MediaListItemDto.heroStatusChip(section: String): String? {
    val serverStatus = status
    return when {
        section == "theatre" && type == "movie" -> "THEATRICAL"
        serverStatus != null && serverStatus.contains("Returning", ignoreCase = true) -> "ONGOING"
        serverStatus != null && (serverStatus.contains("End", ignoreCase = true) || serverStatus.contains("Cancel", ignoreCase = true)) -> "ENDED"
        else -> null
    }
}

/**
 * The detail payload's REAL runtime ("2h 03m" / "5 seasons") — or null. The
 * LIST payload's runtime is the server's "Feature length" placeholder, which
 * must NEVER reach the UI (item 3/4), so only a non-blank, non-placeholder
 * string passes.
 */
fun String?.realRuntimeOrNull(): String? =
    this?.takeIf { it.isNotBlank() && !it.equals("Feature length", ignoreCase = true) }

/**
 * The logo endpoint's type vocabulary: movie | tv (anime movies are still
 * "movie"; series AND anime series are "tv").
 */
fun MediaListItemDto.logoApiType(): String = if (type == "series") "tv" else "movie"

/**
 * Shared mapper: a list item becomes a card with the canonical detail identity.
 * R1 ROOT-CAUSE FIX — `tmdbId` is the NUMERIC id (the prefixed server id is
 * what made the player and One Click answer 400); `id` stays the prefixed
 * server id (unique Lazy key).
 *
 * ROUND 2 (item 11/14) — the card meta line is "<year> · <TYPE WORD>" with
 * the REAL type word (Movie / Series / Anime Movie / Anime Series) — the
 * "Feature length" placeholder is GONE from cards.
 */
fun MediaListItemDto.toCard(): MediaCardData = MediaCardData(
    id = id,
    title = title,
    posterUrl = poster,
    // R5.3 — rail cards (≈116 dp) decode the small variant when present.
    posterSmall = posterSmall ?: "",
    backdropUrl = backdrop,
    meta = listOfNotNull(
        year.takeIf { it > 0 }?.toString(),
        rating.takeIf { it > 0.0 }?.let { String.format(java.util.Locale.ROOT, "%.1f", it) },
    ).joinToString("  ·  ").takeIf { it.isNotBlank() },
    tagMeta = listOfNotNull(
        year.takeIf { it > 0 }?.toString(),
        typeWord(),
    ).joinToString("  ·  "),
    type = type,
    tmdbId = tmdbId,
    // ROUND 3 (item 8) — the surprise mini-sheet's blurb, free from the
    // list payload (no extra request).
    overview = description.takeIf { it.isNotBlank() },
)

/** The card's type word (item 14): Movie / Series / Anime Movie / Anime Series. */
fun MediaListItemDto.typeWord(): String = when {
    isAnime == true && type == "movie" -> "Anime Movie"
    isAnime == true -> "Anime Series"
    type == "series" -> "Series"
    else -> "Movie"
}

internal data class RailSpec(val id: String, val title: String, val eyebrow: String)

/**
 * The 11 curated collection rails in the owner's EXACT order — every
 * id is a REAL DISCOVER_COLLECTIONS id (apps/web/src/lib/shared/
 * discover-taxonomy.ts); nothing invented. Titles/eyebrows mirror the
 * taxonomy's title + blurb verbatim. ROUND 2 (item 18) appends
 * space-opera / zombie-outbreak / courtroom-drama at the bottom.
 */
internal val RAILS = listOf(
    RailSpec("slasher-nights", "Slasher nights", "KNIVES OUT, LIGHTS OFF."),
    RailSpec("heist-central", "Heist central", "PERFECT PLANS, MESSY GETAWAYS."),
    RailSpec("mind-bending-scifi", "Mind-bending sci-fi", "WATCH YOUR BRAIN UNTANGLE ITSELF."),
    RailSpec("feel-good-comedy", "Feel-good comedy", "WARM, FUNNY, NO HOMEWORK."),
    RailSpec("cozy-anime", "Cozy anime", "LOW STAKES, BIG FEELINGS."),
    RailSpec("one-man-army", "One-man army", "ONE AGAINST EVERYONE."),
    RailSpec("survival-night", "Survival night", "AGAINST THE ODDS, AGAINST THE CLOCK."),
    RailSpec("neo-noir-nights", "Neo-noir nights", "SMOKE, SECRETS, MORAL GREY."),
    RailSpec("space-opera", "Space opera", "GALACTIC SCALE, OPERATIC STAKES."),
    RailSpec("zombie-outbreak", "Zombie outbreak", "THE HORDE IS COMING."),
    RailSpec("courtroom-drama", "Courtroom drama", "OBJECTION SUSTAINED."),
)
internal val COLLECTION_IDS = RAILS.map { it.id }

internal const val CONTINUE_MAX = 10

internal fun buildContinueCards(records: List<WatchProgressRecordDto>): List<ContinueCard> = runCatching {
    records
        .filter { it.completionState == "in_progress" && it.duration > 0.0 && it.currentTime > 30.0 }
        .groupBy { it.contentId }
        .map { group -> group.value.maxByOrNull { it.lastWatchedAt } ?: group.value.first() }
        .filter { it.duration > 0 && (it.currentTime / it.duration) < 0.95 }
        .sortedByDescending { it.lastWatchedAt }
        .take(CONTINUE_MAX)
        .map { record ->
            val secondsLeft = (record.duration - record.currentTime).coerceAtLeast(0.0)
            val left = formatLeft(secondsLeft)
            ContinueCard(
                id = record.key,
                title = record.snapshot.title,
                backdropUrl = record.snapshot.backdrop ?: "",
                posterUrl = record.snapshot.poster,
                badge = if (record.season != null && record.episode != null) {
                    "S${record.season} · E${record.episode} · $left left"
                } else {
                    "$left left"
                },
                progressFraction = if (record.duration > 0) {
                    (record.currentTime / record.duration).toFloat().coerceIn(0f, 1f)
                } else {
                    0f
                },
                type = record.contentType,
                tmdbId = record.contentId.substringAfterLast('-').ifBlank { record.contentId },
                season = record.season,
                episode = record.episode,
            )
        }
}.getOrDefault(emptyList())

/** "2h 24m" / "18m" — the time-left label. */
internal fun formatLeft(seconds: Double): String {
    val totalMinutes = (seconds / 60.0).toInt()
    return when {
        totalMinutes >= 60 -> "${totalMinutes / 60}h ${totalMinutes % 60}m"
        totalMinutes > 0 -> "${totalMinutes}m"
        else -> "<1m"
    }
}
