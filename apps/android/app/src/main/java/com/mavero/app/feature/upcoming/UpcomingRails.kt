package com.mavero.app.feature.upcoming

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.mavero.app.ui.components.ShimmerBox
import com.mavero.app.ui.theme.Spacing
import com.mavero.app.ui.theme.TextMuted

/**
 * UPCOMING REBUILD — the DATE RAIL (the web's UpcomingRail.svelte): one
 * section per release date. Header: "SAT, JAN 02" + a relative pill —
 * R6: the COUNTDOWN lives here ("TODAY / TOMORROW / IN 3 DAYS" — it was a
 * pill on every card; a day group is one date, so the header owns it) —
 * plus the right-aligned "N titles" count; below it a HORIZONTAL rail of
 * that date's cards (~2.2 cards visible on a phone — 150 dp cards + 12 dp
 * gap). The page never scrolls sideways.
 */
@Composable
fun UpcomingDayRail(
    group: UpcomingDayGroup,
    todayDate: String,
    remindedIds: Set<String>,
    onCardClick: (UpcomingCardModel) -> Unit,
    onToggleReminder: (UpcomingCardModel) -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(modifier = modifier.fillMaxWidth()) {
        UpcomingDayHeader(group = group, todayDate = todayDate)
        LazyRow(
            contentPadding = PaddingValues(horizontal = Spacing.lg),
            horizontalArrangement = Arrangement.spacedBy(Spacing.md),
        ) {
            items(
                count = group.items.size,
                key = { index -> group.items[index].id },
            ) { index ->
                val item = group.items[index]
                UpcomingCard(
                    item = item,
                    reminded = item.id in remindedIds,
                    onClick = { onCardClick(item) },
                    onToggleReminder = { onToggleReminder(item) },
                )
            }
        }
        Spacer(Modifier.height(Spacing.lg))
    }
}

@Composable
private fun UpcomingDayHeader(group: UpcomingDayGroup, todayDate: String) {
    // R6 — the pill IS the countdown: Today / Tomorrow / In N days (empty
    // past 60 days or on broken dates).
    val relative = upcomingCountdownLabel(group.date, todayDate)
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = Spacing.lg)
            .padding(bottom = Spacing.sm),
    ) {
        Text(
            text = group.label,
            color = Color.White,
            fontSize = 11.sp,
            fontWeight = FontWeight.ExtraBold,
            letterSpacing = 1.4.sp,
        )
        if (relative.isNotEmpty()) {
            Spacer(Modifier.width(Spacing.sm))
            Text(
                text = relative.uppercase(),
                color = Color.Black,
                style = MaterialTheme.typography.labelSmall,
                fontWeight = FontWeight.ExtraBold,
                modifier = Modifier
                    .clip(RoundedCornerShape(999.dp))
                    .background(Color.White)
                    .padding(horizontal = 8.dp, vertical = 2.dp),
            )
        }
        Spacer(Modifier.weight(1f))
        Text(
            text = "${group.items.size} ${if (group.items.size == 1) "title" else "titles"}",
            color = TextMuted,
            style = MaterialTheme.typography.labelSmall,
        )
    }
}

/** The rail-shaped skeleton (day header bar + a row of poster cards). */
@Composable
fun SkeletonUpcomingDayRails(groups: Int = 2) {
    Column(Modifier.fillMaxWidth()) {
        repeat(groups) {
            ShimmerBox(
                modifier = Modifier
                    .padding(horizontal = Spacing.lg)
                    .width(110.dp)
                    .height(14.dp),
                cornerRadius = 6.dp,
            )
            Spacer(Modifier.height(Spacing.md))
            LazyRow(
                contentPadding = PaddingValues(horizontal = Spacing.lg),
                horizontalArrangement = Arrangement.spacedBy(Spacing.md),
            ) {
                items(3) {
                    Column(Modifier.width(UpcomingCardWidth)) {
                        ShimmerBox(
                            modifier = Modifier.fillMaxWidth().aspectRatio(2f / 3f),
                            cornerRadius = 12.dp,
                        )
                        Spacer(Modifier.height(6.dp))
                        ShimmerBox(Modifier.fillMaxWidth().height(12.dp), cornerRadius = 4.dp)
                        Spacer(Modifier.height(4.dp))
                        ShimmerBox(Modifier.width(80.dp).height(10.dp), cornerRadius = 4.dp)
                    }
                }
            }
            Spacer(Modifier.height(Spacing.lg))
        }
    }
}

