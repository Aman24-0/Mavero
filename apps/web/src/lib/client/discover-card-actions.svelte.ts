// ============================================================
// MAVERO — Discover redesign P4: the CARD ACTION SHEET store.
//
// The long-press / right-click / "⋯" gesture on a Discover card opens
// a small action sheet ("Not interested" / "More like this"). The
// gesture lives on MediaCard (opt-in `feedback` prop); the SHEET lives
// ONCE per page (mounted in DiscoverPage) and reads the opened item
// from this module-scoped reactive store — no prop drilling through
// ContentRail / DiscoverSection / the results grid.
// ============================================================

import type { MediaItem } from '$data/content';

export const discoverCardActions = $state({ item: null as MediaItem | null });

export function openCardActions(item: MediaItem): void {
  discoverCardActions.item = item;
}

export function closeCardActions(): void {
  discoverCardActions.item = null;
}
