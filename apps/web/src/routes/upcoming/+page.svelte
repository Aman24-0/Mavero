<script lang="ts">
  import { goto, replaceState } from '$app/navigation';
  import { page } from '$app/state';
  import { Calendar, Bell, SlidersHorizontal, X, LoaderCircle, AlertCircle } from 'lucide-svelte';
  import ScrollToTop from '$components/ScrollToTop.svelte';
  import AppFooter from '$components/AppFooter.svelte';
  import UpcomingRail from '$components/UpcomingRail.svelte';
  import UpcomingFilterSheet from '$components/UpcomingFilterSheet.svelte';
  import { appendReturnTo } from '$lib/shared/navigation';
  import { upcomingDetailPath, UPCOMING_LANGUAGE_OPTIONS, todayUtcDate } from '$lib/shared/upcoming-policy';
  import {
    defaultUpcomingSheetState,
    extractGenreOptions,
    extractProviderOptions,
    matchesClientFilters,
    parseUpcomingClientFilters,
    quickDateTarget,
    serializeUpcomingParams,
    serverFiltersChanged,
    UPCOMING_WHEN_OPTIONS,
    upcomingKindLabel,
    upcomingWhenLabel,
    type UpcomingCardModel,
    type UpcomingClientFilters,
    type UpcomingSheetState,
    type UpcomingWhenChoice,
    type UpcomingWhenKey
  } from '$lib/shared/upcoming-view';
  import type { PageData } from './$types';
  import { IS_WGT_BUILD } from '$lib/shared/build-mode';
  import { onMount } from 'svelte';
  import type { UpcomingItem, UpcomingType } from '$lib/server/content/upcoming-types';
  import {
    getUpcomingReminders,
    toggleUpcomingReminder,
    upcomingReminderVersion,
    type UpcomingReminder
  } from '$lib/client/upcoming-reminders.svelte';

  let { data }: { data: PageData } = $props();

  // ---- Infinite scroll pagination (v3: compact cursor + server-side
  // snapshots, keyed on startDate/30-day window). The cursor is a small
  // continuation token the server validates against the active filters
  // — it never carries item payloads, so the URL stays small for every
  // filter combination. UNCHANGED by the rails upgrade: the sentinel
  // keeps loading while any client-side filter is active. ----
  // svelte-ignore state_referenced_locally -- intentional initial-value capture; the data-sync effect re-syncs on every navigation
  // Array.isArray guard: on the static-SPA build (BUILD_TARGET=wgt) the
  // server load is absent and data is {} — production SSR always provides it.
  let allItems = $state<UpcomingItem[]>(Array.isArray(data.items) ? [...data.items] : []);
  // svelte-ignore state_referenced_locally -- intentional initial-value capture; the data-sync effect re-syncs on every navigation
  let currentPage = $state(data.page ?? 1);
  // svelte-ignore state_referenced_locally -- intentional initial-value capture; the data-sync effect re-syncs on every navigation
  let hasNextPage = $state(data.hasNextPage ?? false);
  // svelte-ignore state_referenced_locally -- intentional initial-value capture; the data-sync effect re-syncs on every navigation
  let nextCursor = $state<string>(data.cursor ?? '');
  let loadingMore = $state(false);
  // Filter change in flight (skeleton replaces the stale list so old
  // content is never shown as if it belonged to the new filter).
  let filterPending = $state(false);
  // Controlled restart in flight (expired/stale cursor).
  let restarting = $state(false);
  // Pagination failure state — NEVER silently swallowed; the sentinel
  // area offers an explicit, keyboard-accessible retry.
  let loadMoreError = $state<string | null>(null);
  // Consecutive zero-progress responses (defensive loop breaker).
  let zeroProgressStreak = $state(0);
  // Partial source failures (SSR + latest pagination response).
  // svelte-ignore state_referenced_locally -- intentional initial-value capture; the data-sync effect re-syncs on every navigation
  let pageWarnings = $state<string[]>(Array.isArray(data.errors) ? [...data.errors] : []);
  // Complete upstream failure surfaced through a pagination response.
  // svelte-ignore state_referenced_locally -- intentional initial-value capture; the data-sync effect re-syncs on every navigation
  let pageError = $state<string | null>(data.errorMessage ?? null);
  // Screen-reader pagination status (aria-live region below).
  let liveMessage = $state('');
  // The sentinel is a STABLE element: bound via $state so the observer
  // effect re-attaches whenever the element (re-)enters the DOM.
  let sentinelEl = $state<HTMLElement | undefined>();
  let sentinelVisible = $state(false);
  // Request generation token: bumped by EVERY state transition that
  // invalidates in-flight requests (filter change, data sync, snapshot
  // restore). A response only mutates state when its token is current,
  // so old pagination requests can never mutate new filter state.
  let requestToken = 0;

  // The client-view baseline: TODAY's UTC date (the countdown labels,
  // the quick-date chips and every reset anchor to it).
  const todayDate = todayUtcDate();

  // Server data sync — runs on every SSR/navigation data change (filter
  // change, back/forward navigation). Resets pagination COMPLETELY (no
  // old cursor survives) and re-syncs every filter control with the
  // actual URL/server state — including the client-side filters, which
  // re-parse from the URL so deep links and back/forward both restore.
  $effect(() => {
    const d = data;
    requestToken += 1;
    loadingMore = false;
    filterPending = false;
    filterNavError = null;
    loadMoreError = null;
    zeroProgressStreak = 0;
    pageError = d.errorMessage ?? null;
    pageWarnings = Array.isArray(d.errors) ? [...d.errors] : [];
    allItems = Array.isArray(d.items) ? [...d.items] : [];
    currentPage = d.page ?? 1;
    hasNextPage = d.hasNextPage ?? false;
    nextCursor = d.cursor ?? '';
    // `?.` guards: the static-SPA build (BUILD_TARGET=wgt) has no server
    // load, so the synced data can be {} — production SSR always provides
    // filters. Guards are no-ops in production.
    selectedStartDate = d.filters?.startDate;
    selectedType = d.filters?.type;
    selectedLanguage = String(d.filters?.language ?? 'all');
    // The client-side filters live in the URL (when/kind/provider/genre/
    // q/reminders) — re-parse them on every sync so a shared link or a
    // back/forward restore lands in the exact same view.
    clientFilters = parseUpcomingClientFilters(page.url.searchParams);
  });

  // F7: type options — three chips: Movies (default), Shows, Anime.
  // No 'All' option — each type is loaded independently and lazily.
  const typeOptions = [
    { value: 'movie', label: 'Movies' },
    { value: 'series', label: 'Shows' },
    { value: 'anime', label: 'Anime' }
  ];

  // The closed original-language list (including the All chip) — shared
  // pure policy module so the sheet and the server parser stay ONE list.
  // Passed to the sheet as-is ({ code, label }).
  const languageOptions = UPCOMING_LANGUAGE_OPTIONS;

  // F7-B: the date selector default. The server always returns a
  // canonical startDate (YYYY-MM-DD), so this is purely the SSR initial
  // value — direct user input is constrained by <input type="date">.
  // svelte-ignore state_referenced_locally -- intentional initial-value capture, same pattern as the three lines above
  let selectedStartDate = $state(data.filters?.startDate);
  // svelte-ignore state_referenced_locally -- intentional initial-value capture, same pattern as the three lines above
  let selectedType = $state<'all' | UpcomingType>(data.filters?.type);
  // svelte-ignore state_referenced_locally -- intentional initial-value capture, same pattern as the three lines above
  let selectedLanguage = $state(String(data.filters?.language ?? 'all'));

  // The CLIENT-side filter layer (when / kind / provider / genre / q /
  // reminders) — local state synced from the URL (deep links + back/
  // forward) and written back with history.replaceState, exactly the
  // search page's local-URL convention. Server filters (startDate /
  // type / language) keep going through goto below.
  // svelte-ignore state_referenced_locally -- intentional initial-value capture; the data-sync effect re-syncs on every navigation
  let clientFilters = $state<UpcomingClientFilters>(parseUpcomingClientFilters(page.url.searchParams));

  // The filter sheet open state.
  let sheetOpen = $state(false);

  // The applied state the sheet drafts from (server filters + client
  // filters — one object, one apply path).
  let currentSheetState = $derived<UpcomingSheetState>({
    startDate: selectedStartDate,
    type: selectedType,
    language: selectedLanguage,
    ...clientFilters
  });

  // P1-J (TV pass 7): on the WGT build the server load is stashed, so
  // the page has no SSR data. Fetch the first page from the production
  // API so the TV shows real upcoming releases (not "No releases found").
  let tvLoading = $state(false);
  onMount(() => {
    if (!IS_WGT_BUILD) return;
    tvLoading = true;
    const startDate = selectedStartDate || todayUtcDate();
    const typeParam = selectedType || 'all';
    const langParam = selectedLanguage || 'all';
    const params = new URLSearchParams({ startDate, type: typeParam, language: langParam, page: '1' });
    fetch(`/api/upcoming?${params.toString()}`)
      .then((r) => r.json())
      .then((payload) => {
        if (payload.ok) {
          allItems = payload.items || [];
          currentPage = payload.page || 1;
          hasNextPage = payload.hasNextPage || false;
          nextCursor = payload.cursor || '';
          pageWarnings = Array.isArray(payload.errors) ? [...payload.errors] : [];
          pageError = payload.errorMessage || null;
        } else {
          pageError = payload.error?.message || 'Unable to load upcoming releases.';
        }
      })
      .catch(() => { pageError = 'Unable to load upcoming releases.'; })
      .finally(() => { tvLoading = false; });
  });

  // Filter-navigation failure — a rejected goto() is NEVER silently
  // swallowed: the optimistic selection is rolled back to the last
  // server state and a small retryable error is surfaced next to the
  // filter bar (the same explicit-retry convention as pagination
  // failures).
  let filterNavError = $state<string | null>(null);
  // The filter state whose navigation failed, so Retry re-applies
  // exactly what failed. Non-reactive on purpose — only handlers read it.
  let failedFilter: UpcomingSheetState | null = null;

  function restoreFilterSelections() {
    // After a failed navigation `data` still holds the last SUCCESSFUL
    // server state — the controls re-sync to it (the optimistic
    // selection is rolled back; no stale mismatch with the URL).
    selectedStartDate = data.filters.startDate;
    selectedType = data.filters.type;
    selectedLanguage = String(data.filters.language ?? 'all');
    clientFilters = parseUpcomingClientFilters(page.url.searchParams);
  }

  // THE one navigation helper. Routes the next filter state:
  //   * client-only changes  → local replaceState (NO server round-trip,
  //     the cursor pagination keeps loading, loaded items re-filter
  //     instantly);
  //   * server filter changes → the goto() path (the server re-runs
  //     load with NO cursor — pagination resets, the data-sync effect
  //     invalidates any in-flight request). Same replaceState history
  //     convention as before: Back returns to the PREVIOUS page, never
  //     through every chip toggle (MAVERO-20 Phase D).
  function navigateToState(next: UpcomingSheetState) {
    const params = serializeUpcomingParams(next);
    const url = `${page.url.pathname}${params.size > 0 ? `?${params.toString()}` : ''}`;
    if (!serverFiltersChanged(currentSheetState, next)) {
      // Client-only: write the state + the URL locally. No pagination
      // reset — the sentinel keeps loading more pages into the filter.
      clientFilters = {
        when: next.when,
        kind: next.kind,
        provider: next.provider,
        genre: next.genre,
        q: next.q,
        reminders: next.reminders
      };
      replaceState(url, {});
      return;
    }
    filterPending = true;
    filterNavError = null;
    const token = ++requestToken;
    void goto(url, { replaceState: true, keepFocus: true, noScroll: true })
      .catch(() => {
        // Navigation failure (offline / route load rejection) must not
        // leave a silent dead end: roll the selection back and offer an
        // explicit retry. The token check keeps a STALE failure from
        // clobbering a newer navigation.
        if (token !== requestToken) return;
        restoreFilterSelections();
        failedFilter = next;
        filterNavError = 'Could not update the filters. Check your connection and retry.';
        liveMessage = 'Could not update the filters. Retry available.';
      })
      .finally(() => {
        // Only the CURRENT navigation may clear the pending flag — a
        // newer filter change's pending state must survive.
        if (token === requestToken) filterPending = false;
      });
  }

  function retryFilterNav() {
    const failed = failedFilter;
    filterNavError = null;
    failedFilter = null;
    if (failed) navigateToState(failed);
  }

  // ---- compact-row controls ----
  function setType(value: string) {
    const next = value as 'all' | UpcomingType;
    // navigateToState() compares currentSheetState (a $derived of
    // selectedType) with `next` — mutating selectedType FIRST made both
    // sides identical, so the change was treated as client-only and the
    // server never refetched (the top chips did nothing). Pass the state
    // while it still holds the OLD value, then set the optimistic chip.
    if (next === selectedType) return;
    navigateToState({ ...currentSheetState, type: next });
    selectedType = next;
  }

  function setQuickDate(when: UpcomingWhenKey) {
    // Each quick chip normalizes BOTH the zoom key and the server
    // startDate — a "Today" zoom over a window that starts next month
    // would always be empty (quickDateTarget moves the window along).
    const target = quickDateTarget(when, todayDate);
    navigateToState({ ...currentSheetState, when: target.when, startDate: target.startDate });
  }

  function whenChipActive(value: UpcomingWhenChoice): boolean {
    const key: UpcomingWhenKey = value === '30d' ? '' : value;
    if (key === '') return clientFilters.when === '' && selectedStartDate === todayDate;
    return clientFilters.when === key;
  }

  function toggleRemindersMode() {
    navigateToState({ ...currentSheetState, reminders: !clientFilters.reminders });
  }

  function applySheet(next: UpcomingSheetState) {
    sheetOpen = false;
    navigateToState(next);
  }

  function clearAllFilters() {
    // EVERY filter back to defaults: today's window, Movies, All
    // languages, no zoom/kind/provider/genre/search/reminders.
    navigateToState(defaultUpcomingSheetState(todayDate));
  }

  // ---- reminders (device-local) ----
  // Version-tracked read: any toggle anywhere re-derives the ids AND
  // the reminders-mode list instantly (the discover-feedback pattern).
  let reminderIds = $derived.by(() => {
    void upcomingReminderVersion.version;
    return new Set(getUpcomingReminders().map((entry) => entry.id));
  });

  function toggleReminder(item: UpcomingCardModel) {
    if (item.type !== 'movie' && item.type !== 'series' && item.type !== 'anime') return;
    toggleUpcomingReminder({ id: item.id, title: item.title, date: item.date, poster: item.poster, type: item.type });
  }

  /** A reminder entry not present in the loaded window still renders —
   *  from the stored payload (no rating/providers/genres: honest). */
  function reminderToItem(reminder: UpcomingReminder): UpcomingCardModel {
    const ms = Date.parse(reminder.date + 'T00:00:00Z');
    return {
      id: reminder.id,
      type: reminder.type,
      title: reminder.title,
      poster: reminder.poster,
      date: reminder.date,
      timestamp: Number.isFinite(ms) ? ms : reminder.at
    };
  }

  // ---- the visible list ----
  // Reminders mode replaces the loaded list with the DEVICE reminders
  // (merged with the loaded items when present for the richer card);
  // otherwise the loaded items run through the client-side filters.
  let activeItems = $derived.by(() => {
    if (clientFilters.reminders) {
      void upcomingReminderVersion.version;
      const loaded = new Map(allItems.map((item) => [item.id, item]));
      return getUpcomingReminders().map((reminder) => loaded.get(reminder.id) ?? reminderToItem(reminder));
    }
    return allItems.filter((item) => matchesClientFilters(item, clientFilters, todayDate));
  });

  // Group items by date for the calendar rails.
  type DayGroup = { date: string; label: string; items: UpcomingCardModel[] };
  const dayNames = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
  const monthLabels = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  let dayGroups = $derived.by(() => {
    const map = new Map<string, UpcomingCardModel[]>();
    for (const item of activeItems) {
      const key = item.date;
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(item);
    }
    const groups: DayGroup[] = [];
    for (const [date, items] of map) {
      const d = new Date(date + 'T00:00:00Z');
      const dayName = dayNames[d.getUTCDay()] ?? '';
      const monthLabel = monthLabels[d.getUTCMonth()] ?? '';
      const dayNum = String(d.getUTCDate()).padStart(2, '0');
      groups.push({ date, label: `${dayName}, ${monthLabel} ${dayNum}`, items: items.sort((a, b) => (a.timestamp ?? 0) - (b.timestamp ?? 0)) });
    }
    return groups.sort((a, b) => a.date.localeCompare(b.date));
  });

  // Sheet options come from the LOADED data (the provider/genre groups
  // stay honest — they never invent a value the API did not return).
  let providerOptions = $derived(extractProviderOptions(allItems));
  let genreOptions = $derived(extractGenreOptions(allItems));

  // Active-filter chips (the row under the quick dates) + the badge
  // count on the [Filters (N)] button. Server filters the user can see
  // (type chips, the window) are not counted — the chips carry the
  // filters that would otherwise be invisible.
  let activeChips = $derived.by(() => {
    const chips: { key: string; label: string; clear: () => void }[] = [];
    if (clientFilters.when) {
      chips.push({
        key: 'when',
        label: upcomingWhenLabel(clientFilters.when),
        clear: () => navigateToState({ ...currentSheetState, when: '', startDate: todayDate })
      });
    }
    if (clientFilters.kind) {
      chips.push({
        key: 'kind',
        label: upcomingKindLabel(clientFilters.kind),
        clear: () => navigateToState({ ...currentSheetState, kind: '' })
      });
    }
    if (clientFilters.provider) {
      const provider = providerOptions.find((option) => String(option.id) === clientFilters.provider);
      chips.push({
        key: 'provider',
        label: provider?.name ?? `Provider ${clientFilters.provider}`,
        clear: () => navigateToState({ ...currentSheetState, provider: '' })
      });
    }
    if (clientFilters.genre) {
      chips.push({
        key: 'genre',
        label: clientFilters.genre,
        clear: () => navigateToState({ ...currentSheetState, genre: '' })
      });
    }
    if (clientFilters.q) {
      chips.push({
        key: 'q',
        label: `“${clientFilters.q}”`,
        clear: () => navigateToState({ ...currentSheetState, q: '' })
      });
    }
    if (selectedLanguage !== 'all') {
      chips.push({
        key: 'language',
        label: UPCOMING_LANGUAGE_OPTIONS.find((option) => option.code === selectedLanguage)?.label ?? selectedLanguage,
        clear: () => {
          // Same ordering rule as setType(): the change must be compared
          // while currentSheetState still carries the old language.
          navigateToState({ ...currentSheetState, language: 'all' });
          selectedLanguage = 'all';
        }
      });
    }
    if (clientFilters.reminders) {
      chips.push({
        key: 'reminders',
        label: 'My reminders',
        clear: () => navigateToState({ ...currentSheetState, reminders: false })
      });
    }
    return chips;
  });
  let activeCount = $derived(activeChips.length);

  let hasResults = $derived(allItems.length > 0);
  // F7-B: page heading reflects the 30-day window starting at
  // selectedStartDate (e.g. "Sep 27 — Oct 26, 2026").
  let windowEndLabel = $derived.by(() => {
    // Mirror the canonical [startDate, startDate + 30 days) window. The
    // last in-window day is startDate + 29 calendar days.
    const startMs = Date.parse(selectedStartDate + 'T00:00:00Z');
    if (!Number.isFinite(startMs)) return '';
    const lastDayMs = startMs + 29 * 24 * 60 * 60 * 1000;
    const d = new Date(lastDayMs);
    return `${monthLabels[d.getUTCMonth()]} ${String(d.getUTCDate()).padStart(2, '0')}, ${d.getUTCFullYear()}`;
  });
  let startDateLabel = $derived.by(() => {
    const d = new Date(selectedStartDate + 'T00:00:00Z');
    if (Number.isNaN(d.getTime())) return selectedStartDate;
    return `${monthLabels[d.getUTCMonth()]} ${String(d.getUTCDate()).padStart(2, '0')}, ${d.getUTCFullYear()}`;
  });
  let languageLabel = $derived(UPCOMING_LANGUAGE_OPTIONS.find((option) => option.code === selectedLanguage)?.label ?? 'All');

  // Phase F — canonical detail navigation. Upcoming event IDs are
  // episode-unique ("series-123-s58e294") but the detail routes need the
  // parent TMDB ID ("/series/123"). The strict parser lives in the pure
  // upcoming-policy module; malformed IDs yield null and the card renders
  // WITHOUT a link instead of routing to a guaranteed 404.
  //
  // Phase F.1 — EXACT RETURN STATE: the detail link carries the FULL
  // current Upcoming URL in the `from` parameter via the shared
  // appendReturnTo helper — the SAME architecture MediaCard uses.
  let currentReturnTo = $derived(`${page.url.pathname}${page.url.search}${page.url.hash}`);
  function detailHref(item: UpcomingCardModel) {
    const path = upcomingDetailPath(item.id);
    if (!path) return null;
    return appendReturnTo(path, currentReturnTo);
  }

  // Infinite scroll: load the next page from /api/upcoming using the
  // compact cursor. Guarantees:
  //   - no concurrent page requests (loadingMore gate),
  //   - stale responses discarded via the generation token,
  //   - pagination failures SURFACE as a retry state (never swallowed),
  //   - zero-progress responses cannot loop (streak breaker),
  //   - expired cursors restart through the explicit deterministic
  //     mechanism (never a silent page-1 reset).
  async function loadMore() {
    if (loadingMore || restarting || filterPending) return;
    if (!hasNextPage || !nextCursor) return;
    if (loadMoreError) return; // explicit retry required
    const token = ++requestToken;
    loadingMore = true;
    liveMessage = 'Loading more results…';
    try {
      // `?.` guards: no server load exists in the static-SPA build.
      const params = new URLSearchParams({
        startDate: data.filters?.startDate,
        type: data.filters?.type,
        language: data.filters?.language ?? 'all',
        page: String(currentPage + 1),
        cursor: nextCursor
      });
      const res = await fetch(`/api/upcoming?${params.toString()}`);
      if (token !== requestToken) return; // stale request
      const payload = await res.json().catch(() => null);
      if (token !== requestToken) return; // stale request
      if (!res.ok || !payload?.ok) {
        const code = payload?.error?.code ?? `HTTP ${res.status}`;
        if (code === 'INVALID_CURSOR' || code === 'CURSOR_STALE' || code === 'CURSOR_FILTER_MISMATCH') {
          // Controlled, deterministic restart — announced to the user.
          await restartPagination(token);
          return;
        }
        throw new Error(payload?.error?.message ?? `Could not load more results (${code}).`);
      }
      // Deduplicate by event ID — never render the same event twice.
      const incoming = (payload.items ?? []) as UpcomingItem[];
      const existing = new Set(allItems.map((i) => i.id));
      const fresh = incoming.filter((i) => !existing.has(i.id));
      if (fresh.length === 0 && payload.hasNextPage) {
        // Zero-progress defense: a response that advances nothing while
        // claiming more pages exist must not loop forever.
        zeroProgressStreak += 1;
        if (zeroProgressStreak >= 2) {
          loadMoreError = 'The next page returned no new results. Retry to continue.';
          liveMessage = 'Could not load more results. Retry available.';
          return;
        }
      } else {
        zeroProgressStreak = 0;
      }
      allItems = [...allItems, ...fresh];
      currentPage = typeof payload.page === 'number' ? payload.page : currentPage + 1;
      hasNextPage = Boolean(payload.hasNextPage);
      nextCursor = typeof payload.cursor === 'string' && payload.cursor ? payload.cursor : '';
      pageWarnings = Array.isArray(payload.errors) ? payload.errors : [];
      if (!hasNextPage) liveMessage = 'End of results.';
      else if (fresh.length === 0) liveMessage = 'No new results on this page.';
      else liveMessage = `${fresh.length} more results loaded.`;
    } catch (error) {
      if (token !== requestToken) return; // stale request
      loadMoreError = error instanceof Error ? error.message : 'Could not load more results.';
      liveMessage = 'Could not load more results. Retry available.';
    } finally {
      if (token === requestToken) {
        loadingMore = false;
        // If the sentinel is still on screen (short pages / tall
        // viewports), keep going — otherwise pagination would stall
        // until the next scroll event.
        if (!loadMoreError && hasNextPage && sentinelVisible) {
          queueMicrotask(() => void loadMore());
        }
      }
    }
  }

  function retryLoadMore() {
    loadMoreError = null;
    zeroProgressStreak = 0;
    void loadMore();
  }

  // Explicit deterministic restart for expired/stale cursors: fetch
  // page 1 fresh and REPLACE the list. Never a silent duplicate-prone
  // continuation, never a full page reload.
  async function restartPagination(token: number) {
    restarting = true;
    loadingMore = false;
    liveMessage = 'Results were refreshed — starting from the first page.';
    try {
      // `?.` guards: no server load exists in the static-SPA build.
      const params = new URLSearchParams({
        startDate: data.filters?.startDate,
        type: data.filters?.type,
        language: data.filters?.language ?? 'all',
        page: '1'
      });
      const res = await fetch(`/api/upcoming?${params.toString()}`);
      if (token !== requestToken) return;
      const payload = await res.json().catch(() => null);
      if (token !== requestToken) return;
      if (!res.ok || !payload?.ok) {
        loadMoreError = payload?.error?.message ?? `Could not refresh results (HTTP ${res.status}).`;
        liveMessage = 'Could not refresh results. Retry available.';
        return;
      }
      if ((payload.items ?? []).length === 0 && payload.errorMessage) {
        // The refresh itself surfaced an upstream failure — retry state.
        pageError = payload.errorMessage;
        pageWarnings = Array.isArray(payload.errors) ? payload.errors : [];
        allItems = [];
        hasNextPage = false;
        nextCursor = '';
        liveMessage = 'Upcoming releases are temporarily unavailable.';
        return;
      }
      allItems = (payload.items ?? []) as UpcomingItem[];
      currentPage = 1;
      hasNextPage = Boolean(payload.hasNextPage);
      nextCursor = typeof payload.cursor === 'string' && payload.cursor ? payload.cursor : '';
      pageWarnings = Array.isArray(payload.errors) ? payload.errors : [];
      pageError = null;
      loadMoreError = null;
      zeroProgressStreak = 0;
    } catch (error) {
      if (token !== requestToken) return;
      loadMoreError = error instanceof Error ? error.message : 'Could not refresh results.';
      liveMessage = 'Could not refresh results. Retry available.';
    } finally {
      if (token === requestToken) restarting = false;
    }
  }

  // IntersectionObserver lifecycle tied to the ACTUAL sentinel element:
  // the effect re-runs whenever sentinelEl is bound/replaced and
  // disconnects cleanly on teardown. No observer ever outlives its
  // element, and none is created on the server.
  $effect(() => {
    const el = sentinelEl;
    if (!el || !('IntersectionObserver' in window)) return;
    const observer = new IntersectionObserver((entries) => {
      sentinelVisible = entries.some((e) => e.isIntersecting);
      if (sentinelVisible) void loadMore();
    }, { rootMargin: '400px 0px' });
    observer.observe(el);
    return () => {
      sentinelVisible = false;
      observer.disconnect();
    };
  });

  // SvelteKit snapshot — preserves the LOADED UI STATE (items, page,
  // continuation) across back/forward navigation. This is deliberately
  // NOT the same mechanism as the URL cursor:
  //   - URL cursor  = compact metadata ONLY (never item payloads),
  //   - this snapshot = the full loaded list + continuation, kept in
  //     SvelteKit's in-memory history state so back/forward restores
  //     the exact UI without re-fetching.
  // The client-side filters are NOT snapshot state — they re-parse from
  // the restored entry's URL in the data-sync effect.
  export const snapshot = {
    capture: () => ({ allItems, currentPage, hasNextPage, nextCursor }),
    restore: (value: any) => {
      if (!value || typeof value !== 'object') return;
      if (Array.isArray(value.allItems)) allItems = value.allItems;
      if (typeof value.currentPage === 'number') currentPage = value.currentPage;
      if (typeof value.hasNextPage === 'boolean') hasNextPage = value.hasNextPage;
      if (typeof value.nextCursor === 'string') nextCursor = value.nextCursor;
      requestToken += 1;
      loadingMore = false;
      loadMoreError = null;
      zeroProgressStreak = 0;
    }
  };
</script>

<svelte:head>
  <title>Upcoming — Mavero</title>
  <meta name="description" content="Upcoming movies, series episodes, and anime releases on MAVERO." />
  <meta name="robots" content="noindex,follow" />
</svelte:head>

<div class="upcoming-page">
  <!-- Consistency pass — the compact header (the redesigned Discover's
       scale: same gutter, tighter vertical rhythm, white accent). -->
  <header class="upcoming-header">
    <div class="header-inner">
      <div class="header-eyebrow"><Calendar size={13} /> MAVERO / Upcoming</div>
      <h1>Upcoming</h1>
      <p>What's coming next — movies, series episodes, and anime releases.</p>
    </div>
  </header>

  <!-- The compact filter row (the Discover pattern): ONE row —
       [Filters (N)] + type chips + My reminders — with the quick-date
       strip below it and the active-filter chips under that. -->
  <div class="filters-bar">
    <div class="filters-inner">
      <div class="filter-row-main">
        <button class="filters-open" type="button" onclick={() => (sheetOpen = true)} aria-haspopup="dialog">
          <SlidersHorizontal size={14} aria-hidden="true" />
          <span>Filters</span>
          {#if activeCount > 0}<span class="filters-count">{activeCount}</span>{/if}
        </button>
        <div class="type-chips" role="group" aria-label="Content type">
          {#each typeOptions as opt (opt.value)}
            <button
              type="button"
              class="type-chip"
              class:active={selectedType === opt.value}
              onclick={() => setType(opt.value)}
              aria-pressed={selectedType === opt.value}
            >{opt.label}</button>
          {/each}
        </div>
        <button
          type="button"
          class="remind-chip"
          class:on={clientFilters.reminders}
          onclick={toggleRemindersMode}
          aria-pressed={clientFilters.reminders}
          aria-label="My reminders"
        >
          <Bell size={13} aria-hidden="true" />
          <span>My reminders</span>
        </button>
      </div>
      <div class="when-strip" role="group" aria-label="Quick dates">
        {#each UPCOMING_WHEN_OPTIONS as option (option.value)}
          <button
            type="button"
            class="when-chip"
            class:active={whenChipActive(option.value)}
            onclick={() => setQuickDate(option.value === '30d' ? '' : option.value)}
            aria-pressed={whenChipActive(option.value)}
          >{option.label}</button>
        {/each}
      </div>
      {#if activeChips.length > 0}
        <!-- OWNER FEEDBACK pattern (Discover filter bar): the chips wrap
             and NEVER strand Clear all — every chip ellipsizes and Clear
             all is a flex-fixed item at the end of the wrapped flow. -->
        <div class="active-chips" aria-label="Active filters">
          {#each activeChips as chip (chip.key)}
            <button class="active-chip" type="button" aria-label={`Remove filter ${chip.label}`} onclick={chip.clear}>
              <span>{chip.label}</span>
              <X size={11} aria-hidden="true" />
            </button>
          {/each}
          <button class="clear-all" type="button" onclick={clearAllFilters}>Clear all</button>
        </div>
      {/if}
    </div>
    {#if filterNavError}
      <!-- Failed filter navigation: a small, retryable error next to the
           filters — never a silent dead end. Danger red (errors only). -->
      <div class="filter-nav-error load-error" role="alert">
        <AlertCircle size={14} />
        <span class="load-error-text">{filterNavError}</span>
        <button class="retry-btn retry-inline" type="button" onclick={retryFilterNav}>Retry</button>
      </div>
    {/if}
  </div>

  <UpcomingFilterSheet
    open={sheetOpen}
    applied={currentSheetState}
    {languageOptions}
    {providerOptions}
    {genreOptions}
    {todayDate}
    onApply={applySheet}
    onClose={() => (sheetOpen = false)}
  />

  <div class="upcoming-body" aria-busy={filterPending}>
    {#if filterPending}
      <!-- Filter change in flight: a RAIL-SHAPED skeleton replaces the
           previous filter's list so stale content is never shown as if
           it belonged to the new selection. -->
      <div class="loading-state" role="status" aria-live="polite">
        <div class="loading-inline"><LoaderCircle size={16} /> Updating results…</div>
        <div class="skeleton-section" aria-hidden="true">
          <div class="skeleton-day-head"></div>
          <div class="skeleton-rail">
            {#each Array(4) as _, i (i)}
              <div class="skeleton-card"></div>
            {/each}
          </div>
        </div>
        <div class="skeleton-section" aria-hidden="true">
          <div class="skeleton-day-head"></div>
          <div class="skeleton-rail">
            {#each Array(4) as _, i (i + 4)}
              <div class="skeleton-card"></div>
            {/each}
          </div>
        </div>
      </div>
    {:else if (data.errorMessage || pageError) && !hasResults}
      <section class="error-state" role="alert">
        <div class="error-mark">!</div>
        <h2>No releases found</h2>
        <p>{data.errorMessage ?? pageError}</p>
        <button class="retry-btn" type="button" onclick={() => window.location.reload()}>Try again</button>
      </section>
    {:else if clientFilters.reminders && activeItems.length === 0}
      <!-- Reminders mode with nothing to show (no reminders yet, or all
           of them pruned) — an honest, recoverable empty state. -->
      <section class="empty-state" aria-live="polite">
        <div class="empty-mark" aria-hidden="true"><Bell size={24} /></div>
        <h2>No reminders yet</h2>
        <p>Tap the bell on any release card to get a same-day heads-up here. Reminders stay on this device only.</p>
        <button class="empty-action" type="button" onclick={toggleRemindersMode}>Browse releases</button>
      </section>
    {:else if !hasResults}
      <section class="empty-state" aria-live="polite">
        <div class="empty-mark" aria-hidden="true"><Calendar size={24} /></div>
        <h2>No releases found</h2>
        <p>No {typeOptions.find((t) => t.value === selectedType)?.label} releases in the 30-day window from {startDateLabel}{#if selectedLanguage !== 'all'} · {languageLabel}{/if}.</p>
        <button class="empty-action" type="button" onclick={() => navigateToState({ ...currentSheetState, startDate: todayDate, when: '' })}>Reset to today</button>
      </section>
    {:else}
      {#if pageWarnings.length}
        <div class="partial-warning" role="status">
          Some sources were unavailable: {pageWarnings.join('; ')}
        </div>
      {/if}

      {#if clientFilters.reminders}
        <div class="month-heading">My reminders</div>
      {:else}
        <div class="month-heading">{startDateLabel} – {windowEndLabel}</div>
      {/if}

      {#if activeItems.length === 0}
        <!-- The loaded window has titles but NONE match the active
             client-side filters — an honest, recoverable state. -->
        <section class="empty-state empty-state-tight" aria-live="polite">
          <div class="empty-mark" aria-hidden="true"><Calendar size={24} /></div>
          <h2>No titles match</h2>
          <p>{allItems.length} loaded {allItems.length === 1 ? 'title matches' : 'titles match'} the window, but none match the active filters.</p>
          <button class="empty-action" type="button" onclick={() => navigateToState({ ...currentSheetState, when: '', kind: '', provider: '', genre: '', q: '' })}>Clear filters</button>
        </section>
      {:else}
        <div class="rail-groups">
          {#each dayGroups as group (group.date)}
            <UpcomingRail
              date={group.date}
              label={group.label}
              items={group.items}
              {todayDate}
              {reminderIds}
              {detailHref}
              onToggleReminder={toggleReminder}
            />
          {/each}
        </div>
      {/if}
      <!-- STABLE pagination sentinel: always present while results are
           shown AND the server window is paginating (reminders mode has
           no pagination semantics). Its CONTENT reflects the pagination
           state: loading / retry / clean end. -->
      {#if !clientFilters.reminders}
        <div class="load-more-sentinel" bind:this={sentinelEl}>
          {#if loadingMore || restarting}
            <div class="loading-more" role="status">
              <LoaderCircle size={16} /> {restarting ? 'Refreshing results…' : 'Loading more…'}
            </div>
          {:else if loadMoreError}
            <div class="load-error" role="alert">
              <AlertCircle size={14} />
              <span class="load-error-text">{loadMoreError}</span>
              <button class="retry-btn retry-inline" type="button" onclick={retryLoadMore}>Retry</button>
            </div>
          {:else if !hasNextPage}
            <div class="end-of-results" role="status">You're all caught up.</div>
          {/if}
        </div>
      {/if}
    {/if}
  </div>

  <!-- Pagination status for assistive technology. -->
  <div class="sr-only" aria-live="polite">{liveMessage}</div>

  <!-- The footer lives INSIDE the page wrapper so the wrapper's
       bottom clearance sits BELOW it — the floating bottom nav can no
       longer cover the disclaimer / copyright (the same structure
       Settings and Discover use). -->
  <AppFooter telegramUrl={data.appConfig?.telegramUrl ?? null} discordUrl={data.appConfig?.discordUrl ?? null} />
</div>

<ScrollToTop />

<style>
  .upcoming-page {
    /* Consistency pass — the SAME gutter the Discover rails use. */
    --u-gutter: clamp(16px, 5vw, 48px);
    min-height: calc(100dvh - 76px);
    /* Clearance for the floating bottom nav AND the ScrollToTop FAB —
       it now sits BELOW the footer (the footer is inside this wrapper),
       so the disclaimer and the copyright stay fully visible. Same
       value as the Settings page. */
    padding-bottom: calc(110px + env(safe-area-inset-bottom, 0px));
  }
  @media (min-width: 1025px) {
    .upcoming-page { padding-bottom: 104px; }
  }

  /* === Compact header (the redesigned Discover's scale) === */
  .upcoming-header {
    padding: 18px var(--u-gutter) 14px;
    border-bottom: 1px solid var(--color-border);
    background:
      radial-gradient(circle at 85% -20%, var(--color-primary-soft), transparent 50%),
      var(--color-bg);
  }
  .header-inner { width: min(1100px, 100%); margin-inline: auto; }
  .header-eyebrow {
    display: inline-flex; align-items: center; gap: 6px;
    color: var(--color-primary);
    font-size: .6rem; font-weight: 800;
    letter-spacing: .14em; text-transform: uppercase;
    text-shadow: 0 0 10px rgba(255, 255, 255, .3);
  }
  .upcoming-header h1 {
    margin: 5px 0 3px;
    color: var(--color-text);
    font-size: clamp(1.4rem, 3.2vw, 1.9rem);
    font-weight: 900;
    letter-spacing: -.025em;
    line-height: 1.05;
  }
  .upcoming-header p {
    margin: 0;
    color: var(--color-text-muted);
    font-size: .74rem;
    line-height: 1.5;
    max-width: 520px;
  }

  /* === Compact filter row (the Discover filter-bar pattern) === */
  .filters-bar {
    padding: 12px var(--u-gutter) 4px;
  }
  .filters-inner {
    display: flex;
    flex-direction: column;
    gap: 8px;
    width: 100%;
    min-width: 0;
  }
  .filter-row-main { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .filters-open {
    flex: none;
    display: inline-flex; align-items: center; gap: 7px;
    height: 34px; padding: 0 13px; border-radius: 12px;
    border: 1px solid var(--color-border-strong);
    background: var(--color-surface-raised);
    color: var(--color-text);
    font: inherit;
    font-size: .76rem; font-weight: 700;
    cursor: pointer;
  }
  .filters-open :global(svg) { color: var(--color-text-muted); }
  .filters-count {
    min-width: 18px; text-align: center;
    font-size: .6rem; font-weight: 800;
    background: var(--color-primary); color: #050708;
    border-radius: 999px; padding: 2px 6px;
  }
  .type-chips { display: flex; align-items: center; gap: 6px; margin-left: auto; min-width: 0; }
  .type-chip {
    height: 34px; padding: 0 12px;
    border: 1px solid var(--color-border);
    border-radius: 10px;
    background: transparent;
    color: var(--color-text-muted);
    font: inherit;
    font-size: .7rem;
    cursor: pointer;
    white-space: nowrap;
  }
  .type-chip:hover { border-color: var(--color-primary-border); color: var(--color-text); }
  .type-chip.active {
    background: var(--color-text); color: #141210;
    border-color: var(--color-text); font-weight: 700;
  }
  .type-chip:focus-visible, .filters-open:focus-visible, .remind-chip:focus-visible,
  .when-chip:focus-visible, .active-chip:focus-visible, .clear-all:focus-visible {
    outline: 2px solid var(--color-focus); outline-offset: 2px;
  }
  .remind-chip {
    flex: none;
    display: inline-flex; align-items: center; gap: 6px;
    height: 34px; padding: 0 12px;
    border: 1px solid var(--color-border);
    border-radius: 10px;
    background: transparent;
    color: var(--color-text-muted);
    font: inherit;
    font-size: .7rem;
    cursor: pointer;
    white-space: nowrap;
  }
  .remind-chip:hover { border-color: var(--color-primary-border); color: var(--color-text); }
  .remind-chip.on {
    border-color: var(--color-primary);
    background: var(--color-primary-soft);
    color: var(--color-text);
    font-weight: 700;
  }

  /* The quick-date strip: a horizontally scrollable chip rail — five
     windows never fit 360px, so the strip scrolls instead of wrapping
     (the page itself never scrolls sideways). */
  .when-strip {
    display: flex; align-items: center; gap: 6px;
    overflow-x: auto;
    scrollbar-width: none;
    -webkit-overflow-scrolling: touch;
    padding-bottom: 2px;
    min-width: 0;
  }
  .when-strip::-webkit-scrollbar { display: none; }
  .when-chip {
    flex: 0 0 auto;
    height: 28px; padding: 0 12px;
    border: 1px solid var(--color-border);
    border-radius: 999px;
    background: transparent;
    color: var(--color-text-muted);
    font: inherit;
    font-size: .66rem; font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
  }
  .when-chip:hover { border-color: var(--color-primary-border); color: var(--color-text); }
  .when-chip.active {
    border-color: var(--color-primary-border);
    background: var(--color-primary-soft);
    color: var(--color-primary);
    font-weight: 700;
  }

  /* Active-filter chips + Clear all (the Discover bar contract). */
  .active-chips { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; min-width: 0; padding-bottom: 4px; }
  .active-chip {
    display: inline-flex; align-items: center; gap: 5px;
    height: 28px;
    padding: 0 10px;
    border-radius: 999px;
    border: 1px solid var(--color-primary-border);
    background: var(--color-primary-soft);
    color: var(--color-text);
    font: inherit;
    font-size: .62rem;
    cursor: pointer;
    min-width: 0;
    max-width: 100%;
  }
  .active-chip span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .clear-all {
    flex: 0 0 auto;
    height: 28px;
    padding: 0 10px;
    border: 0;
    border-radius: 999px;
    background: transparent;
    color: var(--color-text-muted);
    font: inherit;
    font-size: .62rem; font-weight: 800;
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: pointer;
    white-space: nowrap;
  }
  .clear-all:hover { color: var(--color-text); }

  /* ≤420px: the Filters button drops its label (icon + badge remain)
     and the chips shrink — the exact Discover bar behavior. */
  @media (max-width: 420px) {
    .filters-open span:not(.filters-count) { display: none; }
    .filters-open { padding: 0 11px; }
    .type-chip { padding: 0 9px; font-size: .66rem; }
    .remind-chip { padding: 0 9px; font-size: .66rem; }
    .remind-chip span { display: none; }
    .remind-chip { padding: 0 10px; }
  }

  /* === Body: full-bleed rails with the Discover gutter === */
  .upcoming-body {
    padding: 0 var(--u-gutter);
    width: 100%;
    min-width: 0;
    padding-top: 14px;
  }

  .partial-warning {
    margin-bottom: 14px;
    padding: 10px 14px;
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-sm);
    background: var(--color-surface-raised);
    color: var(--color-text-muted);
    font-size: .72rem;
    line-height: 1.5;
  }

  .month-heading {
    color: var(--color-text);
    font-size: 1.1rem; font-weight: 800;
    letter-spacing: -.015em;
    margin-bottom: 14px;
    /* The concise date-window heading must stay one line on every
       viewport — wrapping would re-introduce the multi-line mess. */
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .rail-groups { display: flex; flex-direction: column; gap: 24px; }

  .load-more-sentinel { min-height: 60px; display: grid; place-items: center; padding: 20px 0; }
  .loading-more { display: inline-flex; align-items: center; gap: 8px; color: var(--color-text-muted); font-size: .72rem; }
  .loading-more :global(svg) { animation: spin 0.8s linear infinite; }
  @keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }

  /* Pagination failure state — a visible, keyboard-accessible retry.
     Danger red (errors only — the consistency pass removed the amber). */
  .load-error {
    display: inline-flex; align-items: center; flex-wrap: wrap;
    justify-content: center; gap: 10px;
    padding: 10px 16px;
    border: 1px solid rgba(255, 77, 109, .3);
    border-radius: var(--radius-sm);
    background: rgba(255, 77, 109, .05);
    color: var(--color-danger);
    font-size: .72rem; font-weight: 600;
  }
  .load-error :global(svg) { flex: 0 0 auto; }
  .retry-inline { margin-top: 0; padding: 6px 16px; font-size: .68rem; }
  /* Filter-navigation failure reuses the pagination error chip, placed
     inside the filter bar. */
  .filter-nav-error { margin-top: 12px; }

  /* Clean end-of-results state. */
  .end-of-results {
    color: var(--color-text-deep);
    font-size: .68rem; font-weight: 700;
    letter-spacing: .1em; text-transform: uppercase;
  }

  /* Screen-reader-only live region for pagination announcements. */
  .sr-only {
    position: absolute;
    width: 1px; height: 1px;
    padding: 0; margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }

  /* Filter-change loading state: a rail-shaped skeleton replaces the
     stale list (day-head bar + a strip of poster cards). */
  .loading-state { display: grid; gap: 16px; padding: 8px 0 24px; }
  .loading-inline {
    display: inline-flex; align-items: center; gap: 8px;
    color: var(--color-text-muted); font-size: .72rem; font-weight: 700;
    justify-self: center;
  }
  .loading-inline :global(svg) { animation: spin 0.8s linear infinite; }
  .skeleton-section { display: grid; gap: 10px; }
  .skeleton-day-head {
    width: 140px; height: 14px;
    border-radius: 6px;
    background: linear-gradient(100deg, var(--color-surface-elevated) 40%, var(--color-surface-raised) 50%, var(--color-surface-elevated) 60%);
    background-size: 200% 100%;
    animation: shimmer 1.4s ease-in-out infinite;
  }
  .skeleton-rail {
    display: flex; gap: 8px;
    overflow: hidden;
  }
  .skeleton-card {
    flex: 0 0 auto;
    width: clamp(148px, 42vw, 200px);
    height: 300px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--color-border);
    background: linear-gradient(100deg, var(--color-surface-elevated) 40%, var(--color-surface-raised) 50%, var(--color-surface-elevated) 60%);
    background-size: 200% 100%;
    animation: shimmer 1.4s ease-in-out infinite;
  }
  @keyframes shimmer { from { background-position: 120% 0; } to { background-position: -80% 0; } }

  /* === Empty / error states === */
  .empty-state, .error-state {
    display: grid; place-items: center; gap: 8px;
    min-height: 280px;
    padding: 40px 24px;
    text-align: center;
  }
  .empty-state-tight { min-height: 200px; }
  .empty-mark, .error-mark {
    display: grid; place-items: center;
    width: 60px; height: 60px;
    margin-bottom: 6px;
    border: 1px solid var(--color-border-strong);
    border-radius: 50%;
    color: var(--color-primary);
    background: var(--color-primary-soft);
    box-shadow: var(--glow-primary);
  }
  /* Errors carry danger red — and ONLY errors (the consistency pass). */
  .error-mark { color: var(--color-danger); border-color: rgba(255, 77, 109, .3); background: rgba(255, 77, 109, .05); font-size: 1.4rem; font-weight: 800; box-shadow: none; }
  .empty-state h2, .error-state h2 {
    margin: 4px 0;
    color: var(--color-text);
    font-size: 1.25rem; font-weight: 800;
    letter-spacing: -.015em;
  }
  .empty-state p, .error-state p {
    margin: 0; max-width: 380px;
    color: var(--color-text-muted);
    font-size: .8rem; line-height: 1.6;
  }
  .empty-action, .retry-btn {
    margin-top: 12px;
    padding: 10px 22px;
    border: 1px solid var(--color-primary-border);
    border-radius: 999px;
    color: #050708;
    background: var(--color-primary);
    font: inherit;
    font-size: .76rem; font-weight: 700;
    cursor: pointer;
    box-shadow: 0 4px 18px rgba(255, 255, 255,.18), var(--glow-primary);
    transition: transform var(--motion-fast) var(--ease-out), filter var(--motion-fast) var(--ease-out);
  }
  .empty-action:hover, .retry-btn:hover { transform: translateY(-1px); filter: brightness(1.06); }
  .empty-action:focus-visible, .retry-btn:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }

  @media (min-width: 900px) {
    .upcoming-header { padding-top: 30px; padding-bottom: 20px; }
  }
  /* Large desktop / TV — the rails scroll, so only the gutter widens. */
  @media (min-width: 1900px) {
    .header-inner { width: min(1700px, 100%); }
    .rail-groups { gap: 28px; }
  }
  @media (prefers-reduced-motion: reduce) {
    .skeleton-card, .skeleton-day-head, .loading-more :global(svg), .loading-inline :global(svg) { animation: none; }
    .empty-action, .retry-btn { transition: none; }
    .when-strip { scroll-behavior: auto; }
  }
</style>
