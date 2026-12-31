package com.mavero.app.feature.player

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Forward10
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Replay10
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Slider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.media3.common.C
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView
import com.mavero.app.data.network.dto.AddonSummaryDto
import com.mavero.app.data.network.dto.StreamDto
import com.mavero.app.ui.theme.AmberHighlight
import com.mavero.app.ui.theme.Surface
import com.mavero.app.ui.theme.TextMuted
import java.util.Locale

/**
 * ANDROID PHASE 1 — the native player screen (B4).
 *
 * Media3 [PlayerView] (no built-in controller) + custom Compose controls:
 * top bar (back/title), bottom bar (play/pause, ±10s, seek bar, time), and
 * the Source · Audio · Quality · Subtitles · Speed buttons with their
 * overlay panels. Every control is clickable → D-pad focusable.
 *
 * The player surface is visible IMMEDIATELY; streams load behind a loading
 * state and the best candidate starts automatically.
 */
@Composable
fun PlayerScreen(
    type: String,
    tmdbId: String,
    season: Int?,
    episode: Int?,
    onBack: () -> Unit,
    modifier: Modifier = Modifier,
    viewModel: PlayerViewModel = hiltViewModel(),
) {
    BackHandler { onBack() }

    val context = LocalContext.current
    val controller by viewModel.controller.collectAsStateWithLifecycle()
    val currentStream by viewModel.currentStream.collectAsStateWithLifecycle()
    val loadingStreams by viewModel.loadingStreams.collectAsStateWithLifecycle()
    val loadError by viewModel.loadError.collectAsStateWithLifecycle()
    val noPlayableSource by viewModel.noPlayableSource.collectAsStateWithLifecycle()
    val detail by viewModel.detail.collectAsStateWithLifecycle()

    var controlsVisible by remember { mutableStateOf(true) }
    var activeSheet by remember { mutableStateOf(PlayerSheet.NONE) }

    Box(modifier = modifier.fillMaxSize().background(Color.Black)) {
        // Player surface — always present so playback "feels instant".
        AndroidView(
            factory = { ctx ->
                PlayerView(ctx).apply {
                    useController = false
                    resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT
                    keepScreenOn = true
                    setShutterBackgroundColor(android.graphics.Color.BLACK)
                }
            },
            update = { playerView -> playerView.player = controller },
            modifier = Modifier.fillMaxSize(),
        )

        // States -------------------------------------------------------
        when {
            loadingStreams -> CenterOverlay {
                CircularProgressIndicator(color = AmberHighlight)
                Spacer(Modifier.height(12.dp))
                Text(
                    text = detail?.title?.let { "Loading streams for $it…" } ?: "Finding streams…",
                    color = Color.White,
                    style = MaterialTheme.typography.bodyMedium,
                )
            }
            loadError != null -> CenterOverlay {
                ErrorPanel(
                    message = loadError ?: "Something went wrong.",
                    onRetry = { viewModel.retryStreams() },
                    onOtherSource = { activeSheet = PlayerSheet.SOURCE },
                )
            }
            noPlayableSource -> CenterOverlay {
                ErrorPanel(
                    message = "No playable source. Every direct source failed on this device.",
                    onRetry = { viewModel.retryStreams() },
                    onOtherSource = { activeSheet = PlayerSheet.SOURCE },
                )
            }
            else -> {
                if (controlsVisible) {
                    ControlsOverlay(
                        title = currentStream?.title ?: detail?.title ?: "Mavero",
                        addonName = currentStream?.addonName ?: "",
                        viewModel = viewModel,
                        onBack = onBack,
                        onShowSheet = { activeSheet = it },
                        onHideControls = { controlsVisible = false },
                    )
                } else {
                    // Tap (or D-pad center) restores the controls.
                    Box(
                        modifier = Modifier
                            .fillMaxSize()
                            .clickable { controlsVisible = true },
                    )
                }
            }
        }

        // Sheets -------------------------------------------------------
        when (activeSheet) {
            PlayerSheet.NONE -> Unit
            PlayerSheet.SOURCE -> SourceSheet(
                viewModel = viewModel,
                onDismiss = { activeSheet = PlayerSheet.NONE },
                onPicked = { activeSheet = PlayerSheet.NONE },
            )
            PlayerSheet.AUDIO -> OptionSheet(
                title = "Audio",
                onDismiss = { activeSheet = PlayerSheet.NONE },
            ) {
                val tracks = viewModel.audioTracks()
                if (tracks.isEmpty()) {
                    SheetRow(text = "Default (source)", selected = true, enabled = false, onSelect = {})
                } else {
                    tracks.forEach { track ->
                        SheetRow(
                            text = track.label,
                            selected = controller?.currentTracks?.groups?.any { group ->
                                group.type == C.TRACK_TYPE_AUDIO && group.isSelected && group.mediaTrackGroup == track.groupMediaId
                            } ?: false,
                            onSelect = { viewModel.selectAudioTrack(track) },
                        )
                    }
                }
            }
            PlayerSheet.QUALITY -> OptionSheet(
                title = "Quality",
                onDismiss = { activeSheet = PlayerSheet.NONE },
            ) {
                if (!viewModel.hasVideoRenditions()) {
                    SheetRow(text = "Auto (source)", selected = true, enabled = false, onSelect = {})
                } else {
                    SheetRow(
                        text = "Auto",
                        selected = controller?.trackSelectionParameters?.overrides?.isEmpty() == true,
                        onSelect = { viewModel.selectQualityAuto() },
                    )
                    viewModel.videoTracks().filter { (it.height ?: 0) > 0 }.forEach { track ->
                        SheetRow(
                            text = track.label,
                            selected = controller?.currentTracks?.groups?.any { group ->
                                group.type == C.TRACK_TYPE_VIDEO && group.isSelected && group.mediaTrackGroup == track.groupMediaId
                            } ?: false,
                            onSelect = { viewModel.selectVideoTrack(track) },
                        )
                    }
                }
            }
            PlayerSheet.SUBTITLES -> OptionSheet(
                title = "Subtitles",
                onDismiss = { activeSheet = PlayerSheet.NONE },
            ) {
                SheetRow(
                    text = "Off",
                    selected = controller?.trackSelectionParameters?.disabledTrackTypes?.contains(C.TRACK_TYPE_TEXT) == true,
                    onSelect = { viewModel.setSubtitlesOff() },
                )
                val subtitleStreams = currentStream?.subtitles.orEmpty()
                subtitleStreams.forEach { subtitle ->
                    val languageCode = subtitle.lang.ifBlank { subtitle.label.lowercase(Locale.ROOT) }
                    SheetRow(
                        text = subtitle.label.ifBlank { subtitle.lang.ifBlank { "Subtitle" } },
                        selected = controller?.trackSelectionParameters?.preferredTextLanguages?.contains(languageCode) == true,
                        onSelect = { viewModel.selectSubtitleLanguage(languageCode) },
                    )
                }
            }
            PlayerSheet.SPEED -> OptionSheet(
                title = "Speed",
                onDismiss = { activeSheet = PlayerSheet.NONE },
            ) {
                val currentSpeed = controller?.playbackParameters?.speed ?: 1f
                listOf(0.5f, 0.75f, 1.0f, 1.25f, 1.5f, 2.0f).forEach { speed ->
                    SheetRow(
                        text = "${speed}x",
                        selected = Math.abs(currentSpeed - speed) < 0.01f,
                        onSelect = { viewModel.setPlaybackSpeed(speed) },
                    )
                }
            }
        }
    }
}

private enum class PlayerSheet { NONE, SOURCE, AUDIO, QUALITY, SUBTITLES, SPEED }

// ---------------------------------------------------------------------------
// Overlays + controls
// ---------------------------------------------------------------------------

@Composable
private fun CenterOverlay(content: @Composable () -> Unit) {
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color.Black.copy(alpha = 0.55f)),
        contentAlignment = Alignment.Center,
    ) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) { content() }
    }
}

@Composable
private fun ErrorPanel(message: String, onRetry: () -> Unit, onOtherSource: () -> Unit) {
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Text(message, color = Color.White, style = MaterialTheme.typography.bodyLarge)
        Spacer(Modifier.height(16.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            SheetButton(label = "Try again", onClick = onRetry)
            SheetButton(label = "Try another source", onClick = onOtherSource)
        }
    }
}

@Composable
private fun ControlsOverlay(
    title: String,
    addonName: String,
    viewModel: PlayerViewModel,
    onBack: () -> Unit,
    onShowSheet: (PlayerSheet) -> Unit,
    onHideControls: () -> Unit,
) {
    val controller = viewModel.controller.collectAsStateWithLifecycle().value
    val position by produceState(0L, controller) {
        while (true) {
            value = controller?.currentPosition ?: 0L
            kotlinx.coroutines.delay(500)
        }
    }
    val duration by produceState(0L, controller) {
        while (true) {
            value = controller?.duration ?: 0L
            kotlinx.coroutines.delay(500)
        }
    }
    val isPlaying = controller?.isPlaying == true

    var dragging by remember { mutableStateOf(false) }
    var dragPosition by remember { mutableStateOf(0L) }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(Color.Black.copy(alpha = 0.35f))
            .clickable(enabled = false) { },
    ) {
        // Top bar -------------------------------------------------------
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .statusBarsPadding()
                .padding(horizontal = 8.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            IconButton(onClick = onBack) {
                Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back", tint = Color.White)
            }
            Column(Modifier.weight(1f)) {
                Text(title, color = Color.White, style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (addonName.isNotBlank()) {
                    Text(addonName, color = TextMuted, style = MaterialTheme.typography.labelSmall)
                }
            }
        }

        Spacer(Modifier.weight(1f))

        // Bottom bar ----------------------------------------------------
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .background(Color.Black.copy(alpha = 0.55f))
                .navigationBarsPadding()
                .padding(horizontal = 16.dp, vertical = 8.dp),
        ) {
            Text(
                text = "${formatTime(position)} / ${formatTime(duration)}",
                color = TextMuted,
                style = MaterialTheme.typography.labelSmall,
            )
            Slider(
                value = if (duration > 0) {
                    ((if (dragging) dragPosition else position).toFloat()) / duration.toFloat()
                } else {
                    0f
                },
                onValueChange = { fraction ->
                    dragging = true
                    dragPosition = (fraction * duration).toLong()
                },
                onValueChangeFinished = {
                    dragging = false
                    viewModel.seekTo(dragPosition)
                },
                modifier = Modifier.fillMaxWidth(),
            )
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                IconButton(onClick = { viewModel.seekBack() }) {
                    Icon(Icons.Filled.Replay10, contentDescription = "Back 10s", tint = Color.White)
                }
                IconButton(onClick = { viewModel.togglePlayPause() }) {
                    Icon(
                        if (isPlaying) Icons.Filled.Pause else Icons.Filled.PlayArrow,
                        contentDescription = if (isPlaying) "Pause" else "Play",
                        tint = Color.White,
                        modifier = Modifier.size(36.dp),
                    )
                }
                IconButton(onClick = { viewModel.seekForward() }) {
                    Icon(Icons.Filled.Forward10, contentDescription = "Forward 10s", tint = Color.White)
                }
                Spacer(Modifier.width(8.dp))
                Row(
                    modifier = Modifier.weight(1f),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    SheetButton(label = "Source", onClick = { onShowSheet(PlayerSheet.SOURCE) })
                    SheetButton(label = "Audio", onClick = { onShowSheet(PlayerSheet.AUDIO) })
                    SheetButton(label = "Quality", onClick = { onShowSheet(PlayerSheet.QUALITY) })
                    SheetButton(label = "Subtitles", onClick = { onShowSheet(PlayerSheet.SUBTITLES) })
                    SheetButton(label = "Speed", onClick = { onShowSheet(PlayerSheet.SPEED) })
                }
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Sheets
// ---------------------------------------------------------------------------

/** Source sheet (owner's exact UX): addons on the left, quality tabs + streams on the right. */
@Composable
private fun SourceSheet(
    viewModel: PlayerViewModel,
    onDismiss: () -> Unit,
    onPicked: () -> Unit,
) {
    val addons by viewModel.addons.collectAsStateWithLifecycle()
    val candidates by viewModel.candidates.collectAsStateWithLifecycle()
    val currentStream by viewModel.currentStream.collectAsStateWithLifecycle()

    var selectedAddon by remember(addons) { mutableStateOf(addons.firstOrNull()) }
    val addonStreams = candidates.filter { it.addonId == selectedAddon?.id }
    val addonQualities = remember(addonStreams) {
        addonStreams.map { it.quality }.distinct()
    }
    var selectedQuality by remember(selectedAddon) { mutableStateOf<String?>(null) }
    val shownStreams = if (selectedQuality == null) addonStreams else addonStreams.filter { it.quality == selectedQuality }

    SheetScaffold(title = "Source", onDismiss = onDismiss) {
        Row(Modifier.fillMaxWidth().height(320.dp)) {
            // Left column: addon list with counts.
            LazyColumn(Modifier.width(132.dp)) {
                items(addons, key = { it.id }) { addon: AddonSummaryDto ->
                    SheetRow(
                        text = "${addon.name} (${addon.count})",
                        selected = addon.id == selectedAddon?.id,
                        onSelect = {
                            selectedAddon = addon
                            selectedQuality = null
                        },
                    )
                }
            }
            Spacer(Modifier.width(12.dp))
            // Right side: quality tabs + stream rows.
            Column(Modifier.weight(1f)) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    SheetButton(label = "Auto", onClick = { selectedQuality = null }, highlighted = selectedQuality == null)
                    addonQualities.forEach { quality ->
                        SheetButton(
                            label = quality,
                            onClick = { selectedQuality = quality },
                            highlighted = quality == selectedQuality,
                        )
                    }
                }
                Spacer(Modifier.height(8.dp))
                LazyColumn(Modifier.weight(1f)) {
                    items(shownStreams, key = { it.id }) { stream: StreamDto ->
                        SheetRow(
                            text = stream.title,
                            selected = stream.id == currentStream?.id,
                            subText = listOfNotNull(
                                stream.audio.firstOrNull()?.replaceFirstChar { it.uppercase(Locale.ROOT) },
                                stream.sizeBytes?.let { formatSize(it) },
                            ).joinToString(" · "),
                            onSelect = {
                                viewModel.playStream(stream)
                                onPicked()
                            },
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun OptionSheet(title: String, onDismiss: () -> Unit, content: @Composable () -> Unit) {
    SheetScaffold(title = title, onDismiss = onDismiss) {
        Column(Modifier.height(280.dp)) { content() }
    }
}

@Composable
private fun SheetScaffold(title: String, onDismiss: () -> Unit, content: @Composable () -> Unit) {
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color.Black.copy(alpha = 0.5f))
            .clickable { onDismiss() },
    ) {
        Column(
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .fillMaxWidth()
                .clip(RoundedCornerShape(topStart = 20.dp, topEnd = 20.dp))
                .background(Surface)
                .clickable(enabled = false) { }
                .padding(16.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(title, color = Color.White, style = MaterialTheme.typography.titleMedium)
                Spacer(Modifier.weight(1f))
                Text(
                    text = "Close",
                    color = AmberHighlight,
                    style = MaterialTheme.typography.labelLarge,
                    modifier = Modifier
                        .clip(RoundedCornerShape(8.dp))
                        .clickable { onDismiss() }
                        .padding(8.dp),
                )
            }
            Spacer(Modifier.height(12.dp))
            content()
        }
    }
}

@Composable
private fun SheetRow(
    text: String,
    selected: Boolean,
    onSelect: () -> Unit,
    enabled: Boolean = true,
    subText: String? = null,
) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(Color.White.copy(alpha = 0.04f))
            .border(
                width = 1.dp,
                color = if (selected) AmberHighlight else Color.Transparent,
                shape = RoundedCornerShape(12.dp),
            )
            .clickable(enabled = enabled, onClick = onSelect)
            .padding(horizontal = 12.dp, vertical = 10.dp),
    ) {
        Text(
            text = text,
            color = if (enabled) {
                if (selected) AmberHighlight else Color.White
            } else {
                TextMuted
            },
            style = MaterialTheme.typography.bodyMedium,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        if (subText != null) {
            Text(subText, color = TextMuted, style = MaterialTheme.typography.labelSmall)
        }
    }
}

@Composable
private fun SheetButton(label: String, onClick: () -> Unit, highlighted: Boolean = false) {
    Text(
        text = label,
        color = if (highlighted) AmberHighlight else Color.White,
        style = MaterialTheme.typography.labelLarge,
        modifier = Modifier
            .clip(RoundedCornerShape(10.dp))
            .background(Color.White.copy(alpha = 0.08f))
            .border(
                width = 1.dp,
                color = if (highlighted) AmberHighlight else Color.Transparent,
                shape = RoundedCornerShape(10.dp),
            )
            .clickable(onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 8.dp),
    )
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

private fun formatTime(ms: Long): String {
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

private fun formatSize(bytes: Long): String {
    val gb = bytes / 1024.0 / 1024.0 / 1024.0
    return if (gb >= 1.0) String.format(Locale.ROOT, "%.1f GB", gb) else {
        val mb = bytes / 1024.0 / 1024.0
        String.format(Locale.ROOT, "%.0f MB", mb)
    }
}
