package com.mavero.app.playback

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.trackselection.DefaultTrackSelector
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import androidx.media3.session.SessionCommand
import androidx.media3.session.SessionResult
import androidx.media3.session.MediaSession.ConnectionResult.AcceptedResultBuilder
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import dagger.hilt.android.AndroidEntryPoint

/**
 * ANDROID PHASE 1 — the app's MediaSessionService (the playback heart).
 *
 * The service OWNS the ExoPlayer instance + MediaSession, so playback
 * continues in background with the default Media3 notification
 * (play/pause/seek). The UI talks to it through a MediaController:
 *
 *  - stream handoff: the custom SET_STREAM command (see PlaybackContract —
 *    MediaItem cannot carry per-item HTTP headers, so the service applies the
 *    addon-supplied headers to its DefaultHttpDataSource factory and builds
 *    the MediaItem, including the side-loaded subtitle configurations);
 *  - everything else (play/pause/seek/track selection/speed) uses standard
 *    player commands, which the session forwards by default.
 *
 * Audio focus, "becoming noisy" (unplug → pause) and the audio attributes are
 * configured once here. Keep-screen-on is a UI concern (PlayerView).
 */
@OptIn(UnstableApi::class)
@AndroidEntryPoint
class MaveroPlaybackService : MediaSessionService() {

    private var mediaSession: MediaSession? = null

    private lateinit var httpDataSourceFactory: DefaultHttpDataSource.Factory

    override fun onCreate() {
        super.onCreate()

        httpDataSourceFactory = DefaultHttpDataSource.Factory()
            .setAllowCrossProtocolRedirects(true)
            .setConnectTimeoutMs(15_000)
            .setReadTimeoutMs(15_000)

        val trackSelector = DefaultTrackSelector(this)

        val player = ExoPlayer.Builder(this)
            .setRenderersFactory(DefaultRenderersFactory(this))
            .setMediaSourceFactory(DefaultMediaSourceFactory(httpDataSourceFactory))
            .setTrackSelector(trackSelector)
            .setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(C.USAGE_MEDIA)
                    .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE)
                    .build(),
                /* handleAudioFocus = */ true,
            )
            .setHandleAudioBecomingNoisy(true)
            .setSeekBackIncrementMs(10_000)
            .setSeekForwardIncrementMs(10_000)
            .build()

        mediaSession = MediaSession.Builder(this, player)
            .setCallback(StreamSessionCallback())
            .build()
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaSession? = mediaSession

    override fun onTaskRemoved(rootIntent: Intent?) {
        // Keep playing in background (standard MediaSessionService behavior);
        // only stop when nothing is playing at all.
        val player = mediaSession?.player
        if (player == null || !player.playWhenReady || player.mediaItemCount == 0) {
            stopSelf()
        }
    }

    override fun onDestroy() {
        mediaSession?.run {
            player.release()
            release()
        }
        mediaSession = null
        super.onDestroy()
    }

    /** Handles SET_STREAM: headers → factory, MediaItem → player, prepare + play. */
    private fun handleSetStream(args: Bundle): SessionResult {
        val session = mediaSession ?: return SessionResult(SessionResult.RESULT_ERROR_UNKNOWN)
        val url = args.getString(PlaybackContract.ARG_URL) ?: return SessionResult(SessionResult.RESULT_ERROR_BAD_VALUE)
        val mediaId = args.getString(PlaybackContract.ARG_MEDIA_ID) ?: url
        val title = args.getString(PlaybackContract.ARG_TITLE).orEmpty()
        val addonName = args.getString(PlaybackContract.ARG_ADDON_NAME).orEmpty()
        val startPositionMs = args.getLong(PlaybackContract.ARG_START_POSITION_MS, 0L)

        val headers = mutableMapOf<String, String>()
        args.getBundle(PlaybackContract.ARG_HEADERS)?.keySet()?.forEach { key ->
            headers[key] = args.getBundle(PlaybackContract.ARG_HEADERS)!!.getString(key).orEmpty()
        }
        // Per-stream request headers — applied BEFORE the media source tree is
        // built (DefaultHttpDataSource copies the factory defaults when the
        // media source opens connections during prepare()).
        httpDataSourceFactory.setDefaultRequestProperties(headers)

        val subtitleConfigurations = buildList {
            val bundles = args.getParcelableArrayList<Bundle>(PlaybackContract.ARG_SUBTITLES)
            bundles?.forEach { bundle ->
                val subUrl = bundle.getString(PlaybackContract.SUB_URL) ?: return@forEach
                val lang = bundle.getString(PlaybackContract.SUB_LANG)?.takeIf { it.isNotBlank() }
                val label = bundle.getString(PlaybackContract.SUB_LABEL)?.takeIf { it.isNotBlank() }
                val mimeType = if (subUrl.substringBefore('?').substringBefore('#').endsWith(".vtt")) {
                    MimeTypes.TEXT_VTT
                } else {
                    MimeTypes.APPLICATION_SUBRIP
                }
                add(
                    MediaItem.SubtitleConfiguration.Builder(Uri.parse(subUrl))
                        .setMimeType(mimeType)
                        .setLanguage(lang)
                        .setLabel(label)
                        .setSelectionFlags(C.SELECTION_FLAG_DEFAULT)
                        .build()
                )
            }
        }

        val mediaItem = MediaItem.Builder()
            .setMediaId(mediaId)
            .setUri(Uri.parse(url))
            .setSubtitleConfigurations(subtitleConfigurations)
            .setMediaMetadata(
                MediaMetadata.Builder()
                    .setTitle(title.ifBlank { "Mavero" })
                    .setArtist(addonName.ifBlank { null })
                    .build()
            )
            .build()

        val player = session.player
        player.setMediaItem(mediaItem, startPositionMs.takeIf { it > 0 } ?: C.TIME_UNSET)
        player.prepare()
        player.play()
        return SessionResult(SessionResult.RESULT_SUCCESS)
    }

    /**
     * Session callback: declares the custom SET_STREAM command as available
     * (onConnect) and executes it (onCustomCommand). All standard player
     * commands stay available via DEFAULT_SESSION_COMMANDS / player commands.
     */
    private inner class StreamSessionCallback : MediaSession.Callback {

        override fun onConnect(
            session: MediaSession,
            controller: MediaSession.ControllerInfo,
        ): MediaSession.ConnectionResult {
            val sessionCommands = MediaSession.ConnectionResult.DEFAULT_SESSION_COMMANDS.buildUpon()
                .add(SessionCommand(PlaybackContract.ACTION_SET_STREAM, Bundle.EMPTY))
                .build()
            return AcceptedResultBuilder(session)
                .setAvailableSessionCommands(sessionCommands)
                .build()
        }

        override fun onCustomCommand(
            session: MediaSession,
            controller: MediaSession.ControllerInfo,
            customCommand: SessionCommand,
            args: Bundle,
        ): ListenableFuture<SessionResult> {
            return when (customCommand.customAction) {
                PlaybackContract.ACTION_SET_STREAM -> Futures.immediateFuture(handleSetStream(args))
                else -> Futures.immediateFuture(SessionResult(SessionResult.RESULT_ERROR_NOT_SUPPORTED))
            }
        }
    }
}
