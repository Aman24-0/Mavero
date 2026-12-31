package com.mavero.app.data.content

import com.mavero.app.BuildConfig

/**
 * R2.3 (POLISH) — the canonical WEB detail path for a title, byte-identical
 * to `detailHref()` in apps/web/src/lib/shared/routes.ts:
 *
 *   publicRouteType (VERIFIED in routes.ts — not guessed):
 *     anime movie  (isAnime && animeFormat == "movie")            → /anime-movie/
 *     anime series (isAnime && (animeFormat == "series" || type == "anime")) → /anime-series/
 *     movie                                                     → /movie/
 *     regular TV series                                         → /tv-show/
 *
 * The Share action hands `https://<base>/<routeType>/<tmdbId>` to the
 * Android share sheet — the same URL the web app builds for the same item.
 */
fun detailWebPath(
    type: String,
    tmdbId: String,
    isAnime: Boolean,
    animeFormat: String?,
): String {
    val routeType = when {
        isAnime && animeFormat == "movie" -> "anime-movie"
        isAnime && (animeFormat == "series" || type == "anime") -> "anime-series"
        type == "movie" -> "movie"
        else -> "tv-show"
    }
    return "${BuildConfig.MAVERO_API_BASE_URL}$routeType/$tmdbId"
}
