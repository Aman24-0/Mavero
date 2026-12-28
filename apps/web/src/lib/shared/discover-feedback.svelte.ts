// ============================================================
// MAVERO — Discover redesign P4: the FEEDBACK LOOP store (device-local).
//
// "Not interested" + "More like this" signals, stored in
// localStorage — NO DB, NO account, NOTHING is sent anywhere new.
// The personalization computed from these lists happens entirely in
// the browser; the only thing that leaves the device is the derived
// filter/exclude query params (genre ids + canonical ids) on the SAME
// /api/discover endpoints every Discover surface already calls.
//
// Storage keys (exact spec shapes):
//   mavero:discover:not-interested → [{ id: 'movie:550', at: <ms> }]
//   mavero:discover:liked          → [{ id, genres: number[], keywords: number[], at }]
//
// Both lists are TTL-bounded (90 days) and size-capped (200 / 60)
// with the OLDEST entries dropped — the storage footprint can never
// grow without bound.
//
// Reactivity: Svelte 5 runes module (.svelte.ts). The lists live in
// localStorage (NOT in $state — they are device data, and SSR must
// never read them); a tiny `$state` VERSION counter bumps on every
// write so client components can re-derive from the readers. Readers
// are SSR-safe: no `window` → empty results.
//
// Canonical identity is the SAME `${type}:${tmdbId}` the server's
// cross-rail dedup uses (discover-dedup canonicalKey) — e.g.
// "movie:550", "series:1399", "anime:123".
// ============================================================

export type NotInterestedEntry = { id: string; at: number };
export type LikedEntry = { id: string; genres: number[]; keywords: number[]; at: number };

const NOT_INTERESTED_KEY = 'mavero:discover:not-interested';
const LIKED_KEY = 'mavero:discover:liked';

/** Entries older than this are pruned on every read/write. */
const FEEDBACK_TTL_MS = 90 * 24 * 60 * 60 * 1000;
/** Cap + oldest-dropped eviction (the spec: ~200 entries). */
const NOT_INTERESTED_CAP = 200;
/** Cap + oldest-dropped eviction (the spec: ~60 entries). */
const LIKED_CAP = 60;

/** Canonical id — the EXACT shape the rail endpoint's `exclude`
 *  param already accepts and the filter endpoint's new `exclude`
 *  param accepts ("movie:550", "series:1399", "anime:…"). */
export function canonicalDiscoverId(item: { type: string; id: string; externalIds?: { tmdb?: string } }): string {
  const tmdbId = item.externalIds?.tmdb;
  return tmdbId ? `${item.type}:${tmdbId}` : `${item.type}:${item.id}`;
}

function readList<T>(key: string, validate: (value: unknown) => T | null): T[] {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return [];
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(key);
  } catch {
    return [];
  }
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const out: T[] = [];
  for (const entry of parsed) {
    // TTL pruning happens inside the validator (stale entries are
    // dropped lazily on read — and on the next write).
    const validated = validate(entry);
    if (!validated) continue;
    out.push(validated);
  }
  return out;
}

function writeList(key: string, entries: unknown[]): void {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(key, JSON.stringify(entries));
  } catch {
    // Storage full / blocked — the feedback loop is best-effort by
    // design; a failed write never breaks the UI.
  }
}

function isValidNotInterested(entry: unknown): NotInterestedEntry | null {
  if (typeof entry !== 'object' || entry === null) return null;
  const record = entry as { id?: unknown; at?: unknown };
  if (typeof record.id !== 'string' || record.id.length === 0 || record.id.length > 40) return null;
  if (typeof record.at !== 'number' || !Number.isFinite(record.at)) return null;
  if (Date.now() - record.at > FEEDBACK_TTL_MS) return null;
  return { id: record.id, at: record.at };
}

function isValidLiked(entry: unknown): LikedEntry | null {
  if (typeof entry !== 'object' || entry === null) return null;
  const record = entry as { id?: unknown; genres?: unknown; keywords?: unknown; at?: unknown };
  if (typeof record.id !== 'string' || record.id.length === 0 || record.id.length > 40) return null;
  if (typeof record.at !== 'number' || !Number.isFinite(record.at)) return null;
  if (Date.now() - record.at > FEEDBACK_TTL_MS) return null;
  const ids = (value: unknown): number[] =>
    Array.isArray(value) ? value.filter((id): id is number => typeof id === 'number' && Number.isFinite(id) && id > 0) : [];
  return { id: record.id, genres: ids(record.genres), keywords: ids(record.keywords), at: record.at };
}

// ------------------------------------------------------------
// Reactive write counter — client components read this inside
// $derived blocks (with the SSR-safe readers below) so a feedback
// write instantly re-filters every mounted list.
// ------------------------------------------------------------
export const discoverFeedbackVersion = $state({ version: 0 });

function bump(): void {
  discoverFeedbackVersion.version += 1;
}

// ------------------------------------------------------------
// NOT INTERESTED.
// ------------------------------------------------------------

/** The pruned not-interested id list ("movie:550", …). SSR-safe. */
export function getNotInterestedIds(): string[] {
  return readList<NotInterestedEntry>(NOT_INTERESTED_KEY, isValidNotInterested)
    .sort((a, b) => a.at - b.at)
    .map((entry) => entry.id);
}

export function isNotInterested(id: string): boolean {
  return getNotInterestedIds().includes(id);
}

export function notInterestedCount(): number {
  return getNotInterestedIds().length;
}

export function addNotInterested(id: string): void {
  if (!id) return;
  const entries = readList<NotInterestedEntry>(NOT_INTERESTED_KEY, isValidNotInterested);
  // Refresh: move an existing id to the front (new timestamp) instead
  // of duplicating it.
  const remaining = entries.filter((entry) => entry.id !== id);
  remaining.push({ id, at: Date.now() });
  // Cap + oldest dropped.
  writeList(NOT_INTERESTED_KEY, remaining.slice(Math.max(0, remaining.length - NOT_INTERESTED_CAP)));
  bump();
}

/** The "Hidden N · Undo" clear — every hidden title comes back. */
export function clearNotInterested(): void {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(NOT_INTERESTED_KEY);
  } catch {
    // Ignore — best-effort.
  }
  bump();
}

// ------------------------------------------------------------
// LIKED ("More like this").
// ------------------------------------------------------------

export function getLiked(): LikedEntry[] {
  return readList<LikedEntry>(LIKED_KEY, isValidLiked).sort((a, b) => a.at - b.at);
}

export function addLiked(entry: { id: string; genres: number[]; keywords: number[] }): void {
  if (!entry.id) return;
  const entries = readList<LikedEntry>(LIKED_KEY, isValidLiked);
  const remaining = entries.filter((existing) => existing.id !== entry.id);
  remaining.push({ id: entry.id, genres: [...entry.genres], keywords: [...entry.keywords], at: Date.now() });
  writeList(LIKED_KEY, remaining.slice(Math.max(0, remaining.length - LIKED_CAP)));
  bump();
}

/** The Settings clear — every liked signal is dropped from this device.
 *  SSR-safe, best-effort (a blocked store is a no-op, never a throw);
 *  bumps the version counter so every mounted reader re-derives. */
export function clearLiked(): void {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(LIKED_KEY);
  } catch {
    // Ignore — best-effort.
  }
  bump();
}
