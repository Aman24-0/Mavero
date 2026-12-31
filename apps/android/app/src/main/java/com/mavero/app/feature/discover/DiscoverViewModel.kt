package com.mavero.app.feature.discover

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.mavero.app.data.content.ContentRepository
import com.mavero.app.data.content.DiscoverGridQuery
import com.mavero.app.data.network.dto.DiscoverBatchResponse
import com.mavero.app.data.network.dto.MediaListItemDto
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
 * DISCOVER REBUILD (page 1 of the page-by-page polish) — the screen state for
 * the approved mockup layout. Data comes ONLY from the real Discover V2
 * endpoints:
 *
 *  - ONE /api/discover/batch call (?sections=theatre,new-ott) — "Running in
 *    Theatre" (TMDB now-playing) + "New on OTT", cross-rail deduped
 *    server-side. The HERO slides are derived from the top of those two rails
 *    (dedup by id across slides) — zero extra requests.
 *  - EIGHT /api/discover/filter?collection=<id>&rail=1 calls — the curated
 *    subgenre collections (slasher-nights … neo-noir-nights), page-1
 *    rail-sized slices through the SAME filter pipeline the web uses.
 *  - POST /api/discover/vibe for the AI Ask row; the returned filter is
 *    re-queried through /api/discover/filter and rendered as a rail below.
 *
 * R5.1 SWR — the cached batch + cached collection rails paint IMMEDIATELY on
 * entry (stale is fine), then the network refresh runs; only a truly empty
 * cache shows the skeleton. A rail that returns empty (or fails) is HIDDEN —
 * never an empty header. R6.2 — pull-to-refresh re-runs the same flow.
 */
@HiltViewModel
class DiscoverViewModel @Inject constructor(
    private val contentRepository: ContentRepository,
    private val progressRepository: ProgressRepository,
) : ViewModel() {

    /** One of the 10 fixed rails under the hero. */
    data class DiscoverRail(
        /** Batch section id ("theatre"/"new-ott") or collection id (grid prefill). */
        val id: String,
        val title: String,
        /** The small uppercase line above the title ("NOW IN CINEMAS"). */
        val eyebrow: String,
        val items: List<MediaCardData>,
        /** True when "View all" opens the filter grid pre-filled with collection=<id>. */
        val isCollection: Boolean,
        /** True when "View all" opens the rail-paged grid (theatre / new-ott). */
        val isSection: Boolean = false,
    )

    /** One hero carousel slide. */
    data class HeroSlide(
        val card: MediaCardData,
        /** THEATRICAL / ONGOING / ENDED outlined chip (null = no chip). */
        val statusChip: String?,
        /** The raw DTO — the slide composes its meta line (type · genre · runtime · year) + rating from it. */
        val dto: MediaListItemDto,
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

    /** The AI Ask block below the filter row. */
    data class VibeState(
        val phrase: String,
        val loading: Boolean = false,
        /** The "I understood" labels from the vibe response. */
        val tokens: List<String> = emptyList(),
        val cards: List<MediaCardData> = emptyList(),
        /** Honest failure ("couldn't read that mood") — shown inline, never a dialog. */
        val failed: Boolean = false,
    )

    sealed interface DiscoverState {
        data object Loading : DiscoverState
        data object Error : DiscoverState
        data class Loaded(
            val hero: List<HeroSlide>,
            val continueWatching: List<ContinueCard>,
            val rails: List<DiscoverRail>,
            /** True while the background network refresh runs (pull-to-refresh). */
            val refreshing: Boolean = false,
            val vibe: VibeState? = null,
        ) : DiscoverState
    }

    /**
     * The filter sheet's pending selection (pre-filled from the last applied
     * filter, so reopening the sheet shows what is active).
     */
    data class FilterSheet(
        /** null = All. */
        val type: String? = null,
        val genres: Set<Int> = emptySet(),
        val language: String? = null,
        val sort: String = DiscoverGridQuery.SORT_POPULARITY,
    ) {
        /** The active-filter count the filter button's badge shows. */
        val activeCount: Int
            get() = (if (type != null) 1 else 0) + genres.size + (if (language != null) 1 else 0) +
                (if (sort != DiscoverGridQuery.SORT_POPULARITY) 1 else 0)

        /** The grid query Apply produces (null when nothing is set). */
        fun toQuery(): DiscoverGridQuery? =
            DiscoverGridQuery(type = type, genres = genres.toList(), language = language, sort = sort)
                .takeIf { it.isNotEmpty }
    }

    private val _state = MutableStateFlow<DiscoverState>(DiscoverState.Loading)
    val state: StateFlow<DiscoverState> = _state.asStateFlow()

    private val _sheet = MutableStateFlow(FilterSheet())
    val sheet: StateFlow<FilterSheet> = _sheet.asStateFlow()

    /** Stale-response guard (overlapping loads). */
    private var loadId = 0

    /** The last computed continue-watching cards (painted with the cached rails). */
    private var continueWatchingCache: List<ContinueCard> = emptyList()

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

            // Phase 2 — the network refresh: ONE batch + 8 collection rails,
            // all in parallel (each collection is a small rail=1 slice).
            val (batchResult, collectionResults) = coroutineScope {
                val batch = async { contentRepository.discoverBatch(ContentRepository.DISCOVER_BATCH_SECTIONS) }
                val collections = COLLECTION_IDS.map { cid ->
                    async { cid to contentRepository.collectionRail(cid) }
                }.awaitAll().associate { (cid, result) -> cid to result.getOrDefault(emptyList()) }
                batch.await() to collections
            }
            if (id != loadId) return@launch

            when {
                batchResult.isSuccess -> {
                    // Fresh paint — also refresh the LOCAL continue-watching rail
                    // (the player may have advanced a title while we were away).
                    continueWatchingCache = buildContinueWatching()
                    _state.value = buildLoaded(batch = batchResult.getOrThrow(), collectionItems = collectionResults, refreshing = false)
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
     * Builds the page from the batch response + the collection rails, in the
     * EXACT owner-approved order ("2 + 8", one of them anime):
     *   1 Running in Theatre (batch: theatre)   2 New on OTT (batch: new-ott)
     *   3 Slasher nights … 10 Neo-noir nights (the curated collections).
     * Hero slides = the top of theatre + new-ott (dedup by id, 3–5 slides);
     * those ids are removed from their source rail so nothing repeats on
     * screen. Empty/failed rails are hidden — never an empty header.
     */
    private fun buildLoaded(
        batch: DiscoverBatchResponse,
        collectionItems: Map<String, List<MediaListItemDto>>,
        refreshing: Boolean,
    ): DiscoverState.Loaded {
        val theatre = batch.rails["theatre"]?.items.orEmpty()
        val newOtt = batch.rails["new-ott"]?.items.orEmpty()

        // Hero: the top items of the data, dedup by id, 3–5 slides. Slides
        // carry their source section so the status chip stays honest.
        val heroSlides = buildList {
            theatre.forEach { dto -> add(dto to "theatre") }
            newOtt.forEach { dto -> add(dto to "new-ott") }
        }.distinctBy { (dto, _) -> dto.id }
            .take(HERO_MAX)
            .map { (dto, section) ->
                HeroSlide(card = dto.toCard(), statusChip = dto.heroStatusChip(section), dto = dto)
            }
        val heroIds = heroSlides.map { it.card.id }.toSet()

        val rails = buildList {
            // 1 — Running in Theatre (the rest of the theatre page, minus hero).
            val theatreRail = theatre.filterNot { it.id in heroIds }
            if (theatreRail.isNotEmpty()) {
                add(
                    DiscoverRail(
                        id = "theatre",
                        title = "Running in Theatre",
                        eyebrow = "NOW IN CINEMAS",
                        items = theatreRail.map { it.toCard() },
                        isCollection = false,
                        isSection = true,
                    )
                )
            }
            // 2 — New on OTT (minus hero).
            val ottRail = newOtt.filterNot { it.id in heroIds }
            if (ottRail.isNotEmpty()) {
                add(
                    DiscoverRail(
                        id = "new-ott",
                        title = "New on OTT",
                        eyebrow = "FRESH THIS WEEK",
                        items = ottRail.map { it.toCard() },
                        isCollection = false,
                        isSection = true,
                    )
                )
            }
            // 3–10 — the curated collections, in the owner's exact order.
            for (spec in RAILS) {
                val items = collectionItems[spec.id].orEmpty()
                if (items.isEmpty()) continue
                add(
                    DiscoverRail(
                        id = spec.id,
                        title = spec.title,
                        eyebrow = spec.eyebrow,
                        items = items.map { it.toCard() },
                        isCollection = true,
                    )
                )
            }
        }

        return DiscoverState.Loaded(
            hero = heroSlides,
            continueWatching = continueWatchingCache,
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
    // Filter sheet
    // ------------------------------------------------------------------

    /** Sheet edits (chips) — never navigates on its own. */
    fun updateSheet(transform: (FilterSheet) -> FilterSheet) {
        _sheet.value = transform(_sheet.value)
    }

    /** The query the sheet's Apply opens (null when nothing is selected). */
    fun applySheet(): DiscoverGridQuery? = _sheet.value.toQuery()

    /**
     * The type chips (All · Movies · Shows · Anime): All clears the pending
     * filter (stays on the rails); a type chip opens the grid pre-filtered —
     * the SAME web rule that a non-`all` type is an ACTIVE filter.
     */
    fun typeChipQuery(type: String?): DiscoverGridQuery? {
        if (type == null) {
            _sheet.value = FilterSheet()
            return null
        }
        _sheet.value = FilterSheet(type = type)
        return DiscoverGridQuery(type = type)
    }

    // ------------------------------------------------------------------
    // AI Ask (vibe)
    // ------------------------------------------------------------------

    /**
     * The AI Ask row: POST /api/discover/vibe with the phrase, then the
     * returned filter is re-queried through /api/discover/filter and rendered
     * as a rail below the rows (the web's pattern — the filter state becomes
     * the grid's). Failures are honest inline states, never dialogs.
     */
    fun askAi(phraseRaw: String) {
        val phrase = phraseRaw.trim()
        if (phrase.length < 2) return
        val current = _state.value as? DiscoverState.Loaded ?: return
        _state.value = current.copy(vibe = VibeState(phrase = phrase, loading = true))
        viewModelScope.launch {
            val vibe = contentRepository.vibe(phrase).getOrNull()
            val filter = vibe?.takeIf { it.ok }?.filter
            when {
                vibe == null || filter == null -> {
                    (_state.value as? DiscoverState.Loaded)?.let {
                        _state.value = it.copy(
                            vibe = VibeState(
                                phrase = phrase,
                                tokens = vibe?.understood.orEmpty().map { t -> t.label },
                                failed = true,
                            ),
                        )
                    }
                }
                else -> {
                    val query = DiscoverGridQuery(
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
                    val result = contentRepository.discoverGrid(query).getOrNull()
                    (_state.value as? DiscoverState.Loaded)?.let {
                        _state.value = it.copy(
                            vibe = VibeState(
                                phrase = phrase,
                                tokens = vibe.understood.map { t -> t.label },
                                cards = result?.items.orEmpty().map { item -> item.toCard() },
                                failed = result == null || result.items.isEmpty(),
                            ),
                        )
                    }
                }
            }
        }
    }

    /** Removes the vibe block. */
    fun clearVibe() {
        val current = _state.value as? DiscoverState.Loaded ?: return
        _state.value = current.copy(vibe = null)
    }

    /**
     * "Surprise me" — a random title from the loaded rails + hero → Detail.
     * Null when nothing is loaded yet (the button hides).
     */
    fun surpriseMe(): MediaCardData? {
        val loaded = _state.value as? DiscoverState.Loaded ?: return null
        val pool = buildList {
            loaded.hero.forEach { add(it.card) }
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
        /** The hero carousel keeps 3–5 slides (the top of theatre + new-ott). */
        const val HERO_MAX = 5

        /** The continue-watching rail keeps at most 10 cards. */
        const val CONTINUE_MAX = 10

        /**
         * The 8 curated collection rails in the owner's EXACT order — every id
         * is a REAL DISCOVER_COLLECTIONS id (apps/web/src/lib/shared/
         * discover-taxonomy.ts); nothing invented. Titles/eyebrows mirror the
         * taxonomy's title + blurb verbatim.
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
        )
        val COLLECTION_IDS = RAILS.map { it.id }

        data class RailSpec(val id: String, val title: String, val eyebrow: String)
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
 * Shared mapper: a list item becomes a card with the canonical detail identity.
 * R1 ROOT-CAUSE FIX — `tmdbId` is the NUMERIC id (the prefixed server id is
 * what made the player and One Click answer 400); `id` stays the prefixed
 * server id (unique Lazy key).
 *
 * DISCOVER REBUILD — `tagMeta` carries the collection-card meta line
 * ("2014 · Feature length" / "2021 · Series" / "2021 · Anime") from the
 * server runtime string (movies) / the type label (series/anime).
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
        when {
            isAnime == true -> "Anime"
            type == "series" -> "Series"
            else -> runtime.ifBlank { "Feature length" }
        },
    ).joinToString("  ·  "),
    type = type,
    tmdbId = tmdbId,
)
