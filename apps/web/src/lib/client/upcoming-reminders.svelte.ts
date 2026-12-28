// ============================================================
// MAVERO — Upcoming upgrade: the "Remind me" store (device-local).
//
// A bell on every Upcoming card toggles a reminder for that title.
// Reminders live in localStorage under `mavero:upcoming:reminders` —
// NO DB, NO account, NOTHING is ever sent to a server (the exact spec
// shape: [{ id, title, date, poster, type, at }], cap ~200, entries
// older than 60 days pruned on every read/write).
//
// Reactivity: the same Svelte 5 runes-module convention as
// discover-feedback.svelte.ts — the list lives in localStorage (NOT
// in $state: device data, SSR must never read it) and a tiny `$state`
// VERSION counter bumps on every write so mounted components
// re-derive from the SSR-safe readers.
//
// The announcement ("<Title> is out today") runs once per app open —
// the root layout calls announceDueUpcomingReminders() on mount —
// and marks each announced entry with `announcedAt` in the SAME
// localStorage list, so a reminder can never nag twice. A title whose
// date is TODAY (or passed within the last 3 days) and that was never
// announced is due.
// ============================================================

export type UpcomingReminder = {
  /** The Upcoming EVENT id ("series-123-s58e294", "movie-789", …) —
   *  upcomingDetailPath() turns it into the canonical detail route. */
  id: string;
  title: string;
  /** ISO date (YYYY-MM-DD) of the release. */
  date: string;
  poster: string;
  type: 'movie' | 'series' | 'anime';
  /** Saved-at epoch ms. */
  at: number;
  /** Epoch ms of the "out today" announcement (absent = never announced). */
  announcedAt?: number;
};

const REMINDERS_KEY = 'mavero:upcoming:reminders';

/** Cap + oldest-dropped eviction (the spec: ~200 entries). */
const REMINDERS_CAP = 200;
/** Entries older than this are pruned on every read/write (the spec: 60 days). */
const REMINDERS_TTL_MS = 60 * 24 * 60 * 60 * 1000;
/** A release that passed within the last N days is still worth announcing. */
const ANNOUNCE_GRACE_DAYS = 3;
/** Never fire more than this many toasts in one app open. */
const ANNOUNCE_LIMIT = 3;

// ------------------------------------------------------------
// storage (SSR-safe readers; every write is best-effort).
// ------------------------------------------------------------

function readList(): UpcomingReminder[] {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return [];
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(REMINDERS_KEY);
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
  const now = Date.now();
  const out: UpcomingReminder[] = [];
  for (const entry of parsed) {
    const validated = validateReminder(entry, now);
    if (validated) out.push(validated);
  }
  return out.sort((a, b) => a.at - b.at);
}

function validateReminder(entry: unknown, now: number): UpcomingReminder | null {
  if (typeof entry !== 'object' || entry === null) return null;
  const record = entry as {
    id?: unknown; title?: unknown; date?: unknown; poster?: unknown;
    type?: unknown; at?: unknown; announcedAt?: unknown;
  };
  if (typeof record.id !== 'string' || record.id.length === 0 || record.id.length > 60) return null;
  if (typeof record.title !== 'string' || record.title.length === 0 || record.title.length > 200) return null;
  if (typeof record.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(record.date)) return null;
  if (typeof record.poster !== 'string') return null;
  if (record.type !== 'movie' && record.type !== 'series' && record.type !== 'anime') return null;
  if (typeof record.at !== 'number' || !Number.isFinite(record.at)) return null;
  // TTL prune — entries saved more than 60 days ago are dropped lazily
  // on read (and gone for good on the next write).
  if (now - record.at > REMINDERS_TTL_MS) return null;
  const reminder: UpcomingReminder = { id: record.id, title: record.title, date: record.date, poster: record.poster, type: record.type, at: record.at };
  if (typeof record.announcedAt === 'number' && Number.isFinite(record.announcedAt)) {
    reminder.announcedAt = record.announcedAt;
  }
  return reminder;
}

function writeList(entries: UpcomingReminder[]): void {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
  const now = Date.now();
  // Prune on write too, then cap with oldest-dropped eviction.
  const kept = entries
    .filter((entry) => now - entry.at <= REMINDERS_TTL_MS)
    .sort((a, b) => a.at - b.at)
    .slice(-REMINDERS_CAP);
  try {
    localStorage.setItem(REMINDERS_KEY, JSON.stringify(kept));
  } catch {
    // Storage full / blocked — reminders are best-effort by design;
    // a failed write never breaks the UI.
  }
}

// ------------------------------------------------------------
// reactive write counter (the discover-feedback convention).
// ------------------------------------------------------------

export const upcomingReminderVersion = $state({ version: 0 });

function bump(): void {
  upcomingReminderVersion.version += 1;
}

// ------------------------------------------------------------
// public API (all SSR-safe).
// ------------------------------------------------------------

/** The pruned reminder list, oldest save first. SSR-safe. */
export function getUpcomingReminders(): UpcomingReminder[] {
  return readList();
}

/** True while the title carries an active reminder. SSR-safe. */
export function isUpcomingReminded(id: string): boolean {
  return readList().some((entry) => entry.id === id);
}

/**
 * Removes EVERY reminder from this device (Settings → "Playback & data"
 * → clear local data). SSR-safe and best-effort: a blocked store is a
 * no-op, never a throw. Bumps the version counter so every mounted
 * bell (Upcoming cards) re-derives to "not reminded" instantly.
 */
export function clearUpcomingReminders(): void {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(REMINDERS_KEY);
  } catch {
    // Storage blocked — nothing persisted to clear; still bump below so
    // the in-memory state re-derives.
  }
  bump();
}

/** Toggle the reminder for a title (the card bell). */
export function toggleUpcomingReminder(entry: { id: string; title: string; date: string; poster: string; type: 'movie' | 'series' | 'anime' }): void {
  const list = readList();
  const existingIndex = list.findIndex((candidate) => candidate.id === entry.id);
  if (existingIndex >= 0) {
    list.splice(existingIndex, 1);
  } else {
    // Re-adding a previously announced reminder starts a FRESH entry —
    // a re-reminder for the same release day should announce again.
    list.push({ id: entry.id, title: entry.title, date: entry.date, poster: entry.poster, type: entry.type, at: Date.now() });
  }
  writeList(list);
  bump();
}

/**
 * The once-per-app-open announcement. For every reminder whose release
 * date is TODAY or passed within the last ANNOUNCE_GRACE_DAYS days and
 * that was never announced: call `notify` (up to ANNOUNCE_LIMIT times)
 * and mark it announced in the same localStorage list — a reminder can
 * never nag twice. Returns the number of notifications fired.
 */
export function announceDueUpcomingReminders(notify: (reminder: UpcomingReminder, daysLate: number) => void, todayDate = todayUtc()): number {
  if (typeof window === 'undefined') return 0;
  const list = readList();
  if (list.length === 0) return 0;
  const due: { reminder: UpcomingReminder; daysLate: number }[] = [];
  for (const reminder of list) {
    if (reminder.announcedAt !== undefined) continue;
    const diffMs = Date.parse(reminder.date + 'T00:00:00Z') - Date.parse(todayDate + 'T00:00:00Z');
    if (!Number.isFinite(diffMs)) continue;
    const dayDiff = Math.round(diffMs / 24 / 60 / 60 / 1000);
    // Due: releases out today (0) or that slipped past within the grace window.
    if (dayDiff <= 0 && dayDiff >= -ANNOUNCE_GRACE_DAYS) {
      due.push({ reminder, daysLate: -dayDiff });
    }
  }
  if (due.length === 0) return 0;
  const now = Date.now();
  // Mark ALL due entries announced — the notification is one-shot even
  // when the toast cap keeps the visible list short.
  for (const entry of due) entry.reminder.announcedAt = now;
  writeList(list);
  bump();
  due.slice(0, ANNOUNCE_LIMIT).forEach((entry) => notify(entry.reminder, entry.daysLate));
  return Math.min(due.length, ANNOUNCE_LIMIT);
}

function todayUtc(): string {
  const now = new Date();
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-${String(now.getUTCDate()).padStart(2, '0')}`;
}
