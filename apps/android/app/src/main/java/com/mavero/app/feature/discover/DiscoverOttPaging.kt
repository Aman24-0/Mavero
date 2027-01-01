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
// ROUND 2 — New on OTT provider tabs (item 15) + ROUND 4 — the rail's
// own pagination (item 3).
// ------------------------------------------------------------------

/**
 * Tapping a tab selects that OTT (the rail re-queries through the rail
 * endpoint's provider dimension); tapping the ALREADY-SELECTED tab again
 * deselects it — the rail returns to the mixed batch list. The provider
 * session starts a NEW page-1 (item 3) — the rail paginates inside it
 * through [loadMoreOtt]; deselect restores the mixed list's own paging.
 */
internal fun DiscoverViewModel.selectOttProvider(provider: DiscoverProviderDto?) {
    val loaded = _state.value as? DiscoverState.Loaded ?: return
    if (provider == null || provider.key == loaded.ott.selected?.key) {
        _state.value = loaded.copy(
            ott = loaded.ott.copy(
                selected = null,
                items = ottMixedItems,
                loading = false,
                page = 1,
                hasNextPage = ottMixedHasNextPage,
                loadingMore = false,
            ),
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
                page = 1,
                hasNextPage = result.getOrNull()?.hasNextPage ?: false,
                loadingMore = false,
            ),
        )
    }
}

/**
 * ROUND 4 (item 3) — appends the next New-on-OTT page when the rail's end
 * scrolls into view — WITH or WITHOUT a selected provider tab (the rail
 * endpoint pages both the same way; verified live: 10 items/page +
 * hasNextPage). Deduped against what is on screen AND the hero. A failure
 * or an empty page stops the auto-pagination (no infinite retry loop from
 * the trigger); "View all" still has the full section.
 */
internal fun DiscoverViewModel.loadMoreOtt() {
    val loaded = _state.value as? DiscoverState.Loaded ?: return
    val ott = loaded.ott
    if (ott.loading || ott.loadingMore || !ott.hasNextPage) return
    val providerKey = ott.selected?.key
    val nextPage = ott.page + 1
    _state.value = loaded.copy(ott = ott.copy(loadingMore = true))
    viewModelScope.launch {
        val result = discoverRepository.discoverRailPage(section = "new-ott", page = nextPage, provider = providerKey).getOrNull()
        val fresh = _state.value as? DiscoverState.Loaded ?: return@launch
        // Superseded — the provider changed / a refresh rebuilt the state
        // while the fetch ran (both reset loadingMore; the captured page
        // must still match).
        if (fresh.ott.page != ott.page || !fresh.ott.loadingMore) return@launch
        if (result == null || result.items.isEmpty()) {
            _state.value = fresh.copy(ott = fresh.ott.copy(loadingMore = false, hasNextPage = false))
            return@launch
        }
        val freshIds = fresh.ott.items.map { it.id }.toSet()
        val added = result.items
            .filterNot { it.id in freshIds || it.id in heroIdCache }
            .map { it.toCard() }
        _state.value = fresh.copy(
            ott = fresh.ott.copy(
                items = fresh.ott.items + added,
                page = result.page,
                hasNextPage = result.hasNextPage,
                loadingMore = false,
            ),
        )
    }
}

// ------------------------------------------------------------------
// ROUND 4 (item 3) — EVERY rail paginates: the 11 curated collection
// rails load their next pages through the non-rail filter endpoint.
// ------------------------------------------------------------------

/**
 * Appends the next page of ONE collection rail (the trigger carries the
 * rail id). The initial rail=1 slice is page 1; this fetches
 * /api/discover/filter?collection=<id>&page=N, appends + dedups by id,
 * and stops at hasNextPage=false or an empty page (the endpoint can
 * honestly return an empty merge page — the stop is the contract). A
 * failure stops the auto-pagination too; "View all" still has the full
 * preset.
 */
internal fun DiscoverViewModel.loadMoreRail(railId: String) {
    val loaded = _state.value as? DiscoverState.Loaded ?: return
    val rail = loaded.rails.firstOrNull { it.id == railId } ?: return
    if (rail.loadingMore || !rail.hasNextPage) return
    val nextPage = rail.page + 1
    setRailState(railId) { it.copy(loadingMore = true) }
    viewModelScope.launch {
        val result = discoverRepository.collectionRailPage(railId, nextPage).getOrNull()
        val fresh = _state.value as? DiscoverState.Loaded ?: return@launch
        val current = fresh.rails.firstOrNull { it.id == railId } ?: return@launch
        if (current.page != rail.page || !current.loadingMore) return@launch // superseded
        if (result == null || result.items.isEmpty()) {
            setRailState(railId) { it.copy(loadingMore = false, hasNextPage = false) }
            return@launch
        }
        val freshIds = current.items.map { it.id }.toSet()
        val added = result.items
            .filterNot { it.id in freshIds || it.id in heroIdCache }
            .map { it.toCard() }
        setRailState(railId) {
            it.copy(
                items = it.items + added,
                page = result.page,
                hasNextPage = result.hasNextPage,
                loadingMore = false,
            )
        }
    }
}

/** Replaces one collection rail's state in place (the list keeps its order). */
private fun DiscoverViewModel.setRailState(railId: String, transform: (DiscoverRail) -> DiscoverRail) {
    val loaded = _state.value as? DiscoverState.Loaded ?: return
    _state.value = loaded.copy(
        rails = loaded.rails.map { if (it.id == railId) transform(it) else it },
    )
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
