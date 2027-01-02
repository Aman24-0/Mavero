package com.mavero.app.feature.upcoming

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.mavero.app.data.content.ContentRepository
import com.mavero.app.data.content.UpcomingCursorExpiredException
import com.mavero.app.data.network.dto.UpcomingItemDto
import com.mavero.app.data.network.dto.UpcomingResponse
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * UPCOMING REBUILD — the screen's state machine (the web +page.svelte logic).
 *
 * PAGINATION: GET /api/upcoming with the compact cursor. The cursor is BOUND
 * to the server filters — a CURSOR_FILTER_MISMATCH / CURSOR_STALE /
 * INVALID_CURSOR answer restarts from page 1 ONCE (deterministic, never a
 * loop; the web's restartPagination). A zero-progress page twice in a row
 * becomes an explicit retry state (the web's streak breaker). No concurrent
 * page requests; a stale response is discarded via a generation token.
 *
 * FILTERS: startDate/type/language are SERVER filters (a change resets the
 * pagination to page 1 — skeleton replaces the stale list); when/kind/
 * provider/genre/q/reminders are CLIENT filters over the LOADED items
 * (instant, no round-trip — the cursor pagination keeps loading).
 *
 * CACHE: only the DEFAULT filter state keeps the R5.1 stale-while-revalidate
 * instant paint (the repository caches exactly that state).
 *
 * REMINDERS: device-local via [UpcomingRemindersStore]; the bell toggles,
 * "My reminders" is a client-filter mode, and due reminders announce once
 * per open (banner text surfaced through [announcement]).
 */
@HiltViewModel
class UpcomingViewModel @Inject constructor(
    private val contentRepository: ContentRepository,
    private val remindersStore: UpcomingRemindersStore,
) : ViewModel() {

    // ------------------------------------------------------------------
    // State
    // ------------------------------------------------------------------

    sealed interface UpcomingState {
        /** First-ever open with an empty cache. */
        data object Loading : UpcomingState

        /** The page-1 load itself failed with nothing cached to show. */
        data class Error(val message: String) : UpcomingState

        data class Loaded(
            /** ALL loaded items (every cursor page), deduped by id. */
            val items: List<UpcomingCardModel>,
            /** The applied SERVER filters. */
            val server: UpcomingServerFilters,
            /** The applied CLIENT filters (instant layer). */
            val client: UpcomingClientFilters,
            val page: Int,
            val cursor: String,
            val hasNextPage: Boolean,
            /** The next cursor page fetch is in flight (sentinel row). */
            val loadingMore: Boolean = false,
            /** Pull-to-refresh / background page-1 refresh in flight. */
            val refreshing: Boolean = false,
            /** A server-filter change is in flight — skeleton replaces the list. */
            val filterPending: Boolean = false,
            /** Pagination failure — the sentinel offers Retry (never silent). */
            val loadMoreError: String? = null,
            /** Partial source failures (errors[] on the responses). */
            val warnings: List<String> = emptyList(),
        ) : UpcomingState
    }

    private val _state = MutableStateFlow<UpcomingState>(UpcomingState.Loading)
    val state: StateFlow<UpcomingState> = _state.asStateFlow()

    /** The device reminder list (drives every bell + the My-reminders mode). */
    private val _reminders = MutableStateFlow<List<UpcomingReminder>>(emptyList())
    val reminders: StateFlow<List<UpcomingReminder>> = _reminders.asStateFlow()

    /** One-shot banner: "<Title> is out today" (consumed by the screen). */
    private val _announcement = MutableStateFlow<String?>(null)
    val announcement: StateFlow<String?> = _announcement.asStateFlow()

    fun consumeAnnouncement() {
        _announcement.value = null
    }

    /** Today's UTC date — the countdown/zoom/reset baseline (fixed per VM). */
    val today: String = todayUtcDate()

    private val defaultServerFilters = UpcomingServerFilters(startDate = today)

    /** Generation token — bumped by EVERY state-invalidating transition. */
    private var requestToken = 0
    private var zeroProgressStreak = 0
    /** Guard: the cursor-recovery restart may run ONCE per filter state. */
    private var restartUsed = false

    init {
        viewModelScope.launch {
            remindersStore.reminders.collect { _reminders.value = it }
        }
        viewModelScope.launch {
            val due = runCatching {
                remindersStore.consumeDueAnnouncements(today)
            }.getOrDefault(emptyList())
            if (due.isNotEmpty()) {
                _announcement.value = due.first().title + " is out today"
            }
        }
        load()
    }

    // ------------------------------------------------------------------
    // Page-1 load (entry, pull-to-refresh, retry)
    // ------------------------------------------------------------------

    /** Entry load: paint the cached DEFAULT page 1, then refresh over it. */
    fun load() {
        requestToken += 1
        zeroProgressStreak = 0
        viewModelScope.launch {
            val cached = runCatching { contentRepository.upcomingFirstPageCache() }.getOrNull()
            if (cached != null && cached.items.isNotEmpty()) {
                _state.value = UpcomingState.Loaded(
                    items = cached.items.map(UpcomingItemDto::toCardModel),
                    server = defaultServerFilters,
                    client = UpcomingClientFilters(),
                    page = 1,
                    cursor = cached.cursor,
                    hasNextPage = cached.hasNextPage,
                    refreshing = true,
                )
            } else {
                _state.value = UpcomingState.Loading
            }
            fetchFirstPage(defaultServerFilters, UpcomingClientFilters(), keepClient = true)
        }
    }

    /** Pull-to-refresh — the cached copy paints, the network refreshes. */
    fun refresh() = load()

    private suspend fun fetchFirstPage(
        server: UpcomingServerFilters,
        client: UpcomingClientFilters,
        keepClient: Boolean,
    ) {
        val token = ++requestToken
        val effectiveClient = if (keepClient) {
            (_state.value as? UpcomingState.Loaded)?.client ?: client
        } else {
            client
        }
        contentRepository.upcoming(
            page = 1,
            cursor = null,
            startDate = server.startDate.takeIf { it != today },
            type = server.type.api,
            language = server.language,
        ).fold(
            onSuccess = { response ->
                if (token != requestToken) return
                restartUsed = false
                _state.value = UpcomingState.Loaded(
                    items = response.items.map(UpcomingItemDto::toCardModel),
                    server = server,
                    client = effectiveClient,
                    page = 1,
                    cursor = response.cursor,
                    hasNextPage = response.hasNextPage,
                    warnings = response.errors,
                )
            },
            onFailure = { error ->
                if (token != requestToken) return
                val message = (error as? UpcomingCursorExpiredException)
                    ?.let { "This results page has expired. Retry to restart from the first page." }
                    ?: "Upcoming releases are unavailable right now."
                when (val current = _state.value) {
                    // A cached copy is on screen — keep it, drop the spinner.
                    is UpcomingState.Loaded if current.filterPending ->
                        _state.value = current.copy(filterPending = false, refreshing = false)
                    is UpcomingState.Loaded ->
                        _state.value = current.copy(refreshing = false)
                    else -> _state.value = UpcomingState.Error(message)
                }
            },
        )
    }

    // ------------------------------------------------------------------
    // Filter transitions (the web's navigateToState split)
    // ------------------------------------------------------------------

    /**
     * THE one apply path (sheet Apply, chips, Clear all): server-filter
     * changes reset the pagination (page 1, skeleton while in flight);
     * client-only changes re-filter the loaded items instantly.
     */
    fun applyState(server: UpcomingServerFilters, client: UpcomingClientFilters) {
        val current = _state.value as? UpcomingState.Loaded
        val serverChanged = current == null || !current.server.isSameServer(server)
        if (!serverChanged) {
            // Client-only: no round-trip — the loaded list re-filters now.
            // The token bump also invalidates any in-flight loadMore (its
            // append would land under stale filter state), so clear the
            // flag here or the sentinel would spin forever.
            requestToken += 1
            _state.value = current!!.copy(client = client, loadMoreError = null, loadingMore = false)
            return
        }
        restartUsed = false
        zeroProgressStreak = 0
        // The skeleton replaces the stale list while the page-1 fetch runs;
        // the state rolls back automatically on failure (server + client are
        // only ever committed together on success — the web's rollback rule).
        if (current != null) {
            _state.value = current.copy(filterPending = true, loadMoreError = null)
        }
        viewModelScope.launch { fetchFirstPage(server, client, keepClient = false) }
    }

    fun setType(type: UpcomingTypeOption) {
        val current = _state.value as? UpcomingState.Loaded ?: return
        if (current.server.type == type) return
        applyState(current.server.copy(type = type), current.client)
    }

    fun setQuickDate(whenKey: UpcomingWhen) {
        val current = _state.value as? UpcomingState.Loaded ?: return
        val (key, startDate) = quickDateTarget(whenKey, today)
        applyState(current.server.copy(startDate = startDate), current.client.copy(whenKey = key))
    }

    fun toggleRemindersMode() {
        val current = _state.value as? UpcomingState.Loaded ?: return
        applyState(current.server, current.client.copy(reminders = !current.client.reminders))
    }

    fun clearAllFilters() {
        applyState(defaultServerFilters, UpcomingClientFilters())
    }

    /** One removable chip — clears exactly that filter (the web chip.clear). */
    fun clearClientFilter(kind: ClearFilterKind) {
        val current = _state.value as? UpcomingState.Loaded ?: return
        when (kind) {
            ClearFilterKind.WHEN -> {
                // A cleared quick-date chip also resets the window start to
                // today (the web's when-chip clear: when='' + startDate=today).
                applyState(
                    current.server.copy(startDate = today),
                    current.client.copy(whenKey = UpcomingWhen.NONE),
                )
            }
            ClearFilterKind.KIND -> applyState(current.server, current.client.copy(kind = UpcomingKind.ANY))
            ClearFilterKind.PROVIDER -> applyState(current.server, current.client.copy(providerId = ""))
            ClearFilterKind.GENRE -> applyState(current.server, current.client.copy(genre = ""))
            ClearFilterKind.Q -> applyState(current.server, current.client.copy(q = ""))
            ClearFilterKind.REMINDERS -> applyState(current.server, current.client.copy(reminders = false))
            ClearFilterKind.LANGUAGE -> applyState(current.server.copy(language = "all"), current.client)
        }
    }

    enum class ClearFilterKind { WHEN, KIND, PROVIDER, GENRE, Q, REMINDERS, LANGUAGE }

    // ------------------------------------------------------------------
    // Infinite scroll (the sentinel)
    // ------------------------------------------------------------------

    fun loadMore() {
        val current = _state.value as? UpcomingState.Loaded ?: return
        if (current.loadingMore || current.filterPending || !current.hasNextPage) return
        if (current.loadMoreError != null) return // explicit retry required
        if (current.cursor.isEmpty()) return
        if (current.client.reminders) return // no pagination semantics there
        val token = ++requestToken
        _state.value = current.copy(loadingMore = true)
        viewModelScope.launch {
            val nextCursor = current.cursor
            contentRepository.upcoming(
                page = current.page + 1,
                cursor = nextCursor,
                startDate = current.server.startDate.takeIf { it != today },
                type = current.server.type.api,
                language = current.server.language,
            ).fold(
                onSuccess = { response -> onMoreLoaded(token, current, response) },
                onFailure = { error ->
                    if (token != requestToken) return@fold
                    if (error is UpcomingCursorExpiredException) {
                        restartPagination(token, current)
                        return@fold
                    }
                    _state.value = current.copy(
                        loadingMore = false,
                        loadMoreError = "Could not load more results.",
                    )
                },
            )
        }
    }

    private fun onMoreLoaded(
        token: Int,
        current: UpcomingState.Loaded,
        response: UpcomingResponse,
    ) {
        if (token != requestToken) return
        if (!response.ok) {
            if (isCursorError(response)) {
                restartPagination(token, current)
            } else {
                _state.value = current.copy(
                    loadingMore = false,
                    loadMoreError = response.error?.message ?: "Could not load more results.",
                )
            }
            return
        }
        // Dedupe by event id — never render the same event twice.
        val existing = current.items.mapTo(HashSet()) { it.id }
        val fresh = response.items.filter { it.id !in existing }
        if (fresh.isEmpty() && response.hasNextPage) {
            zeroProgressStreak += 1
            if (zeroProgressStreak >= 2) {
                _state.value = current.copy(
                    loadingMore = false,
                    loadMoreError = "The next page returned no new results. Retry to continue.",
                )
                return
            }
        } else {
            zeroProgressStreak = 0
        }
        _state.value = current.copy(
            items = current.items + fresh.map(UpcomingItemDto::toCardModel),
            page = if (response.page > 0) response.page else current.page + 1,
            cursor = response.cursor,
            hasNextPage = response.hasNextPage,
            loadingMore = false,
            loadMoreError = null,
            warnings = response.errors.ifEmpty { current.warnings },
        )
    }

    private fun isCursorError(response: UpcomingResponse): Boolean {
        val code = response.error?.code.orEmpty()
        return code == "INVALID_CURSOR" || code == "CURSOR_STALE" || code == "CURSOR_FILTER_MISMATCH"
    }

    /**
     * The controlled restart (the web's restartPagination): an expired/stale
     * cursor refetches page 1 fresh and REPLACES the list — ONCE per filter
     * state (a failing restart is a retry state, never a loop).
     */
    private fun restartPagination(token: Int, current: UpcomingState.Loaded) {
        if (restartUsed) {
            _state.value = current.copy(
                loadingMore = false,
                loadMoreError = "This results page has expired. Retry to restart from the first page.",
            )
            return
        }
        restartUsed = true
        viewModelScope.launch {
            contentRepository.upcoming(
                page = 1,
                cursor = null,
                startDate = current.server.startDate.takeIf { it != today },
                type = current.server.type.api,
                language = current.server.language,
            ).fold(
                onSuccess = { response ->
                    if (token != requestToken) return@fold
                    _state.value = UpcomingState.Loaded(
                        items = response.items.map(UpcomingItemDto::toCardModel),
                        server = current.server,
                        client = current.client,
                        page = 1,
                        cursor = response.cursor,
                        hasNextPage = response.hasNextPage,
                        warnings = response.errors,
                    )
                },
                onFailure = {
                    if (token != requestToken) return@fold
                    _state.value = current.copy(
                        loadingMore = false,
                        loadMoreError = "Could not refresh results. Retry to continue.",
                    )
                },
            )
        }
    }

    fun retryLoadMore() {
        val current = _state.value as? UpcomingState.Loaded ?: return
        zeroProgressStreak = 0
        _state.value = current.copy(loadMoreError = null)
        loadMore()
    }

    // ------------------------------------------------------------------
    // Reminders (device-local)
    // ------------------------------------------------------------------

    fun toggleReminder(item: UpcomingCardModel) {
        if (item.type != "movie" && item.type != "series" && item.type != "anime") return
        viewModelScope.launch {
            remindersStore.toggle(
                UpcomingReminder(
                    id = item.id,
                    title = item.title,
                    date = item.date,
                    poster = item.poster,
                    type = item.type,
                    at = System.currentTimeMillis(),
                ),
            )
        }
    }
}
