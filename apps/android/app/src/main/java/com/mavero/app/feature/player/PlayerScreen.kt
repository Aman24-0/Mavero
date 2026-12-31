package com.mavero.app.feature.player

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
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
import androidx.compose.foundation.lazy.LazyRow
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
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.media3.common.C
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView
import com.mavero.app.data.network.dto.AddonSummaryDto
import com.mavero.app.data.network.dto.EmbedDto
import com.mavero.app.data.network.dto.StreamDto
import com.mavero.app.ui.theme.OutlineVariant
import com.mavero.app.ui.theme.Surface
import com.mavero.app.ui.theme.TextMuted
import java.util.Locale

/**
 * The native player screen — ANDROID PHASE 2 (PART B): same playback engine
 * and source-selection logic as Phase 1 (NOT redesigned), with a cleaned-up,
 * ordered UI:
 *
 *  B1  full-screen route (rendered outside the bottom-nav scaffold by the
 *      NavHost), edge-to-edge, black background; system bars hidden while
 *      playing, shown when the controls are up. Back (top-left or system)
 *      closes the player AND stops playback.
 *  B2  one ordered control overlay: top bar (back · title · muted source
 *      name), centre (big play/pause when paused, buffering spinner, ±10s in
 *      the centre row), bottom block (seek bar → one-line time → a row of 5
 *      equal Source/Audio/Quality/Subtitles/Speed buttons that NEVER wrap).
 *      Auto-hides after ~3s of no interaction; a tap on the video toggles.
 *  B3  the Source sheet keeps the EXACT Phase 1 UX (left addons, right
 *      quality tabs + streams), laid out cleanly; all sheets use the theme
 *      tokens with WHITE selected states (no orange anywhere). PHASE 3: a
 *      second "Embeds" section lists the Mavero embeds — picking one switches
 *      the player to embed mode with that embed.
 *  PHASE 3 (Part B): when every addon candidate fails, the player falls back
 *      to the embeds (WebView) automatically — per-embed failures walk the
 *      list; when every embed fails too, the honest "No playable source"
 *      state appears.
 *  PHASE 3 (Part C): an Up Next card (episode label + ~10s countdown, Play
 *      now / Cancel) arms within ~30s of the end and switches THIS screen to
 *      the next episode (ViewModel state update, not a route re-create).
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
    BackHandler {
        viewModel.stopPlayback()
        onBack()
    }

    val context = LocalContext.current
    val view = LocalView.current
    val controller by viewModel.controller.collectAsStateWithLifecycle()
    val currentStream by viewModel.currentStream.collectAsStateWithLifecycle()
    val loadingStreams by viewModel.loadingStreams.collectAsStateWithLifecycle()
    val loadError by viewModel.loadError.collectAsStateWithLifecycle()
    val noPlayableSource by viewModel.noPlayableSource.collectAsStateWithLifecycle()
    val detail by viewModel.detail.collectAsStateWithLifecycle()

    // PHASE 3 — embed fallback + Up Next.
    val activeEmbed by viewModel.activeEmbed.collectAsStateWithLifecycle()
    val embedLoading by viewModel.embedLoading.collectAsStateWithLifecycle()
    val upNext by viewModel.upNext.collectAsStateWithLifecycle()

    var controlsVisible by remember { mutableStateOf(true) }
    var activeSheet by remember { mutableStateOf(PlayerSheet.NONE) }
    // Bumped on every user interaction so the auto-hide timer restarts.
    var interactionTick by remember { mutableIntStateOf(0) }

    fun userActivity() {
        controlsVisible = true
        interactionTick += 1
    }

    // Immersive system bars: hidden while playing/controls hidden, shown when
    // the controls are up. Restored when the screen goes away.
    DisposableEffect(context, view) {
        val insetsController = context.findActivity()?.window?.let { WindowCompat.getInsetsController(it, view) }
        onDispose {
            insetsController?.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_DEFAULT
            insetsController?.show(WindowInsetsCompat.Type.systemBars())
        }
    }
    LaunchedEffect(controlsVisible) {
        val insetsController = context.findActivity()?.window?.let { WindowCompat.getInsetsController(it, view) }
            ?: return@LaunchedEffect
        insetsController.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        if (controlsVisible) {
            insetsController.show(WindowInsetsCompat.Type.systemBars())
        } else {
            insetsController.hide(WindowInsetsCompat.Type.systemBars())
        }
    }

    // B2: auto-hide after ~3s of no interaction — never while a sheet is open
    // or a seek drag is in progress.
    LaunchedEffect(controlsVisible, activeSheet, interactionTick) {
        if (controlsVisible && activeSheet == PlayerSheet.NONE) {
            kotlinx.coroutines.delay(3_000)
            controlsVisible = false
        }
    }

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
        val currentEmbed = activeEmbed
        when {
            loadingStreams -> CenterOverlay {
                CircularProgressIndicator(color = MaterialTheme.colorScheme.primary)
                Spacer(Modifier.height(12.dp))
                Text(
                    text = "Loading sources…",
                    color = MaterialTheme.colorScheme.primary,
                    style = MaterialTheme.typography.bodyMedium,
                )
            }
            loadError != null -> CenterOverlay {
                ErrorPanel(
                    message = loadError ?: "Something went wrong.",
                    onRetry = { viewModel.retryStreams(); userActivity() },
                    onOtherSource = { activeSheet = PlayerSheet.SOURCE },
                    onBack = onBack,
                )
            }
            // PHASE 3 (Part B): fetching the Mavero embeds for the fallback.
            embedLoading -> CenterOverlay {
                CircularProgressIndicator(color = MaterialTheme.colorScheme.primary)
                Spacer(Modifier.height(12.dp))
                Text(
                    text = "Loading embeds…",
                    color = MaterialTheme.colorScheme.primary,
                    style = MaterialTheme.typography.bodyMedium,
                )
            }
            // PHASE 3 (Part B): the WebView embed player — same route, black
            // surface, its own top bar below, no bottom nav (Phase 2 route).
            currentEmbed != null -> {
                EmbedWebView(
                    embed = currentEmbed,
                    onFailed = { viewModel.reportEmbedFailed() },
                    modifier = Modifier.fillMaxSize(),
                )
                EmbedTopBar(
                    title = detail?.title ?: "Mavero",
                    embedName = currentEmbed.name,
                    onBack = {
                        viewModel.stopPlayback()
                        onBack()
                    },
                    modifier = Modifier
                        .align(Alignment.TopCenter)
                        .fillMaxWidth(),
                )
            }
            noPlayableSource -> CenterOverlay {
                ErrorPanel(
                    message = "No playable source. Every direct source and embed failed on this device.",
                    onRetry = { viewModel.retryStreams(); userActivity() },
                    onOtherSource = { activeSheet = PlayerSheet.SOURCE },
                    onBack = onBack,
                )
            }
            else -> {
                if (controlsVisible) {
                    ControlsOverlay(
                        title = detail?.title ?: currentStream?.title ?: "Mavero",
                        sourceName = currentStream?.addonName ?: "",
                        viewModel = viewModel,
                        onBack = {
                            viewModel.stopPlayback()
                            onBack()
                        },
                        onShowSheet = { activeSheet = it },
                        onUserActivity = ::userActivity,
                        onHideControls = { controlsVisible = false },
                    )
                } else {
                    // Tap (or D-pad center) on the video toggles the controls
                    // (same contract as the web player).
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
                onDismiss = { activeSheet = PlayerSheet.NONE; userActivity() },
                onPicked = { activeSheet = PlayerSheet.NONE; userActivity() },
            )
            PlayerSheet.AUDIO -> OptionSheet(
                title = "Audio",
                onDismiss = { activeSheet = PlayerSheet.NONE; userActivity() },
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
                            onSelect = {
                                viewModel.selectAudioTrack(track)
                                userActivity()
                            },
                        )
                    }
                }
            }
            PlayerSheet.QUALITY -> OptionSheet(
                title = "Quality",
                onDismiss = { activeSheet = PlayerSheet.NONE; userActivity() },
            ) {
                if (!viewModel.hasVideoRenditions()) {
                    SheetRow(text = "Auto (source)", selected = true, enabled = false, onSelect = {})
                } else {
                    SheetRow(
                        text = "Auto",
                        selected = controller?.trackSelectionParameters?.overrides?.isEmpty() == true,
                        onSelect = {
                            viewModel.selectQualityAuto()
                            userActivity()
                        },
                    )
                    viewModel.videoTracks().filter { (it.height ?: 0) > 0 }.forEach { track ->
                        SheetRow(
                            text = track.label,
                            selected = controller?.currentTracks?.groups?.any { group ->
                                group.type == C.TRACK_TYPE_VIDEO && group.isSelected && group.mediaTrackGroup == track.groupMediaId
                            } ?: false,
                            onSelect = {
                                viewModel.selectVideoTrack(track)
                                userActivity()
                            },
                        )
                    }
                }
            }
            PlayerSheet.SUBTITLES -> OptionSheet(
                title = "Subtitles",
                onDismiss = { activeSheet = PlayerSheet.NONE; userActivity() },
            ) {
                SheetRow(
                    text = "Off",
                    selected = controller?.trackSelectionParameters?.disabledTrackTypes?.contains(C.TRACK_TYPE_TEXT) == true,
                    onSelect = {
                        viewModel.setSubtitlesOff()
                        userActivity()
                    },
                )
                val subtitleStreams = currentStream?.subtitles.orEmpty()
                subtitleStreams.forEach { subtitle ->
                    val languageCode = subtitle.lang.ifBlank { subtitle.label.lowercase(Locale.ROOT) }
                    SheetRow(
                        text = subtitle.label.ifBlank { subtitle.lang.ifBlank { "Subtitle" } },
                        selected = controller?.trackSelectionParameters?.preferredTextLanguages?.contains(languageCode) == true,
                        onSelect = {
                            viewModel.selectSubtitleLanguage(languageCode)
                            userActivity()
                        },
                    )
                }
            }
            PlayerSheet.SPEED -> OptionSheet(
                title = "Speed",
                onDismiss = { activeSheet = PlayerSheet.NONE; userActivity() },
            ) {
                val currentSpeed = controller?.playbackParameters?.speed ?: 1f
                listOf(0.5f, 0.75f, 1.0f, 1.25f, 1.5f, 2.0f).forEach { speed ->
                    SheetRow(
                        text = "${speed}x",
                        selected = Math.abs(currentSpeed - speed) < 0.01f,
                        onSelect = {
                            viewModel.setPlaybackSpeed(speed)
                            userActivity()
                        },
                    )
                }
            }
        }

        // PHASE 3 (Part C) — the Up Next card sits ABOVE everything (it is a
        // playback state, not chrome): it shows even while the controls are
        // hidden, and only during ExoPlayer playback (never embed mode).
        if (currentEmbed == null) {
            upNext?.let { state ->
                UpNextCard(
                    state = state,
                    onPlayNow = { viewModel.upNextPlayNow() },
                    onCancel = { viewModel.cancelUpNext() },
                    modifier = Modifier
                        .align(Alignment.BottomCenter)
                        .navigationBarsPadding()
                        .padding(start = 16.dp, end = 16.dp, bottom = 96.dp),
                )
            }
        }
    }
}

private enum class PlayerSheet { NONE, SOURCE, AUDIO, QUALITY, SUBTITLES, SPEED }

// ---------------------------------------------------------------------------
// Overlays + controls (B2 — one clean, ordered layout)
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
private fun ErrorPanel(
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
private fun EmbedTopBar(title: String, embedName: String, onBack: () -> Unit, modifier: Modifier = Modifier) {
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
private fun UpNextCard(
    state: PlayerViewModel.UpNextState,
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
private fun ControlsOverlay(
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
private fun ControlButton(label: String, modifier: Modifier = Modifier, onClick: () -> Unit) {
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

// ---------------------------------------------------------------------------
// Sheets (B3 — clean layout, theme tokens, white selected states)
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
    // PHASE 3 (Part B1) — the "Embeds" section at the bottom.
    val embeds by viewModel.embeds.collectAsStateWithLifecycle()
    val activeEmbed by viewModel.activeEmbed.collectAsStateWithLifecycle()

    var selectedAddon by remember(addons) { mutableStateOf(addons.firstOrNull()) }
    val addonStreams = candidates.filter { it.addonId == selectedAddon?.id }
    val addonQualities = remember(addonStreams) {
        // The payload's own quality order (already ranked server-side) — the
        // tabs never re-order the streams; "Auto" sits in front.
        addonStreams.map { it.quality }.distinct()
    }
    var selectedQuality by remember(selectedAddon) { mutableStateOf<String?>(null) }
    val shownStreams = if (selectedQuality == null) addonStreams else addonStreams.filter { it.quality == selectedQuality }

    SheetScaffold(title = "Source", onDismiss = onDismiss) {
        Column(Modifier.fillMaxWidth().height(if (embeds.isEmpty()) 340.dp else 470.dp)) {
            Row(Modifier.fillMaxWidth().weight(1f)) {
                // Left column: fixed ~120dp, addon chips with counts.
                LazyColumn(
                    modifier = Modifier.width(120.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    items(addons, key = { it.id }) { addon: AddonSummaryDto ->
                        AddonChip(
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
                // Right side: quality tabs (horizontally scrollable, never wrap) + stream rows.
                Column(Modifier.weight(1f)) {
                    LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        item {
                            SheetChip(label = "Auto", highlighted = selectedQuality == null, onClick = { selectedQuality = null })
                        }
                        items(addonQualities.drop(1), key = { it }) { quality ->
                            SheetChip(
                                label = quality,
                                highlighted = quality == selectedQuality,
                                onClick = { selectedQuality = quality },
                            )
                        }
                    }
                    Spacer(Modifier.height(8.dp))
                    LazyColumn(
                        modifier = Modifier.weight(1f),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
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

            // PHASE 3 (Part B1) — the second section: the Mavero embeds, in
            // server order. Picking one switches the player to embed mode.
            if (embeds.isNotEmpty()) {
                Spacer(Modifier.height(10.dp))
                Text(
                    text = "Embeds",
                    color = MaterialTheme.colorScheme.onSurface,
                    style = MaterialTheme.typography.titleSmall,
                )
                Spacer(Modifier.height(6.dp))
                LazyColumn(
                    modifier = Modifier.fillMaxWidth().height(120.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    items(embeds, key = { it.id }) { embed: EmbedDto ->
                        SheetRow(
                            text = embed.name,
                            selected = embed.id == activeEmbed?.id,
                            subText = listOfNotNull(
                                when (embed.badge) {
                                    "ad-free" -> "ad-free"
                                    "ads" -> "contains ads"
                                    else -> null
                                },
                            ).joinToString(" · ").takeIf { it.isNotBlank() },
                            onSelect = {
                                viewModel.playEmbed(embed)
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
        Column(Modifier.height(300.dp)) { content() }
    }
}

/**
 * Sheet chrome: #080B0D surface, #1A1E21 border, 20dp radius, WHITE title and
 * Close (never amber) — PART A token rules.
 */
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
                .border(1.dp, OutlineVariant, RoundedCornerShape(topStart = 20.dp, topEnd = 20.dp))
                .clickable(enabled = false) { }
                .navigationBarsPadding()
                .padding(16.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(title, color = MaterialTheme.colorScheme.onSurface, style = MaterialTheme.typography.titleMedium)
                Spacer(Modifier.weight(1f))
                Text(
                    text = "Close",
                    color = MaterialTheme.colorScheme.onSurface,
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

/** Left-column addon chip: selected = white border + white text, maxLines 1. */
@Composable
private fun AddonChip(text: String, selected: Boolean, onSelect: () -> Unit) {
    Text(
        text = text,
        color = if (selected) MaterialTheme.colorScheme.onSurface else TextMuted,
        style = MaterialTheme.typography.labelMedium,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
        softWrap = false,
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(10.dp))
            .background(MaterialTheme.colorScheme.surfaceContainer)
            .border(
                width = 1.dp,
                color = if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outline,
                shape = RoundedCornerShape(10.dp),
            )
            .clickable(onClick = onSelect)
            .padding(horizontal = 10.dp, vertical = 10.dp),
    )
}

/** Right-side quality tab chip: sized to content in a LazyRow — never wraps. */
@Composable
private fun SheetChip(label: String, highlighted: Boolean, onClick: () -> Unit) {
    Text(
        text = label,
        color = if (highlighted) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurface,
        style = MaterialTheme.typography.labelLarge,
        maxLines = 1,
        softWrap = false,
        overflow = TextOverflow.Ellipsis,
        modifier = Modifier
            .clip(RoundedCornerShape(10.dp))
            .background(if (highlighted) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surfaceContainerHigh)
            .border(
                width = 1.dp,
                color = if (highlighted) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outline,
                shape = RoundedCornerShape(10.dp),
            )
            .clickable(onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 8.dp),
    )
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
            .background(MaterialTheme.colorScheme.surfaceContainer)
            .border(
                width = 1.dp,
                color = if (selected) MaterialTheme.colorScheme.primary else Color.Transparent,
                shape = RoundedCornerShape(12.dp),
            )
            .clickable(enabled = enabled, onClick = onSelect)
            .padding(horizontal = 12.dp, vertical = 10.dp),
    ) {
        Text(
            text = text,
            color = if (enabled) MaterialTheme.colorScheme.onSurface else TextMuted,
            style = MaterialTheme.typography.bodyMedium,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        if (subText != null && subText.isNotBlank()) {
            Text(
                subText,
                color = TextMuted,
                fontSize = 12.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

@Composable
private fun SheetButton(label: String, onClick: () -> Unit, highlighted: Boolean = false) {
    Text(
        text = label,
        color = MaterialTheme.colorScheme.onSurface,
        style = MaterialTheme.typography.labelLarge,
        maxLines = 1,
        softWrap = false,
        modifier = Modifier
            .clip(RoundedCornerShape(10.dp))
            .background(MaterialTheme.colorScheme.surfaceContainerHigh)
            .border(
                width = 1.dp,
                color = if (highlighted) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outline,
                shape = RoundedCornerShape(10.dp),
            )
            .clickable(onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 8.dp),
    )
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Unwraps the Compose context chain to the hosting Activity (immersive mode). */
private tailrec fun Context.findActivity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.findActivity()
    else -> null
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
