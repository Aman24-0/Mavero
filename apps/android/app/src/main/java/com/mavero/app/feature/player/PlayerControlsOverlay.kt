package com.mavero.app.feature.player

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
import androidx.compose.material3.SliderDefaults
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
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.media3.common.C
import com.mavero.app.ui.theme.OutlineVariant
import com.mavero.app.ui.theme.Surface
import com.mavero.app.ui.theme.TextMuted

// ---------------------------------------------------------------------------
// Overlays + controls (B2 — one clean, ordered layout)
// ---------------------------------------------------------------------------

@Composable
internal fun CenterOverlay(content: @Composable () -> Unit) {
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
internal fun ErrorPanel(
    message: String,
    onRetry: () -> Unit,
    onOtherSource: () -> Unit,
    onBack: (() -> Unit)? = null,
) {
    Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.padding(24.dp)) {
        Text(
            message,
            color = MaterialTheme.colorScheme.primary,
            style = MaterialTheme.typography.bodyLarge,
            textAlign = androidx.compose.ui.text.style.TextAlign.Center,
        )
        Spacer(Modifier.height(16.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            SheetButton(label = "Try again", onClick = onRetry)
            SheetButton(label = "Try another source", onClick = onOtherSource)
        }
        // R1.6 — the readable error state ALWAYS offers an exit: Back closes
        // the player (stops playback), same semantics as the top bar.
        if (onBack != null) {
            Spacer(Modifier.height(4.dp))
            Text(
                text = "Back",
                color = TextMuted,
                style = MaterialTheme.typography.labelLarge,
                modifier = Modifier
                    .clip(androidx.compose.foundation.shape.RoundedCornerShape(10.dp))
                    .clickable(onClick = onBack)
                    .padding(horizontal = 18.dp, vertical = 9.dp),
            )
        }
    }
}

/**
 * PHASE 3 (Part B) — the embed mode's top bar: back · content title · the
 * current embed's name muted below (same bar shape as the ExoPlayer overlay,
 * but persistent — the WebView has no controls to bring it back).
 */
@Composable
internal fun EmbedTopBar(title: String, embedName: String, onBack: () -> Unit, modifier: Modifier = Modifier) {
    Row(
        modifier = modifier
            .background(Color.Black.copy(alpha = 0.55f))
            .statusBarsPadding()
            .padding(horizontal = 8.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        IconButton(onClick = onBack) {
            Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back", tint = MaterialTheme.colorScheme.primary)
        }
        Column(Modifier.weight(1f)) {
            Text(
                text = title,
                color = MaterialTheme.colorScheme.primary,
                style = MaterialTheme.typography.titleMedium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (embedName.isNotBlank()) {
                Text(
                    text = embedName,
                    color = TextMuted,
                    style = MaterialTheme.typography.labelSmall,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

/**
 * PHASE 3 (Part C) — the Up Next binge card: episode label + ~10s countdown
 * with Play now / Cancel. Theme tokens (surface sheet look, white actions).
 */
@Composable
internal fun UpNextCard(
    state: UpNextState,
    onPlayNow: () -> Unit,
    onCancel: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(Surface)
            .border(1.dp, OutlineVariant, RoundedCornerShape(16.dp))
            .padding(14.dp),
    ) {
        Text(
            text = "Next episode in ${state.countdownSeconds}s",
            color = TextMuted,
            style = MaterialTheme.typography.labelMedium,
        )
        Spacer(Modifier.height(4.dp))
        Text(
            text = state.next.label,
            color = MaterialTheme.colorScheme.onSurface,
            style = MaterialTheme.typography.titleSmall,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
        )
        Spacer(Modifier.height(10.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(
                text = "Play now",
                color = MaterialTheme.colorScheme.onPrimary,
                style = MaterialTheme.typography.labelLarge,
                modifier = Modifier
                    .clip(RoundedCornerShape(10.dp))
                    .background(MaterialTheme.colorScheme.primary)
                    .clickable(onClick = onPlayNow)
                    .padding(horizontal = 18.dp, vertical = 9.dp),
            )
            Text(
                text = "Cancel",
                color = MaterialTheme.colorScheme.onSurface,
                style = MaterialTheme.typography.labelLarge,
                modifier = Modifier
                    .clip(RoundedCornerShape(10.dp))
                    .background(MaterialTheme.colorScheme.surfaceContainerHigh)
                    .border(1.dp, MaterialTheme.colorScheme.outline, RoundedCornerShape(10.dp))
                    .clickable(onClick = onCancel)
                    .padding(horizontal = 18.dp, vertical = 9.dp),
            )
        }
    }
}

@Composable
internal fun ControlsOverlay(
    title: String,
    sourceName: String,
    viewModel: PlayerViewModel,
    onBack: () -> Unit,
    onShowSheet: (PlayerSheet) -> Unit,
    onUserActivity: () -> Unit,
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
    val isBuffering = controller?.playbackState == androidx.media3.common.Player.STATE_BUFFERING

    var dragging by remember { mutableStateOf(false) }
    var dragPosition by remember { mutableStateOf(0L) }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(Color.Black.copy(alpha = 0.35f)),
    ) {
        // Top bar (single row): back · content title (muted source name below).
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .statusBarsPadding()
                .padding(horizontal = 8.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            IconButton(onClick = onBack) {
                Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back", tint = MaterialTheme.colorScheme.primary)
            }
            Column(Modifier.weight(1f)) {
                Text(
                    text = title,
                    color = MaterialTheme.colorScheme.primary,
                    style = MaterialTheme.typography.titleMedium,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                if (sourceName.isNotBlank()) {
                    Text(
                        text = sourceName,
                        color = TextMuted,
                        style = MaterialTheme.typography.labelSmall,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }

        // Centre: big play/pause (only when paused) + buffering spinner, with
        // the ±10s buttons in the SAME centre row (never scattered).
        Box(
            modifier = Modifier
                .weight(1f)
                .fillMaxWidth()
                .clickable { onHideControls() },
            contentAlignment = Alignment.Center,
        ) {
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                if (isBuffering) {
                    CircularProgressIndicator(
                        color = MaterialTheme.colorScheme.primary,
                        modifier = Modifier.size(28.dp),
                        strokeWidth = 3.dp,
                    )
                    Spacer(Modifier.height(10.dp))
                }
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(28.dp),
                ) {
                    IconButton(onClick = { viewModel.seekBack(); onUserActivity() }) {
                        Icon(Icons.Filled.Replay10, contentDescription = "Back 10s", tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(34.dp))
                    }
                    // Play/pause lives in the centre row with the ±10s buttons.
                    // BIG while paused (invite to resume); regular-size pause
                    // while playing so pausing is always one tap away.
                    IconButton(onClick = { viewModel.togglePlayPause(); onUserActivity() }) {
                        Icon(
                            if (isPlaying) Icons.Filled.Pause else Icons.Filled.PlayArrow,
                            contentDescription = if (isPlaying) "Pause" else "Play",
                            tint = MaterialTheme.colorScheme.primary,
                            modifier = Modifier.size(if (isPlaying) 48.dp else 64.dp),
                        )
                    }
                    IconButton(onClick = { viewModel.seekForward(); onUserActivity() }) {
                        Icon(Icons.Filled.Forward10, contentDescription = "Forward 10s", tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(34.dp))
                    }
                }
            }
        }

        // Bottom block: seek bar → one-line time → 5 equal buttons.
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .background(Color.Black.copy(alpha = 0.45f))
                .navigationBarsPadding()
                .padding(horizontal = 16.dp, vertical = 10.dp),
        ) {
            Slider(
                value = if (duration > 0) {
                    ((if (dragging) dragPosition else position).toFloat()) / duration.toFloat()
                } else {
                    0f
                },
                onValueChange = { fraction ->
                    dragging = true
                    dragPosition = (fraction * duration).toLong()
                    onUserActivity()
                },
                onValueChangeFinished = {
                    dragging = false
                    viewModel.seekTo(dragPosition)
                },
                colors = SliderDefaults.colors(
                    thumbColor = MaterialTheme.colorScheme.primary,
                    activeTrackColor = MaterialTheme.colorScheme.primary,
                    inactiveTrackColor = MaterialTheme.colorScheme.outline,
                ),
                modifier = Modifier.fillMaxWidth(),
            )
            Text(
                text = "${formatTime(position)} / ${formatTime(duration)}",
                color = TextMuted,
                style = MaterialTheme.typography.labelSmall.merge(
                    TextStyle(fontFeatureSettings = "tnum"), // tabular numbers
                ),
                modifier = Modifier.padding(top = 2.dp),
            )
            Spacer(Modifier.height(8.dp))
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                // Five EQUAL buttons — weight(1f) each, single line, never
                // wrapping on any phone width.
                ControlButton("Source", Modifier.weight(1f)) { onShowSheet(PlayerSheet.SOURCE); onUserActivity() }
                ControlButton("Audio", Modifier.weight(1f)) { onShowSheet(PlayerSheet.AUDIO); onUserActivity() }
                ControlButton("Quality", Modifier.weight(1f)) { onShowSheet(PlayerSheet.QUALITY); onUserActivity() }
                ControlButton("Subtitles", Modifier.weight(1f)) { onShowSheet(PlayerSheet.SUBTITLES); onUserActivity() }
                ControlButton("Speed", Modifier.weight(1f)) { onShowSheet(PlayerSheet.SPEED); onUserActivity() }
            }
        }
    }
}

/**
 * One control pill: dark translucent background (rgba(0,0,0,0.55)), white
 * 13sp label, single line, ellipsis — NEVER wraps or stacks vertically.
 */
@Composable
internal fun ControlButton(label: String, modifier: Modifier = Modifier, onClick: () -> Unit) {
    Box(
        modifier = modifier
            .clip(RoundedCornerShape(10.dp))
            .background(Color.Black.copy(alpha = 0.55f))
            .border(1.dp, Color.White.copy(alpha = 0.16f), RoundedCornerShape(10.dp))
            .clickable(onClick = onClick)
            .padding(vertical = 9.dp, horizontal = 4.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = label,
            color = MaterialTheme.colorScheme.primary,
            fontSize = 13.sp,
            maxLines = 1,
            softWrap = false,
            overflow = TextOverflow.Ellipsis,
        )
    }
}
