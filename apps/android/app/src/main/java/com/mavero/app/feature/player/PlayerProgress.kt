package com.mavero.app.feature.player

import com.mavero.app.data.network.dto.ContentSnapshotDto
import com.mavero.app.data.network.dto.SourceRuntimeDto
import com.mavero.app.data.network.dto.WatchProgressRecordDto
import com.mavero.app.data.network.dto.completionStateFor
import com.mavero.app.data.network.dto.progressKey
import kotlinx.coroutines.flow.first

// ------------------------------------------------------------------
// Progress
// ------------------------------------------------------------------

internal suspend fun PlayerViewModel.saveProgress(explicitCompleted: Boolean = false) {
    val mediaController = _controller.value ?: return
    val item = _detail.value ?: return
    val stream = _currentStream.value ?: return
    val positionSec = (mediaController.currentPosition.coerceAtLeast(0L)).toDouble() / 1000.0
    val durationSec = if (mediaController.duration > 0) mediaController.duration.toDouble() / 1000.0 else 0.0
    // Server validator: duration === 0 || currentTime <= duration.
    val clampedPositionSec = if (durationSec > 0) minOf(positionSec, durationSec) else positionSec
    val now = System.currentTimeMillis()
    val advanced = clampedPositionSec - lastSavedPositionSec > 0.5 || lastSavedPositionSec == 0.0
    val record = WatchProgressRecordDto(
        key = progressKey(type, item.id, _season.value, _episode.value),
        contentType = type,
        contentId = item.id,
        season = _season.value,
        episode = _episode.value,
        episodeTitle = null,
        currentTime = clampedPositionSec,
        duration = durationSec,
        completionState = if (explicitCompleted) "completed" else completionStateFor(clampedPositionSec, durationSec),
        selectedSourceId = stream.id,
        sourceRuntimes = if (durationSec > 0) {
            mapOf(stream.id to SourceRuntimeDto(duration = durationSec, updatedAt = now))
        } else {
            emptyMap()
        },
        snapshot = ContentSnapshotDto(
            // Field bounds mirror the server validator's limits.
            title = item.title.take(240),
            poster = item.poster.take(2000),
            backdrop = item.backdrop.take(2000).takeIf { it.isNotBlank() },
            year = item.year.takeIf { it in 1800..3000 },
            runtime = item.runtime.take(80).takeIf { it.isNotBlank() },
            rating = item.rating.takeIf { it in 0.0..10.0 },
            genres = item.genres.take(20).map { it.take(80) },
            description = item.description.take(4000).takeIf { it.isNotBlank() },
            isAnime = item.isAnime.takeIf { it },
            animeFormat = item.animeFormat,
        ),
        lastWatchedAt = now,
        updatedAt = now,
        positionUpdatedAt = if (advanced) now else 0L,
    )
    lastSavedPositionSec = clampedPositionSec
    progressRepository.save(record)
}

// ------------------------------------------------------------------
// Resume plumbing
// ------------------------------------------------------------------

internal fun PlayerViewModel.applyResumeIfPending() {
    if (pendingResumeMs <= 0L) return
    val mediaController = _controller.value ?: return
    val durationMs = mediaController.duration
    // Belt and braces: never resume inside the first 10s or beyond 95%.
    if (pendingResumeMs <= 10_000L) {
        pendingResumeMs = 0L
        return
    }
    if (durationMs > 0 && pendingResumeMs >= (durationMs * 95) / 100) {
        pendingResumeMs = 0L
        return
    }
    mediaController.seekTo(pendingResumeMs)
    pendingResumeMs = 0L
}
