package com.mavero.app.feature.discover

import androidx.lifecycle.viewModelScope
import com.mavero.app.data.content.DiscoverGridQuery
import com.mavero.app.data.network.dto.VibeResponse
import kotlinx.coroutines.launch

internal const val VIBE_RAIL_MAX = 15

/** ROUND 3 (item 2) — the suggestion chips of the not-understood note (the
 *  web's DiscoverVibeBox EXAMPLES, mirrored). Shared with the explore
 *  grid's ask note (DiscoverFilterGridScreen). */
internal val VIBE_SUGGESTIONS = listOf(
    "dark thriller under 2 hours",
    "feel-good 90s comedy",
    "anime with a great villain",
    "slow-burn horror",
    "heist, but funny",
)

// ----------------------------------------------------------------------
// ROUND 3 — the SHARED vibe→query conversion, the web's honest guard in
// ONE place: the Discover rail (DiscoverViewModel.askAi) AND the explore
// grid (DiscoverFilterGridViewModel.askAi, item 9) never drift apart.
// ----------------------------------------------------------------------

/** A bare anime phrase — the one documented type-only pass (item 22). */
internal val VIBE_ANIME_PHRASE = Regex("\\banime\\b", RegexOption.IGNORE_CASE)

/**
 * The vibe response → the grid query, or null = NOT understood (the note +
 * the suggestion chips, never a grid call).
 *
 * The web's semantic check ([discoverVibeHasSemanticDimension] parity): a
 * TYPE-ONLY parse does NOT count — querying the grid with it dumps the
 * unfiltered popular catalog (the "anime returned Doomsday" bug).
 */
internal fun vibeToQuery(vibe: VibeResponse?, phrase: String): DiscoverGridQuery? {
    val filter = vibe?.filter
    val tokens = vibe?.understood.orEmpty().map { t -> t.label }
    val semantic = filter != null && (
        filter.genreIds.isNotEmpty() ||
            filter.excludeGenreIds.isNotEmpty() ||
            filter.keywordIds.isNotEmpty() ||
            filter.excludeKeywordIds.isNotEmpty() ||
            filter.yearFrom != null ||
            filter.yearTo != null ||
            filter.minRating != null ||
            filter.minVotes != null ||
            filter.maxVotes != null ||
            filter.runtimeMax != null ||
            filter.language != null
        )
    return when {
        vibe == null || filter == null -> null // request failed
        tokens.isEmpty() || !semantic -> {
            if (VIBE_ANIME_PHRASE.containsMatchIn(phrase)) {
                // The documented anime pass: type=anime IS a real narrowed
                // catalog in this app (the owner explicitly wants "anime"
                // to return anime titles).
                DiscoverGridQuery(type = DiscoverGridQuery.TYPE_ANIME)
            } else {
                null // genuinely not understood — the honest note
            }
        }
        else -> DiscoverGridQuery(
            type = filter.type.takeIf { it != DiscoverGridQuery.TYPE_ALL },
            genres = filter.genreIds,
            excludeGenres = filter.excludeGenreIds,
            keywords = filter.keywordIds,
            excludeKeywords = filter.excludeKeywordIds,
            yearFrom = filter.yearFrom,
            yearTo = filter.yearTo,
            minRating = filter.minRating,
            minVotes = filter.minVotes,
            maxVotes = filter.maxVotes,
            runtimeMax = filter.runtimeMax,
            language = filter.language,
            sort = filter.sort,
        )
    }
}

// ------------------------------------------------------------------
// AI Ask (vibe) — ROUND 2: the EXACT web semantics (item 16/22).
// ROUND 3 (item 2): when the parse is NOT understood the "Understood"
// labels are NEVER shown — the note + the suggestion chips only.
// ------------------------------------------------------------------

/**
 * The AI Ask row: POST /api/discover/vibe with the phrase, then the
 * returned filter is re-queried through /api/discover/filter and rendered
 * as a rail (12–15 cards + View all, item 16).
 *
 * THE ROUND-2 BUG (item 22, root cause): the endpoint answers a TYPE-ONLY
 * parse ("anime") with ok:true and an EMPTY filter — type:"all", every
 * list empty, understood:[] (verified live; the web calls this the
 * not-understood guard, `discoverVibeHasSemanticDimension` + the empty
 * tokens check in DiscoverVibeBox.ask). The old app never checked — it
 * built an EMPTY DiscoverGridQuery and queried the grid with it, which
 * returns the UNFILTERED popular catalog (Avengers: Doomsday & co) — the
 * exact titles the owner saw. The type was never dropped; the empty
 * filter was the bug. Fixed by replicating the web's guard EXACTLY:
 * understood empty OR no semantic dimension → the inline not-understood
 * note, NO grid call.
 *
 * The one documented pass: a bare ANIME phrase. The owner explicitly
 * wants "anime" to return anime titles, and type=anime IS a real
 * narrowed catalog in this app (verified live: it returns Spirited Away,
 * Demon Slayer, …) — unlike bare "movies"/"shows", which would dump the
 * whole catalog. Bare movie/shows phrases STAY not-understood.
 *
 * ROUND 3 (item 2, the contradictory UI): a not-understood parse no
 * longer keeps the server's `understood` labels — the sheet used to
 * print "Understood: Shows · Horror · Thriller…" AND "Couldn't read
 * that" together. The shared [vibeToQuery] helper now drives BOTH the
 * Discover rail and the explore grid (item 9).
 */
internal fun DiscoverViewModel.askAi(phraseRaw: String) {
    val phrase = phraseRaw.trim()
    if (phrase.length < 2) return
    val current = _state.value as? DiscoverState.Loaded ?: return
    _state.value = current.copy(vibe = VibeState(phrase = phrase, loading = true))
    viewModelScope.launch {
        val vibe = discoverRepository.vibe(phrase).getOrNull()
        val query = vibeToQuery(vibe, phrase)

        if (query == null) {
            // Not understood — ONLY the note + the suggestion chips (no
            // understood labels, no grid call).
            (_state.value as? DiscoverState.Loaded)?.let {
                _state.value = it.copy(
                    vibe = VibeState(phrase = phrase, tokens = emptyList(), failed = true),
                )
            }
            return@launch
        }

        val tokens = vibe?.understood.orEmpty().map { t -> t.label }
        val result = discoverRepository.discoverGrid(query).getOrNull()
        (_state.value as? DiscoverState.Loaded)?.let {
            _state.value = it.copy(
                vibe = VibeState(
                    phrase = phrase,
                    tokens = if (tokens.isEmpty()) tokensFor(query) else tokens,
                    cards = result?.items.orEmpty().map { item -> item.toCard() }.take(VIBE_RAIL_MAX),
                    query = query,
                    failed = result == null || result.items.isEmpty(),
                ),
            )
        }
    }
}

/** Honest token label for the app-side anime pass. */
internal fun tokensFor(query: DiscoverGridQuery): List<String> =
    query.type?.let { listOf(DiscoverGridQuery.typeLabel(it)) } ?: emptyList()
