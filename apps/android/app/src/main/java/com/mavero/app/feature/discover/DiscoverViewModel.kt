package com.mavero.app.feature.discover

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.mavero.app.data.content.ContentRepository
import com.mavero.app.data.content.DiscoverGridQuery
import com.mavero.app.data.network.dto.DiscoverBatchResponse
import com.mavero.app.data.network.dto.DiscoverProviderDto
import com.mavero.app.data.network.dto.MediaListItemDto
import com.mavero.app.data.network.dto.VibeResponse
import com.mavero.app.data.progress.ProgressRepository
import com.mavero.app.ui.components.MediaCardData
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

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
    private val progressRepository: ProgressRepository,
) : ViewModel() {

    /** One of the fixed rails under the hero (the curated collections). */
    data class DiscoverRail(
        /** The collection id (grid prefill). */
        val id: String,
        val title: String,
        /** The small uppercase line above the title ("NOW IN CINEMAS"). */
        val eyebrow: String,
        val items: List<MediaCardData>,
        /** True when "View all" opens the filter grid pre-filled with collection=<id>. */
        val isCollection: Boolean = true,
    )

    /** One hero carousel slide. */
    data class HeroSlide(
        val card: MediaCardData,
        /** THEATRICAL / ONGOING / ENDED outlined chip (null = no chip). */
        val statusChip: String?,
        /** The raw DTO — the slide composes its meta line + rating from it. */
        val dto: MediaListItemDto,
    )

    /**
     * ROUND 2 — per-slide extras, fetched for the ACTIVE slide only and
     * cached by content id: the TMDB title LOGO (the hero's title, item 2)
     * and the REAL runtime from the detail payload (item 4 — the list
     * payload's runtime is the server's "Feature length" placeholder; the
     * detail carries "2h 34m" / "5 seasons").
     */
    data class HeroExtras(
        val logoUrl: String?,
        val runtime: String?,
    )

    /** One Continue Watching card (16:9, badge + thin progress bar). */
    data class ContinueCard(
        val id: String,
        val title: String,
        val backdropUrl: String,
        val posterUrl: String,
        /** "2h 24m left" (movies) / "S2 · E4 · 18m left" (episodes). */
        val badge: String,
        /** 0..1 — the white fill of the thin progress bar. */
        val progressFraction: Float,
        val type: String,
        val tmdbId: String,
        val season: Int?,
        val episode: Int?,
    )

    /** The AI Ask block below the ask row. */
    data class VibeState(
        val phrase: String,
        val loading: Boolean = false,
        /** The "I understood" labels from the vibe response. */
        val tokens: List<String> = emptyList(),
        val cards: List<MediaCardData> = emptyList(),
        /** The applied filter — "View all" opens the full grid with it (item 16). */
        val query: DiscoverGridQuery? = null,
        /**
         * True when the parse was NOT understood (the web's honest guard) or
         * the request failed — an inline note, never a dialog.
         */
        val failed: Boolean = false,
    )

    /** ROUND 2 (item 15) — the New-on-OTT rail's provider tabs + items. */
    data class OttRailState(
        /** The curated ~15 India OTT apps (the web's known-first ordering). */
        val providers: List<DiscoverProviderDto> = emptyList(),
        /** The selected tab (null = the mixed list). */
        val selected: DiscoverProviderDto? = null,
        val items: List<MediaCardData> = emptyList(),
        val loading: Boolean = false,
    )

    /** ROUND 2 (item 17) — the Running-in-Theatre rail's pagination state. */
    data class TheatreState(
        val items: List<MediaCardData> = emptyList(),
        val page: Int = 1,
        val hasNextPage: Boolean = false,
        val loadingMore: Boolean = false,
    )

    sealed interface DiscoverState {
        data object Loading : DiscoverState
        data object Error : DiscoverState
        data class Loaded(
            val hero: List<HeroSlide>,
            val continueWatching: List<ContinueCard>,
            /** "Running in Theatre" (paginated, item 17). */
            val theatre: TheatreState,
            /** "New on OTT" (provider tabs, item 15). */
            val ott: OttRailState,
            /** The curated collection rails, in the owner's fixed order. */
            val rails: List<DiscoverRail>,
            /** True while the background network refresh runs (pull-to-refresh). */
            val refreshing: Boolean = false,
            val vibe: VibeState? = null,
        ) : DiscoverState
    }

    /**
     * The filter sheet's pending selection (pre-filled from the last applied
     * filter, so reopening the sheet shows what is active).
     *
     * ROUND 3 (item 7) — the sheet carries the FULL server contract: rating,
     * year window, runtime ceiling, tags (keywords) and the OTT app. Item 6:
     * type=anime FORCES language="ja" (the sheet hides the language section
     * then — the app state and the server's forced-ja anime definition
     * agree); switching away from anime clears it.
     */
    data class FilterSheet(
        /** null = All. */
        val type: String? = null,
        val genres: Set<Int> = emptySet(),
        val language: String? = null,
        /** 0–10 — null = any (the sheet offers 6+ / 7+ / 8+). */
        val minRating: Double? = null,
        val yearFrom: Int? = null,
        val yearTo: Int? = null,
        /** 30–300 min ceiling (movies-only server-side — honest chips). */
        val runtimeMax: Int? = null,
        /** Verified TMDB keyword ids (DISCOVER_TAGS mirror). */
        val keywords: Set<Int> = emptySet(),
        /** The OTT app filter (a provider KEY from /api/discover/providers). */
        val providerKey: String? = null,
        val sort: String = DiscoverGridQuery.SORT_POPULARITY,
    ) {
        /** The active-filter count the filter button's badge shows. */
        val activeCount: Int
            get() = (if (type != null) 1 else 0) + genres.size + (if (language != null) 1 else 0) +
                (if (minRating != null) 1 else 0) +
                (if (yearFrom != null || yearTo != null) 1 else 0) +
                (if (runtimeMax != null) 1 else 0) +
                keywords.size + (if (providerKey != null) 1 else 0) +
                (if (sort != DiscoverGridQuery.SORT_POPULARITY) 1 else 0)

        /** The grid query Apply produces (null when nothing is set). */
        fun toQuery(): DiscoverGridQuery? =
            DiscoverGridQuery(
                type = type,
                genres = genres.toList(),
                language = language,
                minRating = minRating,
                yearFrom = yearFrom,
                yearTo = yearTo,
                runtimeMax = runtimeMax,
                keywords = keywords.toList(),
                provider = providerKey,
                sort = sort,
            ).takeIf { it.isNotEmpty }
    }

    private val _state = MutableStateFlow<DiscoverState>(DiscoverState.Loading)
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
    private var ottMixedItems: List<MediaCardData> = emptyList()

    /** The hero ids — removed from their source rails so nothing repeats. */
    private var heroIdCache: Set<String> = emptySet()

    init {
        load()
    }

    fun load() {
        val id = ++loadId
        viewModelScope.launch {
            // R5.1 phase 1 — paint the cached batch + rails RIGHT NOW (stale ok).
            // The Continue Watching rail is LOCAL data — always available.
            continueWatchingCache = buildContinueWatching()
            val cachedBatch = contentRepository.discoverBatchCache(ContentRepository.DISCOVER_BATCH_SECTIONS)
            val cachedCollections = COLLECTION_IDS.mapNotNull { cid ->
                contentRepository.collectionRailCache(cid)?.let { cid to it }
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
                val batch = async { contentRepository.discoverBatch(ContentRepository.DISCOVER_BATCH_SECTIONS) }
                val collections = COLLECTION_IDS.map { cid ->
                    async { cid to contentRepository.collectionRail(cid) }
                }.awaitAll().associate { (cid, result) -> cid to result.getOrDefault(emptyList()) }
                val providers = async { contentRepository.discoverProviders().getOrNull() }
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
        // (Explicit Pair list — no buildList destructuring, which the K2
        // compiler cannot infer here.)
        val heroCandidates = mutableListOf<Pair<MediaListItemDto, String>>()
        // 2 movies — theatre first, then fresh-on-OTT.
        theatre.filter { it.type == "movie" }.take(2).forEach { dto ->
            heroCandidates.add(dto to "theatre")
        }
        val movieCount = heroCandidates.count { it.second == "theatre" }
        newOtt.filter { it.type == "movie" }.take(2 - movieCount).forEach { dto ->
            heroCandidates.add(dto to "new-ott")
        }
        // 2 series.
        popularSeries.filter { it.type == "series" }.take(2).forEach { dto ->
            heroCandidates.add(dto to "new-ott")
        }
        // 1-2 anime (real isAnime rows only — cozy-anime-style collections
        // also carry non-anime animation; top-rated-anime is the honest source).
        topAnime.filter { it.isAnime == true }.take(2).forEach { dto ->
            heroCandidates.add(dto to "new-ott")
        }
        val heroSlides = heroCandidates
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

        // 1 — Running in Theatre (the rest of the theatre page, minus hero).
        val theatreRail = theatre.filterNot { it.id in heroIdCache }
        val theatreState = TheatreState(
            items = theatreRail.map { it.toCard() },
            page = 1,
            hasNextPage = batch.rails["theatre"]?.hasNextPage ?: false,
        )

        // 2 — New on OTT (mixed list = batch page minus hero; a selected tab
        // replaces the items through [selectOttProvider]).
        ottMixedItems = newOtt.filterNot { it.id in heroIdCache }.map { it.toCard() }
        val currentOtt = (_state.value as? DiscoverState.Loaded)?.ott ?: OttRailState()
        val ottState = OttRailState(
            providers = providers?.let { curateProviders(it) } ?: currentOtt.providers,
            selected = currentOtt.selected,
            items = if (currentOtt.selected != null) currentOtt.items else ottMixedItems,
            loading = currentOtt.loading,
        )

        // 3+ — the curated collections, in the owner's exact order.
        val rails = buildList {
            for (spec in RAILS) {
                val items = collectionItems[spec.id].orEmpty()
                if (items.isEmpty()) continue
                add(
                    DiscoverRail(
                        id = spec.id,
                        title = spec.title,
                        eyebrow = spec.eyebrow,
                        items = items.map { it.toCard() },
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
        progressRepository.localProgressRecords()
            .filter { it.completionState == "in_progress" && it.duration > 0.0 && it.currentTime > 30.0 }
            .groupBy { it.contentId }
            .map { group -> group.value.maxByOrNull { it.lastWatchedAt } ?: group.value.first() }
            .filter { it.duration > 0 && (it.currentTime / it.duration) < 0.95 }
            .sortedByDescending { it.lastWatchedAt }
            .take(CONTINUE_MAX)
            .map { record ->
                val secondsLeft = (record.duration - record.currentTime).coerceAtLeast(0.0)
                val left = formatLeft(secondsLeft)
                ContinueCard(
                    id = record.key,
                    title = record.snapshot.title,
                    backdropUrl = record.snapshot.backdrop ?: "",
                    posterUrl = record.snapshot.poster,
                    badge = if (record.season != null && record.episode != null) {
                        "S${record.season} · E${record.episode} · $left left"
                    } else {
                        "$left left"
                    },
                    progressFraction = if (record.duration > 0) {
                        (record.currentTime / record.duration).toFloat().coerceIn(0f, 1f)
                    } else {
                        0f
                    },
                    type = record.contentType,
                    tmdbId = record.contentId.substringAfterLast('-').ifBlank { record.contentId },
                    season = record.season,
                    episode = record.episode,
                )
            }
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
    // ROUND 2 — New on OTT provider tabs (item 15).
    // ------------------------------------------------------------------

    /**
     * Tapping a tab selects that OTT (the rail re-queries through the rail
     * endpoint's provider dimension); tapping the ALREADY-SELECTED tab again
     * deselects it — the rail returns to the mixed batch list.
     */
    fun selectOttProvider(provider: DiscoverProviderDto?) {
        val loaded = _state.value as? DiscoverState.Loaded ?: return
        if (provider == null || provider.key == loaded.ott.selected?.key) {
            _state.value = loaded.copy(
                ott = loaded.ott.copy(selected = null, items = ottMixedItems, loading = false),
            )
            return
        }
        _state.value = loaded.copy(ott = loaded.ott.copy(selected = provider, loading = true))
        viewModelScope.launch {
            val result = contentRepository.discoverRailPage(section = "new-ott", page = 1, provider = provider.key)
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
    fun loadMoreTheatre() {
        val loaded = _state.value as? DiscoverState.Loaded ?: return
        val theatre = loaded.theatre
        if (theatre.loadingMore || !theatre.hasNextPage) return
        val nextPage = theatre.page + 1
        _state.value = loaded.copy(theatre = theatre.copy(loadingMore = true))
        viewModelScope.launch {
            val result = contentRepository.discoverRailPage(section = "theatre", page = nextPage).getOrNull()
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
    fun askAi(phraseRaw: String) {
        val phrase = phraseRaw.trim()
        if (phrase.length < 2) return
        val current = _state.value as? DiscoverState.Loaded ?: return
        _state.value = current.copy(vibe = VibeState(phrase = phrase, loading = true))
        viewModelScope.launch {
            val vibe = contentRepository.vibe(phrase).getOrNull()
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
            val result = contentRepository.discoverGrid(query).getOrNull()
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
    private fun tokensFor(query: DiscoverGridQuery): List<String> =
        query.type?.let { listOf(DiscoverGridQuery.typeLabel(it)) } ?: emptyList()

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

    /** "2h 24m" / "18m" — the time-left label. */
    private fun formatLeft(seconds: Double): String {
        val totalMinutes = (seconds / 60.0).toInt()
        return when {
            totalMinutes >= 60 -> "${totalMinutes / 60}h ${totalMinutes % 60}m"
            totalMinutes > 0 -> "${totalMinutes}m"
            else -> "<1m"
        }
    }

    companion object {
        /** The hero carousel keeps 5-6 slides (2 movies + 2 series + 2 anime). */
        const val HERO_MAX = 6

        /** The continue-watching rail keeps at most 10 cards. */
        const val CONTINUE_MAX = 10

        /** The AI Ask rail shows at most 15 cards (item 16: at least 12-15). */
        const val VIBE_RAIL_MAX = 15

        /**
         * The 11 curated collection rails in the owner's EXACT order — every
         * id is a REAL DISCOVER_COLLECTIONS id (apps/web/src/lib/shared/
         * discover-taxonomy.ts); nothing invented. Titles/eyebrows mirror the
         * taxonomy's title + blurb verbatim. ROUND 2 (item 18) appends
         * space-opera / zombie-outbreak / courtroom-drama at the bottom.
         */
        val RAILS = listOf(
            RailSpec("slasher-nights", "Slasher nights", "KNIVES OUT, LIGHTS OFF."),
            RailSpec("heist-central", "Heist central", "PERFECT PLANS, MESSY GETAWAYS."),
            RailSpec("mind-bending-scifi", "Mind-bending sci-fi", "WATCH YOUR BRAIN UNTANGLE ITSELF."),
            RailSpec("feel-good-comedy", "Feel-good comedy", "WARM, FUNNY, NO HOMEWORK."),
            RailSpec("cozy-anime", "Cozy anime", "LOW STAKES, BIG FEELINGS."),
            RailSpec("one-man-army", "One-man army", "ONE AGAINST EVERYONE."),
            RailSpec("survival-night", "Survival night", "AGAINST THE ODDS, AGAINST THE CLOCK."),
            RailSpec("neo-noir-nights", "Neo-noir nights", "SMOKE, SECRETS, MORAL GREY."),
            RailSpec("space-opera", "Space opera", "GALACTIC SCALE, OPERATIC STAKES."),
            RailSpec("zombie-outbreak", "Zombie outbreak", "THE HORDE IS COMING."),
            RailSpec("courtroom-drama", "Courtroom drama", "OBJECTION SUSTAINED."),
        )
        val COLLECTION_IDS = RAILS.map { it.id }

        data class RailSpec(val id: String, val title: String, val eyebrow: String)

        /**
         * The provider curation — the web's EXACT known-first ordering
         * (DiscoverPage.applyOttProviders), sliced to 15 recognizable
         * India-relevant apps; the rest never make the tabs.
         */
        private val KNOWN_PROVIDER_KEYS = listOf(
            "netflix", "amazon-prime-video", "prime-video", "jiocinema", "jiohotstar",
            "hotstar", "sonyliv", "sony-liv", "zee5", "sunnxt", "sun-nxt", "mx-player",
            "aha", "hoichoi", "mubi", "lionsgate-play", "discovery-plus", "apple-tv", "apple-tv-plus",
        )

        fun curateProviders(list: List<DiscoverProviderDto>): List<DiscoverProviderDto> {
            val sorted = list.sortedWith(
                compareBy(
                    { p -> KNOWN_PROVIDER_KEYS.indexOf(p.key).let { if (it == -1) Int.MAX_VALUE else it } },
                    { p -> p.name.lowercase() },
                ),
            )
            return sorted.take(15)
        }
    }
}

/**
 * The hero slide's outlined status chip (THEATRICAL / ONGOING / ENDED).
 * Honest mapping: a MOVIE from the theatre (now-playing) section is
 * THEATRICAL; a series carries the REAL TMDB status (Returning Series →
 * ONGOING, Ended/Canceled → ENDED); anything else shows NO chip.
 */
fun MediaListItemDto.heroStatusChip(section: String): String? {
    val serverStatus = status
    return when {
        section == "theatre" && type == "movie" -> "THEATRICAL"
        serverStatus != null && serverStatus.contains("Returning", ignoreCase = true) -> "ONGOING"
        serverStatus != null && (serverStatus.contains("End", ignoreCase = true) || serverStatus.contains("Cancel", ignoreCase = true)) -> "ENDED"
        else -> null
    }
}

/**
 * The detail payload's REAL runtime ("2h 03m" / "5 seasons") — or null. The
 * LIST payload's runtime is the server's "Feature length" placeholder, which
 * must NEVER reach the UI (item 3/4), so only a non-blank, non-placeholder
 * string passes.
 */
fun String?.realRuntimeOrNull(): String? =
    this?.takeIf { it.isNotBlank() && !it.equals("Feature length", ignoreCase = true) }

/**
 * The logo endpoint's type vocabulary: movie | tv (anime movies are still
 * "movie"; series AND anime series are "tv").
 */
fun MediaListItemDto.logoApiType(): String = if (type == "series") "tv" else "movie"

/**
 * Shared mapper: a list item becomes a card with the canonical detail identity.
 * R1 ROOT-CAUSE FIX — `tmdbId` is the NUMERIC id (the prefixed server id is
 * what made the player and One Click answer 400); `id` stays the prefixed
 * server id (unique Lazy key).
 *
 * ROUND 2 (item 11/14) — the card meta line is "<year> · <TYPE WORD>" with
 * the REAL type word (Movie / Series / Anime Movie / Anime Series) — the
 * "Feature length" placeholder is GONE from cards.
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
    tagMeta = listOfNotNull(
        year.takeIf { it > 0 }?.toString(),
        typeWord(),
    ).joinToString("  ·  "),
    type = type,
    tmdbId = tmdbId,
    // ROUND 3 (item 8) — the surprise mini-sheet's blurb, free from the
    // list payload (no extra request).
    overview = description.takeIf { it.isNotBlank() },
)

/** The card's type word (item 14): Movie / Series / Anime Movie / Anime Series. */
fun MediaListItemDto.typeWord(): String = when {
    isAnime == true && type == "movie" -> "Anime Movie"
    isAnime == true -> "Anime Series"
    type == "series" -> "Series"
    else -> "Movie"
}

// ----------------------------------------------------------------------
// ROUND 3 — the SHARED vibe→query conversion, the web's honest guard in
// ONE place: the Discover rail (DiscoverViewModel.askAi) AND the explore
// grid (DiscoverFilterGridViewModel.askAi, item 9) never drift apart.
// ----------------------------------------------------------------------

/** A bare anime phrase — the one documented type-only pass (item 22). */
private val VIBE_ANIME_PHRASE = Regex("\\banime\\b", RegexOption.IGNORE_CASE)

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
