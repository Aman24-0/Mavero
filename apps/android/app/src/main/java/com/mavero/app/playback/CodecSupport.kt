package com.mavero.app.playback

import android.media.MediaCodecList
import android.media.MediaFormat

/**
 * ANDROID PHASE 1 — device codec support probe (B4 auto-select step 1).
 *
 * Reads the REGULAR codec list ONCE per process: H.264 is always supported on
 * Android; HEVC/AV1 only when the device advertises a DECODER for them.
 */
object CodecSupport {

    @Volatile
    private var cached: Set<String>? = null

    private fun supportedDecoderMimes(): Set<String> {
        cached?.let { return it }
        val mimes = try {
            MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos
                .filter { !it.isEncoder }
                .flatMap { it.supportedTypes.toList() }
                .toSet()
        } catch (t: Throwable) {
            emptySet()
        }
        cached = mimes
        return mimes
    }

    fun supportsH264(): Boolean = supportedDecoderMimes().contains(MediaFormat.MIMETYPE_VIDEO_AVC)

    fun supportsHevc(): Boolean = supportedDecoderMimes().contains(MediaFormat.MIMETYPE_VIDEO_HEVC)

    fun supportsAv1(): Boolean = supportedDecoderMimes().contains(MediaFormat.MIMETYPE_VIDEO_AV1)

    /** True when a stream advertised with [codec] (server vocabulary) can play. */
    fun supports(codec: String): Boolean = when (codec) {
        "h264" -> supportsH264() // always true in practice
        "hevc" -> supportsHevc()
        "av1" -> supportsAv1()
        // "unknown" streams are container/sniffed — ExoPlayer decides; allow.
        else -> true
    }
}
