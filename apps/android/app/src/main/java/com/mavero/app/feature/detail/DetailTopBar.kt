package com.mavero.app.feature.detail

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.mavero.app.ui.theme.Background
import com.mavero.app.ui.theme.OutlineVariant
import com.mavero.app.ui.theme.Spacing

/**
 * R7 — the two BARS of the detail page:
 *
 *  - [DetailTopBar]: the plain translucent back bar the LOADING skeleton
 *    still shows (the loaded page's back control lives on the hero);
 *
 *  - [DetailMiniBar]: the STICKY mini bar — back · title (1 line) · share —
 *    that appears once the hero scrolls away and hides again on the way up.
 *    Visibility is a derivedStateOf BOOLEAN (reads the list state only when
 *    the predicate flips), so there is NO per-frame recomposition; the
 *    hairline bottom edge is a drawBehind pass, not another node.
 */
@Composable
internal fun DetailTopBar(onBack: () -> Unit, transparent: Boolean, modifier: Modifier = Modifier) {
    Row(
        modifier = modifier
            .fillMaxWidth()
            .then(
                if (transparent) {
                    Modifier
                } else {
                    Modifier.background(MaterialTheme.colorScheme.background)
                },
            )
            .padding(horizontal = Spacing.xs, vertical = Spacing.xs),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        IconButton(onClick = onBack) {
            Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back", tint = MaterialTheme.colorScheme.onSurface)
        }
    }
}

/** Mini-bar geometry (mockup .minibar: ~54 dp, semi-opaque, hairline edge). */
private val MINI_BAR_HEIGHT = 54.dp

@Composable
internal fun DetailMiniBar(
    title: String,
    onBack: () -> Unit,
    onShare: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Box(
        modifier = modifier
            .fillMaxWidth()
            .statusBarsPadding(),
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier
                .fillMaxWidth()
                .height(MINI_BAR_HEIGHT)
                .background(MINI_BAR_GLASS)
                .drawBehind {
                    drawLine(
                        color = OutlineVariant,
                        start = androidx.compose.ui.geometry.Offset(0f, size.height),
                        end = androidx.compose.ui.geometry.Offset(size.width, size.height),
                        strokeWidth = 1.dp.toPx(),
                    )
                },
        ) {
            IconButton(onClick = onBack) {
                Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back", tint = Color.White)
            }
            Text(
                title,
                color = MaterialTheme.colorScheme.onSurface,
                fontSize = 14.sp,
                fontWeight = FontWeight.ExtraBold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
            IconButton(onClick = onShare) {
                Icon(Icons.Outlined.Share, contentDescription = "Share", tint = Color.White)
            }
            Spacer(Modifier.width(6.dp))
        }
    }
}

/** Semi-opaque page background (mockup: rgba(5,7,8,.92)). */
private val MINI_BAR_GLASS = Background.copy(alpha = 0.92f)
