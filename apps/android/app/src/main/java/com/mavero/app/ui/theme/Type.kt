package com.mavero.app.ui.theme

import androidx.compose.material3.Typography
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

/**
 * R3.1 (POLISH) — the shared type scale:
 *   screen title   26 sp bold       → headlineSmall
 *   section header 18 sp semibold   → titleMedium
 *   card title     14 sp medium     → titleSmall
 *   meta           12 sp muted      → bodySmall (+ labelSmall)
 *   body           14 sp            → bodyMedium
 * Titles keep the tighter (negative) letter-spacing of the web headings.
 */
val MaveroTypography = Typography(
    // Screen titles ("Discover", "Search", "Upcoming", "Library", "Settings")
    // and the Detail title — 26sp bold.
    headlineSmall = TextStyle(
        fontWeight = FontWeight.Bold,
        fontSize = 26.sp,
        lineHeight = 31.sp,
        letterSpacing = (-0.3).sp,
    ),
    // Section headers ("Popular now", "You may like", …) — 18sp semibold.
    titleMedium = TextStyle(
        fontWeight = FontWeight.SemiBold,
        fontSize = 18.sp,
        lineHeight = 23.sp,
        letterSpacing = (-0.1).sp,
    ),
    // Card titles — 14sp medium.
    titleSmall = TextStyle(
        fontWeight = FontWeight.Medium,
        fontSize = 14.sp,
        lineHeight = 19.sp,
    ),
    // Hero/action text kept from Phase 2 (22sp semibold).
    titleLarge = TextStyle(
        fontWeight = FontWeight.SemiBold,
        fontSize = 22.sp,
        lineHeight = 26.sp,
        letterSpacing = (-0.2).sp,
    ),
    // Body — 14sp.
    bodyMedium = TextStyle(
        fontWeight = FontWeight.Normal,
        fontSize = 14.sp,
        lineHeight = 20.sp,
    ),
    // Meta / captions — 12sp (muted color applied at the call site).
    bodySmall = TextStyle(
        fontWeight = FontWeight.Normal,
        fontSize = 12.sp,
        lineHeight = 16.sp,
    ),
    labelSmall = TextStyle(
        fontWeight = FontWeight.Medium,
        fontSize = 11.sp,
        lineHeight = 15.sp,
        letterSpacing = 0.2.sp,
    ),
    labelMedium = TextStyle(
        fontWeight = FontWeight.Medium,
        fontSize = 12.sp,
        lineHeight = 16.sp,
    ),
    labelLarge = TextStyle(
        fontWeight = FontWeight.SemiBold,
        fontSize = 14.sp,
        lineHeight = 18.sp,
    ),
)
