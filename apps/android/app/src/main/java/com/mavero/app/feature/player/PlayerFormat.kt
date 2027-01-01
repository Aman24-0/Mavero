package com.mavero.app.feature.player

import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import java.util.Locale

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

internal fun formatTime(ms: Long): String {
    if (ms <= 0) return "0:00"
    val totalSeconds = ms / 1000
    val hours = totalSeconds / 3600
    val minutes = (totalSeconds % 3600) / 60
    val seconds = totalSeconds % 60
    return if (hours > 0) {
        String.format(Locale.ROOT, "%d:%02d:%02d", hours, minutes, seconds)
    } else {
        String.format(Locale.ROOT, "%d:%02d", minutes, seconds)
    }
}

internal fun formatSize(bytes: Long): String {
    val gb = bytes / 1024.0 / 1024.0 / 1024.0
    return if (gb >= 1.0) String.format(Locale.ROOT, "%.1f GB", gb) else {
        val mb = bytes / 1024.0 / 1024.0
        String.format(Locale.ROOT, "%.0f MB", mb)
    }
}
