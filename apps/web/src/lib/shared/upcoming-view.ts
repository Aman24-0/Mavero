// ============================================================
// UPCOMING — client-view filter model (the Upcoming upgrade pass).
//
// Pure, synchronous, import-free (client-safe, directly unit-testable
// — the same convention as $lib/shared/upcoming-policy.ts). The
// SERVER keeps owning the three server-side filters (startDate /
// type / language — parsed strictly in upcoming-policy.ts); THIS
// module owns the CLIENT-side layer:
//
//   * the "when" quick-date zoom (today / tomorrow / this week /
//     next 7 days / next 30 days) applied over the LOADED window,
//   * the release-kind (Theatrical / OTT) filter,
//   * the provider filter (India flatrate providers present in the
//     loaded data),
//   * the genre filter (genres present in the loaded items),
//   * the "title contains" search,
//   * the "My reminders" device-local mode.
//
// EVERY one of them lives in the URL as a short param so a filtered
// view is shareable and survives a reload — the page syncs them from
// page.url.searchParams on load/navigation and writes them back with
// history.replaceState (the same local-URL convention the search page
// uses — no server round-trip, the cursor pagination keeps running).
//
// URL contract (all optional; missing = default):
//   when=today|tomorrow|week|7d       (the '30d' default omits the param)
//   kind=theatrical|digital
//   provider=<tmdb provider id>
//   genre=<genre name as it appears on the items>
//   q=<title-contains text>
//   reminders=1
// ============================================================

// ONE canonical type import (type-only — erased at compile time, this
// module stays import-free at runtime). The page already imports the
// same module, so the two can never drift apart.
import type { UpcomingType } from '$lib/server/content/upcoming-types';

/** The five quick-date chips (the sheet/row selector values). */
export type UpcomingWhenChoice = 'today' | 'tomorrow' | 'week' | '7d' | '30d';

/**
 * The stored zoom key. '' = the full 30-day window (the default — the
 * 'Next 30 days' chip). The '30d' chip maps to '' via quickDateTarget.
 */
export type UpcomingWhenKey = '' | 'today' | 'tomorrow' | 'week' | '7d';

/** Movie release-channel filter keys ('' = no constraint). */
export type UpcomingKindKey = '' | 'theatrical' | 'digital';

export type UpcomingClientFilters = {
  when: UpcomingWhenKey;
  kind: UpcomingKindKey;
  /** TMDB provider id (India flatrate) as a string; '' = any. */
  provider: string;
  /** Genre name exactly as it appears on UpcomingItem.genres; '' = any. */
  genre: string;
  /** "title contains" text; '' = no constraint. */
  q: string;
  /** "My reminders" mode — show only the device-reminded titles. */
  reminders: boolean;
};

/** The full sheet draft: the server filters + the client filters. */
export type UpcomingSheetState = UpcomingClientFilters & {
  startDate: string;
  type: 'all' | UpcomingType;
  language: string;
};

export const UPCOMING_WHEN_OPTIONS: { value: UpcomingWhenChoice; label: string }[] = [
  { value: 'today', label: 'Today' },
  { value: 'tomorrow', label: 'Tomorrow' },
  { value: 'week', label: 'This week' },
  { value: '7d', label: 'Next 7 days' },
  { value: '30d', label: 'Next 30 days' }
];

export function upcomingWhenLabel(when: UpcomingWhenKey): string {
  return UPCOMING_WHEN_OPTIONS.find((option) => option.value === when)?.label ?? '';
}

export function upcomingKindLabel(kind: UpcomingKindKey): string {
  return kind === 'theatrical' ? 'Theatrical' : kind === 'digital' ? 'OTT' : '';
}

// ---------- strict URL param parsing (fail safe to defaults) ----------

export function parseUpcomingWhen(value: string | null | undefined): UpcomingWhenKey {
  return value === 'today' || value === 'tomorrow' || value === 'week' || value === '7d' ? value : '';
}

export function parseUpcomingKind(value: string | null | undefined): UpcomingKindKey {
  return value === 'theatrical' || value === 'digital' ? value : '';
}

function parseBoundedText(value: string | null | undefined, max: number): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > max) return '';
  return trimmed;
}

/** Strict parse of the client filter params. Unknown values fail safe. */
export function parseUpcomingClientFilters(sp: URLSearchParams): UpcomingClientFilters {
  const providerRaw = sp.get('provider');
  const provider =
    providerRaw !== null && /^\d{1,10}$/.test(providerRaw.trim()) ? providerRaw.trim() : '';
  return {
    when: parseUpcomingWhen(sp.get('when')),
    kind: parseUpcomingKind(sp.get('kind')),
    provider,
    genre: parseBoundedText(sp.get('genre'), 60),
    q: parseBoundedText(sp.get('q'), 80),
    reminders: sp.get('reminders') === '1'
  };
}

/** Serialize the full sheet state to URL params, omitting defaults. */
export function serializeUpcomingParams(state: UpcomingSheetState): URLSearchParams {
  const params = new URLSearchParams();
  // Server-side filters — omitted when default (the server fails safe
  // to today / movie / all for missing params, same as today).
  if (state.startDate && state.startDate !== todayUtcDateString()) params.set('startDate', state.startDate);
  if (state.type !== 'movie') params.set('type', state.type);
  if (state.language !== 'all') params.set('language', state.language);
  // Client-side filters — omitted when default.
  if (state.when) params.set('when', state.when);
  if (state.kind) params.set('kind', state.kind);
  if (state.provider) params.set('provider', state.provider);
  if (state.genre) params.set('genre', state.genre);
  if (state.q) params.set('q', state.q);
  if (state.reminders) params.set('reminders', '1');
  return params;
}

/** True when the three SERVER-side filters changed (→ goto, pagination reset). */
export function serverFiltersChanged(before: UpcomingSheetState, after: UpcomingSheetState): boolean {
  return before.startDate !== after.startDate || before.type !== after.type || before.language !== after.language;
}

// ---------- UTC date helpers (mirror upcoming-policy conventions) ----------

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function toDateString(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** Today's UTC calendar date (same convention as upcoming-policy.todayUtcDate). */
export function todayUtcDateString(): string {
  return toDateString(Date.now());
}

/** Shift a YYYY-MM-DD date by N calendar days (UTC). */
export function shiftUtcDate(date: string, days: number): string {
  const ms = Date.parse(date + 'T00:00:00Z');
  if (!Number.isFinite(ms)) return date;
  return toDateString(ms + days * 24 * 60 * 60 * 1000);
}

/** Whole days between two UTC dates (target - today; negative = past). */
export function utcDayDiff(targetDate: string, todayDate: string): number {
  const target = Date.parse(targetDate + 'T00:00:00Z');
  const today = Date.parse(todayDate + 'T00:00:00Z');
  if (!Number.isFinite(target) || !Number.isFinite(today)) return Number.NaN;
  return Math.round((target - today) / 24 / 60 / 60 / 1000);
}

/**
 * Countdown label from the item date vs today (UTC): "Today" /
 * "Tomorrow" / "In 4 days". Past dates and broken dates return ''
 * (the caller falls back to the plain date).
 */
export function upcomingCountdownLabel(date: string, todayDate: string): string {
  const diff = utcDayDiff(date, todayDate);
  if (!Number.isFinite(diff)) return '';
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  if (diff >= 2 && diff <= 60) return `In ${diff} days`;
  return '';
}

/** Date-header relative label: Today / Tomorrow ('' otherwise). */
export function upcomingDayRelativeLabel(date: string, todayDate: string): string {
  const diff = utcDayDiff(date, todayDate);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  return '';
}

// ---------- the when-zoom windows ----------

/** Inclusive [from, to] UTC date strings for a quick-date zoom key. */
export function upcomingWhenWindow(when: UpcomingWhenKey, todayDate: string): { from: string; to: string } | null {
  if (!when) return null;
  if (when === 'today') return { from: todayDate, to: todayDate };
  if (when === 'tomorrow') {
    const tomorrow = shiftUtcDate(todayDate, 1);
    return { from: tomorrow, to: tomorrow };
  }
  if (when === 'week') {
    // Today → Sunday of the current UTC week (Sunday starts the
    // getUTCDay cycle, so a Sunday "today" is a one-day window).
    const ms = Date.parse(todayDate + 'T00:00:00Z');
    if (!Number.isFinite(ms)) return null;
    const day = new Date(ms).getUTCDay();
    return { from: todayDate, to: shiftUtcDate(todayDate, (7 - day) % 7) };
  }
  // '7d' — today through today+6 (inclusive).
  return { from: todayDate, to: shiftUtcDate(todayDate, 6) };
}

/**
 * The quick-date chip contract: each chip normalizes BOTH the zoom
 * key AND the server startDate (a "Today" zoom over a window that
 * starts next month would always be empty — the window start moves
 * with the chip). '30d' and '' both mean the full default window.
 */
export function quickDateTarget(when: UpcomingWhenKey | UpcomingWhenChoice, todayDate: string): { when: UpcomingWhenKey; startDate: string } {
  if (when === 'tomorrow') return { when: 'tomorrow', startDate: shiftUtcDate(todayDate, 1) };
  return { when: when === '30d' ? '' : when, startDate: todayDate };
}

// ---------- client-side matching ----------

/** The minimal item shape the filters + cards need. */
export type UpcomingCardModel = {
  id: string;
  type: UpcomingType;
  title: string;
  poster: string;
  date: string;
  timestamp?: number;
  season?: number;
  episode?: number;
  episodeTitle?: string;
  providers?: { id: number; name: string; logo: string }[];
  rating?: number;
  genres?: string[];
  releaseKinds?: ('theatrical' | 'digital')[];
  isAnime?: boolean;
};

export function matchesClientFilters(item: UpcomingCardModel, filters: UpcomingClientFilters, todayDate: string): boolean {
  // Quick-date zoom.
  if (filters.when) {
    const window = upcomingWhenWindow(filters.when, todayDate);
    if (!window || item.date < window.from || item.date > window.to) return false;
  }
  // Release kind (movies only — series/anime carry no releaseKinds and
  // are kept when no kind filter is active, dropped otherwise).
  if (filters.kind) {
    if (!item.releaseKinds?.includes(filters.kind)) return false;
  }
  // Provider (India flatrate).
  if (filters.provider) {
    const id = Number(filters.provider);
    if (!item.providers?.some((p) => p.id === id)) return false;
  }
  // Genre.
  if (filters.genre) {
    if (!item.genres?.some((g) => g.toLowerCase() === filters.genre.toLowerCase())) return false;
  }
  // Title contains (case-insensitive).
  if (filters.q) {
    if (!item.title.toLowerCase().includes(filters.q.toLowerCase())) return false;
  }
  return true;
}

// ---------- options for the sheet (from the LOADED data) ----------

export type UpcomingProviderOption = { id: number; name: string; logo: string; count: number };

/** The providers present in the loaded items, most common first (top N). */
export function extractProviderOptions(items: UpcomingCardModel[], cap = 12): UpcomingProviderOption[] {
  const byId = new Map<number, UpcomingProviderOption>();
  for (const item of items) {
    for (const provider of item.providers ?? []) {
      if (!Number.isFinite(provider.id)) continue;
      const existing = byId.get(provider.id);
      if (existing) existing.count += 1;
      else byId.set(provider.id, { id: provider.id, name: provider.name, logo: provider.logo, count: 1 });
    }
  }
  return [...byId.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, cap);
}

/** The genres present in the loaded items, most common first (top N). */
export function extractGenreOptions(items: UpcomingCardModel[], cap = 14): string[] {
  const counts = new Map<string, number>();
  for (const item of items) {
    for (const genre of item.genres ?? []) {
      const key = genre.trim();
      if (!key) continue;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([name]) => name).slice(0, cap);
}

/** The defaults every "Clear all" resets to (type default = movie, the F7 default tab). */
export function defaultUpcomingSheetState(todayDate: string): UpcomingSheetState {
  return {
    startDate: todayDate,
    type: 'movie',
    language: 'all',
    when: '',
    kind: '',
    provider: '',
    genre: '',
    q: '',
    reminders: false
  };
}
