package com.mavero.app.data.content

import android.net.Uri
import kotlinx.serialization.Serializable

/**
 * DISCOVER REBUILD — the filter-grid query: ONE value object that travels
 * between the Discover screen (sheet / View all / vibe results) and the
 * DiscoverFilterGrid screen through the nav route as a URL-encoded query
 * string, and serialises into the EXACT /api/discover/filter params the
 * server validates (apps/web/src/routes/api/discover/filter/+server.ts —
 * unknown values are a 400, so nothing is ever invented here).
 *
 * Supported dimensions (the endpoint's REAL contract):
 *   type=all|movie|tv|anime · genres / excludeGenres (TMDB ids, OR) ·
 *   keywords / excludeKeywords (verified TMDB keyword ids, OR) · yearFrom ·
 *   yearTo · minRating (0-10) · minVotes · maxVotes (the vote ceiling) ·
 *   runtimeMax (30-300 min, movies only server-side) · language (closed
 *   8-code list) · sort=popularity|rating|newest · collection=<preset id> ·
 *   mood=<preset id> (the curated bundles — expanded SERVER-side through the
 *   SAME shared merge the web URL parse uses; never re-encoded client-side) ·
 *   ROUND 3 (item 7) provider=<key> — the India OTT app filter (the SAME
 *   provider-key vocabulary /api/discover/rail accepts; the filter endpoint
 *   parses it now too).
 *
 * `section` is the /api/discover/rail alternative ("View all" for the two
 * batch rails — theatre / new-ott — which have no filter-bundle
 * representation; the rail endpoint pages the SAME section with the closed
 * section-key union).
 */
@Serializable
data class DiscoverGridQuery(
    /** all | movie | tv | anime (null = all). */
    val type: String? = null,
    /** TMDB genre ids (include, OR). */
    val genres: List<Int> = emptyList(),
    /** TMDB genre ids (without_genres). */
    val excludeGenres: List<Int> = emptyList(),
    /** Verified TMDB keyword ids (with_keywords, OR). */
    val keywords: List<Int> = emptyList(),
    /** Verified TMDB keyword ids (without_keywords). */
    val excludeKeywords: List<Int> = emptyList(),
    val yearFrom: Int? = null,
    val yearTo: Int? = null,
    val minRating: Double? = null,
    val minVotes: Int? = null,
    /** Vote CEILING (vote_count.lte — the Hidden-gems window). */
    val maxVotes: Int? = null,
    /** Runtime ceiling in minutes (movies only server-side). */
    val runtimeMax: Int? = null,
    /** Original-language code from the closed list (null = any). */
    val language: String? = null,
    /** popularity | rating | newest. */
    val sort: String = "popularity",
    /** The curated collection preset id (DISCOVER_COLLECTIONS) or null. */
    val collection: String? = null,
    /** The mood preset id (DISCOVER_MOODS) or null. */
    val mood: String? = null,
    /** The batch section id for a rail-paged grid (theatre / new-ott) or null. */
    val section: String? = null,
    /** ROUND 3 (item 7) — the India OTT app filter: a provider KEY from
     *  /api/discover/providers. On the filter endpoint this narrows every
     *  leg to that app (with_watch_providers); on a new-ott SECTION rail it
     *  rides the rail endpoint's provider dimension. */
    val provider: String? = null,
) {

    /** True when at least one dimension is set (the grid needs an active filter). */
    val isNotEmpty: Boolean
        get() = type != null || genres.isNotEmpty() || excludeGenres.isNotEmpty() ||
            keywords.isNotEmpty() || excludeKeywords.isNotEmpty() ||
            yearFrom != null || yearTo != null || minRating != null || minVotes != null ||
            maxVotes != null || runtimeMax != null || language != null ||
            collection != null || mood != null || section != null || provider != null ||
            sort != SORT_POPULARITY

    /** The grid renders a filter result only when a REAL dimension is set (sort alone never counts). */
    val isEmptyForGrid: Boolean
        get() = type == null && genres.isEmpty() && excludeGenres.isEmpty() &&
            keywords.isEmpty() && excludeKeywords.isEmpty() && yearFrom == null &&
            yearTo == null && minRating == null && minVotes == null && maxVotes == null &&
            runtimeMax == null && language == null && collection == null && mood == null &&
            section == null && provider == null

    /** The human label list the chips row renders (removable dimensions). */
    fun chipLabels(): List<Pair<String, ChipKind>> = buildList {
        section?.let { add("Section: ${it.sectionTitle()}" to ChipKind.SECTION) }
        collection?.let { add("Collection: ${it.displayName()}" to ChipKind.COLLECTION) }
        mood?.let { add("Mood: $it" to ChipKind.MOOD) }
        type?.let { add(typeLabel(it) to ChipKind.TYPE) }
        genres.takeIf { it.isNotEmpty() }?.let { list ->
            add(
                list.joinToString(" / ") { it.genreName() } to ChipKind.GENRES,
            )
        }
        excludeGenres.takeIf { it.isNotEmpty() }?.let { list ->
            add("Without: ${list.joinToString(" / ") { it.genreName() }}" to ChipKind.EXCLUDE_GENRES)
        }
        language?.let { add("Language: ${it.languageLabel()}" to ChipKind.LANGUAGE) }
        provider?.let { add("OTT: ${it.ottLabel()}" to ChipKind.PROVIDER) }
        if (minRating != null || yearFrom != null || yearTo != null || maxVotes != null || minVotes != null || runtimeMax != null) {
            add("More filters" to ChipKind.EXTRAS)
        }
    }

    /** The /api/discover/filter (or rail) query string for one page (no leading '?').
     *
     * A3 (round 5) — a SECTION query now carries its sheet dimensions too
     * (the filter endpoint takes section=<id> + the normal filter params,
     * and the grid's cache key hashes this string, so a section query with
     * genres must hash DIFFERENTLY from one without). The rail path never
     * reads this string — [DiscoverRepository.discoverRailPage] takes the
     * dimensions the rail endpoint accepts directly from the fields. */
    fun toApiQuery(page: Int): String = buildList {
        section?.let { add("section=$it") }
        type?.takeIf { it != TYPE_ALL }?.let { add("type=$it") }
        genres.takeIf { it.isNotEmpty() }?.let { add("genres=${it.joinToString(",")}") }
        excludeGenres.takeIf { it.isNotEmpty() }?.let { add("excludeGenres=${it.joinToString(",")}") }
        keywords.takeIf { it.isNotEmpty() }?.let { add("keywords=${it.joinToString(",")}") }
        excludeKeywords.takeIf { it.isNotEmpty() }?.let { add("excludeKeywords=${it.joinToString(",")}") }
        yearFrom?.let { add("yearFrom=$it") }
        yearTo?.let { add("yearTo=$it") }
        minRating?.let { add("minRating=$it") }
        minVotes?.let { add("minVotes=$it") }
        maxVotes?.let { add("maxVotes=$it") }
        runtimeMax?.let { add("runtimeMax=$it") }
        language?.let { add("language=$it") }
        sort.takeIf { it != SORT_POPULARITY }?.let { add("sort=$it") }
        collection?.let { add("collection=$it") }
        mood?.let { add("mood=$it") }
        provider?.let { add("provider=$it") }
        add("page=$page")
    }.joinToString("&")

    /** The nav-route payload: a URL-encoded [toApiQuery]. */
    fun encode(): String = Uri.encode(toApiQuery(page = 1))

    /** The grid screen's title (collection / mood / type / section label). */
    fun gridTitle(): String = when {
        section != null -> section!!.sectionTitle()
        collection != null -> collection!!.displayName()
        mood != null -> "Mood: $mood"
        type != null -> typeLabel(type!!)
        else -> "Discover"
    }

    /** A copy with one dimension removed (the chip ✕ action). */
    fun without(kind: ChipKind): DiscoverGridQuery = when (kind) {
        ChipKind.SECTION -> copy(section = null)
        ChipKind.COLLECTION -> copy(collection = null)
        ChipKind.MOOD -> copy(mood = null)
        ChipKind.TYPE -> copy(type = null)
        ChipKind.GENRES -> copy(genres = emptyList())
        ChipKind.EXCLUDE_GENRES -> copy(excludeGenres = emptyList())
        ChipKind.LANGUAGE -> copy(language = null)
        ChipKind.PROVIDER -> copy(provider = null)
        ChipKind.EXTRAS -> copy(yearFrom = null, yearTo = null, minRating = null, minVotes = null, maxVotes = null, runtimeMax = null)
    }

    enum class ChipKind { SECTION, COLLECTION, MOOD, TYPE, GENRES, EXCLUDE_GENRES, LANGUAGE, PROVIDER, EXTRAS }

    companion object {
        const val TYPE_ALL = "all"
        const val TYPE_MOVIE = "movie"
        const val TYPE_TV = "tv"
        const val TYPE_ANIME = "anime"
        const val SORT_POPULARITY = "popularity"
        const val SORT_RATING = "rating"
        const val SORT_NEWEST = "newest"

        fun typeLabel(type: String): String = when (type) {
            TYPE_MOVIE -> "Movies"
            TYPE_TV -> "Shows"
            TYPE_ANIME -> "Anime"
            else -> "All"
        }

        /** Decodes a nav-route payload produced by [encode]. */
        fun decode(raw: String): DiscoverGridQuery {
            val cleaned = Uri.decode(raw).removePrefix("?")
            var type: String? = null
            var genres: List<Int> = emptyList()
            var excludeGenres: List<Int> = emptyList()
            var keywords: List<Int> = emptyList()
            var excludeKeywords: List<Int> = emptyList()
            var yearFrom: Int? = null
            var yearTo: Int? = null
            var minRating: Double? = null
            var minVotes: Int? = null
            var maxVotes: Int? = null
            var runtimeMax: Int? = null
            var language: String? = null
            var sort = SORT_POPULARITY
            var collection: String? = null
            var mood: String? = null
            var section: String? = null
            var provider: String? = null
            for (pair in cleaned.split('&')) {
                if (pair.isBlank()) continue
                val key = pair.substringBefore('=')
                val value = Uri.decode(pair.substringAfter('=', ""))
                when (key) {
                    "type" -> type = value.takeIf { it in listOf(TYPE_MOVIE, TYPE_TV, TYPE_ANIME) }
                    "genres" -> genres = value.split(',').mapNotNull { it.trim().toIntOrNull() }
                    "excludeGenres" -> excludeGenres = value.split(',').mapNotNull { it.trim().toIntOrNull() }
                    "keywords" -> keywords = value.split(',').mapNotNull { it.trim().toIntOrNull() }
                    "excludeKeywords" -> excludeKeywords = value.split(',').mapNotNull { it.trim().toIntOrNull() }
                    "yearFrom" -> yearFrom = value.toIntOrNull()
                    "yearTo" -> yearTo = value.toIntOrNull()
                    "minRating" -> minRating = value.toDoubleOrNull()
                    "minVotes" -> minVotes = value.toIntOrNull()
                    "maxVotes" -> maxVotes = value.toIntOrNull()
                    "runtimeMax" -> runtimeMax = value.toIntOrNull()
                    "language" -> language = value.takeIf { it.isNotBlank() }
                    "sort" -> sort = if (value in listOf(SORT_POPULARITY, SORT_RATING, SORT_NEWEST)) value else SORT_POPULARITY
                    "collection" -> collection = value.takeIf { it.isNotBlank() }
                    "mood" -> mood = value.takeIf { it.isNotBlank() }
                    "section" -> section = value.takeIf { it.isNotBlank() }
                    "provider" -> provider = value.takeIf { it.isNotBlank() }
                }
            }
            return DiscoverGridQuery(
                type, genres, excludeGenres, keywords, excludeKeywords, yearFrom, yearTo,
                minRating, minVotes, maxVotes, runtimeMax, language, sort, collection, mood, section, provider,
            )
        }

        /** The curated collection titles — mirrors DISCOVER_COLLECTIONS (taxonomy). */
        fun String.displayName(): String = when (this) {
            "slasher-nights" -> "Slasher nights"
            "heist-central" -> "Heist central"
            "mind-bending-scifi" -> "Mind-bending sci-fi"
            "feel-good-comedy" -> "Feel-good comedy"
            "cozy-anime" -> "Cozy anime"
            "courtroom-drama" -> "Courtroom drama"
            "one-man-army" -> "One-man army"
            "survival-night" -> "Survival night"
            "zombie-outbreak" -> "Zombie outbreak"
            "neo-noir-nights" -> "Neo-noir nights"
            "space-opera" -> "Space opera"
            else -> this
        }

        /** The two batch sections the app's Discover page rails map to. */
        fun String.sectionTitle(): String = when (this) {
            "theatre" -> "Running in Theatre"
            "new-ott" -> "New on OTT"
            else -> this
        }

        /** The closed genre names (DISCOVER_GENRES) for the chip labels. */
        fun Int.genreName(): String = when (this) {
            28 -> "Action"
            10759 -> "Action & Adventure"
            12 -> "Adventure"
            16 -> "Animation"
            35 -> "Comedy"
            80 -> "Crime"
            99 -> "Documentary"
            18 -> "Drama"
            10751 -> "Family"
            14 -> "Fantasy"
            36 -> "History"
            27 -> "Horror"
            10762 -> "Kids"
            10402 -> "Music"
            9648 -> "Mystery"
            10763 -> "News"
            10764 -> "Reality"
            10749 -> "Romance"
            878 -> "Science Fiction"
            10765 -> "Sci-Fi & Fantasy"
            10766 -> "Soap"
            10767 -> "Talk"
            10770 -> "TV Movie"
            53 -> "Thriller"
            10768 -> "War & Politics"
            10752 -> "War"
            37 -> "Western"
            else -> "Genre $this"
        }

        fun String.languageLabel(): String = when (this) {
            "en" -> "English"
            "hi" -> "Hindi"
            "ko" -> "Korean"
            "ja" -> "Japanese"
            "es" -> "Spanish"
            "tr" -> "Turkish"
            "ta" -> "Tamil"
            "te" -> "Telugu"
            else -> this
        }

        /**
         * ROUND 3 (item 7) — the OTT chip label for a provider KEY. Known
         * keys map to their display names (the SAME vocabulary the tabs use);
         * anything else de-dashes + capitalizes so no raw slug ever shows.
         */
        fun String.ottLabel(): String = when (this) {
            "netflix" -> "Netflix"
            "amazon-prime-video", "prime-video" -> "Prime Video"
            "jiohotstar", "hotstar" -> "JioHotstar"
            "jiocinema" -> "JioCinema"
            "sonyliv", "sony-liv" -> "SonyLIV"
            "zee5" -> "ZEE5"
            "sunnxt", "sun-nxt" -> "SunNXT"
            "mx-player" -> "MX Player"
            "apple-tv", "apple-tv-plus" -> "Apple TV+"
            "discovery-plus" -> "Discovery+"
            "lionsgate-play" -> "Lionsgate Play"
            "aha" -> "aha"
            "hoichoi" -> "Hoichoi"
            "mubi" -> "MUBI"
            else -> split('-').joinToString(" ") { part ->
                part.replaceFirstChar { c -> c.uppercaseChar() }
            }
        }
    }
}
