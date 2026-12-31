package com.mavero.app.feature.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.mavero.app.data.prefs.AudioLanguagePref
import com.mavero.app.data.prefs.QualityPref
import com.mavero.app.data.prefs.SubtitleLanguagePref
import com.mavero.app.ui.theme.TextMuted

/**
 * ANDROID PHASE 1 — the Settings screen: account + Playback preferences (B5).
 *
 * The Playback section carries the three persisted prefs the player reads for
 * auto-select and track selection (default audio language / default subtitle
 * language / default quality). Every chip is clickable → D-pad focusable.
 */
@Composable
fun SettingsScreen(
    onSignInClick: () -> Unit,
    modifier: Modifier = Modifier,
    viewModel: SettingsViewModel = hiltViewModel(),
) {
    val signedInEmail by viewModel.signedInEmail.collectAsStateWithLifecycle()
    val audioLanguage by viewModel.audioLanguage.collectAsStateWithLifecycle()
    val subtitleLanguage by viewModel.subtitleLanguage.collectAsStateWithLifecycle()
    val quality by viewModel.quality.collectAsStateWithLifecycle()

    Column(
        modifier = modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
    ) {
        Text("Settings", color = MaterialTheme.colorScheme.onSurface, style = MaterialTheme.typography.titleLarge)
        Spacer(Modifier.height(16.dp))

        // ---- Account ----
        SectionCard(title = "Account") {
            if (signedInEmail != null) {
                Text("Signed in as ${signedInEmail}", color = MaterialTheme.colorScheme.onSurface, style = MaterialTheme.typography.bodyMedium)
                Spacer(Modifier.height(10.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Chip(label = "Sign out", onClick = { viewModel.signOut() }, highlighted = false)
                }
            } else {
                Text(
                    "Sign in to sync your library and progress. Browsing and playback work as a guest.",
                    color = TextMuted,
                    style = MaterialTheme.typography.bodySmall,
                )
                Spacer(Modifier.height(10.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Chip(label = "Sign in", onClick = onSignInClick, highlighted = true)
                }
            }
        }
        Spacer(Modifier.height(16.dp))

        // ---- Playback (B5) ----
        SectionCard(title = "Playback") {
            Text("Default audio language", color = TextMuted, style = MaterialTheme.typography.labelMedium)
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                AudioLanguagePref.entries.forEach { pref ->
                    Chip(
                        label = pref.label,
                        highlighted = pref == audioLanguage,
                        onClick = { viewModel.setAudioLanguage(pref) },
                    )
                }
            }

            Spacer(Modifier.height(16.dp))
            Text("Default subtitle language", color = TextMuted, style = MaterialTheme.typography.labelMedium)
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                SubtitleLanguagePref.entries.forEach { pref ->
                    Chip(
                        label = pref.label,
                        highlighted = pref == subtitleLanguage,
                        onClick = { viewModel.setSubtitleLanguage(pref) },
                    )
                }
            }

            Spacer(Modifier.height(16.dp))
            Text("Default quality", color = TextMuted, style = MaterialTheme.typography.labelMedium)
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                QualityPref.entries.forEach { pref ->
                    Chip(
                        label = pref.label,
                        highlighted = pref == quality,
                        onClick = { viewModel.setQuality(pref) },
                    )
                }
            }
        }
        Spacer(Modifier.height(24.dp))
    }
}

@Composable
private fun SectionCard(title: String, content: @Composable () -> Unit) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(MaterialTheme.colorScheme.surface)
            .border(1.dp, MaterialTheme.colorScheme.outline, RoundedCornerShape(14.dp))
            .padding(16.dp),
    ) {
        Text(title, color = MaterialTheme.colorScheme.onSurface, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
        Spacer(Modifier.height(10.dp))
        content()
    }
}

@Composable
private fun Chip(label: String, highlighted: Boolean, onClick: () -> Unit) {
    // PART A: selected/active = white fill + dark ink. No orange anywhere.
    Text(
        text = label,
        color = if (highlighted) {
            MaterialTheme.colorScheme.onPrimary
        } else {
            MaterialTheme.colorScheme.onSurface
        },
        style = MaterialTheme.typography.labelLarge,
        modifier = Modifier
            .clip(RoundedCornerShape(10.dp))
            .background(if (highlighted) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surfaceContainer)
            .border(
                width = 1.dp,
                color = if (highlighted) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outline,
                shape = RoundedCornerShape(10.dp),
            )
            .clickable(onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 10.dp),
    )
}
