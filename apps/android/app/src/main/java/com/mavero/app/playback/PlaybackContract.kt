package com.mavero.app.playback

import android.os.Bundle

/**
 * ANDROID PHASE 1 — the custom Media3 session command the UI uses to hand a
 * stream to the playback service.
 *
 * Media3's MediaItem cannot carry per-item HTTP headers, and the headers are
 * PER STREAM (addon-supplied behaviorHints.proxyHeaders.request). So the
 * stream handoff goes through a custom session command: the UI sends url +
 * headers + subtitle configs, the service builds the MediaItem, applies the
 * headers to its DefaultHttpDataSource factory and starts playback. Standard
 * player commands (play/pause/seek/track-selection/speed) flow through the
 * normal MediaController surface.
 */
object PlaybackContract {

    const val ACTION_SET_STREAM = "com.mavero.app.playback.SET_STREAM"

    const val ARG_MEDIA_ID = "mediaId"
    const val ARG_URL = "url"
    const val ARG_TITLE = "title"
    const val ARG_ADDON_NAME = "addonName"
    /** Bundle of string→string request headers (Referer / User-Agent / …). */
    const val ARG_HEADERS = "headers"
    /** ArrayList<Bundle> — each: url / lang / label. */
    const val ARG_SUBTITLES = "subtitles"
    /** Resume position in ms (0 = none). */
    const val ARG_START_POSITION_MS = "startPositionMs"

    const val SUB_URL = "url"
    const val SUB_LANG = "lang"
    const val SUB_LABEL = "label"

    /** Builds the SET_STREAM args bundle for one stream. */
    fun setStreamArgs(
        mediaId: String,
        url: String,
        title: String,
        addonName: String,
        headers: Map<String, String>,
        subtitles: List<Triple<String, String, String>>,
        startPositionMs: Long = 0L,
    ): Bundle = Bundle().apply {
        putString(ARG_MEDIA_ID, mediaId)
        putString(ARG_URL, url)
        putString(ARG_TITLE, title)
        putString(ARG_ADDON_NAME, addonName)
        putBundle(ARG_HEADERS, Bundle().apply { headers.forEach { (k, v) -> putString(k, v) } })
        putParcelableArrayList(
            ARG_SUBTITLES,
            ArrayList(subtitles.map { (url, lang, label) ->
                Bundle().apply {
                    putString(SUB_URL, url)
                    putString(SUB_LANG, lang)
                    putString(SUB_LABEL, label)
                }
            }),
        )
        putLong(ARG_START_POSITION_MS, startPositionMs)
    }
}
