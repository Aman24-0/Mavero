package com.mavero.app.feature.discover

import androidx.lifecycle.viewModelScope
import com.mavero.app.data.network.dto.DiscoverProviderDto
import kotlinx.coroutines.launch

/**
 * The provider curation — the web's EXACT known-first ordering
 * (DiscoverPage.applyOttProviders), sliced to 15 recognizable
 * India-relevant apps; the rest never make the tabs.
 */
internal val KNOWN_PROVIDER_KEYS = listOf(
    "netflix", "amazon-prime-video", "prime-video", "jiocinema", "jiohotstar",
    "hotstar", "sonyliv", "sony-liv", "zee5", "sunnxt", "sun-nxt", "mx-player",
    "aha", "hoichoi", "mubi", "lionsgate-play", "discovery-plus", "apple-tv", "apple-tv-plus",
)

internal fun curateProviders(list: List<DiscoverProviderDto>): List<DiscoverProviderDto> {
    val sorted = list.sortedWith(
        compareBy(
            { p -> KNOWN_PROVIDER_KEYS.indexOf(p.key).let { if (it == -1) Int.MAX_VALUE else it } },
            { p -> p.name.lowercase() },
        ),
    )
    return sorted.take(15)
}

// ------------------------------------------------------------------
// ROUND 2 — New on OTT provider tabs (item 15).
// ------------------------------------------------------------------

/**
 * Tapping a tab selects that OTT (the rail re-queries through the rail
 * endpoint's provider dimension); tapping the ALREADY-SELECTED tab again
 * deselects it — the rail returns to the mixed batch list.
 */
internal fun DiscoverViewModel.selectOttProvider(provider: DiscoverProviderDto?) {
    val loaded = _state.value as? DiscoverState.Loaded ?: return
    if (provider == null || provider.key == loaded.ott.selected?.key) {
        _state.value = loaded.copy(
            ott = loaded.ott.copy(selected = null, items = ottMixedItems, loading = false),
        )
        return
    }
    _state.value = loaded.copy(ott = loaded.ott.copy(selected = provider, loading = true))
    viewModelScope.launch {
        val result = discoverRepository.discoverRailPage(section = "new-ott", page = 1, provider = provider.key)
        val fresh = _state.value as? DiscoverState.Loaded ?: return@launch
        if (fresh.ott.selected?.key != provider.key) return@launch // deselected meanwhile
        _state.value = fresh.copy(
            ott = fresh.ott.copy(
                items = result.getOrNull()?.items.orEmpty()
                    .filterNot { it.id in heroIdCache }
                    .map { it.toCard() },
                loading = false,
            ),
        )
    }
}

// ------------------------------------------------------------------
// ROUND 2 — Running in Theatre pagination (item 17).
// ------------------------------------------------------------------

/**
 * Appends the next theatre page when the rail's end scrolls into view.
 * Deduped against the hero AND everything already on screen. A failure
 * stops the auto-pagination (hasNextPage = false — no infinite retry
 * loop from the scroll trigger); "View all" still has the full section.
 */
internal fun DiscoverViewModel.loadMoreTheatre() {
    val loaded = _state.value as? DiscoverState.Loaded ?: return
    val theatre = loaded.theatre
    if (theatre.loadingMore || !theatre.hasNextPage) return
    val nextPage = theatre.page + 1
    _state.value = loaded.copy(theatre = theatre.copy(loadingMore = true))
    viewModelScope.launch {
        val result = discoverRepository.discoverRailPage(section = "theatre", page = nextPage).getOrNull()
        val fresh = _state.value as? DiscoverState.Loaded ?: return@launch
        if (fresh.theatre.page != theatre.page) return@launch // superseded
        if (result == null) {
            // Honest stop — the row keeps what it has (View all covers it).
            _state.value = fresh.copy(theatre = fresh.theatre.copy(loadingMore = false, hasNextPage = false))
            return@launch
        }
        val freshIds = fresh.theatre.items.map { it.id }.toSet()
        val added = result.items
            .filterNot { it.id in heroIdCache || it.id in freshIds }
            .map { it.toCard() }
        _state.value = fresh.copy(
            theatre = fresh.theatre.copy(
                items = fresh.theatre.items + added,
                page = result.page,
                hasNextPage = result.hasNextPage,
                loadingMore = false,
            ),
        )
    }
}
