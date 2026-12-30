package com.mavero.app.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable

/**
 * Mavero is a dark-only app, so the dark color scheme is applied
 * unconditionally (no light theme, no dynamic color).
 */
private val MaveroColorScheme = darkColorScheme(
    primary = Primary,
    onPrimary = OnPrimary,
    background = Background,
    onBackground = TextPrimary,
    surface = Surface,
    onSurface = TextPrimary,
    surfaceVariant = Surface,
    onSurfaceVariant = TextMuted,
    outline = Border,
    secondary = AmberHighlight,
    tertiary = Success,
    error = Danger,
)

@Composable
fun MaveroTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = MaveroColorScheme,
        typography = MaveroTypography,
        content = content,
    )
}
