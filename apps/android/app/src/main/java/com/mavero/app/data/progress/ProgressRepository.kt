package com.mavero.app.data.progress

import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import com.mavero.app.data.auth.AuthRepository
import com.mavero.app.data.network.MaveroApi
import com.mavero.app.data.network.dto.SyncRequestDto
import com.mavero.app.data.network.dto.WatchProgressRecordDto
import kotlinx.coroutines.flow.first
import kotlinx.serialization.json.Json
import javax.inject.Inject
import javax.inject.Singleton

/**
 * ANDROID PHASE 1 — progress persistence (B4 resume + save).
 *
 * Writes go LOCAL first (DataStore, one JSON record per progress key) so
 * resume works for GUESTS too; when a Supabase session exists the same record
 * is pushed to the SAME endpoint the web app uses (PUT /api/account/sync with
 * the bearer token attached by the OkHttp interceptor).
 *
 * Reads (resume position): local record first; when signed in and no local
 * record exists, fall back to the cloud (GET /api/account/sync).
 */
@Singleton
class ProgressRepository @Inject constructor(
    private val api: MaveroApi,
    private val dataStore: DataStore<Preferences>,
    private val authRepository: AuthRepository,
    private val json: Json,
) {

    private fun localKey(recordKey: String) = stringPreferencesKey("progress/$recordKey")

    /** Saves one record locally (always) and to the cloud (when signed in). */
    suspend fun save(record: WatchProgressRecordDto) {
        runCatching {
            dataStore.edit { it[localKey(record.key)] = json.encodeToString(WatchProgressRecordDto.serializer(), record) }
        }
        if (authRepository.isSignedIn()) {
            // Fire-and-forget semantics: a failed sync must never break playback.
            // The next ~10s tick / pause / stop will retry with a fresh record.
            runCatching { api.syncProgress(SyncRequestDto(progress = listOf(record))) }
        }
    }

    /** The locally stored record, when present. */
    suspend fun localRecord(recordKey: String): WatchProgressRecordDto? {
        val raw = runCatching { dataStore.data.first()[localKey(recordKey)] }.getOrNull() ?: return null
        return runCatching { json.decodeFromString(WatchProgressRecordDto.serializer(), raw) }.getOrNull()
    }

    /**
     * R4.1.3 (POLISH) — EVERY locally stored progress record. The Library
     * derives its "watching" rows from these (a title with real progress but
     * no saved favourite still shows as watching — the same rule the web's
     * mergeFavoritesWithProgress applies).
     */
    suspend fun localProgressRecords(): List<WatchProgressRecordDto> = runCatching {
        dataStore.data.first()
            .asMap().values
            .filterIsInstance<String>()
            .mapNotNull { raw ->
                runCatching { json.decodeFromString(WatchProgressRecordDto.serializer(), raw) }.getOrNull()
            }
    }.getOrNull().orEmpty()

    /**
     * R1.1 (POLISH) — the most recent EPISODE record of one series/anime
     * (contentId "series-1396" / "anime-30984" — the detail payload's id).
     * Feeds the Detail Play button ("resume the last-watched episode").
     *
     * Local records first (one preference key per record — scanned by the
     * "progress/" prefix, so nothing is ever invented); when signed in and
     * nothing local matches, the cloud sync answer is searched the same way.
     * Null = the series was never watched.
     */
    suspend fun latestEpisodeRecord(contentId: String): WatchProgressRecordDto? {
        val local = runCatching {
            dataStore.data.first()
                .asMap().values
                .filterIsInstance<String>()
                .mapNotNull { raw ->
                    runCatching { json.decodeFromString(WatchProgressRecordDto.serializer(), raw) }.getOrNull()
                }
        }.getOrNull().orEmpty()
        local.filter {
            it.contentId == contentId && it.season != null && it.episode != null
        }.maxByOrNull { it.lastWatchedAt }?.let { return it }
        if (!authRepository.isSignedIn()) return null
        return runCatching {
            api.pullSync().progress
                .filter { it.contentId == contentId && it.season != null && it.episode != null }
                .maxByOrNull { it.lastWatchedAt }
        }.getOrNull()
    }

    /**
     * R7 (detail redesign) — the record for ONE progress key (local first;
     * signed-in fallback to the cloud), the movie Play button's "Resume ·
     * 42% left" input. Null = never watched.
     */
    suspend fun recordForKey(recordKey: String): WatchProgressRecordDto? =
        localRecord(recordKey)
            ?: (if (authRepository.isSignedIn()) cloudRecord(recordKey) else null)

    /**
     * R7 (detail redesign) — every EPISODE record of one series/anime
     * (contentId "series-1396" / "anime-30984"). Local records first; the
     * cloud answer only tops up keys the device has never written, so a
     * newer local position always wins. Feeds the episode guide's ✓ ticks,
     * per-thumb progress bars and the "N of M watched" line.
     */
    suspend fun recordsForContent(contentId: String): List<WatchProgressRecordDto> {
        val local = runCatching {
            dataStore.data.first()
                .asMap().values
                .filterIsInstance<String>()
                .mapNotNull { raw ->
                    runCatching { json.decodeFromString(WatchProgressRecordDto.serializer(), raw) }.getOrNull()
                }
        }.getOrNull().orEmpty()
            .filter { it.contentId == contentId }
        if (!authRepository.isSignedIn()) return local
        val cloud = runCatching { api.pullSync().progress }.getOrNull().orEmpty()
            .filter { it.contentId == contentId }
        val localKeys = local.map { it.key }.toSet()
        return local + cloud.filterNot { it.key in localKeys }
    }

    /**
     * Resume position in ms. Local record first; signed-in fallback to the
     * cloud record. Returns 0 when nothing usable is stored.
     */
    suspend fun resumePositionMs(recordKey: String): Long {
        val record = localRecord(recordKey)
            ?: (if (authRepository.isSignedIn()) cloudRecord(recordKey) else null)
        val record2 = record ?: return 0L
        val positionMs = (record2.currentTime * 1000).toLong()
        val durationMs = (record2.duration * 1000).toLong()
        // Never resume inside the first 10s or beyond 95% (task contract).
        if (positionMs <= 10_000L) return 0L
        if (durationMs > 0 && positionMs >= (durationMs * 95) / 100) return 0L
        return positionMs
    }

    private suspend fun cloudRecord(recordKey: String): WatchProgressRecordDto? = runCatching {
        api.pullSync().progress.firstOrNull { it.key == recordKey }
    }.getOrNull()
}
