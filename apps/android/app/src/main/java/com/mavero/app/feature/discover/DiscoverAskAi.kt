package com.mavero.app.feature.discover

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Tune
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.mavero.app.ui.components.MaveroChip
import com.mavero.app.ui.components.MediaCardData
import com.mavero.app.ui.components.SkeletonRail
import com.mavero.app.ui.theme.Spacing
import com.mavero.app.ui.theme.TextMuted

// ----------------------------------------------------------------------
// AI Ask row (item 9) — input · Ask · FILTER button (sliders icon + the
// active-filter count badge). The separate type-chips row is GONE — type
// filtering lives in the sheet only. Ask (or IME Search) closes the
// keyboard (item 11). ROUND 4 (item 6) — the field RELEASES its focus
// properly: IME close (back gesture), a tap on the page outside the field,
// or a list scroll all hide the keyboard + clear the focus (no blinking
// cursor on an unfocused field, border back to the unfocused colour).
// ----------------------------------------------------------------------

/**
 * ROUND 4 (item 6) — a tap on inert page background (any area no child
 * composable consumed) hides the keyboard and clears the focus. Taps on
 * cards / buttons are consumed by them first, so they keep working.
 * R6 (POLISH 6.5) — NO Modifier.composed{} any more: this sits on the main
 * Discover LazyColumn (a hot path) and composed{} re-runs its block on
 * every recomposition. A plain @Composable factory resolves the locals ONCE
 * and returns a static pointerInput modifier keyed on the managers.
 */
@Composable
fun Modifier.clearFocusOnTapOutside(): Modifier {
    val keyboard = LocalSoftwareKeyboardController.current
    val focusManager = LocalFocusManager.current
    return this.pointerInput(keyboard, focusManager) {
        detectTapGestures(
            onTap = {
                keyboard?.hide()
                focusManager.clearFocus()
            },
        )
    }
}

@Composable
fun AskAiRow(
    onAsk: (String) -> Unit,
    activeFilterCount: Int,
    onOpenSheet: () -> Unit,
    onClearFilters: () -> Unit,
    /** True while the host list scrolls — each start releases the field (item 6). */
    isListScrolling: Boolean = false,
    modifier: Modifier = Modifier,
) {
    var phrase by remember { mutableStateOf("") }
    val keyboard = LocalSoftwareKeyboardController.current
    val focusManager = LocalFocusManager.current
    var fieldFocused by remember { mutableStateOf(false) }
    val imeVisible = WindowInsets.isImeVisible

    fun submit() {
        val text = phrase.trim()
        if (text.length < 2) return
        keyboard?.hide()
        focusManager.clearFocus()
        onAsk(text)
    }

    // ROUND 4 (item 6) — the IME closed (back gesture): the field used to
    // stay focused — blinking cursor, white border. Clear it.
    LaunchedEffect(imeVisible) {
        if (!imeVisible && fieldFocused) focusManager.clearFocus()
    }

    // ROUND 4 (item 6) — the list started scrolling: release the field.
    LaunchedEffect(isListScrolling) {
        if (isListScrolling) {
            keyboard?.hide()
            focusManager.clearFocus()
        }
    }

    Row(
        modifier = modifier.fillMaxWidth().padding(horizontal = Spacing.lg),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.sm),
    ) {
        OutlinedTextField(
            value = phrase,
            onValueChange = { phrase = it },
            placeholder = {
                Text("What do you feel like watching?", color = TextMuted, style = MaterialTheme.typography.bodySmall, maxLines = 1)
            },
            singleLine = true,
            shape = RoundedCornerShape(14.dp),
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            keyboardActions = KeyboardActions(onSearch = { submit() }),
            colors = OutlinedTextFieldDefaults.colors(
                focusedBorderColor = Color.White,
                unfocusedBorderColor = com.mavero.app.ui.theme.Outline,
                focusedTextColor = Color.White,
                cursorColor = Color.White,
            ),
            textStyle = MaterialTheme.typography.bodySmall,
            modifier = Modifier
                .weight(1f)
                .onFocusChanged { state ->
                    fieldFocused = state.isFocused
                    // An EMPTY field that lost IME focus releases cleanly
                    // (keyboard down, no lingering cursor).
                    if (!state.isFocused && phrase.isEmpty()) keyboard?.hide()
                },
        )
        Text(
            text = "Ask",
            color = MaterialTheme.colorScheme.onPrimary,
            style = MaterialTheme.typography.labelLarge,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier
                .clip(RoundedCornerShape(999.dp))
                .background(MaterialTheme.colorScheme.primary)
                .clickable { submit() }
                .padding(horizontal = 18.dp, vertical = 12.dp),
        )
        // The filter button — end of the ask row, sliders icon + count badge.
        // ROUND 3 (item 13): a LONG-PRESS clears every active filter with a
        // short haptic + a toast; a normal tap still opens the sheet.
        val haptics = LocalHapticFeedback.current
        val context = LocalContext.current
        Box(
            modifier = Modifier
                .size(46.dp)
                .clip(RoundedCornerShape(14.dp))
                .background(MaterialTheme.colorScheme.surfaceContainer)
                .border(1.dp, com.mavero.app.ui.theme.Outline, RoundedCornerShape(14.dp))
                .combinedClickable(
                    onClick = onOpenSheet,
                    onLongClick = {
                        haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                        android.widget.Toast.makeText(context, "Filters cleared", android.widget.Toast.LENGTH_SHORT).show()
                        onClearFilters()
                    },
                ),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                imageVector = Icons.Outlined.Tune,
                contentDescription = "Filters",
                tint = MaterialTheme.colorScheme.onSurface,
                modifier = Modifier.size(18.dp),
            )
            if (activeFilterCount > 0) {
                Box(
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .padding(2.dp)
                        .size(16.dp)
                        .clip(CircleShape)
                        .background(Color.White),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text = activeFilterCount.toString(),
                        color = Color.Black,
                        style = MaterialTheme.typography.labelSmall,
                    )
                }
            }
        }
    }
}

// ----------------------------------------------------------------------
// The AI Ask result block (the vibe rail) — ROUND 2 (item 16): 12-15 cards
// (the VM caps the page-1 slice) + "View all →" that opens the full-screen
// grid WITH the applied AI filter.
// ----------------------------------------------------------------------

@Composable
fun VibeRailBlock(
    vibe: VibeState,
    onTitleClick: (MediaCardData) -> Unit,
    onViewAll: (() -> Unit)?,
    onClear: () -> Unit,
    onSuggestion: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(modifier = modifier.fillMaxWidth()) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = Spacing.lg),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f)) {
                Text(
                    text = "AI ASK",
                    color = TextMuted,
                    style = MaterialTheme.typography.labelSmall,
                    letterSpacing = 1.2.sp,
                )
                Text(
                    text = "You asked: “${vibe.phrase}”",
                    color = MaterialTheme.colorScheme.onSurface,
                    fontSize = 19.sp,
                    lineHeight = 24.sp,
                    fontWeight = FontWeight.Bold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            if (onViewAll != null && !vibe.loading && vibe.cards.isNotEmpty()) {
                Text(
                    text = "View all →",
                    color = TextMuted,
                    style = MaterialTheme.typography.labelMedium,
                    modifier = Modifier
                        .clickable(onClick = onViewAll)
                        .padding(horizontal = Spacing.xs, vertical = Spacing.sm),
                )
            }
            Text(
                text = "✕",
                color = TextMuted,
                style = MaterialTheme.typography.labelLarge,
                modifier = Modifier.clickable(onClick = onClear).padding(Spacing.xs),
            )
        }
        if (vibe.tokens.isNotEmpty()) {
            Text(
                text = "Understood: ${vibe.tokens.joinToString(" · ")}",
                color = TextMuted,
                style = MaterialTheme.typography.bodySmall,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(horizontal = Spacing.lg, vertical = Spacing.xs),
            )
        }
        Spacer(Modifier.height(Spacing.sm))
        when {
            vibe.loading -> SkeletonRail()
            vibe.failed -> {
                // ROUND 3 (item 2) — a not-understood parse shows ONLY the
                // note + the suggestion chips. The understood row above is
                // guaranteed empty here (the VM clears the tokens), so the
                // contradictory "Understood: …" + "Couldn't read that" pair
                // can never print together again.
                Column(modifier = Modifier.padding(horizontal = Spacing.lg)) {
                    Text(
                        text = "Couldn't read that — try a genre or a vibe like “cozy anime nights”.",
                        color = TextMuted,
                        style = MaterialTheme.typography.bodySmall,
                    )
                    Spacer(Modifier.height(Spacing.sm))
                    LazyRow(horizontalArrangement = Arrangement.spacedBy(Spacing.sm)) {
                        items(VIBE_SUGGESTIONS) { suggestion ->
                            MaveroChip(
                                label = suggestion,
                                selected = false,
                                onClick = { onSuggestion(suggestion) },
                            )
                        }
                    }
                }
            }
            vibe.cards.isEmpty() -> Text(
                text = "Nothing matched that mood.",
                color = TextMuted,
                style = MaterialTheme.typography.bodySmall,
                modifier = Modifier.padding(horizontal = Spacing.lg),
            )
            else -> LazyRow(
                contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = Spacing.lg),
                horizontalArrangement = Arrangement.spacedBy(Spacing.md),
            ) {
                items(vibe.cards, key = { it.id }) { item ->
                    CollectionCard(
                        item = item,
                        onClick = { onTitleClick(item) },
                        onPlay = { onTitleClick(item) },
                    )
                }
            }
        }
        Spacer(Modifier.height(Spacing.xl))
    }
}
