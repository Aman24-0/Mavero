package com.mavero.app.data.cache

import android.util.Log
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.longPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import com.mavero.app.BuildConfig
import com.mavero.app.di.ApplicationScope
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.serialization.KSerializer
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import javax.inject.Inject
import javax.inject.Singleton

/**
 * R5.1 (POLISH) — the catalog "last payload" cache: a SMALL memory map plus
 * a DataStore copy per key, with STALE-WHILE-REVALIDATE semantics.
 *
 * The screen renders the cached payload IMMEDIATELY (stale is fine — display
 * copy) while the network refresh runs in the background; only a truly empty
 * cache falls through to the skeleton. Display TTL 20 min (Upcoming/Discover
 * — the server's own CDN window is s-maxage=240 + swr=600, see
 * apps/web/src/lib/server/http/cache-headers.ts); Search keeps a SHORT
 * memory-only TTL (30 s) because queries change constantly.
 *
 * Storage shape per key: "<json payload>" + "<fetchedAtMs>" under the key's
 * namespace. Corrupt payloads degrade to "no cache" (runCatching), never a
 * crash. Debug builds log cold/warm numbers under the MaveroPerf tag (R5.4).
 */
@Singleton
class CatalogCache @Inject constructor(
    private val dataStore: DataStore<Preferences>,
    private val json: Json,
    @ApplicationScope private val diskWrites: CoroutineScope,
) {

    /** In-memory hot layer — hit = zero I/O. (Concurrent: the warm-up runs
     *  on the app scope while the UI reads from the main dispatcher.) */
    private val memory = java.util.concurrent.ConcurrentHashMap<String, MemoryEntry<*>>()

    private data class MemoryEntry<T>(val value: T, val fetchedAt: Long)

    /**
     * Stale-while-revalidate read: the CACHED payload (from memory, then
     * DataStore) when present — even past the TTL (the caller refreshes in
     * the background anyway) — or null when nothing was ever cached.
     */
    suspend fun <T> peek(key: String, serializer: KSerializer<T>): T? {
        memory[key]?.let { entry ->
            logHit("memory", key, entry.fetchedAt)
            @Suppress("UNCHECKED_CAST")
            return entry.value as T
        }
        val raw = runCatching { dataStore.data.first() }.getOrNull() ?: return null
        val valueRaw = raw[stringPreferencesKey(namespace(key))] ?: return null
        val fetchedAt = raw[longPreferencesKey(namespace("$key/at"))] ?: 0L
        val decoded = runCatching { json.decodeFromString(serializer, valueRaw) }.getOrNull() ?: return null
        memory[key] = MemoryEntry(decoded, fetchedAt)
        logHit("disk", key, fetchedAt)
        return decoded
    }

    /**
     * MEMORY-ONLY read — for Search results (R5.1: short TTL, never
     * persisted; every typed query would otherwise fill the DataStore).
     */
    fun <T> peekMemory(key: String): T? {
        val entry = memory[key] ?: return null
        logHit("memory", key, entry.fetchedAt)
        @Suppress("UNCHECKED_CAST")
        return entry.value as T
    }

    /** True when NO entry exists, or the existing entry is older than [ttlMs]. */
    suspend fun isStale(key: String, ttlMs: Long): Boolean {
        val fetchedAt = memory[key]?.fetchedAt
            ?: runCatching { dataStore.data.first()[longPreferencesKey(namespace("$key/at"))] }.getOrNull()
            ?: return true
        return System.currentTimeMillis() - fetchedAt > ttlMs
    }

    /**
     * Persists a fresh payload under [key]. [persistToDisk] = false keeps the
     * entry in the memory layer only (Search). The DataStore write runs on
     * the app scope — a failed cache write never fails the network result.
     */
    fun <T> put(key: String, value: T, serializer: KSerializer<T>, persistToDisk: Boolean = true) {
        val now = System.currentTimeMillis()
        memory[key] = MemoryEntry(value, now)
        if (!persistToDisk) return
        diskWrites.launch {
            runCatching {
                dataStore.edit { prefs ->
                    prefs[stringPreferencesKey(namespace(key))] = json.encodeToString(serializer, value)
                    prefs[longPreferencesKey(namespace("$key/at"))] = now
                }
            }
        }
    }

    /** List-flavoured convenience of [peek] (the catalog payloads are lists). */
    suspend fun <T> peekList(key: String, serializer: KSerializer<T>): List<T>? =
        peek(key, ListSerializer(serializer))

    /** List-flavoured convenience of [put]. */
    fun <T> putList(key: String, value: List<T>, serializer: KSerializer<T>, persistToDisk: Boolean = true) {
        put(key, value, ListSerializer(serializer), persistToDisk)
    }

    private fun logHit(layer: String, key: String, fetchedAt: Long) {
        if (BuildConfig.DEBUG) {
            Log.d(PERF_TAG, "cache HIT ($layer) key=$key ageMs=${System.currentTimeMillis() - fetchedAt}")
        }
    }

    private fun namespace(key: String) = "catalog_cache/$key"

    companion object {
        const val PERF_TAG = "MaveroPerf"

        /** Upcoming / Discover display-copy TTL (R5.1: 15–30 min window). */
        const val CATALOG_TTL_MS = 20L * 60 * 1000

        /** Search results: short, memory-only freshness. */
        const val SEARCH_TTL_MS = 30L * 1000
    }
}
