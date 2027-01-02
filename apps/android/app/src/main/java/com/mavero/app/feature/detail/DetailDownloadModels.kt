package com.mavero.app.feature.detail

import com.mavero.app.data.network.dto.OneClickResponse
import com.mavero.app.data.network.dto.OneClickSourceDto

/**
 * R7 — the One Click download sheet's state + request models, split out of
 * DetailViewModel into this small file (the file-size rule) so the ViewModel
 * has room for the progress plumbing the redesign needs. The types are the
 * SAME shapes, now top-level in the detail package (all references updated).
 */

/** One resolved, ready-to-enqueue download. */
data class DownloadRequest(
    val fileUrl: String,
    val filename: String,
    val notificationTitle: String,
)

sealed interface DownloadSheetState {
    data object Closed : DownloadSheetState
    data object Loading : DownloadSheetState
    /** 404 — the One Click provider is disabled in the admin registry. */
    data object Disabled : DownloadSheetState
    /**
     * A rejected/failed request. `debugUrl` carries the EXACT outgoing
     * URL — rendered by the sheet in DEBUG builds ONLY (R1.2).
     */
    data class Error(val message: String, val debugUrl: String? = null) : DownloadSheetState
    data class Available(
        val response: OneClickResponse,
        val season: Int?,
        val episode: Int?,
    ) : DownloadSheetState
    data class Resolving(val card: OneClickSourceDto) : DownloadSheetState
    data class Ready(val request: DownloadRequest) : DownloadSheetState
    data class Started(val message: String) : DownloadSheetState
}
