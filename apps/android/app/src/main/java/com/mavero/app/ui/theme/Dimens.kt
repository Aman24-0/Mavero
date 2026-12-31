package com.mavero.app.ui.theme

import androidx.compose.ui.unit.dp

/**
 * R3.1 (POLISH) — the spacing scale every screen shares, so the whole app
 * feels the same. Screen horizontal padding 16dp; section gap 24dp; item
 * gap 12dp (the "item gap 12 dp" rail/grid rule); the 4/8/12/16/24/32
 * steps are the ONLY spacing values new UI should use.
 */
object Spacing {
    val xs = 4.dp
    val sm = 8.dp
    val md = 12.dp
    val lg = 16.dp
    val xl = 24.dp
    val xxl = 32.dp
}

/** Shared rail geometry: fixed poster width + gaps (R3.1). */
object Rail {
    /** Fixed poster-card width per rail (≈116 dp per the design contract). */
    val cardWidth = 116.dp
    /** Gap between cards in a rail/grid. */
    val itemGap = 12.dp
}

/** Gap between major sections of a screen. */
val SectionGap = Spacing.xl
