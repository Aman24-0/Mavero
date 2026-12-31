package com.mavero.app.feature.library

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.mavero.app.data.library.LibraryRepository
import com.mavero.app.data.network.dto.FavoriteRecordDto
import com.mavero.app.data.progress.ProgressRepository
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
 * R4.2 (POLISH) — the Library screen's state, rebuilt around the DEVICE-LOCAL
 * library:
 *
 *  - source of truth: LocalLibraryRepository (DataStore) — the SAME list a
 *    guest builds from Detail; the cloud (when signed in) is merged INTO it
 *    by the sync (newest updatedAt wins, tombstones suppress);
 *  - titles with real progress but no favourite show as "watching" rows
 *    derived from the LOCAL progress records (the web's
 *    mergeFavoritesWithProgress rule, R4.1.3);
 *  - status chips (All · Watching · Planned · Completed) filter locally;
 *  - pull-to-refresh: signed in → re-pull GET /api/account/sync + merge;
 *    guest → the local flow re-emits (nothing to fetch);
 *  - every cloud failure is silent — the local list is always rendered.
 */
@HiltViewModel
class LibraryViewModel @Inject constructor(
    private val libraryRepository: LibraryRepository,
    private val progressRepository: ProgressRepository,
) : ViewModel() {

    sealed interface LibraryState {
        /** Session/local store not resolved yet — skeleton. */
        data object Loading : LibraryState
        data class Loaded(
            val favorites: List<FavoriteRecordDto>,
            val filter: String?,
            val refreshing: Boolean = false,
        ) : LibraryState
    }

    private val _state = MutableStateFlow<LibraryState>(LibraryState.Loading)
    val state: StateFlow<LibraryState> = _state.asStateFlow()

    /** null = All; else watching | planned | completed. */
    private val _filter = MutableStateFlow<String?>(null)

    /** Emits true while a Supabase session exists (drives the sync card). */
    val signedIn: StateFlow<Boolean?> = libraryRepository.signedIn
        .map { signed -> signed as Boolean? }
        .stateIn(viewModelScope, SharingStarted.Eagerly, null)

    init {
        // The local store is the base layer — every write (toggle/remove/sync)
        // re-emits and the screen recomputes its display list.
        viewModelScope.launch {
            libraryRepository.observeLocal.collect { local ->
                val tombstones = libraryRepository.localTombstones()
                // Newest-wins family merge (the local store already holds the
                // cloud-merged set after a sync; this pass normalizes the
                // canonical identity + applies the tombstones locally).
                val merged = libraryRepository.mergeFavorites(local, emptyList(), tombstones)
                // R4.1.3 — progress-derived "watching" rows (display-only).
                val progress = progressRepository.localProgressRecords()
                val watching = libraryRepository.deriveWatchingEntries(progress, merged, tombstones)
                val display = (merged + watching).sortedByDescending { it.updatedAt }
                val current = _state.value
                _state.value = LibraryState.Loaded(
                    favorites = display,
                    filter = _filter.value,
                    refreshing = if (current is LibraryState.Loaded) current.refreshing else false,
                )
            }
        }
    }

    /**
     * Pull-to-refresh: signed in → re-pull the cloud and merge (silent on
     * failure — the spinner just stops); guest → re-read local.
     */
    fun refresh() {
        val current = _state.value as? LibraryState.Loaded ?: return
        if (current.refreshing) return
        _state.value = current.copy(refreshing = true)
        viewModelScope.launch {
            libraryRepository.refreshFromCloud()
            val latest = _state.value as? LibraryState.Loaded
            _state.value = (latest ?: current).copy(refreshing = false)
        }
    }

    /** Status chip: null = All; else watching | planned | completed. */
    fun selectFilter(filter: String?) {
        _filter.value = filter
        val current = _state.value as? LibraryState.Loaded ?: return
        _state.value = current.copy(filter = filter)
    }

    /** The row's remove action — local tombstone + (signed in) cloud push. */
    fun remove(record: FavoriteRecordDto) {
        viewModelScope.launch {
            libraryRepository.remove(record.contentType, record.contentId)
        }
    }

    companion object {
        /** The canonical detail navigation id (bare TMDB digits). */
        fun detailIdOf(record: FavoriteRecordDto): String =
            record.contentId.substringAfterLast('-').ifBlank { record.contentId }
    }
}
