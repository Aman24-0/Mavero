package com.mavero.app.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable

/**
 * Mavero is a dark-only app, so the dark color scheme is applied
 * unconditionally (no light theme, no dynamic color).
 *
 * PART A of Android Phase 2 — the exact token values from the owner's
 * table. White is the PRIMARY accent everywhere: selected chip / active tab /
 * primary button = white fill + #050708 text. Amber is deliberately NOT wired
 * into the scheme — it stays a standalone constant for tiny highlights only.
 */
private val MaveroColorScheme = darkColorScheme(
    // Primary: white accent with dark ink.
    primary = Primary,
    onPrimary = OnPrimary,
    primaryContainer = PrimaryContainer,
    onPrimaryContainer = OnPrimaryContainer,

    // Secondary: the muted warm-grey used for inactive states.
    secondary = TextMuted,
    onSecondary = OnPrimary,

    // Background / surface family.
    background = Background,
    onBackground = TextPrimary,
    surface = Surface,
    onSurface = TextPrimary,
    onSurfaceVariant = TextMuted,
    surfaceContainer = SurfaceContainer,
    surfaceContainerHigh = SurfaceContainerHigh,

    // Borders.
    outline = Outline,
    outlineVariant = OutlineVariant,

    // Error.
    error = Danger,
    onError = OnPrimary,
)

@Composable
fun MaveroTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = MaveroColorScheme,
        typography = MaveroTypography,
        content = content,
    )
}
