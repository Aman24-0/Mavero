package com.mavero.app.feature.library

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.mavero.app.data.library.LibraryRepository
import com.mavero.app.data.network.dto.FavoriteRecordDto
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * ANDROID PHASE 2 (C5) — the Library screen's state.
 *
 * Signed-in: favourites from GET /api/account/sync (the favorites GET lives
 * there; /api/account/favorites is DELETE-only). Records carry the full
 * content snapshot, so the list renders offline of TMDB.
 * Guest: the UI shows the "Sign in to sync your library" card.
 */
@HiltViewModel
class LibraryViewModel @Inject constructor(
    private val libraryRepository: LibraryRepository,
) : ViewModel() {

    sealed interface LibraryState {
        /** Session state not resolved yet. */
        data object Loading : LibraryState
        /** No session — show the sign-in card. */
        data object Guest : LibraryState
        data class Loaded(
            val favorites: List<FavoriteRecordDto>,
            val filter: String?,
            val refreshing: Boolean = false,
        ) : LibraryState
    }

    private val _state = MutableStateFlow<LibraryState>(LibraryState.Loading)
    val state: StateFlow<LibraryState> = _state.asStateFlow()

    /** null = unknown, true/false once the session flow has emitted. */
    val signedIn: StateFlow<Boolean?> = libraryRepository.signedIn
        .map { signed -> signed as Boolean? }
        .stateIn(viewModelScope, SharingStarted.Eagerly, null)

    init {
        // Session flips (sign-in / sign-out elsewhere) reload the library.
        viewModelScope.launch {
            signedIn.collect { signed ->
                when (signed) {
                    null -> Unit
                    false -> _state.value = LibraryState.Guest
                    true -> if (_state.value is LibraryState.Loading || _state.value is LibraryState.Guest) load()
                }
            }
        }
    }

    fun load() {
        viewModelScope.launch {
            libraryRepository.favorites().fold(
                onSuccess = { favorites ->
                    _state.value = LibraryState.Loaded(
                        favorites = favorites.sortedByDescending { it.updatedAt },
                        filter = null,
                    )
                },
                onFailure = {
                    _state.value = LibraryState.Loaded(favorites = emptyList(), filter = null)
                },
            )
        }
    }

    /** Pull-to-refresh (PullToRefreshBox). */
    fun refresh() {
        val current = _state.value as? LibraryState.Loaded ?: return
        if (current.refreshing) return
        _state.value = current.copy(refreshing = true)
        viewModelScope.launch {
            libraryRepository.favorites().fold(
                onSuccess = { favorites ->
                    _state.value = LibraryState.Loaded(
                        favorites = favorites.sortedByDescending { it.updatedAt },
                        filter = current.filter,
                    )
                },
                onFailure = {
                    _state.value = LibraryState.Loaded(favorites = current.favorites, filter = current.filter)
                },
            )
        }
    }

    /** Status chip: null = All; else watching | planned | completed. */
    fun selectFilter(filter: String?) {
        val current = _state.value as? LibraryState.Loaded ?: return
        _state.value = current.copy(filter = filter)
    }
}
