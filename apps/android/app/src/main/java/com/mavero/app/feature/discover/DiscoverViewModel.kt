package com.mavero.app.feature.discover

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.mavero.app.data.content.ContentRepository
import com.mavero.app.data.network.dto.MediaListItemDto
import com.mavero.app.ui.components.MediaCardData
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * ANDROID PHASE 2 (C2) — the Discover screen's state.
 *
 * GET /api/content/discover/{type} returns ONE ranked flat list per type —
 * the server payload has no "sections" — so the client presents it honestly:
 * the first item becomes the hero, the rest are chunked into two rails
 * ("Popular now", "More to explore"). The Movies / TV Shows / Anime chips
 * switch {type} in the discover call.
 */
@HiltViewModel
class DiscoverViewModel @Inject constructor(
    private val contentRepository: ContentRepository,
) : ViewModel() {

    sealed interface DiscoverState {
        data object Loading : DiscoverState
        data object Error : DiscoverState
        data class Loaded(
            val hero: MediaCardData?,
            val rails: List<Pair<String, List<MediaCardData>>>,
        ) : DiscoverState
    }

    private val _state = MutableStateFlow<DiscoverState>(DiscoverState.Loading)
    val state: StateFlow<DiscoverState> = _state.asStateFlow()

    /** movie | series | anime — the discover endpoint's type path param. */
    private val _type = MutableStateFlow("movie")
    val type: StateFlow<String> = _type.asStateFlow()

    init {
        load()
    }

    fun selectType(type: String) {
        if (_type.value == type) return
        _type.value = type
        load()
    }

    fun load() {
        _state.value = DiscoverState.Loading
        viewModelScope.launch {
            contentRepository.discover(_type.value).fold(
                onSuccess = { items -> _state.value = buildLoaded(items) },
                onFailure = { _state.value = DiscoverState.Error },
            )
        }
    }

    /** Hero = first ranked item; remaining items chunked into two honest rails. */
    private fun buildLoaded(items: List<MediaListItemDto>): DiscoverState.Loaded {
        val cards = items.map { it.toCard() }
        val hero = cards.firstOrNull()
        val popular = cards.drop(1).take(12)
        val more = cards.drop(13)
        val rails = buildList {
            if (popular.isNotEmpty()) add("Popular now" to popular)
            if (more.isNotEmpty()) add("More to explore" to more)
        }
        return DiscoverState.Loaded(hero = hero, rails = rails)
    }
}

/** Shared mapper: a list item becomes a card with the canonical detail identity. */
fun MediaListItemDto.toCard(): MediaCardData = MediaCardData(
    id = "${type}-$id",
    title = title,
    posterUrl = poster,
    backdropUrl = backdrop,
    meta = listOfNotNull(
        year.takeIf { it > 0 }?.toString(),
        rating.takeIf { it > 0.0 }?.let { String.format(java.util.Locale.ROOT, "%.1f", it) },
    ).joinToString("  ·  ").takeIf { it.isNotBlank() },
    type = type,
    tmdbId = id,
)
