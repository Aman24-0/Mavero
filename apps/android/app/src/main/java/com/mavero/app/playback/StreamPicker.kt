package com.mavero.app.playback

import com.mavero.app.data.network.dto.StreamDto
import com.mavero.app.data.prefs.AudioLanguagePref
import com.mavero.app.data.prefs.QualityPref

/**
 * ANDROID PHASE 1 — the auto-select scorer (B4 auto-select step 2).
 *
 * Input: the direct streams of GET /api/android/streams (server order =
 * addon order). Output: the candidate the player starts immediately.
 *
 * Score (LOWER IS BETTER):
 *   * quality matches the user's default quality pref
 *     (Auto = prefer the highest ≤ 1080p — 4K is NEVER forced);
 *   * audio language matches the default audio language pref;
 *   * codec h264 preferred over hevc (av1 only on capable devices —
 *     unsupported-codec streams are FILTERED before scoring);
 *   * addon order (the order in the API response) breaks ties.
 */
object StreamPicker {

    /** Removes streams whose advertised codec the device cannot decode. */
    fun supportedCandidates(streams: List<StreamDto>): List<StreamDto> =
        streams.filter { CodecSupport.supports(it.codec) }

    /**
     * Ranks [streams] best-first. Keep the FULL list — the player walks it
     * for failover when a candidate fatally errors.
     */
    fun rank(
        streams: List<StreamDto>,
        qualityPref: QualityPref,
        audioPref: AudioLanguagePref,
    ): List<StreamDto> = streams
        .mapIndexed { addonIndex, stream -> stream to score(stream, qualityPref, audioPref, addonIndex) }
        .sortedBy { it.second }
        .map { it.first }

    fun best(
        streams: List<StreamDto>,
        qualityPref: QualityPref,
        audioPref: AudioLanguagePref,
    ): StreamDto? = rank(streams, qualityPref, audioPref).firstOrNull()

    private fun score(stream: StreamDto, qualityPref: QualityPref, audioPref: AudioLanguagePref, addonIndex: Int): Double {
        val quality = qualityPenalty(stream.quality, qualityPref)
        val audio = audioPenalty(stream.audio, audioPref)
        val codec = when (stream.codec) {
            "h264" -> 0.0
            "unknown" -> 1.0
            "hevc" -> 2.0
            "av1" -> 3.0
            else -> 1.0
        }
        // Weights: quality dominates, then audio language, then codec, then
        // the configured addon order as a small stable tiebreaker.
        return quality * 100.0 + audio * 20.0 + codec * 10.0 + addonIndex * 0.5
    }

    /** Quality distance from the user's pref. Auto pref = highest ≤ 1080p first. */
    private fun qualityPenalty(quality: String, pref: QualityPref): Double {
        val q = qualityOf(quality)
        return when (pref) {
            QualityPref.AUTO -> when (q) {
                1080 -> 0.0
                720 -> 1.0
                480 -> 2.0
                360 -> 3.0
                0 -> 4.0    // "auto" quality label from the server
                2160 -> 5.0 // never force 4K, still playable
                else -> 4.0
            }
            QualityPref.P1080 -> distance(q, 1080)
            QualityPref.P720 -> distance(q, 720)
            QualityPref.P480 -> distance(q, 480)
        }
    }

    private fun distance(q: Int, target: Int): Double {
        if (q == 0) return 4.0 // unknown/auto quality
        val diff = Math.abs(q - target)
        // An 2160p stream can never outrank the target height even when close.
        return if (q > target) 3.0 + diff else diff.toDouble()
    }

    private fun qualityOf(quality: String): Int = when (quality) {
        "2160p" -> 2160
        "1080p" -> 1080
        "720p" -> 720
        "480p" -> 480
        "360p" -> 360
        else -> 0 // "auto" / unknown
    }

    private fun audioPenalty(audio: List<String>, pref: AudioLanguagePref): Double {
        val code = pref.languageCode ?: return 0.0 // Auto → neutral
        val wanted = pref.id
        return if (audio.any { it.equals(wanted, ignoreCase = true) || matchesCode(it, code) }) 0.0 else 1.0
    }

    private fun matchesCode(language: String, isoCode: String): Boolean = when (isoCode) {
        "hin" -> language == "hindi"
        "eng" -> language == "english"
        "tam" -> language == "tamil"
        "tel" -> language == "telugu"
        else -> false
    }
}
