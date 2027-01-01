package com.mavero.app.feature.discover

import com.mavero.app.data.content.DiscoverGridQuery

/**
 * The filter sheet's pending selection (pre-filled from the last applied
 * filter, so reopening the sheet shows what is active).
 *
 * ROUND 3 (item 7) — the sheet carries the FULL server contract: rating,
 * year window, runtime ceiling, tags (keywords) and the OTT app. Item 6:
 * type=anime FORCES language="ja" (the sheet hides the language section
 * then — the app state and the server's forced-ja anime definition
 * agree); switching away from anime clears it.
 */
data class FilterSheet(
    /** null = All. */
    val type: String? = null,
    val genres: Set<Int> = emptySet(),
    val language: String? = null,
    /** 0–10 — null = any (the sheet offers 6+ / 7+ / 8+). */
    val minRating: Double? = null,
    val yearFrom: Int? = null,
    val yearTo: Int? = null,
    /** 30–300 min ceiling (movies-only server-side — honest chips). */
    val runtimeMax: Int? = null,
    /** Verified TMDB keyword ids (DISCOVER_TAGS mirror). */
    val keywords: Set<Int> = emptySet(),
    /** The OTT app filter (a provider KEY from /api/discover/providers). */
    val providerKey: String? = null,
    val sort: String = DiscoverGridQuery.SORT_POPULARITY,
) {
    /** The active-filter count the filter button's badge shows. */
    val activeCount: Int
        get() = (if (type != null) 1 else 0) + genres.size + (if (language != null) 1 else 0) +
            (if (minRating != null) 1 else 0) +
            (if (yearFrom != null || yearTo != null) 1 else 0) +
            (if (runtimeMax != null) 1 else 0) +
            keywords.size + (if (providerKey != null) 1 else 0) +
            (if (sort != DiscoverGridQuery.SORT_POPULARITY) 1 else 0)

    /** The grid query Apply produces (null when nothing is set). */
    fun toQuery(): DiscoverGridQuery? =
        DiscoverGridQuery(
            type = type,
            genres = genres.toList(),
            language = language,
            minRating = minRating,
            yearFrom = yearFrom,
            yearTo = yearTo,
            runtimeMax = runtimeMax,
            keywords = keywords.toList(),
            provider = providerKey,
            sort = sort,
        ).takeIf { it.isNotEmpty }
}

/**
 * ROUND 4 (item 4) — sheet Apply MERGES onto the CURRENT grid query instead
 * of replacing it. The FilterSheet carries no section / collection / mood,
 * so the old `sheet.toQuery()` threw those journey dimensions away the
 * moment any other filter was applied ("Section: New on OTT" vanished).
 * The merge keeps section / collection / mood (and the non-sheet extras the
 * sheet has no UI for — exclude lists, vote windows) and replaces ONLY the
 * sheet's own dimensions (type / genres / language / rating / year /
 * runtime / keywords / provider / sort). The section chip + the new filter
 * chips therefore show TOGETHER in the chips row; removing the section chip
 * keeps the unchanged fallback behaviour.
 */
internal fun DiscoverGridQuery.mergedWith(sheet: FilterSheet): DiscoverGridQuery = copy(
    type = sheet.type,
    genres = sheet.genres.toList(),
    language = sheet.language,
    minRating = sheet.minRating,
    yearFrom = sheet.yearFrom,
    yearTo = sheet.yearTo,
    runtimeMax = sheet.runtimeMax,
    keywords = sheet.keywords.toList(),
    provider = sheet.providerKey,
    sort = sheet.sort,
)
