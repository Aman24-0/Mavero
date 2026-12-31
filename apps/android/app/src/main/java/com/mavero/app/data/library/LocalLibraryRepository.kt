package com.mavero.app.data.library

import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import com.mavero.app.data.network.dto.ContentSnapshotDto
import com.mavero.app.data.network.dto.FavoriteDeletionRecordDto
import com.mavero.app.data.network.dto.FavoriteRecordDto
import com.mavero.app.data.network.dto.favoriteKey
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import javax.inject.Inject
import javax.inject.Singleton

/**
 * R4.1 (POLISH) — the DEVICE-LOCAL library, backed by DataStore (one JSON
 * list per key). Guests save titles too; the records use the EXACT cloud
 * contract shape (FavoriteRecordDto — key, contentType, contentId, snapshot,
 * status, createdAt, updatedAt — validated field-for-field against
 * apps/web/src/lib/shared/progress-records.ts → FavoriteRecord + the sync
 * route's parseRecords/isFavoriteRecord), so a later sign-in can push the
 * same objects to PUT /api/account/sync verbatim.
 *
 * Removals write a local TOMBSTONE (FavoriteDeletionRecordDto, same shape the
 * server keeps) so a later cloud pull cannot resurrect the title.
 */
@Singleton
class LocalLibraryRepository @Inject constructor(
    private val dataStore: DataStore<Preferences>,
    private val json: Json,
) {

    private val favoritesKey = stringPreferencesKey("library/favorites")
    private val deletionsKey = stringPreferencesKey("library/favorite_deletions")

    /** In-memory hot copy so readers get instant writes without a roundtrip. */
    private val favoritesCache = MutableStateFlow<List<FavoriteRecordDto>?>(null)

    /** The saved titles, newest updatedAt first. */
    val observeAll: Flow<List<FavoriteRecordDto>> = favoritesCache
        .map { cached -> cached ?: readFavorites() }
        .map { list -> list.sortedByDescending { it.updatedAt } }

    /** All local tombstones (for the sign-in merge + cloud push). */
    suspend fun deletions(): List<FavoriteDeletionRecordDto> = readDeletions()

    /** The saved record for one title, when present. */
    suspend fun find(contentType: String, contentId: String): FavoriteRecordDto? =
        readFavorites().firstOrNull { it.key == favoriteKey(contentType, contentId) }

    suspend fun isInLibrary(contentType: String, contentId: String): Boolean =
        find(contentType, contentId) != null

    /**
     * Adds the record (or replaces the same key's row). Returns the stored
     * record. The record's timestamps come from the CALLER (now) — the same
     * rule the web client uses.
     */
    suspend fun put(record: FavoriteRecordDto): FavoriteRecordDto {
        val updated = readFavorites()
            .filter { it.key != record.key }
            .let { list -> list + record }
            .sortedByDescending { it.updatedAt }
        writeFavorites(updated)
        return record
    }

    /** Updates the watchlist status of an existing row (no-op when absent). */
    suspend fun setStatus(record: FavoriteRecordDto, status: String): FavoriteRecordDto? {
        val existing = find(record.contentType, record.contentId) ?: return null
        val refreshed = existing.copy(
            status = status,
            updatedAt = System.currentTimeMillis(),
        )
        return put(refreshed)
    }

    /**
     * Removes the title and writes a tombstone with the requested timestamp.
     * Returns the tombstone (for the cloud push) — null when the title was
     * not stored (the tombstone is STILL written: removing a cloud-only row
     * needs a tombstone too).
     */
    suspend fun remove(
        contentType: String,
        contentId: String,
        deletedAt: Long = System.currentTimeMillis(),
    ): FavoriteDeletionRecordDto {
        val key = favoriteKey(contentType, contentId)
        writeFavorites(readFavorites().filter { it.key != key })
        val tombstone = FavoriteDeletionRecordDto(
            key = key,
            contentType = contentType,
            contentId = contentId,
            deletedAt = deletedAt,
        )
        writeDeletions(mergeDeletions(readDeletions(), listOf(tombstone)))
        return tombstone
    }

    /**
     * Bulk-replaces the local store from the sign-in MERGE (R4.3): the caller
     * resolved the winner per key (newest updatedAt wins, tombstones suppress)
     * and hands the final list; the local DataStore then mirrors the cloud.
     */
    suspend fun replaceAll(records: List<FavoriteRecordDto>) {
        writeFavorites(records.sortedByDescending { it.updatedAt })
    }

    /** Adds tombstones pulled from the cloud (dedup, newest wins). */
    suspend fun absorbDeletions(cloudDeletions: List<FavoriteDeletionRecordDto>) {
        if (cloudDeletions.isEmpty()) return
        writeDeletions(mergeDeletions(readDeletions(), cloudDeletions))
    }

    // ------------------------------------------------------------------
    // Storage — one JSON list per DataStore key; corrupt payloads degrade
    // to empty (runCatching), never crash the app.
    // ------------------------------------------------------------------

    private suspend fun readFavorites(): List<FavoriteRecordDto> {
        favoritesCache.value?.let { return it }
        val restored = runCatching {
            dataStore.data.first()[favoritesKey]
                ?.takeIf { it.isNotBlank() }
                ?.let { json.decodeFromString(ListSerializer(FavoriteRecordDto.serializer()), it) }
        }.getOrNull().orEmpty()
        favoritesCache.value = restored
        return restored
    }

    private suspend fun writeFavorites(list: List<FavoriteRecordDto>) {
        // Hard cap mirrors the server's MAX_RECORDS (300) — the oldest rows
        // beyond it are dropped so the sync body can never be rejected.
        val capped = list.take(MAX_RECORDS)
        runCatching {
            dataStore.edit {
                it[favoritesKey] = json.encodeToString(ListSerializer(FavoriteRecordDto.serializer()), capped)
            }
        }
        favoritesCache.value = capped
    }

    private suspend fun readDeletions(): List<FavoriteDeletionRecordDto> = runCatching {
        dataStore.data.first()[deletionsKey]
            ?.takeIf { it.isNotBlank() }
            ?.let { json.decodeFromString(ListSerializer(FavoriteDeletionRecordDto.serializer()), it) }
    }.getOrNull().orEmpty()

    private suspend fun writeDeletions(list: List<FavoriteDeletionRecordDto>) {
        val capped = list
            .distinctBy { it.key }
            .sortedByDescending { it.deletedAt }
            .take(MAX_DELETIONS)
        runCatching {
            dataStore.edit {
                it[deletionsKey] = json.encodeToString(ListSerializer(FavoriteDeletionRecordDto.serializer()), capped)
            }
        }
    }

    companion object {
        /** The server's MAX_RECORDS for every sync array. */
        const val MAX_RECORDS = 300

        /** Local tombstone cap (the server keeps ≤300; prune the oldest). */
        const val MAX_DELETIONS = 300

        private fun mergeDeletions(
            local: List<FavoriteDeletionRecordDto>,
            incoming: List<FavoriteDeletionRecordDto>,
        ): List<FavoriteDeletionRecordDto> = buildMap<String, FavoriteDeletionRecordDto> {
            (local + incoming).forEach { record ->
                val existing = this[record.key]
                if (existing == null || record.deletedAt > existing.deletedAt) this[record.key] = record
            }
        }.values.toList()
    }
}

/**
 * R4.1 — builds the library snapshot from the DETAIL payload's MediaItem.
 * Field-for-field with the web's buildSnapshot (DetailPage.svelte: only the
 * fields the payload really carries); the anime discriminator travels with
 * the snapshot so the library can rebuild the canonical identity without
 * TMDB. Every value is bounded to the server validator's limits so a record
 * written locally can never fail the cloud PUT.
 */
fun buildContentSnapshot(
    title: String,
    year: Int,
    poster: String,
    backdrop: String?,
    runtime: String?,
    rating: Double?,
    genres: List<String>,
    description: String?,
    isAnime: Boolean,
    animeFormat: String?,
): ContentSnapshotDto = ContentSnapshotDto(
    title = title.take(SNAPSHOT_TITLE_MAX),
    poster = poster.take(SNAPSHOT_URL_MAX),
    backdrop = backdrop?.takeIf { it.isNotBlank() }?.take(SNAPSHOT_URL_MAX),
    year = year.takeIf { it in 1800..3000 },
    runtime = runtime?.takeIf { it.isNotBlank() }?.take(SNAPSHOT_RUNTIME_MAX),
    rating = rating?.takeIf { it in 0.0..10.0 },
    // The server validator bounds BOTH the count (20) and each genre's
    // length (80) — mirror it so a locally written record can never fail
    // the cloud PUT.
    genres = genres
        .asSequence()
        .filter { it.isNotBlank() }
        .map { it.trim().take(SNAPSHOT_GENRE_MAX) }
        .take(SNAPSHOT_GENRES_MAX)
        .toList(),
    description = description?.takeIf { it.isNotBlank() }?.take(SNAPSHOT_DESCRIPTION_MAX),
    isAnime = if (isAnime) true else null,
    animeFormat = animeFormat,
)

/** A ready-to-store favourite built from the detail payload. */
fun buildFavoriteRecord(
    contentType: String,
    contentId: String,
    snapshot: ContentSnapshotDto,
    status: String?,
    createdAt: Long,
    updatedAt: Long,
): FavoriteRecordDto = FavoriteRecordDto(
    key = favoriteKey(contentType, contentId),
    contentType = contentType,
    contentId = contentId,
    snapshot = snapshot,
    status = status,
    createdAt = createdAt,
    updatedAt = updatedAt,
)

// The server validator's bounds (progress-records.ts) — mirrored so a record
// written locally can never fail the cloud PUT.
private const val SNAPSHOT_TITLE_MAX = 240
private const val SNAPSHOT_URL_MAX = 2_000
private const val SNAPSHOT_DESCRIPTION_MAX = 4_000
private const val SNAPSHOT_RUNTIME_MAX = 80
private const val SNAPSHOT_GENRES_MAX = 20
private const val SNAPSHOT_GENRE_MAX = 80
