package com.mavero.app.feature.detail

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.mavero.app.data.network.dto.CastMemberDto
import com.mavero.app.ui.components.MaveroImage
import com.mavero.app.ui.theme.Spacing
import com.mavero.app.ui.theme.TextMuted

/**
 * R7 (detail redesign) — the CAST rail: 70 dp circular avatars, name (1
 * line) + character (1 line, muted). Same data, same horizontal rail as
 * before — only the card geometry changed (mockup §6).
 */
@Composable
internal fun DetailCast(members: List<CastMemberDto>, modifier: Modifier = Modifier) {
    if (members.isEmpty()) return
    LazyRow(
        contentPadding = PaddingValues(horizontal = Spacing.lg),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
        modifier = modifier,
    ) {
        items(members, key = { it.id.ifBlank { it.name } }) { member ->
            CastCard(member = member)
        }
    }
}

/** One cast card: 70 dp circular photo (initial fallback) + name + character. */
@Composable
private fun CastCard(member: CastMemberDto) {
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        modifier = Modifier.width(80.dp),
    ) {
        val photo = member.photo
        if (!photo.isNullOrBlank()) {
            MaveroImage(
                url = photo,
                contentDescription = member.name,
                modifier = Modifier
                    .size(70.dp)
                    .clip(CircleShape)
                    .background(MaterialTheme.colorScheme.surfaceContainer),
            )
        } else {
            Box(
                modifier = Modifier
                    .size(70.dp)
                    .clip(CircleShape)
                    .background(MaterialTheme.colorScheme.surfaceContainerHigh),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    member.name.trim().take(1).uppercase().ifBlank { "?" },
                    color = TextMuted,
                    style = MaterialTheme.typography.titleMedium,
                )
            }
        }
        Spacer(Modifier.height(7.dp))
        Text(
            member.name,
            color = MaterialTheme.colorScheme.onSurface,
            fontSize = 11.5.sp,
            lineHeight = 14.sp,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        member.character?.takeIf { it.isNotBlank() }?.let {
            Text(
                it,
                color = TextMuted,
                fontSize = 10.5.sp,
                lineHeight = 13.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}
