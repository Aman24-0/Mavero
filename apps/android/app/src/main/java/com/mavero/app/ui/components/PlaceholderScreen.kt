package com.mavero.app.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.mavero.app.ui.theme.AmberHighlight
import com.mavero.app.ui.theme.Border
import com.mavero.app.ui.theme.Surface
import com.mavero.app.ui.theme.TextMuted

/**
 * Phase 0 placeholder screen body, shared by every feature screen.
 *
 * The optional action row is a real interactive element: it is D-pad
 * focusable with a visible amber focus highlight, and DPAD_CENTER / ENTER
 * activate it (Compose `clickable` handles those key events on the focused
 * element out of the box).
 */
@Composable
fun PlaceholderScreen(
    title: String,
    subtitle: String,
    modifier: Modifier = Modifier,
    actionLabel: String? = null,
    onAction: (() -> Unit)? = null,
) {
    var focused by remember { mutableStateOf(false) }

    Column(
        modifier = modifier
            .fillMaxSize()
            .padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Text(
            text = title,
            style = MaterialTheme.typography.titleLarge,
            color = MaterialTheme.colorScheme.onBackground,
        )
        Spacer(Modifier.height(8.dp))
        Text(
            text = subtitle,
            style = MaterialTheme.typography.bodyMedium,
            color = TextMuted,
            textAlign = TextAlign.Center,
        )
        if (actionLabel != null && onAction != null) {
            Spacer(Modifier.height(24.dp))
            Text(
                text = actionLabel,
                style = MaterialTheme.typography.labelLarge,
                color = if (focused) AmberHighlight else MaterialTheme.colorScheme.onBackground,
                modifier = Modifier
                    .clip(RoundedCornerShape(12.dp))
                    .background(Surface)
                    .border(
                        width = 1.dp,
                        color = if (focused) AmberHighlight else Border,
                        shape = RoundedCornerShape(12.dp),
                    )
                    .clickable(onClick = onAction)
                    .focusable()
                    .onFocusChanged { focused = it.isFocused }
                    .padding(horizontal = 24.dp, vertical = 12.dp),
            )
        }
    }
}
