package com.mavero.app.feature.discover

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.mavero.app.data.content.ContentRepository
import com.mavero.app.data.content.DiscoverGridQuery
import com.mavero.app.data.content.DiscoverRepository
import com.mavero.app.data.network.dto.DiscoverBatchResponse
import com.mavero.app.data.network.dto.DiscoverProviderDto
import com.mavero.app.data.network.dto.MediaListItemDto
import com.mavero.app.data.progress.ProgressRepository
import com.mavero.app.ui.components.MediaCardData
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * DISCOVER REBUILD (page 1) + ROUND 2 (owner device-test fixes) — the screen
 * state. Data comes ONLY from the real Discover V2 endpoints:
 *
 *  - ONE /api/discover/batch call (?sections=theatre,new-ott,popular-series,
 *    top-rated-anime). ROUND 2: `popular-series` + `top-rated-anime` join the
 *    batch so the HERO pool can mix TYPES (2 movies + 2 series + 2 anime,
 *    item 7) — they are HERO POOL ONLY, never rendered as rails.
 *  - ELEVEN /api/discover/filter?collection=<id>&rail=1 calls — the curated
 *    subgenre collections (slasher-nights … neo-noir-nights + the ROUND-2
 *    space-opera / zombie-outbreak / courtroom-drama rows, item 18).
 *  - ROUND 2 (item 15) — the New-on-OTT rail's OTT APP TABS:
 *    /api/discover/providers (curated to the recognizable India apps, the
 *    web's ordering) + /api/discover/rail?section=new-ott&provider=<key>
 *    (the rail endpoint's REAL provider dimension — the filter endpoint has
 *    none). Tapping the selected tab again deselects it (mixed list).
 *  - ROUND 2 (item 17) — "Running in Theatre" paginates through
 *    /api/discover/rail?section=theatre&page=N when the rail's end scrolls
 *    into view.
 *  - POST /api/discover/vibe for the AI Ask row. ROUND 2 (item 16/22) — the
 *    EXACT web semantics: a parse with NO semantic dimension (type alone) is
 *    NOT an understanding (the empty filter would dump the unfiltered popular
 *    catalog — the real cause of the "anime returned Doomsday" bug); the one
 *    documented pass is the bare ANIME phrase (type=anime IS a narrowed
 *    catalog in this app — verified live), which the owner explicitly wants
 *    to return anime titles.
 *
 * R5.1 SWR — cached batch + rails paint IMMEDIATELY, then the network
 * refresh runs; only a truly empty cache shows the skeleton. A rail that
 * returns empty (or fails) is HIDDEN — never an empty header. R6.2 —
 * pull-to-refresh re-runs the flow.
 */
@HiltViewModel
class DiscoverViewModel @Inject constructor(
    private val contentRepository: ContentRepository,
    internal val discoverRepository: DiscoverRepository,
    private val progressRepository: ProgressRepository,
) : ViewModel() {

    internal val _state = MutableStateFlow<DiscoverState>(DiscoverState.Loading)

    val state: StateFlow<DiscoverState> = _state.asStateFlow()

    private val _sheet = MutableStateFlow(FilterSheet())

    val sheet: StateFlow<FilterSheet> = _sheet.asStateFlow()

    /** ROUND 2 — the hero's per-slide logo + real runtime (item 2 / item 4). */
    private val _heroExtras = MutableStateFlow<Map<String, HeroExtras>>(emptyMap())

    val heroExtras: StateFlow<Map<String, HeroExtras>> = _heroExtras.asStateFlow()

    /** Stale-response guard (overlapping loads). */
    private var loadId = 0

    /** The last computed continue-watching cards (painted with the cached rails). */
    private var continueWatchingCache: List<ContinueCard> = emptyList()

    /** The mixed New-on-OTT list (batch page) — what the rail shows with no tab. */
    internal var ottMixedItems: List<MediaCardData> = emptyList()

    /** ROUND 4 (item 3) — the mixed list's hasNextPage (from the batch), so
     *  deselecting a provider tab restores the mixed rail's own paging. */
    internal var ottMixedHasNextPage: Boolean = false

    /** The hero ids — removed from their source rails so nothing repeats. */
    internal var heroIdCache: Set<String> = emptySet()

    /**
     * R6 (item 4) — the DAY the current hero lineup was picked (UTC epoch
     * day) and the pinned slide ids: a pull-to-refresh re-runs buildLoaded
     * with fresh server data, but within the SAME day the pinned ids keep
     * the lineup stable. A new epoch day re-picks from the reshuffled pools.
     */
    private var heroPinDay: Long = -1
    private var pinnedHeroIds: Set<String> = emptySet()

    init {
        load()
    }

    fun load() {
        val id = ++loadId
        viewModelScope.launch {
            // R5.1 phase 1 — paint the cached batch + rails RIGHT NOW (stale ok).
            // The Continue Watching rail is LOCAL data — always available.
            continueWatchingCache = buildContinueWatching()
            val cachedBatch = discoverRepository.discoverBatchCache(DiscoverRepository.DISCOVER_BATCH_SECTIONS)
            val cachedCollections = COLLECTION_IDS.mapNotNull { cid ->
                discoverRepository.collectionRailCache(cid)?.let { cid to it }
            }.toMap()
            if (cachedBatch != null) {
                _state.value = buildLoaded(batch = cachedBatch, collectionItems = cachedCollections, refreshing = true)
            } else {
                _state.value = DiscoverState.Loading
            }

            // Phase 2 — the network refresh: ONE batch + the collection rails
            // + the provider list, all in parallel (each collection is a small
            // rail=1 slice; providers are a tiny public endpoint).
            val (batchResult, collectionResults, providers) = coroutineScope {
                val batch = async { discoverRepository.discoverBatch(DiscoverRepository.DISCOVER_BATCH_SECTIONS) }
                val collections = COLLECTION_IDS.map { cid ->
                    async { cid to discoverRepository.collectionRail(cid) }
                }.awaitAll().associate { (cid, result) -> cid to result.getOrDefault(emptyList()) }
                val providers = async { discoverRepository.discoverProviders().getOrNull() }
                Triple(batch.await(), collections, providers.await())
            }
            if (id != loadId) return@launch

            when {
                batchResult.isSuccess -> {
                    // Fresh paint — also refresh the LOCAL continue-watching rail
                    // (the player may have advanced a title while we were away).
                    continueWatchingCache = buildContinueWatching()
                    _state.value = buildLoaded(
                        batch = batchResult.getOrThrow(),
                        collectionItems = collectionResults,
                        refreshing = false,
                        providers = providers,
                    )
                }
                // Refresh failed but a cached copy is on screen — keep it.
                cachedBatch != null -> (_state.value as? DiscoverState.Loaded)
                    ?.let { _state.value = it.copy(refreshing = false) }
                    ?: run { _state.value = DiscoverState.Error }
                else -> _state.value = DiscoverState.Error
            }
        }
    }

    /** Pull-to-refresh (R6.2) — the cached copy paints, the network refreshes. */
    fun refresh() = load()

    /**
     * Builds the page from the batch response + the collection rails:
     *   1 Running in Theatre (batch: theatre)   2 New on OTT (batch: new-ott)
     *   3 Slasher nights … 10 Neo-noir nights, then the ROUND-2 rows
     *     (Space opera / Zombie outbreak / Courtroom drama — item 18).
     * HERO (item 7): 2 movies (theatre → new-ott) + 2 series
     * (popular-series) + 2 anime (top-rated-anime), dedup by id, max 6 —
     * those ids are removed from their source rails so nothing repeats.
     * Empty/failed rails are hidden — never an empty header.
     */
    private fun buildLoaded(
        batch: DiscoverBatchResponse,
        collectionItems: Map<String, List<MediaListItemDto>>,
        refreshing: Boolean,
        providers: List<DiscoverProviderDto>? = null,
    ): DiscoverState.Loaded {
        val theatre = batch.rails["theatre"]?.items.orEmpty()
        val newOtt = batch.rails["new-ott"]?.items.orEmpty()
        val popularSeries = batch.rails["popular-series"]?.items.orEmpty()
        val topAnime = batch.rails["top-rated-anime"]?.items.orEmpty()

        // Hero pool — a TYPE mix (item 7): 2 movies, 2 series, 1-2 anime,
        // dedup by id, max 6. Slides carry their source section so the
        // status chip stays honest (movies from theatre = THEATRICAL).
        // R6 (item 4) — DAILY ROTATION: each candidate pool is shuffled with
        // today's deterministic seed BEFORE the take(2) — the same order all
        // day (stable across recompositions, pull-to-refresh and restarts;
        // see [dailySeed]), a new lineup at the UTC day boundary. The type
        // order and the 2+2+2 mix are unchanged, and the chosen ids are
        // pinned for the day below so a same-day refresh cannot churn them.
        // (Explicit Pair list — no buildList destructuring, which the K2
        // compiler cannot infer here.)
        val todaySeed = dailySeed()
        val heroCandidates = mutableListOf<Pair<MediaListItemDto, String>>()
        // 2 movies — theatre first, then fresh-on-OTT.
        dailyShuffled(theatre.filter { it.type == "movie" }, salt = 1).take(2).forEach { dto ->
            heroCandidates.add(dto to "theatre")
        }
        val movieCount = heroCandidates.count { it.second == "theatre" }
        dailyShuffled(newOtt.filter { it.type == "movie" }, salt = 2).take(2 - movieCount).forEach { dto ->
            heroCandidates.add(dto to "new-ott")
        }
        // 2 series.
        dailyShuffled(popularSeries.filter { it.type == "series" }, salt = 3).take(2).forEach { dto ->
            heroCandidates.add(dto to "new-ott")
        }
        // 1-2 anime (real isAnime rows only — cozy-anime-style collections
        // also carry non-anime animation; top-rated-anime is the honest source).
        dailyShuffled(topAnime.filter { it.isAnime == true }, salt = 4).take(2).forEach { dto ->
            heroCandidates.add(dto to "new-ott")
        }
        // Same-day refresh: the pinned ids lead; the reshuffled rest only
        // backfills ids the server dropped from page 1 mid-day.
        val reusePinned = todaySeed == heroPinDay && pinnedHeroIds.isNotEmpty()
        val orderedCandidates = if (reusePinned) {
            heroCandidates.filter { it.first.id in pinnedHeroIds }
                .ifEmpty { heroCandidates }
        } else {
            heroCandidates
        }
        val heroSlides = orderedCandidates
            .distinctBy { it.first.id }
            .take(HERO_MAX)
            .map { candidate ->
                HeroSlide(
                    card = candidate.first.toCard(),
                    statusChip = candidate.first.heroStatusChip(candidate.second),
                    dto = candidate.first,
                )
            }
        heroIdCache = heroSlides.map { it.dto.id }.toSet()
        heroPinDay = todaySeed
        pinnedHeroIds = heroIdCache

        // 1 — Running in Theatre (the rest of the theatre page, minus hero).
        val theatreRail = theatre.filterNot { it.id in heroIdCache }
        val theatreState = TheatreState(
            items = theatreRail.map { it.toCard() },
            page = 1,
            hasNextPage = batch.rails["theatre"]?.hasNextPage ?: false,
        )

        // 2 — New on OTT (mixed list = batch page minus hero; a selected tab
        // replaces the items through [selectOttProvider]). The mixed rail's
        // paging comes from the batch rail itself (item 3); a provider
        // session keeps ITS page/hasNextPage until deselect restores the
        // mixed paging.
        ottMixedItems = newOtt.filterNot { it.id in heroIdCache }.map { it.toCard() }
        ottMixedHasNextPage = batch.rails["new-ott"]?.hasNextPage ?: false
        val currentOtt = (_state.value as? DiscoverState.Loaded)?.ott ?: OttRailState()
        val ottState = OttRailState(
            providers = providers?.let { curateProviders(it) } ?: currentOtt.providers,
            selected = currentOtt.selected,
            items = if (currentOtt.selected != null) currentOtt.items else ottMixedItems,
            loading = currentOtt.loading,
            page = if (currentOtt.selected != null) currentOtt.page else 1,
            hasNextPage = if (currentOtt.selected != null) currentOtt.hasNextPage else ottMixedHasNextPage,
            loadingMore = false,
        )

        // 3+ — the curated collections, in the owner's exact order.
        // R6 (item 5) — each rail's item list is permuted with the SAME
        // daily seed (per-rail salt), AFTER the hero-id exclusion and BEFORE
        // the rail is built: every item is kept, only the order rotates —
        // stable within the day, a different order tomorrow. The theatre
        // rail, the New-on-OTT mixed list and the AI vibe rail keep their
        // server freshness order (they are the "new" rails).
        val rails = buildList {
            for (spec in RAILS) {
                val items = collectionItems[spec.id].orEmpty()
                if (items.isEmpty()) continue
                add(
                    DiscoverRail(
                        id = spec.id,
                        title = spec.title,
                        eyebrow = spec.eyebrow,
                        items = dailyShuffled(
                            items.filterNot { it.id in heroIdCache },
                            salt = spec.id.hashCode().toLong(),
                        ).map { it.toCard() },
                    )
                )
            }
        }

        return DiscoverState.Loaded(
            hero = heroSlides,
            continueWatching = continueWatchingCache,
            theatre = theatreState,
            ott = ottState,
            rails = rails,
            refreshing = refreshing,
            vibe = (_state.value as? DiscoverState.Loaded)?.vibe,
        )
    }

/**
 * Continue Watching (spec §3) — one card per TITLE from the LOCAL progress
 * records (guests included): in-progress only, newest watch first, 16:9
 * card with the time-left badge + thin white progress bar. Tap resumes
 * that title/episode in the player.
 */
    private suspend fun buildContinueWatching(): List<ContinueCard> = runCatching {
        buildContinueCards(progressRepository.localProgressRecords())
    }.getOrDefault(emptyList())

    /**
     * R6 — recomputes the LOCAL continue-watching rail when the screen
     * resumes (returning from the player changed the progress records).
     */
    fun onScreenResumed() {
        viewModelScope.launch { reloadContinueWatching() }
    }

    /** R6.2 — recomputes the LOCAL continue-watching rail. */
    suspend fun reloadContinueWatching() {
        val fresh = buildContinueWatching()
        if (fresh == continueWatchingCache) return
        continueWatchingCache = fresh
        val current = _state.value as? DiscoverState.Loaded ?: return
        _state.value = current.copy(continueWatching = fresh)
    }

    // ------------------------------------------------------------------
    // ROUND 2 — hero extras (logo + real runtime), fetched per ACTIVE slide.
    // ------------------------------------------------------------------

    /**
     * Fetches the active slide's TMDB title LOGO (item 2) + its REAL runtime
     * from the detail payload (item 4) — cached per content id, so flipping
     * back to a seen slide costs nothing.
     */
    fun loadHeroExtras(slide: HeroSlide) {
        val key = slide.dto.id
        if (_heroExtras.value.containsKey(key)) return
        viewModelScope.launch {
            val (logo, runtime) = coroutineScope {
                val logo = async {
                    contentRepository.contentLogo(slide.dto.tmdbId, slide.dto.logoApiType()).getOrNull()
                }
                val detail = async {
                    // The prefixed content id — the detail endpoint strips it.
                    contentRepository.content(slide.dto.type, slide.dto.id).getOrNull()
                }
                logo.await() to detail.await()?.runtime?.realRuntimeOrNull()
            }
            _heroExtras.value = _heroExtras.value + (key to HeroExtras(logoUrl = logo, runtime = runtime))
        }
    }

    // ------------------------------------------------------------------
    // Filter sheet
    // ------------------------------------------------------------------

    /** Sheet edits (chips) — never navigates on its own. */
    fun updateSheet(transform: (FilterSheet) -> FilterSheet) {
        _sheet.value = transform(_sheet.value)
    }

    /** The query the sheet's Apply opens (null when nothing is selected). */
    fun applySheet(): DiscoverGridQuery? = _sheet.value.toQuery()

    /**
     * ROUND 3 (item 13) — long-press on the filter button: EVERY active
     * filter dimension (type, genres, language, rating, year, runtime,
     * keywords, OTT app) resets. The sheet's prefill goes with it.
     */
    fun clearFilters() {
        _sheet.value = FilterSheet()
    }

    // ------------------------------------------------------------------
    // ROUND 3 (item 8) — the surprise mini-sheet's REAL runtime: the list
    // payload's runtime is the server's placeholder, so the sheet fetches
    // the cached detail (the SAME call the hero extras use) once per pick.
    // ------------------------------------------------------------------

    /** Per-pick real runtimes (keyed by the card id); blank = known-none. */
    private val _surpriseRuntime = MutableStateFlow<Map<String, String>>(emptyMap())

    val surpriseRuntime: StateFlow<Map<String, String>> = _surpriseRuntime.asStateFlow()

    private val surpriseRuntimeCache = HashMap<String, String>()

    /** Loads (and caches) the pick's real runtime from the detail payload. */
    fun loadSurpriseRuntime(pick: MediaCardData) {
        if (surpriseRuntimeCache.containsKey(pick.id)) return
        viewModelScope.launch {
            val runtime = contentRepository.content(pick.type, pick.id).getOrNull()
                ?.runtime?.realRuntimeOrNull().orEmpty()
            surpriseRuntimeCache[pick.id] = runtime
            if (runtime.isNotBlank()) {
                _surpriseRuntime.value = _surpriseRuntime.value + (pick.id to runtime)
            }
        }
    }

    /** Removes the vibe block. */
    fun clearVibe() {
        val current = _state.value as? DiscoverState.Loaded ?: return
        _state.value = current.copy(vibe = null)
    }

    /**
     * "Surprise me" — a random title from the loaded rails + hero. The pick
     * is PRESENTED in the mini sheet (item 20) — never auto-navigated.
     * Null when nothing is loaded yet (the button hides).
     */
    fun surpriseMe(): MediaCardData? {
        val loaded = _state.value as? DiscoverState.Loaded ?: return null
        val pool = buildList {
            loaded.hero.forEach { add(it.card) }
            addAll(loaded.theatre.items)
            addAll(loaded.ott.items)
            loaded.rails.forEach { addAll(it.items) }
        }
        return pool.randomOrNull()
    }

    companion object {
        /** The hero carousel keeps 5-6 slides (2 movies + 2 series + 2 anime). */
        const val HERO_MAX = 6

    }
}
