package com.mavero.app.ui.theme

import androidx.compose.ui.graphics.Color

/**
 * Mavero palette — PART A of Android Phase 2. The app must look like the
 * Mavero WEB app: near-black surfaces, WHITE primary accent, white buttons
 * with dark ink, and amber ONLY as a tiny highlight.
 *
 * Every hex matches the owner's token table exactly. No orange-filled or
 * orange-outlined controls anywhere in the app.
 */

// Surfaces (dark only)
val Background = Color(0xFF050708)          // background
val Surface = Color(0xFF080B0D)             // surface / sheets / dialogs
val SurfaceContainer = Color(0xFF0D1114)    // raised surfaces (cards, rows)
val SurfaceContainerHigh = Color(0xFF12171B)// highest raised surface

// Primary accent — WHITE (selected chips, active tabs, primary buttons)
val Primary = Color(0xFFFFFFFF)
val OnPrimary = Color(0xFF050708)           // dark ink on white fills
val PrimaryContainer = Color(0xFFFFFFFF)    // selected/active fills are white
val OnPrimaryContainer = Color(0xFF050708)

// Text
val TextPrimary = Color(0xFFF5F1EA)         // onSurface / onBackground
val TextMuted = Color(0xFFA7A29A)           // secondary / onSurfaceVariant

// Borders
val Outline = Color(0xFF2A2F33)             // 1px borders
val OutlineVariant = Color(0xFF1A1E21)      // sheet/dialog borders

// Status
val Danger = Color(0xFFF87171)              // error

// NOTE: the web app's amber #FFB020 is intentionally NOT part of the Android
// palette — nothing in the app needs a tiny amber highlight, so per the Phase
// 2 spec it is removed entirely (no orange-filled/orange-outlined controls).
