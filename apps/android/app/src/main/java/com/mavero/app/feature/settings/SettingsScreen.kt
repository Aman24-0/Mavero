package com.mavero.app.feature.settings

import android.content.Intent
import android.net.Uri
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
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.mavero.app.data.prefs.AudioLanguagePref
import com.mavero.app.data.prefs.QualityPref
import com.mavero.app.data.prefs.SubtitleLanguagePref
import com.mavero.app.ui.theme.Spacing
import com.mavero.app.ui.theme.TextMuted

/**
 * R4.5 (POLISH) — the COMPLETE Settings screen: Account · Playback · Data ·
 * About (white-accent styling, 16 dp padding, D-pad focusable rows).
 *
 * Data: "Clear image cache" (Coil memory + disk) and "Clear recent searches".
 * The LOCAL LIBRARY is deliberately NOT clearable here (it is the user's
 * saved titles, not disposable data).
 * About: app version from BuildConfig + the website. Telegram/Discord links
 * are SKIPPED on purpose: the web exposes telegram_url/discord_url only
 * through the SSR layout (app_config read at page render) — there is no
 * public config API endpoint the app could read, and hard-coding guesses is
 * forbidden by the task contract.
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
    val actionMessage by viewModel.actionMessage.collectAsStateWithLifecycle()
    val context = LocalContext.current

    Column(
        modifier = modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .verticalScroll(rememberScrollState())
            .padding(Spacing.lg),
    ) {
        Text("Settings", color = MaterialTheme.colorScheme.onSurface, style = MaterialTheme.typography.headlineSmall)
        Spacer(Modifier.height(Spacing.lg))

        // ---- 1. Account ----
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
        Spacer(Modifier.height(Spacing.lg))

        // ---- 2. Playback (B5, unchanged) ----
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
        Spacer(Modifier.height(Spacing.lg))

        // ---- 3. Data (R4.5) ----
        SectionCard(title = "Data") {
            SettingsRow(
                title = "Clear image cache",
                subtitle = "Frees the stored poster artwork — it reloads as you browse.",
                onClick = viewModel::clearImageCache,
            )
            SettingsRow(
                title = "Clear recent searches",
                subtitle = "Empties this device's search history.",
                onClick = viewModel::clearRecentSearches,
            )
        }
        Spacer(Modifier.height(Spacing.lg))

        // ---- 4. About (R4.5) ----
        SectionCard(title = "About") {
            SettingsRow(
                title = "Version",
                subtitle = viewModel.appVersion,
                onClick = null,
            )
            SettingsRow(
                title = "Visit the website",
                subtitle = MAVERO_WEBSITE,
                onClick = {
                    runCatching {
                        context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(MAVERO_WEBSITE)))
                    }
                },
            )
        }

        if (actionMessage.isNotBlank()) {
            Spacer(Modifier.height(12.dp))
            Text(actionMessage, color = TextMuted, style = MaterialTheme.typography.bodySmall)
        }
        Spacer(Modifier.height(Spacing.xl))
    }
}

private const val MAVERO_WEBSITE = "https://maveroweb.space"

@Composable
private fun SectionCard(title: String, content: @Composable () -> Unit) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(MaterialTheme.colorScheme.surface)
            .border(1.dp, MaterialTheme.colorScheme.outline, RoundedCornerShape(14.dp))
            .padding(Spacing.lg),
    ) {
        Text(title, color = MaterialTheme.colorScheme.onSurface, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
        Spacer(Modifier.height(10.dp))
        content()
    }
}

/**
 * One tappable settings row (R4.5): title + muted subtitle, optional action —
 * clickable() makes it D-pad focusable with DPAD_CENTER activation.
 */
@Composable
private fun SettingsRow(title: String, subtitle: String, onClick: (() -> Unit)?) {
    val rowModifier = if (onClick != null) {
        Modifier.fillMaxWidth().clickable(onClick = onClick)
    } else {
        Modifier.fillMaxWidth()
    }
    Row(
        modifier = rowModifier.padding(vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(title, color = MaterialTheme.colorScheme.onSurface, style = MaterialTheme.typography.bodyMedium)
            Spacer(Modifier.height(2.dp))
            Text(subtitle, color = TextMuted, style = MaterialTheme.typography.labelSmall)
        }
        if (onClick != null) {
            Text("›", color = TextMuted, style = MaterialTheme.typography.titleMedium)
        }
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
