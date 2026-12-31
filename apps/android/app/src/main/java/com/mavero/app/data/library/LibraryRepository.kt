package com.mavero.app.data.library

import com.mavero.app.data.auth.AuthRepository
import com.mavero.app.data.network.MaveroApi
import com.mavero.app.data.network.dto.FavoriteDeletionRecordDto
import com.mavero.app.data.network.dto.FavoriteRecordDto
import com.mavero.app.data.network.dto.SyncRequestDto
import com.mavero.app.data.network.dto.favoriteKey
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import javax.inject.Inject
import javax.inject.Singleton

/**
 * R4 (POLISH) — the LIBRARY data source, rebuilt:
 *
 *  - the DEVICE-LOCAL library ([LocalLibraryRepository], DataStore) is the
 *    source of truth for the UI — guests save titles too;
 *  - when signed in the cloud (GET/PUT /api/account/sync — the same endpoint
 *    the web app uses) is merged in and pushed to, newest `updatedAt` wins;
 *  - deletions write TOMBSTONES on both sides so nothing resurrects;
 *  - every cloud failure is SILENT — sync must never block the UI (R4.3.4).
 *
 * The merge mirrors the web client's family semantics
 * (apps/web/src/lib/shared/progress-merge.ts → mergeFavorites): series/anime
 * are ONE family (both are TMDB TV), records group by family + bare TMDB id,
 * the newest record's content wins, an anime identity in the family re-keys
 * the canonical entry, and a deletion suppresses the whole family.
 */
@Singleton
class LibraryRepository @Inject constructor(
    private val api: MaveroApi,
    private val localLibrary: LocalLibraryRepository,
    private val authRepository: AuthRepository,
) {

    /** Emits true while a Supabase session exists (guest-first contract). */
    val signedIn: Flow<Boolean> = authRepository.sessionStatus.map { status ->
        status is io.github.jan.supabase.auth.status.SessionStatus.Authenticated
    }

    /** The local saved titles (DataStore) — the base layer of the UI list. */
    val observeLocal: Flow<List<FavoriteRecordDto>> = localLibrary.observeAll

    /** The LOCAL library record for one title (button state on Detail). */
    suspend fun localRecord(contentType: String, contentId: String): FavoriteRecordDto? =
        localLibrary.find(contentType, contentId)

    /** The local deletion tombstones (the Library's suppression layer). */
    suspend fun localTombstones(): List<FavoriteDeletionRecordDto> = localLibrary.deletions()

    // ------------------------------------------------------------------
    // Mutations — local first (always works for guests), then cloud.
    // ------------------------------------------------------------------

    /**
     * Saves/updates the record locally and (when signed in) pushes the merged
     * favourite set to the cloud. The timestamps are stamped HERE so local
     * and pushed records agree.
     */
    suspend fun toggle(record: FavoriteRecordDto): ToggleResult {
        val existing = localLibrary.find(record.contentType, record.contentId)
        return if (existing != null) {
            remove(record.contentType, record.contentId)
            ToggleResult.Removed
        } else {
            val now = System.currentTimeMillis()
            val stored = buildFavoriteRecord(
                contentType = record.contentType,
                contentId = record.contentId,
                snapshot = record.snapshot,
                status = record.status ?: STATUS_DEFAULT,
                createdAt = now,
                updatedAt = now,
            )
            localLibrary.put(stored)
            pushFavorites()
            ToggleResult.Added
        }
    }

    /** Sets the watchlist status locally + pushes when signed in. */
    suspend fun setStatus(record: FavoriteRecordDto, status: String) {
        localLibrary.setStatus(record, status)?.let { pushFavorites() }
    }

    /**
     * Removes locally (tombstone) + pushes tombstone + favourite set when
     * signed in. The push uses a FULL-body sync so a stale cloud favourite
     * (newer than its tombstone) cannot survive.
     */
    suspend fun remove(contentType: String, contentId: String) {
        val deletedAt = System.currentTimeMillis()
        val tombstone = localLibrary.remove(contentType, contentId, deletedAt)
        pushFavorites(listOf(tombstone))
    }

    // ------------------------------------------------------------------
    // Cloud sync (R4.3) — pull → merge → push; silent on failure.
    // ------------------------------------------------------------------

    /**
     * The sign-in / app-start sync. Order per the task contract:
     *  1. pull GET /api/account/sync (favourites + deletions);
     *  2. merge with the local library (newest updatedAt wins, deletions
     *     suppress — family-wide, mirroring the web merge);
     *  3. push the merged set with PUT /api/account/sync.
     * Failures are swallowed (Result-wrapped) — the UI never blocks.
     */
    suspend fun syncWithCloud(): Result<Unit> = runCatching {
        if (!authRepository.isSignedIn()) return@runCatching
        val cloud = api.pullSync()

        // Tombstones are merged FIRST so a removal made offline wins over a
        // stale cloud favourite, and cloud tombstones survive locally.
        val tombstones = mergeDeletions(localLibrary.deletions(), cloud.favoriteDeletions)
        localLibrary.absorbDeletions(cloud.favoriteDeletions)

        val merged = mergeFavorites(
            local = localLibrary.observeAll.first(),
            cloud = cloud.favorites,
            tombstones = tombstones,
        )
        localLibrary.replaceAll(merged)
        api.syncProgress(
            SyncRequestDto(
                favorites = merged,
                favoriteDeletions = tombstones.filter { deletion ->
                    // Push only tombstones that still matter (their favourite
                    // is not newer than the deletion — the server rejects the
                    // stale ones, mirroring its own safeDeletions rule).
                    val favouriteUpdatedAt = merged
                        .firstOrNull { it.key == deletion.key }?.updatedAt ?: 0
                    favouriteUpdatedAt <= deletion.deletedAt
                },
            ),
        )
    }

    /** Pull-to-refresh (signed in): re-pull the cloud and merge. Silent. */
    suspend fun refreshFromCloud(): Result<Unit> = runCatching {
        if (!authRepository.isSignedIn()) return@runCatching
        val cloud = api.pullSync()
        val tombstones = mergeDeletions(localLibrary.deletions(), cloud.favoriteDeletions)
        localLibrary.absorbDeletions(cloud.favoriteDeletions)
        localLibrary.replaceAll(
            mergeFavorites(
                local = localLibrary.observeAll.first(),
                cloud = cloud.favorites,
                tombstones = tombstones,
            ),
        )
    }

    /** Best-effort push of the local favourite set (+ optional tombstones). */
    private suspend fun pushFavorites(deletions: List<FavoriteDeletionRecordDto> = emptyList()) {
        if (!authRepository.isSignedIn()) return
        runCatching {
            api.syncProgress(
                SyncRequestDto(
                    favorites = localLibrary.observeAll.first(),
                    favoriteDeletions = deletions,
                ),
            )
        }
    }

    // ------------------------------------------------------------------
    // The merge — family semantics of the web client (progress-merge.ts).
    // ------------------------------------------------------------------

    /**
     * One merged, display-ready favourite. The canonical identity rules:
     *  - series family (contentId "series-*"/"anime-*") with any anime
     *    identity → contentType "anime", contentId "series-<bare>";
     *  - movie family keeps "movie"/"movie-<bare>" (an anime MOVIE is a movie
     *    record whose snapshot carries the flags — never re-keyed to anime);
     *  - deletion suppression is family-wide (either family key).
     */
    internal fun mergeFavorites(
        local: List<FavoriteRecordDto>,
        cloud: List<FavoriteRecordDto>,
        tombstones: List<FavoriteDeletionRecordDto>,
    ): List<FavoriteRecordDto> {
        data class Family(
            var newest: FavoriteRecordDto,
            var isAnime: Boolean,
        )

        val families = LinkedHashMap<String, Family>()
        (local + cloud).forEach { raw ->
            val record = raw.copy(status = raw.normalizedStatus)
            val familyKey = familyKeyOf(record.contentType, record.contentId)
            val existing = families[familyKey]
            if (existing == null) {
                families[familyKey] = Family(
                    newest = record,
                    isAnime = isAnimeIdentity(record),
                )
            } else {
                if (isAnimeIdentity(record)) existing.isAnime = true
                val current = existing.newest
                if (record.updatedAt > current.updatedAt ||
                    (record.updatedAt == current.updatedAt && record.createdAt < current.createdAt)
                ) {
                    existing.newest = record
                }
            }
        }

        val suppression = HashMap<String, Long>()
        tombstones.forEach { deletion ->
            val key = familyKeyOf(deletion.contentType, deletion.contentId)
            val existing = suppression[key]
            if (existing == null || deletion.deletedAt > existing) suppression[key] = deletion.deletedAt
        }

        return families.mapNotNull { (familyKey, family) ->
            val suppressedAt = suppression[familyKey]
            if (suppressedAt != null && family.newest.updatedAt <= suppressedAt) return@mapNotNull null
            val winner = family.newest
            when {
                family.isAnime && familyKey.startsWith("series:") && winner.contentType != "anime" -> {
                    // Series family → canonical anime identity.
                    winner.copy(
                        key = favoriteKey("anime", winner.contentId),
                        contentType = "anime",
                        snapshot = winner.snapshot.copy(isAnime = true, animeFormat = winner.snapshot.animeFormat ?: "series"),
                    )
                }
                familyKey.startsWith("movie:") && family.isAnime &&
                    (winner.contentType != "movie" || winner.snapshot.isAnime != true) -> {
                    // Movie family → the anime identity lives in the snapshot.
                    winner.copy(
                        key = favoriteKey("movie", winner.contentId),
                        contentType = "movie",
                        snapshot = winner.snapshot.copy(isAnime = true, animeFormat = "movie"),
                    )
                }
                else -> winner
            }
        }.sortedByDescending { it.updatedAt }
    }

    /**
     * The synthetic "watching" entries the library derives from progress
     * records (R4.1.3): a title with real progress but no favourite still
     * shows in the Watching view, exactly like the web's
     * mergeFavoritesWithProgress. Movies need currentTime > 0; series/anime
     * need a valid season+episode OR any progress; completed records are
     * skipped; deletion-suppressed titles are skipped.
     */
    fun deriveWatchingEntries(
        progress: List<com.mavero.app.data.network.dto.WatchProgressRecordDto>,
        favorites: List<FavoriteRecordDto>,
        tombstones: List<FavoriteDeletionRecordDto>,
    ): List<FavoriteRecordDto> {
        val deletionFamilyKeys = tombstones.map { familyKeyOf(it.contentType, it.contentId) }.toSet()
        // Family keys, NOT raw keys — the web stores bare content ids from its
        // detail pages while the app stores prefixed ones; both converge on
        // the same family, so the dedup must be family-based or the same
        // title would render twice.
        val existingFamilyKeys = favorites.map { familyKeyOf(it.contentType, it.contentId) }.toSet()
        return progress
            .filter { record ->
                if (record.completionState == "completed") return@filter false
                if (familyKeyOf(record.contentType, record.contentId) in deletionFamilyKeys) return@filter false
                val seriesLike = record.contentType == "series" || record.contentType == "anime"
                when {
                    seriesLike -> record.currentTime > 0 || (record.season != null && record.episode != null)
                    else -> record.currentTime > 0
                }
            }
            .groupBy { familyKeyOf(it.contentType, it.contentId) }
            .map { (_, records) ->
                // One entry per family — the most recently touched record.
                val latest = records.maxBy { maxOf(it.updatedAt, it.lastWatchedAt) }
                val bare = bareIdOf(latest.contentId)
                val familyMovie = latest.contentId.startsWith("movie-")
                val anime = latest.snapshot.isAnime == true || latest.contentType == "anime"
                val contentType = if (familyMovie) "movie" else if (anime) "anime" else "series"
                val contentId = if (familyMovie) "movie-$bare" else "series-$bare"
                FavoriteRecordDto(
                    key = favoriteKey(contentType, contentId),
                    contentType = contentType,
                    contentId = contentId,
                    snapshot = latest.snapshot,
                    status = "watching",
                    createdAt = latest.lastWatchedAt,
                    updatedAt = maxOf(latest.updatedAt, latest.lastWatchedAt),
                )
            }
            .filter { familyKeyOf(it.contentType, it.contentId) !in existingFamilyKeys && bareIdOf(it.contentId).isNotEmpty() }
            .sortedByDescending { it.updatedAt }
    }

    companion object {
        /** The web's default watchlist status for a fresh favourite. */
        const val STATUS_DEFAULT = "planned"

        private fun bareIdOf(contentId: String): String =
            contentId.replace(Regex("^(movie|series|anime)-"), "")

        /**
         * PREFIX-AWARE family (mirrors the web's familyOf): the contentId
         * prefix is trusted data recording the TMDB endpoint family — a
         * record with contentType 'anime' but contentId 'movie-*' belongs to
         * the MOVIE family (never a phantom series entry).
         */
        internal fun familyKeyOf(contentType: String, contentId: String): String {
            val family = when {
                contentId.startsWith("movie-") -> "movie"
                contentId.startsWith("series-") || contentId.startsWith("anime-") -> "series"
                contentType == "movie" -> "movie"
                else -> "series"
            }
            return "$family:${bareIdOf(contentId)}"
        }

        private fun isAnimeIdentity(record: FavoriteRecordDto): Boolean =
            record.contentType == "anime" || record.snapshot.isAnime == true

        private fun mergeDeletions(
            local: List<FavoriteDeletionRecordDto>,
            cloud: List<FavoriteDeletionRecordDto>,
        ): List<FavoriteDeletionRecordDto> = buildMap<String, FavoriteDeletionRecordDto> {
            (local + cloud).forEach { record ->
                val existing = this[record.key]
                if (existing == null || record.deletedAt > existing.deletedAt) this[record.key] = record
            }
        }.values.toList()
    }
}

/** The outcome of a Detail "Add to Library" toggle (drives the button icon). */
enum class ToggleResult { Added, Removed }
