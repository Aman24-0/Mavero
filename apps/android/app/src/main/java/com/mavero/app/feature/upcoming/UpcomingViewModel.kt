package com.mavero.app.feature.upcoming

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.mavero.app.data.content.ContentRepository
import com.mavero.app.data.network.dto.UpcomingItemDto
import com.mavero.app.ui.components.MediaCardData
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * ANDROID PHASE 2 (C4) — the Upcoming screen's state.
 *
 * GET /api/upcoming is CURSOR-paginated: page 1 carries an opaque cursor the
 * client echoes back verbatim with the next page number ("Load more"). The
 * cursor is never parsed client-side — per the endpoint contract, a stale or
 * mismatched cursor is a structured error the server answers with a
 * restartable failure (this screen surfaces it as Error + Retry).
 */
@HiltViewModel
class UpcomingViewModel @Inject constructor(
    private val contentRepository: ContentRepository,
) : ViewModel() {

    sealed interface UpcomingState {
        data object Loading : UpcomingState
        data object Error : UpcomingState
        data class Loaded(
            val items: List<UpcomingCard>,
            val hasNextPage: Boolean,
            val loadingMore: Boolean = false,
        ) : UpcomingState
    }

    /** One list row: the card + the display fields that only Upcoming carries. */
    data class UpcomingCard(
        val data: MediaCardData,
        /** ISO date (YYYY-MM-DD) or episode air date. */
        val date: String,
        /** "S1 · E2" for series/anime episode events; null for movies. */
        val episodeInfo: String?,
        /** movie | series | anime — shown as the item's type tag. */
        val type: String,
    )

    private val _state = MutableStateFlow<UpcomingState>(UpcomingState.Loading)
    val state: StateFlow<UpcomingState> = _state.asStateFlow()

    private var cursor: String? = null
    private var page = 1

    init {
        load()
    }

    fun load() {
        cursor = null
        page = 1
        _state.value = UpcomingState.Loading
        viewModelScope.launch {
            contentRepository.upcoming(page = 1, cursor = null).fold(
                onSuccess = { response -> applyPage(response.items, response.hasNextPage, response.cursor) },
                onFailure = { _state.value = UpcomingState.Error },
            )
        }
    }

    /** Appends the next cursor page ("Load more"). */
    fun loadMore() {
        val current = _state.value as? UpcomingState.Loaded ?: return
        if (current.loadingMore || !current.hasNextPage) return
        val nextCursor = cursor ?: return
        val nextPage = page + 1
        _state.value = current.copy(loadingMore = true)
        viewModelScope.launch {
            contentRepository.upcoming(page = nextPage, cursor = nextCursor).fold(
                onSuccess = { response ->
                    cursor = response.cursor
                    page = nextPage
                    val merged = current.items + response.items.map(UpcomingItemDto::toCard)
                    _state.value = UpcomingState.Loaded(items = merged, hasNextPage = response.hasNextPage)
                },
                onFailure = { _state.value = UpcomingState.Error },
            )
        }
    }

    private fun applyPage(items: List<UpcomingItemDto>, hasNextPage: Boolean, nextCursor: String) {
        cursor = nextCursor
        _state.value = UpcomingState.Loaded(items = items.map(UpcomingItemDto::toCard), hasNextPage = hasNextPage)
    }
}

/** Maps the server event to a card: date meta, S/E info, canonical detail identity. */
fun UpcomingItemDto.toCard(): UpcomingViewModel.UpcomingCard = UpcomingViewModel.UpcomingCard(
    data = MediaCardData(
        // Event ids repeat per episode — keep the raw id for Lazy keys.
        id = id,
        title = title,
        posterUrl = poster,
        meta = null,
        type = type,
        tmdbId = tmdbId,
    ),
    date = date,
    episodeInfo = listOfNotNull(season?.let { "S$it" }, episode?.let { "E$it" })
        .joinToString(" · ")
        .takeIf { it.isNotBlank() },
    type = type,
)
