package com.mavero.app.feature.discover

import java.time.LocalDate
import java.time.ZoneOffset

/**
 * R6 (POLISH) — DAILY DETERMINISTIC SHUFFLE (the app-side twin of the web's
 * hero-select.ts 24 h bucket): the Discover hero lineup and the 11 curated
 * rails rotate ONCE A DAY with no server change.
 *
 * How the seed works:
 *   seed = LocalDate.now(ZoneOffset.UTC).toEpochDay()
 *   rng  = java.util.Random(seed * 31 + salt)   // explicit seed — never the
 *                                                // unseeded kotlin.random
 * `toEpochDay()` is a single integer that increments at the UTC day
 * boundary, so the SAME day always constructs the SAME Random → the SAME
 * Fisher–Yates permutation → the same order for the whole day (across
 * recompositions, pull-to-refresh and app restarts). At midnight UTC the
 * integer moves by one → a brand-new permutation, i.e. "a new day gives a
 * different order". The per-call [salt] (e.g. a rail id's hash) gives each
 * rail its own permutation while staying derived from the same daily seed.
 */
internal fun dailySeed(): Long = LocalDate.now(ZoneOffset.UTC).toEpochDay()

/**
 * A NEW list, deterministically permuted with today's seed (+ [salt]):
 * Fisher–Yates with java.util.Random — explicit, day-stable, O(n). The
 * input is never mutated (shuffle-in-place on a copy); all items are kept,
 * order is the only thing that changes.
 */
internal fun <T> dailyShuffled(items: List<T>, salt: Long = 0L): List<T> {
    if (items.size < 2) return items
    val copy = items.toMutableList()
    val rng = java.util.Random(dailySeed() * 31L + salt)
    for (i in copy.size - 1 downTo 1) {
        val j = rng.nextInt(i + 1)
        val tmp = copy[i]
        copy[i] = copy[j]
        copy[j] = tmp
    }
    return copy
}
