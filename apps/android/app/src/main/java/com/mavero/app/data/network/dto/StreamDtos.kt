package com.mavero.app.data.network.dto

import kotlinx.serialization.Serializable

/**
 * ANDROID PHASE 1 — DTOs for `GET /api/android/streams`.
 *
 * Field-for-field mirror of the endpoint contract (apps/web/src/routes/api/
 * android/streams/+server.ts): id, addonId, addonName, title, quality, codec,
 * container, sizeBytes, audio, kind, url, headers, subtitles, bingeGroup.
 * Every vocabulary field (quality/codec/container/kind) arrives as a String —
 * the server owns the closed vocabulary; unknown future values are tolerated.
 */
@Serializable
data class StreamsResponse(
    val ok: Boolean = false,
    val addons: List<AddonSummaryDto> = emptyList(),
    val streams: List<StreamDto> = emptyList(),
    val error: ApiErrorDto? = null,
)

/** Addon list entry in the configured addon order, with its direct-stream count. */
@Serializable
data class AddonSummaryDto(
    val id: String,
    val name: String,
    val count: Int = 0,
)

/** One side-loadable subtitle track supplied by the addon. */
@Serializable
data class SubtitleDto(
    val url: String,
    val lang: String = "",
    val label: String = "",
)

/**
 * One DIRECT playback stream. Torrent/debrid/external sources never appear
 * here (the server drops everything that is not a direct url).
 */
@Serializable
data class StreamDto(
    /** Stable hash of (addonId + url + title) — the app remembers the last choice. */
    val id: String,
    val addonId: String,
    val addonName: String,
    val title: String = "",
    /** 2160p | 1080p | 720p | 480p | 360p | auto */
    val quality: String = "auto",
    /** h264 | hevc | av1 | unknown */
    val codec: String = "unknown",
    /** mkv | mp4 | hls | dash | unknown */
    val container: String = "unknown",
    val sizeBytes: Long? = null,
    /** Lower-case audio language names mentioned in the release title. */
    val audio: List<String> = emptyList(),
    /** hls | progressive */
    val kind: String = "progressive",
    val url: String,
    /** Addon-supplied request headers (behaviorHints.proxyHeaders.request) — may be empty. */
    val headers: Map<String, String> = emptyMap(),
    val subtitles: List<SubtitleDto> = emptyList(),
    /** Addon bingeGroup or the server-built "<addonId>-<quality>-<audio>" fallback. */
    val bingeGroup: String = "",
)
