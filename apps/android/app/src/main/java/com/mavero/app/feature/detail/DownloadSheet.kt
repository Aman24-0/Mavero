package com.mavero.app.feature.detail

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import com.mavero.app.BuildConfig
import com.mavero.app.data.network.dto.OneClickSourceDto
import com.mavero.app.ui.components.MaveroImage

/**
 * POLISH R1.2 — the One Click download bottom sheet.
 *
 * Movies: the cards load straight away (NO season/episode params — the
 * server 400s a movie request that carries them). Series/anime: the sheet
 * opens scoped to ONE season+episode (from an episode row's Download icon)
 * and the season/episode chips re-scope it — a tv request always sends BOTH.
 * Tapping a card resolves its "/get?t=…" href to the direct file URL and
 * hands it to the system DownloadManager (notification visible, app's
 * external Downloads folder). POST_NOTIFICATIONS is asked ONCE before the
 * first download on Android 13+.
 *
 * A rejected request shows a READABLE message; in DEBUG builds ONLY it also
 * shows the EXACT outgoing URL so a parameter mismatch is diagnosable on
 * the device.
 *
 * R7 — POSTER BACKDROP: the sheet's background layer is the title's artwork
 * (movie sheet → poster; episode sheet → the episode still when present,
 * else the poster) under a dark scrim + vertical gradient — a dimmed
 * backdrop that never competes with the rows. The backdrop is STATIC (it
 * does not scroll with the source list) and adds no height; the rounded
 * top corners, the handle, the Download title + Close and the quality rows
 * are unchanged (rows keep their own surfaces so they stay legible).
 */
@Composable
fun DownloadSheet(
    state: DownloadSheetState,
    seasons: List<Int>,
    episodes: List<Int>,
    showPickers: Boolean,
    backdropUrl: String?,
    onDismiss: () -> Unit,
    onSelectSeason: (Int) -> Unit,
    onSelectEpisode: (Int) -> Unit,
    onRetry: () -> Unit,
    onPickCard: (OneClickSourceDto) -> Unit,
    onPreparedReady: () -> Unit,
) {
    // POST_NOTIFICATIONS on Android 13+ — asked right before the FIRST
    // download; a denial still starts the download (the notification is
    // simply silent per the system default).
    val context = LocalContext.current
    val notificationPermissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) { _ ->
        // Granted or denied — the download proceeds either way.
        onPreparedReady()
    }

    // The VM resolved a card → ask (13+) → enqueue.
    LaunchedEffect(state) {
        val ready = state as? DownloadSheetState.Ready ?: return@LaunchedEffect
        if (Build.VERSION.SDK_INT >= 33) {
            val granted = ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) ==
                PackageManager.PERMISSION_GRANTED
            if (!granted) {
                notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                return@LaunchedEffect
            }
        }
        onPreparedReady()
    }

    // The dim scrim + tap-to-dismiss layer (unchanged).
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color.Black.copy(alpha = 0.5f))
            .clickable { onDismiss() },
    ) {
        // The sheet: rounded top corners, hairline border, base surface.
        Box(
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .fillMaxWidth()
                .clip(RoundedCornerShape(topStart = 20.dp, topEnd = 20.dp))
                .background(MaterialTheme.colorScheme.surface)
                .border(
                    1.dp,
                    MaterialTheme.colorScheme.outlineVariant,
                    RoundedCornerShape(topStart = 20.dp, topEnd = 20.dp),
                )
                .clickable(enabled = false) { },
        ) {
            // R7 — the STATIC poster backdrop (never scrolls with the rows,
            // never changes the sheet's height) + a dark scrim so every text
            // row stays fully readable over it.
            if (!backdropUrl.isNullOrBlank()) {
                MaveroImage(
                    url = backdropUrl,
                    contentDescription = null,
                    modifier = Modifier.matchParentSize(),
                )
                Box(
                    modifier = Modifier
                        .matchParentSize()
                        .background(
                            Brush.verticalGradient(
                                0f to Color.Black.copy(alpha = 0.66f),
                                0.4f to Color.Black.copy(alpha = 0.78f),
                                1f to Color.Black.copy(alpha = 0.88f),
                            ),
                        ),
                )
            }
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .navigationBarsPadding()
                    .padding(16.dp),
            ) {
                // R7 — the sheet's grab handle.
                Box(
                    modifier = Modifier
                        .align(Alignment.CenterHorizontally)
                        .padding(bottom = 10.dp)
                        .width(36.dp)
                        .height(4.dp)
                        .clip(RoundedCornerShape(2.dp))
                        .background(Color.White.copy(alpha = 0.25f)),
                )
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("Download", color = MaterialTheme.colorScheme.onSurface, style = MaterialTheme.typography.titleMedium)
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

                when (state) {
                    DownloadSheetState.Closed -> Unit
                    DownloadSheetState.Loading -> Box(
                        Modifier.fillMaxWidth().height(140.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        CircularProgressIndicator(color = MaterialTheme.colorScheme.primary)
                    }
                    DownloadSheetState.Disabled -> SheetMessage(
                        // The exact wording the task contract demands for a 404.
                        message = "Downloads are not available right now.",
                    )
                    is DownloadSheetState.Error -> Column {
                        Text(
                            state.message,
                            color = MaterialTheme.colorScheme.onSurface,
                            style = MaterialTheme.typography.bodyMedium,
                        )
                        // R1.2 — the EXACT outgoing request URL, DEBUG builds only.
                        if (BuildConfig.DEBUG && !state.debugUrl.isNullOrBlank()) {
                            Spacer(Modifier.height(6.dp))
                            Text(
                                "Request: ${state.debugUrl}",
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                style = MaterialTheme.typography.labelSmall,
                            )
                        }
                        Spacer(Modifier.height(12.dp))
                        SheetAction(label = "Retry", onClick = onRetry)
                    }
                    is DownloadSheetState.Available -> Column {
                        // Season + episode pickers (series/anime only — a movie
                        // request must NOT carry season/episode).
                        if (showPickers && seasons.isNotEmpty() && episodes.isNotEmpty()) {
                            LazyRow(
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                contentPadding = PaddingValues(vertical = 2.dp),
                            ) {
                                items(seasons, key = { it }) { season ->
                                    SheetChip(
                                        label = "S$season",
                                        highlighted = season == state.season,
                                        onClick = { onSelectSeason(season) },
                                    )
                                }
                            }
                            Spacer(Modifier.height(8.dp))
                            LazyRow(
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                contentPadding = PaddingValues(vertical = 2.dp),
                            ) {
                                items(episodes, key = { it }) { episode ->
                                    SheetChip(
                                        label = "E$episode",
                                        highlighted = episode == state.episode,
                                        onClick = { onSelectEpisode(episode) },
                                    )
                                }
                            }
                            Spacer(Modifier.height(10.dp))
                        }

                        val sources = state.response.sources
                        if (sources.isEmpty()) {
                            Text(
                                text = state.response.reason ?: "No download links were found for this title.",
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                style = MaterialTheme.typography.bodyMedium,
                            )
                        } else {
                            LazyColumn(
                                modifier = Modifier.fillMaxWidth().height(280.dp),
                                verticalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                items(sources, key = { it.href }) { card ->
                                    DownloadCard(card = card, onPick = { onPickCard(card) })
                                }
                            }
                        }
                    }
                    is DownloadSheetState.Resolving -> Box(
                        Modifier.fillMaxWidth().height(140.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            CircularProgressIndicator(color = MaterialTheme.colorScheme.primary)
                            Spacer(Modifier.height(10.dp))
                            Text(
                                "Resolving download link…",
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                style = MaterialTheme.typography.bodyMedium,
                            )
                        }
                    }
                    is DownloadSheetState.Ready -> Unit // the permission flow runs (LaunchedEffect)
                    is DownloadSheetState.Started -> Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        Text(
                            state.message,
                            color = MaterialTheme.colorScheme.onSurface,
                            style = MaterialTheme.typography.bodyMedium,
                        )
                        Spacer(Modifier.height(12.dp))
                        SheetAction(label = "Close", onClick = onDismiss)
                    }
                }
            }
        }
    }
}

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
                1.dp,
                if (highlighted) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outline,
                RoundedCornerShape(10.dp),
            )
            .clickable(onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 8.dp),
    )
}

/** One One Click card: quality (title), size · languages · mirror (meta). */
@Composable
private fun DownloadCard(card: OneClickSourceDto, onPick: () -> Unit) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(MaterialTheme.colorScheme.surfaceContainer)
            .border(1.dp, MaterialTheme.colorScheme.outline, RoundedCornerShape(12.dp))
            .clickable(onClick = onPick)
            .padding(horizontal = 12.dp, vertical = 10.dp),
    ) {
        Text(
            text = card.quality.ifBlank { "Download" },
            color = MaterialTheme.colorScheme.onSurface,
            style = MaterialTheme.typography.titleSmall,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        Spacer(Modifier.height(2.dp))
        val meta = listOf(card.size, card.languages, card.source)
            .filter { it.isNotBlank() }
            .joinToString("  ·  ")
        if (meta.isNotBlank()) {
            Text(
                meta,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                style = MaterialTheme.typography.labelSmall,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        Spacer(Modifier.height(4.dp))
        Text(
            text = "Tap to download",
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            style = MaterialTheme.typography.labelSmall,
        )
    }
}

@Composable
private fun SheetMessage(message: String) {
    Box(Modifier.fillMaxWidth().height(140.dp), contentAlignment = Alignment.Center) {
        Text(
            message,
            color = MaterialTheme.colorScheme.onSurface,
            style = MaterialTheme.typography.bodyMedium,
        )
    }
}

@Composable
private fun SheetAction(label: String, onClick: () -> Unit) {
    Text(
        text = label,
        color = MaterialTheme.colorScheme.onPrimary,
        style = MaterialTheme.typography.labelLarge,
        modifier = Modifier
            .clip(RoundedCornerShape(10.dp))
            .background(MaterialTheme.colorScheme.primary)
            .clickable(onClick = onClick)
            .padding(horizontal = 18.dp, vertical = 9.dp),
    )
}
