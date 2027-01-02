package com.mavero.app.feature.upcoming

import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import javax.inject.Inject
import javax.inject.Singleton

/**
 * UPCOMING REBUILD — the "Remind me" store (device-local), the Android
 * mirror of the web's `$lib/client/upcoming-reminders.svelte.ts`.
 *
 * A bell on every Upcoming card toggles a reminder for that title. The list
 * lives in the app DataStore under "upcoming/reminders" as ONE JSON string —
 * NO account, NOTHING is ever sent to a server. Shape per entry:
 * { id, title, date, poster, type, at, announcedAt? }, cap ~200 (oldest
 * dropped), entries older than 60 days pruned on every read/write.
 *
 * The once-per-entry announcement ("<Title> is out today"): a reminder whose
 * release date is TODAY or passed within the last [ANNOUNCE_GRACE_DAYS] days
 * and that was never announced is DUE — [consumeDueAnnouncements] marks every
 * due entry announcedAt in the same list (a reminder can never nag twice)
 * and returns them for the caller's banner.
 */
@Serializable
data class UpcomingReminder(
    /** The Upcoming EVENT id ("series-117488-s4e7", "movie-1528042", …). */
    val id: String,
    val title: String,
    /** ISO date (YYYY-MM-DD) of the release. */
    val date: String,
    val poster: String,
    /** movie | series | anime */
    val type: String,
    /** Saved-at epoch ms. */
    val at: Long,
    /** Epoch ms of the "out today" announcement (null = never announced). */
    val announcedAt: Long? = null,
)

@Singleton
class UpcomingRemindersStore @Inject constructor(
    private val dataStore: DataStore<Preferences>,
    private val json: Json,
) {

    private val key = stringPreferencesKey("upcoming/reminders")

    /** The pruned reminder list, oldest save first. */
    val reminders: Flow<List<UpcomingReminder>> = dataStore.data.map { prefs ->
        prefs[key]?.let(::decode).orEmpty()
    }

    /** One reminder id set — cheap re-derivation for the card bells. */
    fun remindedIds(list: List<UpcomingReminder>): Set<String> =
        list.mapTo(HashSet()) { it.id }

    /**
     * Toggle the reminder for a title (the card bell). Removing drops the
     * entry; re-adding a previously announced id starts a FRESH entry — a
     * re-reminder for the same release day should announce again (the web's
     * rule).
     */
    suspend fun toggle(entry: UpcomingReminder) {
        dataStore.edit { prefs ->
            val list = prefs[key]?.let(::decode).orEmpty().toMutableList()
            val existing = list.indexOfFirst { it.id == entry.id }
            if (existing >= 0) {
                list.removeAt(existing)
            } else {
                list.add(entry.copy(announcedAt = null))
            }
            prefs[key] = encode(list)
        }
    }

    /** Removes EVERY reminder from this device. */
    suspend fun clearAll() {
        dataStore.edit { it.remove(key) }
    }

    /**
     * The once-per-open announcement pass: every reminder whose release date
     * is TODAY or slipped past within [ANNOUNCE_GRACE_DAYS] days and that was
     * never announced is marked announcedAt (one-shot, even beyond [limit])
     * and returned, newest release first, capped at [limit].
     */
    suspend fun consumeDueAnnouncements(
        todayDate: String,
        graceDays: Int = ANNOUNCE_GRACE_DAYS,
        limit: Int = ANNOUNCE_LIMIT,
    ): List<UpcomingReminder> {
        val list = decode(dataStore.data.first()[key] ?: return emptyList())
        if (list.isEmpty()) return emptyList()
        val now = System.currentTimeMillis()
        val due = mutableListOf<UpcomingReminder>()
        val updated = list.map { reminder ->
            if (reminder.announcedAt != null) return@map reminder
            val diff = utcDayDiff(reminder.date, todayDate)
            if (diff in -graceDays..0) {
                val marked = reminder.copy(announcedAt = now)
                due.add(marked)
                marked
            } else {
                reminder
            }
        }
        if (due.isEmpty()) return emptyList()
        dataStore.edit { prefs -> prefs[key] = encode(updated) }
        // Announce the most urgent first (release date, then latest saved).
        return due.sortedWith(
            compareByDescending<UpcomingReminder> { it.date }.thenByDescending { it.at },
        ).take(limit)
    }

    // ------------------------------------------------------------------
    // storage — validate + prune on every read/write (best-effort by
    // design: a corrupt payload degrades to an empty list, never a crash).
    // ------------------------------------------------------------------

    private fun decode(raw: String): List<UpcomingReminder> = runCatching {
        json.decodeFromString(ListSerializer(UpcomingReminder.serializer()), raw)
    }.getOrDefault(emptyList())
        .mapNotNull(::validate)
        .let(::prune)

    private fun encode(list: List<UpcomingReminder>): String =
        runCatching {
            json.encodeToString(ListSerializer(UpcomingReminder.serializer()), prune(list))
        }.getOrDefault("")

    private fun validate(entry: UpcomingReminder): UpcomingReminder? {
        if (entry.id.isEmpty() || entry.id.length > 60) return null
        if (entry.title.isEmpty() || entry.title.length > 200) return null
        if (!Regex("^\\d{4}-\\d{2}-\\d{2}$").matches(entry.date)) return null
        if (entry.type != "movie" && entry.type != "series" && entry.type != "anime") return null
        // TTL prune — saved more than 60 days ago drops on read/write.
        if (System.currentTimeMillis() - entry.at > REMINDERS_TTL_MS) return null
        return entry
    }

    /** TTL prune + cap with oldest-dropped eviction, oldest save first. */
    private fun prune(list: List<UpcomingReminder>): List<UpcomingReminder> =
        list.sortedBy { it.at }.takeLast(REMINDERS_CAP)

    companion object {
        /** Cap + oldest-dropped eviction (the spec: ~200 entries). */
        const val REMINDERS_CAP = 200

        /** Entries older than this are pruned on every read/write (60 days). */
        const val REMINDERS_TTL_MS = 60L * 24 * 60 * 60 * 1000

        /** A release that passed within the last N days is still announced. */
        const val ANNOUNCE_GRACE_DAYS = 3

        /** Never fire more than this many banners in one open. */
        const val ANNOUNCE_LIMIT = 3
    }
}
