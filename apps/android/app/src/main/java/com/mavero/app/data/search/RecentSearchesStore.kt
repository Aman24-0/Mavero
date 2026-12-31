package com.mavero.app.data.search

import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import javax.inject.Inject
import javax.inject.Singleton

/**
 * R3.3 (POLISH) — recent searches, LOCAL on this device (DataStore).
 *
 * Max 8 entries, most-recent first, deduplicated case-insensitively; a
 * search that produced results (the caller decides) is what gets recorded.
 * "Clear all" empties the list. No cloud sync — these are typed strings on
 * this device only.
 */
@Singleton
class RecentSearchesStore @Inject constructor(
    private val dataStore: DataStore<Preferences>,
) {

    private val key = stringPreferencesKey("search/recent")

    /** The stored recent queries, most recent first (max [MAX]). */
    val recent: Flow<List<String>> = dataStore.data.map { prefs ->
        prefs[key]
            ?.split('\n')
            ?.filter { it.isNotBlank() }
            .orEmpty()
            .take(MAX)
    }

    /** Records a query (dedup, most-recent-first, trimmed to [MAX]). */
    suspend fun record(query: String) {
        val trimmed = query.trim()
        if (trimmed.isEmpty()) return
        dataStore.edit { prefs ->
            val existing = prefs[key]
                ?.split('\n')
                ?.filter { it.isNotBlank() }
                .orEmpty()
            val updated = buildList {
                add(trimmed)
                addAll(existing.filter { !it.equals(trimmed, ignoreCase = true) })
            }.take(MAX)
            prefs[key] = updated.joinToString("\n")
        }
    }

    /** Removes one query (the row's explicit remove affordance). */
    suspend fun remove(query: String) {
        dataStore.edit { prefs ->
            val updated = prefs[key]
                ?.split('\n')
                ?.filter { it.isNotBlank() && !it.equals(query, ignoreCase = true) }
                .orEmpty()
            prefs[key] = updated.joinToString("\n")
        }
    }

    /** "Clear all" — empties the list. */
    suspend fun clearAll() {
        dataStore.edit { it.remove(key) }
    }

    companion object {
        const val MAX = 8
    }
}
