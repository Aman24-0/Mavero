package com.mavero.app.feature.detail

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import com.mavero.app.data.network.dto.MediaItemDto
import com.mavero.app.ui.components.MaveroImage
import com.mavero.app.ui.theme.Background

/**
 * R7 (detail redesign) — the HERO: full-bleed 16:9 backdrop with a soft
 * fade into the page background (no hard edge). On top of it, glass controls
 * ONLY: Back (top-left), Share (top-right) and — when the payload carries a
 * trailerKey — the ▶ Trailer pill (bottom-left). Share moved OFF the action
 * row and lives here now (mockup §1).
 *
 * While the inline trailer plays, the artwork is REPLACED by the WebView
 * ([DetailTrailerPlayer]) and the controls collapse to Back + a ✕ close —
 * closing restores the artwork exactly as it was (the WebView is destroyed).
 */
@Composable
internal fun DetailHero(
    item: MediaItemDto,
    trailerActive: Boolean,
    onToggleTrailer: () -> Unit,
    onBack: () -> Unit,
    onShare: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Box(
        modifier = modifier
            .fillMaxWidth()
            .aspectRatio(16f / 9f),
    ) {
        if (trailerActive && !item.trailerKey.isNullOrBlank()) {
            // The embed replaces the artwork; audio stops on close/leave.
            DetailTrailerPlayer(
                trailerKey = item.trailerKey ?: "",
                onClose = onToggleTrailer,
                modifier = Modifier.fillMaxSize(),
            )
            // Back (leaves the page) + ✕ (closes the trailer only).
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier
                    .fillMaxWidth()
                    .statusBarsPadding()
                    .padding(horizontal = 10.dp, vertical = 6.dp),
            ) {
                GlassCircle(icon = {
                    Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back", tint = Color.White)
                }, onClick = onBack)
                Spacer(Modifier.weight(1f))
                GlassCircle(icon = {
                    Icon(Icons.Filled.Close, contentDescription = "Close trailer", tint = Color.White)
                }, onClick = onToggleTrailer)
            }
        } else {
            val heroArt = item.backdropHero ?: item.backdrop
            MaveroImage(
                url = heroArt,
                contentDescription = null,
                modifier = Modifier.fillMaxSize(),
            )
            // Soft fade into the page background (no hard edge).
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(
                        Brush.verticalGradient(
                            0f to Background.copy(alpha = 0.35f),
                            0.32f to Color.Transparent,
                            0.72f to Background.copy(alpha = 0.55f),
                            1f to Background,
                        ),
                    ),
            )
            // Back (top-left) / Share (top-right), below the status bar.
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier
                    .fillMaxWidth()
                    .statusBarsPadding()
                    .padding(horizontal = 10.dp, vertical = 6.dp),
            ) {
                GlassCircle(icon = {
                    Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back", tint = Color.White)
                }, onClick = onBack)
                Spacer(Modifier.weight(1f))
                GlassCircle(icon = {
                    Icon(Icons.Outlined.Share, contentDescription = "Share", tint = Color.White)
                }, onClick = onShare)
            }
            // ▶ Trailer pill (bottom-left) — only when a trailer exists.
            if (!item.trailerKey.isNullOrBlank()) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .align(Alignment.BottomStart)
                        .padding(start = 14.dp, bottom = 14.dp)
                        .height(34.dp)
                        .clip(CircleShape)
                        .background(TrailerPillGlass)
                        .border(1.dp, GlassBorder, CircleShape)
                        .clickable(onClick = onToggleTrailer)
                        .padding(horizontal = 14.dp),
                ) {
                    Icon(
                        Icons.Filled.PlayArrow,
                        contentDescription = null,
                        tint = Color.White,
                        modifier = Modifier.size(16.dp),
                    )
                    Spacer(Modifier.width(8.dp))
                    Text(
                        "Trailer",
                        color = Color.White,
                        style = MaterialTheme.typography.labelLarge,
                    )
                }
            }
        }
    }
}

/** The mockup's 38 dp glass circle (translucent dark + hairline white border). */
@Composable
private fun GlassCircle(icon: @Composable () -> Unit, onClick: () -> Unit) {
    Box(
        modifier = Modifier
            .size(38.dp)
            .clip(CircleShape)
            .background(GlassFill)
            .border(1.dp, GlassBorder, CircleShape)
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        icon()
    }
}

/** Glass fills/borders — alpha tints over the artwork (mockup .glass/.trailer-pill). */
private val GlassFill = Color(0xFF050708).copy(alpha = 0.55f)
private val TrailerPillGlass = Color(0xFF050708).copy(alpha = 0.60f)
private val GlassBorder = Color.White.copy(alpha = 0.16f)
