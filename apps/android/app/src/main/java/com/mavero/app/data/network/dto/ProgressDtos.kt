package com.mavero.app.data.network.dto

import kotlinx.serialization.Serializable

/**
 * ANDROID PHASE 1 — DTOs for the progress sync endpoints.
 *
 * Field-for-field mirror of the SHARED record contract the server validates
 * (apps/web/src/lib/shared/progress-records.ts → WatchProgressRecord) and the
 * sync route body (apps/web/src/routes/api/account/sync/+server.ts):
 *
 *   PUT /api/account/sync   { progress: WatchProgressRecord[] }
 *   GET /api/account/sync   { progress: [...], favorites: [...], favoriteDeletions: [...] }
 *
 * Serialization notes:
 *  - `Json { explicitNulls = false }` means null season/episode/isAnime are
 *    OMITTED from the JSON — required, because the server validator enforces
 *    `season === undefined && episode === undefined` for movies.
 *  - `key` must equal the server's progressKey(context) exactly:
 *    "<contentType>:<contentId>:<season ??->:<episode ??->" — built in
 *    [progressKey].
 */
/**
 * R4 — the FULL sync body the web client sends (apps/web/src/lib/client/
 * progress/cloud.ts → writeCloud): progress + favorites + favoriteDeletions.
 * Every field is optional server-side (undefined → [] → no-op), so the app
 * can push ONLY favourites without touching its progress rows.
 *
 *   PUT /api/account/sync   { progress, favorites, favoriteDeletions }
 */
@Serializable
data class SyncRequestDto(
    val progress: List<WatchProgressRecordDto> = emptyList(),
    val favorites: List<FavoriteRecordDto> = emptyList(),
    val favoriteDeletions: List<FavoriteDeletionRecordDto> = emptyList(),
)

@Serializable
data class SyncOkDto(
    val ok: Boolean? = null,
    val message: String? = null,
)

/**
 * Response of GET /api/account/sync.
 *
 * NOTE: favorites ride on THIS endpoint — /api/account/favorites is
 * DELETE-only (tombstone removal). The server maps every `favorites` row
 * through favoriteFromRow → FavoriteRecord (apps/web/src/lib/shared/
 * progress-records.ts), so the shape below mirrors that record exactly.
 */
@Serializable
data class SyncResponseDto(
    val progress: List<WatchProgressRecordDto> = emptyList(),
    val favorites: List<FavoriteRecordDto> = emptyList(),
    /** R4 — the deletion tombstones the server keeps (newest first, ≤300). */
    val favoriteDeletions: List<FavoriteDeletionRecordDto> = emptyList(),
)

/**
 * The user's library entry. `status` is the web watchlist state:
 * 'watching' | 'planned' | 'completed' (absent on old records — treat as
 * 'planned', mirroring the server's normalizeWatchlistStatus default).
 */
@Serializable
data class FavoriteRecordDto(
    val key: String,
    val contentType: String,
    val contentId: String,
    val snapshot: ContentSnapshotDto,
    val status: String? = null,
    val createdAt: Long = 0,
    val updatedAt: Long = 0,
) {
    /** watching | planned | completed (server default for missing status). */
    val normalizedStatus: String
        get() = if (status == "watching" || status == "planned" || status == "completed") status else "planned"
}

/**
 * The deletion tombstone (server `FavoriteDeletionRecord`): `key` must equal
 * favoriteKey(contentType, contentId) — "<contentType>:<contentId>". A record
 * whose deletedAt >= the favourite's updatedAt is suppressed on both sides
 * (the server's PUT rejects stale deletions; the web merge treats the
 * deletion family-wide).
 */
@Serializable
data class FavoriteDeletionRecordDto(
    val key: String,
    val contentType: String,
    val contentId: String,
    val deletedAt: Long,
)

@Serializable
data class SourceRuntimeDto(
    val duration: Double,
    val updatedAt: Long,
)

@Serializable
data class ContentSnapshotDto(
    val title: String,
    val poster: String = "",
    val backdrop: String? = null,
    val year: Int? = null,
    val runtime: String? = null,
    val rating: Double? = null,
    val genres: List<String> = emptyList(),
    val description: String? = null,
    val isAnime: Boolean? = null,
    val animeFormat: String? = null,
)

@Serializable
data class WatchProgressRecordDto(
    val key: String,
    val contentType: String,
    val contentId: String,
    val season: Int? = null,
    val episode: Int? = null,
    val episodeTitle: String? = null,
    val currentTime: Double,
    val duration: Double,
    /** in_progress | completed */
    val completionState: String,
    val selectedSourceId: String? = null,
    val sourceRuntimes: Map<String, SourceRuntimeDto> = emptyMap(),
    val snapshot: ContentSnapshotDto,
    val lastWatchedAt: Long,
    val updatedAt: Long,
    val positionUpdatedAt: Long = 0,
)

/**
 * The canonical server progress key. Must stay byte-identical to
 * `progressKey()` in apps/web/src/lib/shared/progress-records.ts.
 */
fun progressKey(
    contentType: String,
    contentId: String,
    season: Int?,
    episode: Int?,
): String = listOf(
    contentType,
    contentId,
    season?.toString() ?: "-",
    episode?.toString() ?: "-",
).joinToString(":")

/**
 * The canonical server favorite key. Byte-identical to `favoriteKey()` in
 * apps/web/src/lib/shared/progress-records.ts — the server validator REJECTS
 * a favourite whose key does not match this (R4).
 */
fun favoriteKey(contentType: String, contentId: String): String = "$contentType:$contentId"

/** The server's COMPLETION_TAIL_SECONDS rule (progress-records.ts): 180s. */
const val COMPLETION_TAIL_SECONDS: Double = 180.0

/** Mirrors completionFor(currentTime, duration) — the shared completion rule. */
fun completionStateFor(currentTime: Double, duration: Double): String {
    if (duration > 0 && duration - currentTime <= COMPLETION_TAIL_SECONDS) return "completed"
    return "in_progress"
}
