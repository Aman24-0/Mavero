package com.mavero.app.feature.discover

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.mavero.app.data.content.ContentRepository
import com.mavero.app.data.network.dto.MediaListItemDto
import com.mavero.app.ui.components.MediaCardData
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * R3.2 (POLISH) — the Discover screen's state, rebuilt like the web home.
 *
 * The discover endpoint is a ranked flat list per page, so the client keeps
 * the presentation honest:
 *  - the HERO CAROUSEL takes the top 3–5 items of page 1;
 *  - the rails below come from REAL pages of the SAME endpoint:
 *      page 1 (beyond the hero) → "Popular now"
 *      page 2                   → "More to explore"
 *      page 3                   → "Discover more"
 *    No section is invented — a rail only appears when its page actually
 *    returned items (a failed page 2/3 simply hides its rail; a failed
 *    page 1 is the Error state).
 *
 * R5.1 (POLISH) — STALE-WHILE-REVALIDATE: the cached pages (memory +
 * DataStore, 20 min display TTL) paint IMMEDIATELY on entry (with the
 * refreshing spinner), then the network refresh runs; only a truly empty
 * cache shows the skeleton. The Movies / TV Shows / Anime chips switch
 * {type} and reload. R6.2 — pull-to-refresh re-runs the same flow.
 */
@HiltViewModel
class DiscoverViewModel @Inject constructor(
    private val contentRepository: ContentRepository,
) : ViewModel() {

    /** One titled rail below the hero. */
    data class DiscoverRail(val title: String, val items: List<MediaCardData>)

    sealed interface DiscoverState {
        data object Loading : DiscoverState
        data object Error : DiscoverState
        data class Loaded(
            /** 3–5 hero carousel items (the top of the discover list). */
            val hero: List<MediaCardData>,
            val rails: List<DiscoverRail>,
            /** True while the background network refresh runs (pull-to-refresh). */
            val refreshing: Boolean = false,
        ) : DiscoverState
    }

    private val _state = MutableStateFlow<DiscoverState>(DiscoverState.Loading)
    val state: StateFlow<DiscoverState> = _state.asStateFlow()

    /** movie | series | anime — the discover endpoint's type path param. */
    private val _type = MutableStateFlow("movie")
    val type: StateFlow<String> = _type.asStateFlow()

    /** Stale-response guard (type switches can overlap loads). */
    private var loadId = 0

    init {
        load()
    }

    fun selectType(type: String) {
        if (_type.value == type) return
        _type.value = type
        load()
    }

    fun load() {
        val id = ++loadId
        val type = _type.value
        viewModelScope.launch {
            // R5.1 phase 1 — paint the cached pages RIGHT NOW (stale ok).
            val cached1 = contentRepository.discoverCache(type, 1)
            val cached2 = contentRepository.discoverCache(type, 2)
            val cached3 = contentRepository.discoverCache(type, 3)
            if (cached1 != null) {
                _state.value = buildLoaded(cached1, cached2.orEmpty(), cached3.orEmpty(), refreshing = true)
            } else {
                _state.value = DiscoverState.Loading
            }

            // Phase 2 — the network refresh (pages 1–3 in parallel; a failed
            // page 2/3 hides its rail, a failed page 1 falls back to cache).
            val (first, second, third) = coroutineScope {
                val p1 = async { contentRepository.discover(type, 1) }
                val p2 = async { contentRepository.discover(type, 2) }
                val p3 = async { contentRepository.discover(type, 3) }
                Triple(p1.await(), p2.await().getOrDefault(emptyList()), p3.await().getOrDefault(emptyList()))
            }
            // A newer load (type switch) supersedes this one.
            if (id != loadId) return@launch
            val fresh1 = first.getOrNull()
            when {
                fresh1 != null -> _state.value = buildLoaded(fresh1, second, third, refreshing = false)
                // Refresh failed but the cached copy is on screen — keep it.
                cached1 != null -> (_state.value as? DiscoverState.Loaded)
                    ?.let { _state.value = it.copy(refreshing = false) }
                    ?: run { _state.value = DiscoverState.Error }
                else -> _state.value = DiscoverState.Error
            }
        }
    }

    /** Pull-to-refresh (R6.2) — the cached copy paints, the network refreshes. */
    fun refresh() {
        load()
    }

    private fun buildLoaded(
        page1: List<MediaListItemDto>,
        page2: List<MediaListItemDto>,
        page3: List<MediaListItemDto>,
        refreshing: Boolean,
    ): DiscoverState.Loaded {
        val cards1 = page1.map { it.toCard() }
        val hero = cards1.take(HERO_COUNT)
        val popular = cards1.drop(HERO_COUNT)
        val rails = buildList {
            if (popular.isNotEmpty()) add(DiscoverRail("Popular now", popular))
            val more = page2.map { it.toCard() }
            if (more.isNotEmpty()) add(DiscoverRail("More to explore", more))
            val extra = page3.map { it.toCard() }
            if (extra.isNotEmpty()) add(DiscoverRail("Discover more", extra))
        }
        return DiscoverState.Loaded(hero = hero, rails = rails, refreshing = refreshing)
    }

    private companion object {
        /** The hero carousel keeps 3–5 items (the top of the list). */
        const val HERO_COUNT = 4
    }
}

/**
 * Shared mapper: a list item becomes a card with the canonical detail identity.
 * R1 ROOT-CAUSE FIX — `tmdbId` is the NUMERIC id (the prefixed server id is
 * what made the player and One Click answer 400); `id` stays the prefixed
 * server id (unique Lazy key).
 */
fun MediaListItemDto.toCard(): MediaCardData = MediaCardData(
    id = id,
    title = title,
    posterUrl = poster,
    // R5.3 — rail cards (≈116 dp) decode the small variant when present.
    posterSmall = posterSmall ?: "",
    backdropUrl = backdrop,
    meta = listOfNotNull(
        year.takeIf { it > 0 }?.toString(),
        rating.takeIf { it > 0.0 }?.let { String.format(java.util.Locale.ROOT, "%.1f", it) },
    ).joinToString("  ·  ").takeIf { it.isNotBlank() },
    type = type,
    tmdbId = tmdbId,
)
