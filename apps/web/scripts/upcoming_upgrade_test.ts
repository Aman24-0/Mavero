// ============================================================
// Upcoming upgrade contract tests — date-wise horizontal rails +
// Discover-parity filters + card polish + device-local Remind me +
// the white-accent consistency pass.
//
// Behavioral where the module graph allows tsx import (the pure
// upcoming-view helpers), source-contract for the .svelte components
// and the .svelte.ts store (the same convention as adult_phase8).
// ============================================================
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);

// --- Real (tsx-importable) module under test ------------------------------
import {
  defaultUpcomingSheetState,
  extractGenreOptions,
  extractProviderOptions,
  matchesClientFilters,
  parseUpcomingClientFilters,
  quickDateTarget,
  serializeUpcomingParams,
  serverFiltersChanged,
  shiftUtcDate,
  todayUtcDateString,
  upcomingCountdownLabel,
  upcomingDayRelativeLabel,
  upcomingWhenWindow,
  type UpcomingCardModel
} from '../src/lib/shared/upcoming-view.ts';

console.log('Upcoming upgrade contract tests');

// ---------- source reads ----------
const pageSrc = await readFile(new URL('src/routes/upcoming/+page.svelte', root), 'utf8');
const sheetSrc = await readFile(new URL('src/lib/components/UpcomingFilterSheet.svelte', root), 'utf8');
const cardSrc = await readFile(new URL('src/lib/components/UpcomingCard.svelte', root), 'utf8');
const railSrc = await readFile(new URL('src/lib/components/UpcomingRail.svelte', root), 'utf8');
const remindersSrc = await readFile(new URL('src/lib/client/upcoming-reminders.svelte.ts', root), 'utf8');
const layoutSrc = await readFile(new URL('src/routes/+layout.svelte', root), 'utf8');
const toastStoreSrc = await readFile(new URL('src/lib/client/toast.svelte.ts', root), 'utf8');
const toastSrc = await readFile(new URL('src/lib/components/Toast.svelte', root), 'utf8');
const viewSrc = await readFile(new URL('src/lib/shared/upcoming-view.ts', root), 'utf8');

let checks = 0;
function ok(run: () => void, label: string) {
  run();
  checks += 1;
  console.log(`  ok ${checks} - ${label}`);
}

// ============================================================
// 1. URL model — every filter lives in the URL (shareable)
// ============================================================
ok(() => {
  const defaults = defaultUpcomingSheetState(todayUtcDateString());
  const params = serializeUpcomingParams(defaults);
  assert.equal(params.size, 0, 'defaults serialize to a CLEAN url (no default params)');
}, 'defaults serialize to an empty param set');

ok(() => {
  const next = { ...defaultUpcomingSheetState('2026-12-27'), type: 'series' as const, language: 'hi', when: 'week' as const, kind: 'theatrical' as const, provider: '119', genre: 'Drama', q: 'finale', reminders: true };
  const params = serializeUpcomingParams(next);
  assert.equal(params.get('type'), 'series');
  assert.equal(params.get('language'), 'hi');
  assert.equal(params.get('when'), 'week');
  assert.equal(params.get('kind'), 'theatrical');
  assert.equal(params.get('provider'), '119');
  assert.equal(params.get('genre'), 'Drama');
  assert.equal(params.get('q'), 'finale');
  assert.equal(params.get('reminders'), '1');
  // strict round-trip
  const parsed = parseUpcomingClientFilters(params);
  assert.deepEqual(parsed, { when: 'week', kind: 'theatrical', provider: '119', genre: 'Drama', q: 'finale', reminders: true });
}, 'non-default filters serialize + parse back exactly');

ok(() => {
  const junk = new URLSearchParams('when=yesterday&kind=IMAX&provider=999999999999&genre=x'.replace('genre=x', 'genre=' + 'x'.repeat(100)) + '&q=');
  const parsed = parseUpcomingClientFilters(junk);
  assert.equal(parsed.when, '');
  assert.equal(parsed.kind, '');
  assert.equal(parsed.provider, '');
  assert.equal(parsed.genre, '', 'over-long genre fails safe');
  assert.equal(parsed.q, '');
  // Bounded text is inert-but-kept (Svelte escapes it at render time).
  const inert = parseUpcomingClientFilters(new URLSearchParams('genre=<script>'));
  assert.equal(inert.genre, '<script>');
}, 'unknown/junk param values fail safe to defaults');

ok(() => {
  const base = defaultUpcomingSheetState('2026-12-27');
  assert.equal(serverFiltersChanged(base, { ...base, q: 'x', when: 'today' }), false, 'client-only change is not a server change');
  assert.equal(serverFiltersChanged(base, { ...base, startDate: '2027-01-01' }), true, 'startDate change IS a server change');
  assert.equal(serverFiltersChanged(base, { ...base, type: 'anime' }), true, 'type change IS a server change');
}, 'serverFiltersChanged routes the navigation split (goto vs replaceState)');

// ============================================================
// 2. Quick-date zoom windows + quickDateTarget
// ============================================================
ok(() => {
  assert.deepEqual(upcomingWhenWindow('today', '2026-12-27'), { from: '2026-12-27', to: '2026-12-27' });
  assert.deepEqual(upcomingWhenWindow('tomorrow', '2026-12-27'), { from: '2026-12-28', to: '2026-12-28' });
  // 2026-12-27 is a SUNDAY (getUTCDay() === 0) → a one-day "this week".
  assert.deepEqual(upcomingWhenWindow('week', '2026-12-27'), { from: '2026-12-27', to: '2026-12-27' });
  // Monday: today → Sunday = +6 days.
  assert.deepEqual(upcomingWhenWindow('week', '2026-12-28'), { from: '2026-12-28', to: '2027-01-03' });
  assert.deepEqual(upcomingWhenWindow('7d', '2026-12-27'), { from: '2026-12-27', to: '2027-01-02' });
  assert.equal(upcomingWhenWindow('', '2026-12-27'), null, 'no zoom key → no window');
}, 'the when-zoom windows are correct (week = today..Sunday UTC)');

ok(() => {
  assert.deepEqual(quickDateTarget('today', '2026-12-27'), { when: 'today', startDate: '2026-12-27' });
  assert.deepEqual(quickDateTarget('tomorrow', '2026-12-27'), { when: 'tomorrow', startDate: '2026-12-28' });
  assert.deepEqual(quickDateTarget('week', '2026-12-27'), { when: 'week', startDate: '2026-12-27' });
  assert.deepEqual(quickDateTarget('30d', '2026-12-27'), { when: '', startDate: '2026-12-27' }, 'the 30d chip = the full default window from today');
}, 'quick chips normalize BOTH the zoom key and the window start');

ok(() => {
  assert.equal(shiftUtcDate('2026-12-27', 30), '2027-01-26', 'next window arrow +30d');
  assert.equal(shiftUtcDate('2026-12-27', -30), '2026-11-27', 'prev window arrow -30d');
  assert.equal(shiftUtcDate('2026-12-31', 1), '2027-01-01', 'month boundary');
}, 'prev/next window arrows shift the startDate by ±30 UTC days');

// ============================================================
// 3. Countdown labels + client-side matching
// ============================================================
ok(() => {
  assert.equal(upcomingCountdownLabel('2026-12-27', '2026-12-27'), 'Today');
  assert.equal(upcomingCountdownLabel('2026-12-28', '2026-12-27'), 'Tomorrow');
  assert.equal(upcomingCountdownLabel('2026-12-31', '2026-12-27'), 'In 4 days');
  assert.equal(upcomingCountdownLabel('2026-12-26', '2026-12-27'), '', 'past dates fall back to the plain date');
  assert.equal(upcomingDayRelativeLabel('2026-12-27', '2026-12-27'), 'Today');
  assert.equal(upcomingDayRelativeLabel('2026-12-29', '2026-12-27'), '');
}, 'countdown labels: Today / Tomorrow / In N days');

ok(() => {
  const item: UpcomingCardModel = {
    id: 'movie-1', type: 'movie', title: 'The Finale', poster: '', date: '2026-12-28',
    providers: [{ id: 119, name: 'Prime Video', logo: '' }],
    genres: ['Drama'],
    releaseKinds: ['theatrical']
  };
  const f = parseUpcomingClientFilters(new URLSearchParams('when=tomorrow&kind=theatrical&provider=119&genre=drama&q=finale'));
  assert.equal(matchesClientFilters(item, f, '2026-12-27'), true, 'all five client filters match');
  assert.equal(matchesClientFilters(item, { ...f, provider: '8' }, '2026-12-27'), false, 'provider mismatch drops the item');
  assert.equal(matchesClientFilters(item, { ...f, kind: 'digital' }, '2026-12-27'), false, 'kind mismatch drops the item');
  assert.equal(matchesClientFilters(item, { ...f, when: 'today' }, '2026-12-27'), false, 'when zoom drops out-of-window items');
  assert.equal(matchesClientFilters(item, { ...parseUpcomingClientFilters(new URLSearchParams()) }, '2026-12-27'), true, 'no client filters → everything matches');
}, 'matchesClientFilters applies kind/provider/genre/when/q over loaded items');

ok(() => {
  const items: UpcomingCardModel[] = [
    { id: 'a', type: 'movie', title: 'A', poster: '', date: '', providers: [{ id: 119, name: 'Prime Video', logo: 'p1' }, { id: 8, name: 'Netflix', logo: 'p2' }] },
    { id: 'b', type: 'movie', title: 'B', poster: '', date: '', providers: [{ id: 119, name: 'Prime Video', logo: 'p1' }] },
    { id: 'c', type: 'series', title: 'C', poster: '', date: '', genres: ['Drama', 'Drama', 'Comedy'] }
  ];
  assert.deepEqual(extractProviderOptions(items).map((p) => p.id), [119, 8], 'providers ranked by presence');
  assert.equal(extractProviderOptions(items, 1).length, 1, 'provider options cap');
  assert.deepEqual(extractGenreOptions(items), ['Drama', 'Comedy'], 'genres ranked by presence');
}, 'provider/genre sheet options derive from the LOADED data, most common first');

// ============================================================
// 4. Remind me — the device-local store contract
// ============================================================
ok(() => {
  assert.match(remindersSrc, /mavero:upcoming:reminders/, 'the exact spec storage key');
  assert.match(remindersSrc, /\{ id: entry\.id, title: entry\.title, date: entry\.date, poster: entry\.poster, type: entry\.type, at: Date\.now\(\) \}/, 'the exact spec entry shape { id, title, date, poster, type, at }');
  assert.match(remindersSrc, /REMINDERS_CAP = 200/, 'cap ~200');
  assert.match(remindersSrc, /REMINDERS_TTL_MS = 60 \* 24 \* 60 \* 60 \* 1000/, 'entries older than 60 days pruned');
  assert.match(remindersSrc, /ANNOUNCE_GRACE_DAYS = 3/, 'a release passed within 3 days is still announced');
  assert.match(remindersSrc, /announcedAt/, 'announced entries are marked in the SAME list (never nag twice)');
  assert.match(remindersSrc, /upcomingReminderVersion = \$state\(\{ version: 0 \}\)/, 'reactivity via the version-counter runes convention');
}, 'the reminder store: spec key/shape, cap 200, TTL 60d, one-shot announce');

ok(() => {
  assert.match(layoutSrc, /announceDueUpcomingReminders/, 'the layout runs the announcement once per app open');
  assert.match(layoutSrc, /showToast\(message, 'info', 7000, upcomingDetailPath\(reminder\.id\) \?\? undefined\)/, 'the toast carries the title detail link');
  assert.match(layoutSrc, /is out today/, 'the "<Title> is out today" copy');
}, 'the app-open announcement: toast + link, on ANY page, guests included');

ok(() => {
  assert.match(toastStoreSrc, /href\?: string/, 'the toast store accepts an optional in-app href');
  assert.match(toastSrc, /toast-message-link/, 'the toast renders the message as a link when an href is present');
}, 'toast href support (the announcement deep-link)');

// ============================================================
// 5. The page — rails layout + reminders mode + URL sync
// ============================================================
ok(() => {
  assert.match(pageSrc, /import UpcomingRail from/, 'the page composes date rails');
  assert.match(pageSrc, /let clientFilters = \$state<UpcomingClientFilters>\(parseUpcomingClientFilters\(page\.url\.searchParams\)\)/, 'client filters INITIALIZE from the URL (deep links)');
  assert.match(pageSrc, /clientFilters = parseUpcomingClientFilters\(page\.url\.searchParams\);\s*\}\);/, 'the data-sync effect re-parses client filters from the URL (back/forward)');
  assert.match(pageSrc, /replaceState\(url, \{\}\)/, 'client-only changes write the URL locally (no server round-trip)');
}, 'client filters: URL-initialized, URL-synced, locally written');

ok(() => {
  assert.match(pageSrc, /if \(clientFilters\.reminders\) \{[\s\S]*?getUpcomingReminders\(\)\.map/, 'reminders mode renders the DEVICE reminders (merged with loaded items)');
  assert.match(pageSrc, /reminderIds/, 'the bell state derives from the reminder store');
  assert.match(pageSrc, /toggleUpcomingReminder/, 'the card bell toggles the store');
  assert.match(pageSrc, /My reminders/, 'the My reminders chip/filter exists');
}, 'remind me on the page: bell state + My reminders mode');

ok(() => {
  assert.match(pageSrc, /class="active-chips"[\s\S]*?Clear all/, 'active chips + a Clear all above the list');
  assert.match(pageSrc, /function clearAllFilters/, 'Clear all resets every filter to defaults');
  assert.match(pageSrc, /defaultUpcomingSheetState\(todayDate\)/, 'Clear all anchors to TODAY (the F7-B reset contract)');
}, 'active-filter chips + Clear all');

ok(() => {
  assert.match(pageSrc, /\.upcoming-header h1 \{[\s\S]*?font-size: clamp\(1\.4rem, 3\.2vw, 1\.9rem\)/, 'the header title is COMPACT (the wasted vertical space is cut)');
  assert.match(pageSrc, /--u-gutter: clamp\(16px, 5vw, 48px\)/, 'the SAME gutter as the Discover rails');
  assert.match(pageSrc, /height: 34px/, 'the 34px primary-control scale (Discover parity)');
  assert.match(pageSrc, /height: 28px/, 'the 28px secondary-chip scale (Discover parity)');
  assert.match(pageSrc, /padding-bottom: calc\(110px \+ env\(safe-area-inset-bottom, 0px\)\)/, 'bottom clearance now sits BELOW the footer (Settings parity)');
  assert.match(pageSrc, /<AppFooter\b[\s\S]{0,400}?<\/div>\s*<ScrollToTop/, 'the footer is INSIDE the page wrapper — the bottom nav cannot cover it');
  assert.doesNotMatch(pageSrc, /--color-secondary/, 'NO cyan accents on the page (white accent + danger-red-errors only)');
}, 'the consistency pass: compact header, Discover scale, white accent, FAB clearance');

// ============================================================
// 6. The sheet — groups + draft + apply
// ============================================================
ok(() => {
  for (const group of ['Dates', 'Type', 'Language', 'Release kind', 'Provider', 'Genre', 'Search']) {
    assert.match(sheetSrc, new RegExp(`aria-label="${group}"`), `the sheet has the ${group} group`);
  }
}, 'the sheet carries ALL seven filter groups');

ok(() => {
  assert.match(sheetSrc, /draft = cloneState\(applied\)/, 'the draft clones the APPLIED state on open');
  assert.match(sheetSrc, /ufsheet-reset[\s\S]*?Reset/, 'a Reset control');
  assert.match(sheetSrc, /onApply\(cloneState\(draft\)\)/, 'Apply hands the draft to the page');
  assert.match(sheetSrc, /shiftWindow\(-30\)|shiftWindow\(30\)/, 'prev/next window arrows in the Dates group');
  assert.match(sheetSrc, /type="search"/, 'the title-contains search input');
}, 'the sheet: draft state, Reset/Apply, window arrows, search');

// ============================================================
// 7. The rail + card contracts (layout upgrade)
// ============================================================
ok(() => {
  assert.match(railSrc, /urail-relative/, 'the date header carries the Today/Tomorrow pill');
  assert.match(railSrc, /urail-count/, 'the date header carries a count');
  assert.match(railSrc, /urail-arrow/, 'the desktop edge arrows exist');
  assert.match(cardSrc, /ucard-countdown/, 'the card renders the countdown chip');
  assert.match(cardSrc, /ucard-bell/, 'the bell button exists on every card');
  assert.match(cardSrc, /event\.preventDefault\(\);[\s\S]*?event\.stopPropagation\(\)/, 'toggling a reminder never navigates (the card is a link)');
}, 'rail header (count + relative day) + card bell isolation');

console.log(`\nAll ${checks} upcoming upgrade contract checks passed`);
