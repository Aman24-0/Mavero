package com.mavero.app.feature.player

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.media3.common.C
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView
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

internal enum class PlayerSheet { NONE, SOURCE, AUDIO, QUALITY, SUBTITLES, SPEED }

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Unwraps the Compose context chain to the hosting Activity (immersive mode). */
private tailrec fun Context.findActivity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.findActivity()
    else -> null
}
