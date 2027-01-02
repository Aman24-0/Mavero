package com.mavero.app.feature.upcoming

import com.mavero.app.data.network.dto.UpcomingItemDto
import com.mavero.app.data.network.dto.UpcomingProviderDto
import java.time.LocalDate
import java.time.ZoneOffset

/**
 * UPCOMING REBUILD — the pure client-view model, ported from the web's
 * `$lib/shared/upcoming-view.ts` (+ the policy pieces this screen needs).
 * No Android imports beyond dates: every function is synchronous and
 * unit-testable, and the wording mirrors the web exactly ("Movies/Shows/
 * Anime", "Today/Tomorrow/This week/Next 7 days/Next 30 days",
 * "Theatrical/OTT", "SAT, JAN 02", "Jan 02, 2027 – Jan 31, 2027").
 *
 * The SERVER owns startDate/type/language (a change reloads page 1 — the
 * cursor is bound to them); the CLIENT owns when/kind/provider/genre/q/
 * reminders (they filter the LOADED items instantly, like the web's
 * matchesClientFilters).
 */

// ----------------------------------------------------------------------
// Filter vocabularies
// ----------------------------------------------------------------------

/** The three type chips (web F7: Movies default — no All). */
enum class UpcomingTypeOption(val api: String, val label: String) {
    MOVIES("movie", "Movies"),
    SHOWS("series", "Shows"),
    ANIME("anime", "Anime");

    companion object {
        fun fromApi(value: String?): UpcomingTypeOption =
            entries.firstOrNull { it.api == value } ?: MOVIES
    }
}

/**
 * The five quick-date windows ('' = the full 30-day default). Entry ORDER is
 * the chip order (the web's UPCOMING_WHEN_OPTIONS: Today first, the default
 * Next-30-days chip last).
 */
enum class UpcomingWhen(val key: String, val label: String) {
    TODAY("today", "Today"),
    TOMORROW("tomorrow", "Tomorrow"),
    WEEK("week", "This week"),
    SEVEN_D("7d", "Next 7 days"),
    NONE("", "Next 30 days");

    companion object {
        fun fromKey(value: String?): UpcomingWhen =
            entries.firstOrNull { it.key == value } ?: NONE
    }
}

/** Movie release-channel filter ('' = any). Series/anime carry no kinds. */
enum class UpcomingKind(val key: String, val label: String) {
    ANY("", "Any"),
    THEATRICAL("theatrical", "Theatrical"),
    DIGITAL("digital", "OTT");

    companion object {
        fun fromKey(value: String?): UpcomingKind =
            entries.firstOrNull { it.key == value } ?: ANY
    }
}

/** The closed ORIGINAL-language list (web UPCOMING_LANGUAGE_OPTIONS). */
data class UpcomingLanguageOption(val code: String, val label: String)

val UPCOMING_LANGUAGES: List<UpcomingLanguageOption> = listOf(
    UpcomingLanguageOption("all", "All"),
    UpcomingLanguageOption("en", "English"),
    UpcomingLanguageOption("hi", "Hindi"),
    UpcomingLanguageOption("ta", "Tamil"),
    UpcomingLanguageOption("te", "Telugu"),
    UpcomingLanguageOption("ml", "Malayalam"),
    UpcomingLanguageOption("kn", "Kannada"),
    UpcomingLanguageOption("bn", "Bengali"),
    UpcomingLanguageOption("mr", "Marathi"),
    UpcomingLanguageOption("pa", "Punjabi"),
    UpcomingLanguageOption("gu", "Gujarati"),
    UpcomingLanguageOption("ja", "Japanese"),
    UpcomingLanguageOption("ko", "Korean"),
    UpcomingLanguageOption("es", "Spanish"),
    UpcomingLanguageOption("fr", "French"),
)

fun upcomingLanguageLabel(code: String): String =
    UPCOMING_LANGUAGES.firstOrNull { it.code == code }?.label ?: code

// ----------------------------------------------------------------------
// Filter state (the sheet's draft + the applied state)
// ----------------------------------------------------------------------

/** The SERVER-side filters — changing any of them reloads page 1. */
data class UpcomingServerFilters(
    val startDate: String,
    val type: UpcomingTypeOption = UpcomingTypeOption.MOVIES,
    val language: String = "all",
) {
    /** Default = the instant-paint cache state (today is compared at runtime). */
    fun isDefault(today: String): Boolean =
        startDate == today && type == UpcomingTypeOption.MOVIES && language == "all"

    fun isSameServer(other: UpcomingServerFilters): Boolean =
        startDate == other.startDate && type == other.type && language == other.language
}

/** The CLIENT-side filters — they filter the LOADED items instantly. */
data class UpcomingClientFilters(
    val whenKey: UpcomingWhen = UpcomingWhen.NONE,
    val kind: UpcomingKind = UpcomingKind.ANY,
    /** TMDB provider id as a string; "" = any. */
    val providerId: String = "",
    /** Genre name exactly as it appears on the items; "" = any. */
    val genre: String = "",
    /** "title contains" text; "" = no constraint. */
    val q: String = "",
    /** "My reminders" mode — only the device-reminded titles. */
    val reminders: Boolean = false,
) {
    val hasActive: Boolean
        get() = whenKey != UpcomingWhen.NONE || kind != UpcomingKind.ANY ||
            providerId.isNotEmpty() || genre.isNotEmpty() || q.isNotEmpty() || reminders
}

// ----------------------------------------------------------------------
// Card model (the UI shape mapped from UpcomingItemDto)
// ----------------------------------------------------------------------

data class UpcomingProviderBadge(val id: Int, val name: String, val logo: String)

data class UpcomingCardModel(
    val id: String,
    /** movie | series | anime (the server vocabulary). */
    val type: String,
    val tmdbId: String,
    val title: String,
    val poster: String,
    /** ISO date (YYYY-MM-DD) — the day-group key. */
    val date: String,
    val timestamp: Long,
    val season: Int?,
    val episode: Int?,
    val episodeTitle: String?,
    val rating: Double?,
    val genres: List<String>,
    val providers: List<UpcomingProviderBadge>,
    /** "theatrical" | "digital" (movies only). */
    val releaseKinds: List<String>,
    val isAnime: Boolean,
)

/** "Movie / Series / Anime Movie / Anime Series" (the Discover wording). */
fun UpcomingCardModel.typeBadge(): String = when {
    type == "movie" && isAnime -> "Anime Movie"
    type == "movie" -> "Movie"
    type == "series" -> "Series"
    else -> "Anime Series"
}

fun UpcomingItemDto.toCardModel(): UpcomingCardModel = UpcomingCardModel(
    id = id,
    type = type,
    tmdbId = tmdbId,
    title = title,
    poster = poster,
    date = date,
    timestamp = timestamp,
    season = season,
    episode = episode,
    episodeTitle = episodeTitle,
    rating = rating,
    genres = genres,
    providers = providers.map { it.toBadge() },
    releaseKinds = releaseKinds,
    isAnime = isAnime == true || type == "anime",
)

private fun UpcomingProviderDto.toBadge() = UpcomingProviderBadge(id = id, name = name, logo = logo)

// ----------------------------------------------------------------------
// UTC date helpers (mirror the web's upcoming-view conventions)
// ----------------------------------------------------------------------

/** Today's UTC calendar date as YYYY-MM-DD (the web's todayUtcDate). */
fun todayUtcDate(): String = LocalDate.now(ZoneOffset.UTC).toString()

/** Shift a YYYY-MM-DD date by N calendar days (UTC). */
fun shiftUtcDate(date: String, days: Int): String = runCatching {
    LocalDate.parse(date).plusDays(days.toLong()).toString()
}.getOrDefault(date)

/** Whole days between two UTC dates (target - today; negative = past). */
fun utcDayDiff(targetDate: String, todayDate: String): Int = runCatching {
    java.time.temporal.ChronoUnit.DAYS.between(
        LocalDate.parse(todayDate),
        LocalDate.parse(targetDate),
    ).toInt()
}.getOrDefault(Int.MIN_VALUE)

/**
 * Countdown label: "Today" / "Tomorrow" / "In 4 days" (2–60); past dates
 * and broken dates return "" (the caller falls back to the plain date).
 */
fun upcomingCountdownLabel(date: String, todayDate: String): String {
    val diff = utcDayDiff(date, todayDate)
    return when {
        diff == 0 -> "Today"
        diff == 1 -> "Tomorrow"
        diff in 2..60 -> "In $diff days"
        else -> ""
    }
}

/** Day-header relative pill: Today / Tomorrow ("" otherwise). */
fun upcomingDayRelativeLabel(date: String, todayDate: String): String =
    when (utcDayDiff(date, todayDate)) {
        0 -> "Today"
        1 -> "Tomorrow"
        else -> ""
    }

private val DAY_NAMES = arrayOf("SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT")
private val MONTH_SHORT = arrayOf(
    "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
)

/** "2027-01-02" → "SAT, JAN 02" (the raw date when unparseable). */
fun dayHeaderLabel(date: String): String = runCatching {
    val d = LocalDate.parse(date)
    "${DAY_NAMES[d.dayOfWeek.value % 7]}, ${MONTH_SHORT[d.monthValue - 1]} %02d".format(d.dayOfMonth)
}.getOrDefault(date)

/** "2027-01-02" → "Jan 02, 2027" (the raw date when unparseable). */
fun longDateLabel(date: String): String = runCatching {
    val d = LocalDate.parse(date)
    "${MONTH_SHORT[d.monthValue - 1]} %02d, ${d.year}".format(d.dayOfMonth)
}.getOrDefault(date)

/**
 * The canonical [startDate, startDate + 30 days) window: the last in-window
 * day is startDate + 29 calendar days (the web's windowEndLabel).
 */
fun windowEndLabel(startDate: String): String = longDateLabel(shiftUtcDate(startDate, 29))

/**
 * A stored reminder rendered OUTSIDE the loaded window — the honest minimal
 * card (no rating/providers/genres: the store never invented them), the web's
 * reminderToItem. The detail identity is the parent TMDB id (the same strip
 * the DTO uses).
 */
fun UpcomingReminder.toCardModel(): UpcomingCardModel = UpcomingCardModel(
    id = id,
    type = type,
    tmdbId = id.replace(Regex("-s\\d+e\\d+$"), "").substringAfterLast('-'),
    title = title,
    poster = poster,
    date = date,
    timestamp = at,
    season = null,
    episode = null,
    episodeTitle = null,
    rating = null,
    genres = emptyList(),
    providers = emptyList(),
    releaseKinds = emptyList(),
    isAnime = type == "anime",
)

/**
 * The quick-date chip contract (web quickDateTarget): each chip normalizes
 * BOTH the zoom key AND the server startDate — a "Today" zoom over a window
 * that starts next month would always be empty, so the window moves along.
 */
fun quickDateTarget(whenKey: UpcomingWhen, todayDate: String): Pair<UpcomingWhen, String> =
    if (whenKey == UpcomingWhen.TOMORROW) {
        UpcomingWhen.TOMORROW to shiftUtcDate(todayDate, 1)
    } else {
        (if (whenKey == UpcomingWhen.NONE) UpcomingWhen.NONE else whenKey) to todayDate
    }

/**
 * The inclusive [from, to] UTC window for a quick-date zoom (the web's
 * upcomingWhenWindow): today / tomorrow / this UTC week / next 7 days.
 * NONE (the 30-day default) returns null — no client-side zoom.
 */
fun upcomingWhenWindow(whenKey: UpcomingWhen, todayDate: String): Pair<String, String>? {
    return when (whenKey) {
        UpcomingWhen.NONE -> null
        UpcomingWhen.TODAY -> todayDate to todayDate
        UpcomingWhen.TOMORROW -> {
            val tomorrow = shiftUtcDate(todayDate, 1)
            tomorrow to tomorrow
        }
        UpcomingWhen.WEEK -> {
            // Today → Sunday of the current UTC week (the web's getUTCDay
            // cycle: Sun=0 — java's dayOfWeek is Mon=1..Sun=7, so % 7 maps
            // Sun→0; a Sunday "today" is a one-day window).
            val day = runCatching { LocalDate.parse(todayDate).dayOfWeek.value % 7 }
                .getOrDefault(0)
            todayDate to shiftUtcDate(todayDate, (7 - day) % 7)
        }
        UpcomingWhen.SEVEN_D -> todayDate to shiftUtcDate(todayDate, 6)
    }
}

// ----------------------------------------------------------------------
// Client-side matching (the web's matchesClientFilters, verbatim rules)
// ----------------------------------------------------------------------

fun matchesClientFilters(
    item: UpcomingCardModel,
    filters: UpcomingClientFilters,
    todayDate: String,
): Boolean {
    // Quick-date zoom.
    if (filters.whenKey != UpcomingWhen.NONE) {
        val window = upcomingWhenWindow(filters.whenKey, todayDate) ?: return true
        if (item.date < window.first || item.date > window.second) return false
    }
    // Release kind (movies only — series/anime carry no kinds and are kept
    // when no kind filter is active, dropped otherwise).
    if (filters.kind != UpcomingKind.ANY) {
        if (!item.releaseKinds.contains(filters.kind.key)) return false
    }
    // Provider (India flatrate).
    if (filters.providerId.isNotEmpty()) {
        val id = filters.providerId.toIntOrNull()
        if (id == null || item.providers.none { it.id == id }) return false
    }
    // Genre (case-insensitive, the web's rule).
    if (filters.genre.isNotEmpty()) {
        if (item.genres.none { it.lowercase() == filters.genre.lowercase() }) return false
    }
    // Title contains (case-insensitive).
    if (filters.q.isNotEmpty()) {
        if (!item.title.lowercase().contains(filters.q.lowercase())) return false
    }
    return true
}

// ----------------------------------------------------------------------
// Sheet options from the LOADED data (honest — never invented values)
// ----------------------------------------------------------------------

data class UpcomingProviderOption(val id: Int, val name: String, val logo: String, val count: Int)

/** Providers present in the loaded items, most common first (top [cap]). */
fun extractProviderOptions(items: List<UpcomingCardModel>, cap: Int = 12): List<UpcomingProviderOption> {
    val counts = LinkedHashMap<Int, Int>()
    val byId = LinkedHashMap<Int, UpcomingProviderBadge>()
    for (item in items) {
        for (provider in item.providers) {
            counts[provider.id] = (counts[provider.id] ?: 0) + 1
            byId.putIfAbsent(provider.id, provider)
        }
    }
    return byId.values
        .map { UpcomingProviderOption(it.id, it.name, it.logo, counts[it.id] ?: 0) }
        .sortedWith(compareByDescending<UpcomingProviderOption> { it.count }.thenBy { it.name })
        .take(cap)
}

/** Genres present in the loaded items, most common first (top [cap]). */
fun extractGenreOptions(items: List<UpcomingCardModel>, cap: Int = 14): List<String> {
    val counts = LinkedHashMap<String, Int>()
    for (item in items) {
        for (genre in item.genres) {
            val key = genre.trim()
            if (key.isEmpty()) continue
            counts[key] = (counts[key] ?: 0) + 1
        }
    }
    return counts.entries
        .sortedWith(compareByDescending<Map.Entry<String, Int>> { it.value }.thenBy { it.key })
        .map { it.key }
        .take(cap)
}

// ----------------------------------------------------------------------
// Day grouping (the web's dayGroups derivation)
// ----------------------------------------------------------------------

data class UpcomingDayGroup(
    val date: String,
    /** "SAT, JAN 02" — precomputed once. */
    val label: String,
    val items: List<UpcomingCardModel>,
)

/** Group by ISO date, items sorted by timestamp, groups by date. */
fun groupUpcomingByDay(items: List<UpcomingCardModel>): List<UpcomingDayGroup> {
    val byDate = items
        .filter { it.date.isNotBlank() }
        .groupBy { it.date }
    return byDate.map { (date, groupItems) ->
        UpcomingDayGroup(
            date = date,
            label = dayHeaderLabel(date),
            items = groupItems.sortedBy { it.timestamp },
        )
    }.sortedBy { it.date }
}
