<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import { enhance, applyAction } from '$app/forms';
  import { page } from '$app/state';
  import { Ban, Captions, Check, Eraser, Info, Laptop, LoaderCircle, LockKeyhole, LogIn, LogOut, Mail, Monitor, QrCode, RotateCcw, ShieldCheck, Smartphone, Sparkles, Trash2, Tv, UserRound } from 'lucide-svelte';
  import type { ActionData, PageData } from './$types';
  import ConfirmDialog from '$components/ConfirmDialog.svelte';
  import AppFooter from '$components/AppFooter.svelte';
  import ScrollToTop from '$components/ScrollToTop.svelte';
  import AccountSheet from '$components/AccountSheet.svelte';
  import AdFreeSheet from '$lib/components/AdFreeSheet.svelte';
  import { clearLocalData } from '$lib/client/progress/database';
  import { syncAuthenticatedState, getSyncStatus, type SyncStatus } from '$lib/client/progress/cloud';
  import { isQrScannerDevice, deviceTypeLabel } from '$lib/shared/device-class';
  import { haptic } from '$lib/client/haptics';
  import { showSuccessToast, showErrorToast } from '$lib/client/toast.svelte';
  import { track } from '$lib/client/analytics/track';
  import { getAdSlotsCache } from '$lib/client/ads/ad-slots-cache';
  // Settings upgrade — device-local preference stores (NO DB, NO server):
  // the subtitle-appearance controls reuse the EXISTING subtitle store the
  // player's own sheet reads/writes, and the clear rows wipe the three
  // device-local stores (recent searches, upcoming reminders, discover
  // feedback) through their existing module APIs.
  import {
    DEFAULT_SUBTITLE_PREFERENCES,
    SUBTITLE_COLOR_PRESETS,
    SUBTITLE_OFFSET,
    SUBTITLE_POSITION,
    SUBTITLE_SIZE_SCALE,
    formatSubtitleOffset,
    loadSubtitlePreferences,
    saveSubtitlePreferences,
    stepSubtitleOffset,
    stepSubtitleSize,
    type SubtitleBorderStyle,
    type SubtitlePreferences,
  } from '$lib/client/player/subtitles/subtitle-preferences';
  import { clearRecentSearches, getRecentSearches } from '$lib/client/recent-searches';
  // 2026-12-30 — Data saver (caps the player's ABR ladder to 480p).
  import { isDataSaverEnabled, setDataSaverPreference } from '$lib/client/player/quality-cap';
  import { clearUpcomingReminders, getUpcomingReminders, upcomingReminderVersion } from '$lib/client/upcoming-reminders.svelte';
  import { clearLiked, clearNotInterested, discoverFeedbackVersion, getLiked, notInterestedCount } from '$lib/shared/discover-feedback.svelte';
  // FIX 4 (2026-12-26) — the ads MASTER switch (app_config ads_enabled, read
  // client-side through the shared ad-slots cache). When ads are OFF the
  // "Remove ads" section below is NOT RENDERED AT ALL (exactly like the
  // LiveTV nav item: no placeholder, no flash — the section starts hidden
  // until the master value resolves, then shows only if true).

  let { data, form }: { data: PageData; form?: ActionData } = $props();

  // ── Identity ────────────────────────────────────────────────
  // The layout payload is a projection — no full Supabase User object
  // is serialized to the client. We read the projected `displayName` /
  // `email` fields directly.
  const displayName = $derived(data.user?.displayName ?? '');
  const userEmail = $derived(data.user?.email ?? '');
  let isAuthenticated = $derived(data.isAuthenticated);

  function accountName() {
    return data.user?.displayName ?? (data.user?.email ? data.user.email.split('@')[0] : 'Guest');
  }

  function initials() {
    const name = accountName();
    if (!name) return '·';
    const parts = name.trim().split(/\s+/);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return name.slice(0, 2).toUpperCase();
  }

  // ── Phase 1 ads: "Remove ads" toggle (scaffold, NO payment) ────────────
  // The toggle state comes from the SERVER (root layout hasActiveAdFree),
  // never localStorage. The adFreeSubscription row carries the expires_at
  // for the "Active till <date>" / "Renew" copy.
  const adFreeActive = $derived(data.hasActiveAdFree ?? false);
  const adFreeExpiresAt = $derived(data.adFreeSubscription?.expires_at ?? null);
  const adFreeStatus = $derived(data.adFreeSubscription?.status ?? null);
  let adFreeSheetOpen = $state(false);
  let accountSheetForGuest = $state(false);
  // FIX 4 — the master ads switch: null = NOT RESOLVED YET (section hidden —
  // never flash), true = ads are enabled (section shows), false = ads off
  // (section never renders). A cache/fetch failure resolves to false by
  // contract (getAdSlotsCache never throws; adsEnabled defaults false).
  let adsMasterEnabled = $state<boolean | null>(null);

  function handleAdFreeToggle() {
    if (!isAuthenticated) {
      // Guest → open the EXISTING account/login sheet (no new auth sheet).
      accountSheetForGuest = true;
      return;
    }
    if (adFreeActive) {
      // Active → already ad-free; no action (the toggle reflects server state).
      return;
    }
    // Logged in, no active sub (or expired) → open the Ad-free sheet (dummy CTA).
    adFreeSheetOpen = true;
  }

  function fmtAdFreeDate(iso: string | null): string {
    if (!iso) return '—';
    try { return new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }); } catch { return iso; }
  }

  function syncStatusLabel(status: SyncStatus) {
    return ({ synced: 'Synced across devices', syncing: 'Syncing your library…', pending: 'Sync pending', offline: 'Offline · Local cache active', error: 'Cloud sync will retry later' } satisfies Record<SyncStatus, string>)[status];
  }

  // ── Sync status (identity header only) ─────────────────────────
  // Navigation & Settings Redesign, Phase 3: the library summary
  // section was REMOVED from Settings per the approved plan (My List is
  // a dedicated destination). What remains here is the compact sync
  // status in the identity header. For authenticated users the
  // syncAuthenticatedState() side effect is PRESERVED (the Settings page
  // is a library-aware route — this call is what reconciles cloud state);
  // guests keep the static local-library label.
  let syncStatus = $state<SyncStatus>('pending');
  // LIVE sync status — the cloud module dispatches a 'mavero:sync-status'
  // CustomEvent on every status change (setSyncStatus in cloud.ts).
  // loadSyncStatus() reads the value once; this listener keeps the
  // identity dot live for background syncs (e.g. after a delete) without
  // a reload. Registered in onMount, removed in onDestroy.
  let syncStatusListener: ((event: Event) => void) | null = null;

  async function loadSyncStatus() {
    if (data.user) {
      try {
        const cloud = await syncAuthenticatedState();
        syncStatus = cloud.status;
      } catch {
        try { syncStatus = getSyncStatus(); } catch { /* stays pending */ }
      }
    } else {
      try { syncStatus = getSyncStatus(); } catch { /* stays pending */ }
    }
  }

  // Phase 2-J (audit UIX-1): the previous "Playback & interface" settings
  // section (autoplay / autoResume / reducedMotion) was DEAD — written to
  // localStorage('mavero.settings') but never read by any runtime code
  // (verified via repo-wide grep). The audit requires that dead controls
  // either be wired into actual behavior or removed. Wiring them would
  // require new player-shell behavior changes (out of Phase 2 scope); a
  // fake setting is worse than no setting, so the entire section + the
  // localStorage persistence helpers were removed. Adult Mode (the other
  // toggle on this page) is server-authoritative and remains intact.

  // ── Adult Mode (migrated from Settings — server-authoritative) ──
  let adultAvailable = $state(false);
  let adultEnabled = $state(false);
  let adultLoading = $state(false);

  async function loadAdultMode() {
    try {
      const response = await fetch('/api/settings/adult-mode');
      if (!response.ok) return;
      const payload = await response.json();
      if (!payload.ok) return;
      adultAvailable = Boolean(payload.adminAllows);
      adultEnabled = Boolean(payload.userEnabled);
    } catch { /* ignore */ }
  }

  async function toggleAdultMode() {
    if (!adultAvailable || adultLoading) return;
    adultLoading = true;
    try {
      const response = await fetch('/api/settings/adult-mode', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ enabled: !adultEnabled })
      });
      if (!response.ok) return;
      const payload = await response.json();
      if (payload.ok) {
        adultEnabled = Boolean(payload.enabled);
        haptic('light');
        // The server is the authority — the client only reflects state.
        window.location.reload();
      }
    } catch { /* ignore */ }
    adultLoading = false;
  }

  // ── Playback & data (device-local preferences — no DB, no server) ──
  // Settings upgrade round. A REAL section backed by the SAME
  // subtitle-preferences store the player's own sheet reads and writes
  // (both surfaces stay in sync through localStorage), plus three
  // device-local "clear" rows. Nothing here is synced or authenticated —
  // guests get the section too, exactly like the player does.

  // Subtitle appearance — one state object; EVERY change is persisted
  // through saveSubtitlePreferences() so the player sheet and these
  // controls always agree. Bounds/steps come from the shared constants
  // (identical to the player sheet — never new limits).
  let subtitlePrefs = $state<SubtitlePreferences>({ ...DEFAULT_SUBTITLE_PREFERENCES });

  // 2026-12-30 — Data saver: a device-local flag the player's HLS engine
  // reads (quality-cap.ts) to clamp the quality ladder to 480p.
  let dataSaver = $state(false);
  function toggleDataSaver(): void {
    dataSaver = !dataSaver;
    setDataSaverPreference(dataSaver);
    haptic('light');
  }

  const BORDER_OPTIONS: ReadonlyArray<{ key: SubtitleBorderStyle; label: string }> = [
    { key: 'none', label: 'None' },
    { key: 'outline', label: 'Outline' },
    { key: 'shadow', label: 'Shadow' },
    { key: 'box', label: 'Box' },
  ];

  function positionValueText(value: number): string {
    if (value <= 0) return 'Bottom';
    if (value >= 100) return 'Top';
    return `${Math.round(value)}% from bottom`;
  }

  function updateSubtitlePrefs(next: SubtitlePreferences): void {
    subtitlePrefs = next;
    saveSubtitlePreferences(next);
  }

  function resetSubtitlePrefs(): void {
    haptic('light');
    updateSubtitlePrefs({ ...DEFAULT_SUBTITLE_PREFERENCES });
    showSuccessToast('Subtitle appearance reset to defaults.');
  }

  // Clear local data — counts re-derive from the SAME reactive version
  // counters the stores bump (a bell toggle on Upcoming instantly updates
  // the reminder count here). Recent searches has no version counter, so
  // a local tick bumps after each clear.
  type ClearTarget = 'searches' | 'reminders' | 'feedback';
  let clearTarget = $state<ClearTarget | null>(null);
  let recentSearchTick = $state(0);

  const recentSearchCount = $derived.by(() => {
    void recentSearchTick;
    return getRecentSearches().length;
  });
  const upcomingReminderCount = $derived.by(() => {
    void upcomingReminderVersion.version;
    return getUpcomingReminders().length;
  });
  const discoverFeedbackCount = $derived.by(() => {
    void discoverFeedbackVersion.version;
    return notInterestedCount() + getLiked().length;
  });

  const CLEAR_COPY: Record<ClearTarget, { title: string; description: string; done: string }> = {
    searches: {
      title: 'Clear recent searches?',
      description: 'The search suggestions stored on this device will be removed.',
      done: 'Recent searches cleared.',
    },
    reminders: {
      title: 'Clear upcoming reminders?',
      description: 'Every reminder you set on Upcoming titles will be removed from this device.',
      done: 'Upcoming reminders cleared.',
    },
    feedback: {
      title: 'Clear Discover feedback?',
      description: 'Your "Not interested" and liked signals will be removed from this device. Discover suggestions start fresh.',
      done: 'Discover feedback cleared.',
    },
  };

  function openClear(target: ClearTarget): void {
    haptic('light');
    clearTarget = target;
  }

  function closeClear(): void {
    clearTarget = null;
  }

  function confirmClear(): void {
    if (!clearTarget) return;
    const target = clearTarget;
    if (target === 'searches') {
      clearRecentSearches();
      recentSearchTick += 1;
    } else if (target === 'reminders') {
      clearUpcomingReminders();
    } else {
      clearNotInterested();
      clearLiked();
    }
    track('settings_clear_local_data', { scope: target });
    showSuccessToast(CLEAR_COPY[target].done);
    haptic('success');
    clearTarget = null;
  }

  // ── Password disclosure (compact UX) ────────────────────────────
  let passwordOpen = $state(false);

  // ── Connected accounts (Google OAuth) ───────────────────────────
  // googleBusy prevents a double-click from starting two OAuth flows
  // (the form is disabled while the action is in flight). The
  // disconnectGoogleOpen state toggles the confirm/cancel UI for the
  // Disconnect Google action.
  let googleBusy = $state(false);
  let disconnectGoogleOpen = $state(false);
  // The callback writes ?google=linked|conflict|error|cancelled to the
  // URL — we read it once on render and surface the matching message.
  const googleResult = $derived(
    page.url.searchParams.get('google') === 'linked' ? 'linked'
    : page.url.searchParams.get('google') === 'conflict' ? 'conflict'
    : page.url.searchParams.get('google') === 'error' ? 'error'
    : page.url.searchParams.get('google') === 'cancelled' ? 'cancelled'
    : null
  );

  function togglePassword() {
    passwordOpen = !passwordOpen;
    if (passwordOpen) haptic('light');
  }

  // ── Sign out (lives on the current device's session card — Phase 3
  // removed the standalone Session section because device management
  // covers it) ────────────────────────────
  let signoutOpen = $state(false);
  let signoutBusy = $state(false);
  let signoutError = $state('');

  // ── Device sessions (Phase 2) ──────────────────────────────────
  type SessionInfo = {
    id: string;
    deviceType: string;
    deviceName: string;
    browser: string | null;
    os: string | null;
    platform: string | null;
    createdAt: string;
    lastSeenAt: string;
    isCurrent: boolean;
  };
  let sessions = $state<SessionInfo[]>([]);
  let sessionsLoading = $state(false);
  let sessionsError = $state('');
  let revokeTarget = $state<SessionInfo | null>(null);
  let revokeBusy = $state(false);

  // MAV-21 Workstream B — session-duration semantics.
  // The card's PRIMARY time is the immutable session START
  // (device_sessions.created_at — written once at row creation, never
  // updated by any code path), so a continuously-authenticated session
  // keeps its original "Signed in X ago" value no matter how often the
  // row heartbeats or the access token refreshes. `lastSeenAt` (the
  // heartbeat column, rewritten at most every ~5 minutes while active)
  // is shown SEPARATELY as an activity signal — never as the duration.
  function elapsedSince(iso: string): string {
    const then = new Date(iso).getTime();
    if (Number.isNaN(then)) return 'unknown';
    const diff = Date.now() - then;
    if (diff < 60_000) return 'just now';
    const minutes = Math.floor(diff / 60_000);
    if (diff < 3600_000) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
    const hours = Math.floor(diff / 3600_000);
    if (diff < 86400_000) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
    if (diff < 172800_000) return 'Yesterday';
    return new Date(iso).toLocaleDateString();
  }

  // Activity signal from the heartbeat column. Sessions heartbeat at
  // most every 5 minutes, so "recently active" must cover that window
  // (a device that heartbeated 5 minutes ago is still in use).
  const SESSION_ACTIVE_WINDOW_MS = 6 * 60_000;
  function isRecentlyActive(session: SessionInfo): boolean {
    const seen = new Date(session.lastSeenAt).getTime();
    return !Number.isNaN(seen) && Date.now() - seen < SESSION_ACTIVE_WINDOW_MS;
  }

  function deviceIcon(type: string) {
    if (type === 'mobile') return Smartphone;
    if (type === 'tablet') return Smartphone;
    if (type === 'tv') return Tv;
    if (type === 'desktop') return Monitor;
    return Laptop;
  }

  // Newtask §18 — stale-response race guard. Every loadSessions() call
  // increments a monotonic sequence number and captures it; a response
  // only mutates state when its sequence is STILL the latest. If request
  // A starts, request B starts later and finishes first, a late-finishing
  // A can NEVER overwrite B's newer data.
  let sessionRequestSeq = 0;

  // Newtask §10/§28 — the "Login With QR" CTA (renamed from "Login on
  // Big Screen" in the Navigation & Settings Redesign, Phase 3; opens the
  // phone QR scanner) is only shown on QR-scanner devices (phone/tablet).
  // Desktop/TV users are the QR-DISPLAY side and should not be expected
  // to use a camera; unknown classes hide it (safest fallback).
  const showQrLogin = $derived(isQrScannerDevice(data.deviceType));

  // Newtask §29 — absolute timestamp (consistent, locale-formatted).
  // The stored UTC value is untouched; this is display-only.
  function absoluteTime(iso: string): string {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleString(undefined, {
      day: 'numeric', month: 'short', year: 'numeric',
      hour: 'numeric', minute: '2-digit'
    });
  }

  // Newtask §18 — `silent` refreshes keep existing cards visible while
  // new data loads (no full-UI reset); only the FIRST load shows the
  // loading skeleton.
  async function loadSessions(options?: { silent?: boolean }) {
    if (!data.isAuthenticated) return;
    const seq = ++sessionRequestSeq;
    if (!options?.silent) {
      sessionsLoading = true;
      sessionsError = '';
    }
    try {
      const res = await fetch('/api/account/sessions', { headers: { accept: 'application/json' } });
      const payload = await res.json();
      if (seq !== sessionRequestSeq) return; // stale response — a newer request superseded us
      if (!res.ok || !payload.ok) {
        sessionsError = payload.message ?? 'Unable to load sessions.';
        sessions = [];
      } else {
        sessions = payload.sessions ?? [];
      }
    } catch {
      if (seq !== sessionRequestSeq) return; // stale
      sessionsError = 'Unable to load sessions. Please try again.';
      sessions = [];
    } finally {
      if (seq === sessionRequestSeq) sessionsLoading = false;
    }
  }

  function openRevoke(session: SessionInfo) {
    if (session.isCurrent) return;
    revokeTarget = session;
    haptic('light');
  }

  function closeRevoke() {
    revokeTarget = null;
  }

  async function confirmRevoke() {
    if (!revokeTarget || revokeBusy) return;
    revokeBusy = true;
    try {
      const res = await fetch('/api/account/sessions/revoke', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId: revokeTarget.id }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        showErrorToast(payload.message ?? 'Unable to revoke the session.');
      } else {
        showSuccessToast('Session revoked.');
        // Remove the revoked session from the local list immediately,
        // then silently re-sync from the server so the list reflects
        // the true registry state (Newtask §18 post-action refresh).
        sessions = sessions.filter((s) => s.id !== revokeTarget!.id);
        void loadSessions({ silent: true });
        haptic('success');
      }
    } catch {
      showErrorToast('Unable to revoke the session. Please try again.');
    } finally {
      revokeBusy = false;
      revokeTarget = null;
    }
  }

  // ── Sign out all other devices (Phase 3) ──────────────────────
  let signoutAllOpen = $state(false);
  let signoutAllBusy = $state(false);
  let signoutAllError = $state('');

  function openSignoutAll() {
    signoutAllError = '';
    signoutAllOpen = true;
    haptic('light');
  }

  function closeSignoutAll() {
    if (!signoutAllBusy) signoutAllOpen = false;
  }

  async function confirmSignoutAll() {
    if (signoutAllBusy) return;
    signoutAllBusy = true;
    signoutAllError = '';
    try {
      const res = await fetch('/api/account/sessions/revoke-all', {
        method: 'POST',
        headers: { accept: 'application/json' },
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        signoutAllError = payload.message ?? 'Unable to sign out other devices.';
        signoutAllBusy = false;
        return;
      }
      // Success — refresh the session list from the server so the
      // current device remains visible (marked "This device") and
      // all other devices are gone.
      showSuccessToast(payload.message ?? 'Signed out of other devices.');
      haptic('success');
      signoutAllOpen = false;
      await loadSessions();
    } catch {
      signoutAllError = 'Unable to sign out other devices. Please try again.';
    } finally {
      signoutAllBusy = false;
    }
  }

  function openSignout() {
    signoutError = '';
    signoutOpen = true;
  }

  function closeSignout() {
    if (!signoutBusy) signoutOpen = false;
  }

  async function confirmSignout() {
    if (signoutBusy) return;
    signoutBusy = true;
    signoutError = '';
    // old server-authoritative emission on /auth/sign-out was removed;
    // identify context from the still-active session still applies).
    // track is a guarded no-op and can never block sign-out.
    track('logout');
    try {
      const response = await fetch('/auth/sign-out', {
        method: 'POST',
        headers: { accept: 'application/json' },
        redirect: 'follow'
      });
      // A successful sign-out ends with a 303 redirect to /discover.
      // fetch follows it automatically; navigate via full page
      // replacement so auth cookies are re-read in a clean context.
      if (response.ok || response.redirected || (response.status >= 300 && response.status < 400)) {
        const target = response.redirected && response.url ? response.url : '/discover';
        window.location.replace(target);
        return;
      }
      let message = 'Unable to sign out right now. Please try again.';
      try {
        const contentType = response.headers.get('content-type') ?? '';
        if (contentType.includes('application/json')) {
          const payload = await response.json();
          if (payload && typeof payload.message === 'string') message = payload.message;
        }
      } catch {
        // ignore — use the default message
      }
      signoutBusy = false;
      signoutError = message;
    } catch {
      signoutBusy = false;
      signoutError = 'Unable to sign out right now. Please check your connection and try again.';
    }
  }

  // ── Delete account (migrated from Settings — two-step, DELETE) ──
  let deleteStep = $state<'initial' | 'final' | null>(null);
  let deleteConfirmation = $state('');
  let deleteBusy = $state(false);
  let deleteError = $state('');
  let deleteSuccess = $state(false);

  function openDelete() {
    deleteError = '';
    deleteConfirmation = '';
    deleteStep = 'initial';
  }

  function closeDelete() {
    if (deleteBusy) return;
    deleteStep = null;
    deleteConfirmation = '';
    deleteError = '';
  }

  function continueDelete() {
    if (!deleteBusy && deleteStep === 'initial') deleteStep = 'final';
  }

  async function deleteAccount() {
    if (deleteBusy || deleteConfirmation !== 'DELETE') return;
    deleteBusy = true;
    deleteError = '';
    try {
      const response = await fetch('/api/account/delete', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ confirmation: deleteConfirmation })
      });
      const payload = await response.json().catch(() => null) as { ok?: boolean; error?: { message?: string }; message?: string } | null;
      if (!response.ok || !payload?.ok) throw new Error(payload?.error?.message ?? payload?.message ?? 'Account deletion failed.');
      await clearLocalData();
      deleteStep = null;
      deleteSuccess = true;
      window.setTimeout(() => window.location.replace('/discover'), 500);
    } catch {
      deleteBusy = false;
      deleteError = 'Unable to delete your account right now. Please try again.';
    }
  }

  // Newtask §18 — session freshness listeners/timers (created in onMount,
  // removed in onDestroy so navigating away never leaks them).
  let refreshSessionsSilently: (() => void) | null = null;
  let sessionRefreshTimer: number | null = null;
  // Production-hardening round — first-paint pass-through. The server load
  // now ships the session list and the Adult Mode state, so the FIRST
  // render has data without the two onMount fetches. The endpoints are
  // still used for every subsequent refresh (focus / visibility / 30s /
  // post-mutation) and as the fallback when the pass-through is absent.
  let sessionsPrimedFromLoad = false;
  let adultModePrimedFromLoad = false;

  /** Prime the session list from the server-load pass-through (once). */
  function primeSessionsFromLoad(): boolean {
    if (sessionsPrimedFromLoad) return false;
    sessionsPrimedFromLoad = true;
    const initial = data.sessions;
    if (data.isAuthenticated && Array.isArray(initial) && initial.length >= 0) {
      sessions = initial;
      sessionsError = '';
      sessionsLoading = false;
      return true;
    }
    return false;
  }

  /** Prime the Adult Mode state from the server-load pass-through (once). */
  function primeAdultModeFromLoad(): boolean {
    if (adultModePrimedFromLoad) return false;
    adultModePrimedFromLoad = true;
    const initial = data.adultMode;
    if (initial && typeof initial === 'object') {
      adultAvailable = Boolean(initial.adminAllows);
      adultEnabled = Boolean(initial.userEnabled);
      return true;
    }
    return false;
  }

  onMount(() => {
    // Phase 2-J (audit UIX-1): the dead mavero.settings localStorage load
    // was removed (autoplay / autoResume / reducedMotion toggles were
    // never read by runtime code). Adult Mode loads via loadAdultMode below.
    void loadSyncStatus();
    // LIVE sync-status subscription (see syncStatusListener above).
    syncStatusListener = (event: Event) => {
      const next = (event as CustomEvent<SyncStatus>).detail;
      if (next) syncStatus = next;
    };
    window.addEventListener('mavero:sync-status', syncStatusListener);
    // Playback & data — load the persisted subtitle appearance once per
    // mount (the same store the player sheet reads; SSR renders defaults).
    subtitlePrefs = loadSubtitlePreferences();
    dataSaver = isDataSaverEnabled();
    // Production-hardening round: BOTH first-paint reads are served by the
    // server-load pass-through when present; only a missing/unusable
    // payload falls back to the initial endpoint fetch. Refreshes after
    // this always hit the endpoints (same freshness as before).
    if (!primeSessionsFromLoad()) void loadSessions();
    if (!primeAdultModeFromLoad()) void loadAdultMode();
    // FIX 4 — resolve the ads master switch (shared per-page-load cache; the
    // same call the AdSlot instances use, so no extra network round-trip).
    void getAdSlotsCache().then((result) => { adsMasterEnabled = result.adsEnabled; });

    // Newtask §18 — session freshness strategy. Server fetch on:
    //   - window focus (returning to the tab)
    //   - document becoming visible (app-switcher return / unlock)
    //   - a lightweight 30s interval (only while visible — no
    //     aggressive background polling)
    //   - after every action (revoke / sign-out-all handlers already
    //     call loadSessions)
    // All refreshes are SILENT — existing session cards stay visible
    // while new data loads; the skeleton only renders on the first load.
    // The race guard inside loadSessions drops any stale response that
    // resolves after a newer one.
    refreshSessionsSilently = () => {
      if (document.visibilityState === 'visible') void loadSessions({ silent: true });
    };
    window.addEventListener('focus', refreshSessionsSilently);
    document.addEventListener('visibilitychange', refreshSessionsSilently);
    sessionRefreshTimer = window.setInterval(refreshSessionsSilently, 30_000);
  });

  onDestroy(() => {
    if (refreshSessionsSilently) {
      window.removeEventListener('focus', refreshSessionsSilently);
      document.removeEventListener('visibilitychange', refreshSessionsSilently);
      refreshSessionsSilently = null;
    }
    if (sessionRefreshTimer !== null) {
      window.clearInterval(sessionRefreshTimer);
      sessionRefreshTimer = null;
    }
    if (syncStatusListener) {
      window.removeEventListener('mavero:sync-status', syncStatusListener);
      syncStatusListener = null;
    }
  });
</script>

<svelte:head><title>Settings — Mavero</title><meta name="description" content="Your Mavero settings, account and preferences in one place." /><meta name="robots" content="noindex,nofollow" /></svelte:head>

<div class="settings-page">
  <!-- MAV-21 Workstream D — the page-specific Back control is removed:
       global navigation covers every breakpoint (mobile bottom pill +
       topbar ≤1024px, desktop sidebar ≥1025px), so a page-local back
       affordance is redundant. The header keeps the identity block
       (eyebrow + page h1 + avatar + name + email + sync state).
       Settings upgrade — heading semantics: the PAGE title is now the
       <h1> ("Settings"), the user's name demoted to an <h2> inside the
       identity row; the eyebrow stays above the h1, small. -->
  <header class="settings-top">
    <div class="top-inner">
      <div class="page-eyebrow"><UserRound size={12} /> MAVERO / Settings</div>
      <h1 class="page-title">Settings</h1>
      <div class="identity-row">
        <div class="avatar" aria-hidden="true">{initials()}</div>
        <div class="identity-copy">
          <h2>{accountName()}</h2>
          {#if userEmail}
            <p class="identity-email">{userEmail}</p>
            {#if data.user && !data.user.emailVerified}
              <!-- Settings upgrade — email-verified hint. The flag rides
                   the layout user projection (email_confirmed_at → a plain
                   boolean); no new endpoint, no resend button. -->
              <p class="email-unverified">Email not verified — check your inbox.</p>
            {/if}
          {/if}
          <p class="identity-meta" aria-live="polite">
            <!-- Shared state → colour mapping (app.css --sync-* tokens),
                 the SAME mapping the Account sheet dot and the Library
                 status chip use. Guests stay idle grey. -->
            <span
              class:ok={isAuthenticated && syncStatus === 'synced'}
              class:syncing={isAuthenticated && syncStatus === 'syncing'}
              class:pending={isAuthenticated && syncStatus === 'pending'}
              class:error={isAuthenticated && syncStatus === 'error'}
              class:offline={isAuthenticated && syncStatus === 'offline'}
            ></span>
            {isAuthenticated ? syncStatusLabel(syncStatus) : 'Guest profile · Local library'}
          </p>
        </div>
        {#if !isAuthenticated}
          <a class="sign-in-cta" href="/auth/sign-in"><LogIn size={14} /> <span>Sign in to sync</span></a>
        {/if}
      </div>
    </div>
  </header>

  <div class="settings-body">

    {#if data.user}
      <!-- SETTINGS — profile & security -->
      <section class="settings-section" aria-labelledby="profile-security-title">
        <div class="section-title-row">
          <span class="section-icon" aria-hidden="true"><UserRound size={14} /></span>
          <h2 id="profile-security-title">Profile &amp; security</h2>
        </div>

        <form class="inline-form" method="POST" action="?/profile">
          <label class="field">
            <span class="field-label">Display name</span>
            <input name="displayName" value={displayName} maxlength="80" autocomplete="name" required />
          </label>
          <button class="secondary-cta" type="submit"><Check size={14} /> Save profile</button>
          {#if form?.section === 'profile'}
            <p class="form-note" class:ok={form.success} role={form.success ? 'status' : 'alert'}>{form.message}</p>
          {/if}
        </form>

        <form class="inline-form" method="POST" action="?/email">
          <label class="field">
            <span class="field-label">Email</span>
            <input name="email" type="email" value={userEmail} autocomplete="email" required />
          </label>
          <button class="secondary-cta" type="submit"><Mail size={14} /> Update email</button>
          {#if form?.section === 'email'}
            <p class="form-note" class:ok={form.success} role={form.success ? 'status' : 'alert'}>{form.message}</p>
          {/if}
        </form>

        <div class="password-block">
          <div class="password-summary">
            <div class="password-copy">
              <strong>Password</strong>
              <small>Change your account password</small>
            </div>
            <button class="secondary-cta" type="button" aria-expanded={passwordOpen} aria-controls="password-form" onclick={togglePassword}>
              <LockKeyhole size={14} /> {passwordOpen ? 'Hide' : 'Change password'}
            </button>
          </div>
          {#if passwordOpen}
            <form id="password-form" class="inline-form" method="POST" action="?/password">
              <div class="password-fields">
                <label class="field">
                  <span class="field-label">New password</span>
                  <input name="password" type="password" minlength="8" autocomplete="new-password" placeholder="At least 8 characters" required />
                </label>
                <label class="field">
                  <span class="field-label">Confirm password</span>
                  <input name="confirmPassword" type="password" minlength="8" autocomplete="new-password" required />
                </label>
              </div>
              <button class="secondary-cta" type="submit"><LockKeyhole size={14} /> Change password</button>
            </form>
          {/if}
          {#if form?.section === 'password'}
            <p class="form-note" class:ok={form.success} role={form.success ? 'status' : 'alert'}>{form.message}</p>
          {/if}
        </div>
      </section>

      <!-- MAVERO Google OAuth (focused implementation, 2026-10):
           Connected accounts — shows the user's current identity state
           (email present? google connected?) and provides link/disconnect
           actions for Google. Sensitive operations live in the server
           action handlers (?/linkGoogle, ?/unlinkGoogle); the client only
           reflects the server-side state. The disconnect action is gated
           behind the last-identity lockout guard (a user with ONLY Google
           linked cannot disconnect — they must add a password first).
           The Google OAuth state token binds the link flow to
           locals.user.id; the callback verifies the post-exchange user
           matches before honoring the link. -->
      <section class="settings-section" aria-labelledby="connected-accounts-title">
        <div class="section-title-row">
          <span class="section-icon" aria-hidden="true"><ShieldCheck size={14} /></span>
          <h2 id="connected-accounts-title">Connected accounts</h2>
        </div>

        <div class="connected-accounts-list">
          <!-- Email identity row -->
          <div class="identity-row">
            <div class="identity-row-copy">
              <strong>Email &amp; password</strong>
              <small>{data.connectedAccounts?.email ?? userEmail}</small>
            </div>
            <span class="identity-status" class:connected={data.connectedAccounts?.hasEmail}>
              {data.connectedAccounts?.hasEmail ? 'Connected' : 'Not set'}
            </span>
          </div>

          <!-- Google identity row -->
          <div class="identity-row">
            <div class="identity-row-copy">
              <strong>Google</strong>
              <small>{data.connectedAccounts?.hasGoogle ? 'Connected to your account' : 'Not connected'}</small>
            </div>
            <span class="identity-status" class:connected={data.connectedAccounts?.hasGoogle}>
              {data.connectedAccounts?.hasGoogle ? 'Connected' : 'Not connected'}
            </span>
          </div>
        </div>

        <!-- Action buttons — only ONE of link/disconnect is shown at a time.
             The duplicate-request guard prevents a double-click from
             starting two OAuth flows. -->
        {#if data.connectedAccounts?.hasGoogle}
          <!-- Google is connected — show Disconnect with confirmation. -->
          {#if disconnectGoogleOpen}
            <div class="confirm-row" role="alertdialog" aria-labelledby="disconnect-google-confirm-title" aria-describedby="disconnect-google-confirm-body">
              <strong id="disconnect-google-confirm-title">Disconnect Google?</strong>
              <p id="disconnect-google-confirm-body">You will not be able to sign in with Google on this account.</p>
              <form method="POST" action="?/unlinkGoogle" class="confirm-actions">
                <button type="button" class="secondary-cta" onclick={() => (disconnectGoogleOpen = false)}>Cancel</button>
                <button type="submit" class="danger-cta" disabled={googleBusy}>Disconnect</button>
              </form>
            </div>
          {:else}
            <form method="POST" action="?/unlinkGoogle" class="connected-accounts-actions">
              <button type="submit" class="danger-cta" disabled={googleBusy} onclick={() => { googleBusy = true; }}>
                Disconnect Google
              </button>
            </form>
          {/if}
        {:else}
          <!-- Google is NOT connected — show Link button. -->
          <form
            method="POST"
            action="?/linkGoogle"
            class="connected-accounts-actions"
            use:enhance={() => {
              googleBusy = true;
              return async ({ result }) => {
                googleBusy = false;
                // If the action returned an OAuth URL, navigate to it
                // (the browser follows to Google's authorization screen).
                // The action's return shape includes `oauthUrl` only when
                // the OAuth flow was successfully initiated.
                if (result.type === 'success') {
                  const data = result.data as { oauthUrl?: string } | undefined;
                  if (data?.oauthUrl) {
                    window.location.href = data.oauthUrl;
                    return;
                  }
                }
                // Otherwise re-apply the form data so the message renders.
                await applyAction(result);
              };
            }}
          >
            <button type="submit" class="secondary-cta" disabled={googleBusy}>
              {googleBusy ? 'Redirecting…' : 'Link Google account'}
            </button>
          </form>
        {/if}

        <!-- Result messages — the callback writes ?google=linked|conflict|error|cancelled
             to the URL; we surface them here. -->
        {#if googleResult === 'linked'}
          <p class="form-note ok" role="status">Google has been connected to your account.</p>
        {:else if googleResult === 'conflict'}
          <p class="form-note" role="alert">That Google account is already connected to another MAVERO account. Sign out and use that account, or contact support.</p>
        {:else if googleResult === 'error'}
          <p class="form-note" role="alert">Google could not be connected. Please try again.</p>
        {:else if googleResult === 'cancelled'}
          <p class="form-note" role="status">Google linking was cancelled.</p>
        {/if}

        <!-- Form-action result messages (?/linkGoogle or ?/unlinkGoogle). -->
        {#if form?.section === 'connected-accounts'}
          <p class="form-note" class:ok={form.success} role={form.success ? 'status' : 'alert'}>{form.message}</p>
        {/if}
      </section>
    {/if}

    <!-- Phase 2-J (audit UIX-1): the previous "Playback & interface" section
         (autoplay / autoResume / reducedMotion toggles) was removed — the
         settings were persisted to localStorage('mavero.settings') but never
         read by any runtime code (verified via repo-wide grep). Wiring them
         would require new player-shell behavior changes (out of Phase 2
         scope); a fake setting is worse than no setting. The Adult Mode
         section below remains intact — it's server-authoritative. -->

    <!-- SETTINGS — Remove ads (Phase 1 scaffold, NO payment).
         FIX 4 (2026-12-26) — the WHOLE section renders ONLY when the ads
         master switch is ON: `adsMasterEnabled === true`. While the value is
         unresolved (null) the section stays hidden — never a placeholder,
         never a flash — and when ads are OFF it is not rendered at all,
         exactly like the LiveTV nav item. -->
    {#if adsMasterEnabled === true}
    <section class="settings-section" aria-labelledby="adfree-title">
      <div class="section-title-row">
        <span class="section-icon" aria-hidden="true"><Ban size={14} /></span>
        <h2 id="adfree-title">Remove ads</h2>
      </div>
      <div class="toggle-list">
        <label class="toggle-row">
          <span class="toggle-copy">
            <strong>Ad-free browsing</strong>
            {#if !isAuthenticated}
              <small>Sign in to remove ads from Discover, Detail and the hero carousel.</small>
            {:else if adFreeActive}
              <small>Active — no ads are shown. Active till {fmtAdFreeDate(adFreeExpiresAt)}.</small>
            {:else if adFreeStatus === 'expired'}
              <small>Your ad-free pass expired. Renew to remove ads again.</small>
            {:else}
              <small>₹29/month — remove all sponsored cards across the app.</small>
            {/if}
          </span>
          <span class="toggle-switch">
            <input type="checkbox" checked={adFreeActive} onchange={handleAdFreeToggle} />
            <i aria-hidden="true"></i>
          </span>
        </label>
        {#if isAuthenticated && !adFreeActive && adFreeStatus === 'expired'}
          <button class="renew-btn" type="button" onclick={() => (adFreeSheetOpen = true)}>Renew</button>
        {/if}
      </div>
    </section>
    {/if}

    <!-- SETTINGS — Adult Mode (server-authoritative; only when available) -->
    {#if adultAvailable}
      <section class="settings-section" aria-labelledby="adult-title">
        <div class="section-title-row">
          <span class="section-icon" aria-hidden="true"><ShieldCheck size={14} /></span>
          <h2 id="adult-title">Adult Mode</h2>
        </div>
        <div class="toggle-list">
          <label class="toggle-row">
            <span class="toggle-copy">
              <strong>Enable Adult Mode</strong>
              <small>Show the Indian Adult Shows section and adult content in search results.</small>
            </span>
            <span class="toggle-switch">
              <input type="checkbox" checked={adultEnabled} disabled={adultLoading} onchange={toggleAdultMode} />
              <i aria-hidden="true"></i>
            </span>
          </label>
        </div>
      </section>
    {/if}

    <!-- Navigation & Settings Redesign, Phase 3: the library summary
         section was REMOVED per the approved plan — Library is a dedicated
         destination reachable from the Account sheet and the sync state
         lives in the identity header above. -->

    <!-- SETTINGS — Playback & data (device-local preferences — NO DB, NO
         server call). Two sub-groups: subtitle appearance (the SAME
         subtitle-preferences store the player's own sheet reads/writes —
         identical bounds and steps, never new limits) and clear local
         data (recent searches, upcoming reminders, discover feedback —
         each with a live count, a confirm dialog and a success toast;
         a row disables when its count is 0). Placed after Adult Mode and
         before Devices & Sessions per the approved order; visible to
         guests too, exactly like the player itself. -->
    <section class="settings-section" aria-labelledby="playback-data-title">
      <div class="section-title-row">
        <span class="section-icon" aria-hidden="true"><Captions size={14} /></span>
        <h2 id="playback-data-title">Playback &amp; data</h2>
      </div>

      <!-- Data saver (2026-12-30) — caps the player's quality ladder to 480p
           so mobile data lasts longer (the engine reads this flag). -->
      <div class="clear-row data-saver-row">
        <div class="clear-copy">
          <strong>Data saver</strong>
          <small>{dataSaver ? 'Video capped at 480p — less data per hour' : 'Auto — up to 720p on phones, full quality on Wi-Fi'}</small>
        </div>
        <button class="clear-btn" type="button" aria-pressed={dataSaver} onclick={toggleDataSaver}>{dataSaver ? 'On' : 'Off'}</button>
      </div>

      <!-- Subtitle appearance -->
      <div class="sub-appear-block">
        <div class="sub-appear-head">
          <strong class="sub-title"><Captions size={11} /> Subtitle appearance</strong>
          <button class="reset-link" type="button" onclick={resetSubtitlePrefs}>Reset to defaults</button>
        </div>

        <div class="pref-row">
          <span class="pref-label" id="pref-size-label">Text size</span>
          <div class="stepper" role="group" aria-labelledby="pref-size-label">
            <button class="step-btn" type="button" aria-label="Smaller subtitle text" disabled={subtitlePrefs.sizeScale <= SUBTITLE_SIZE_SCALE.min} onclick={() => updateSubtitlePrefs({ ...subtitlePrefs, sizeScale: stepSubtitleSize(subtitlePrefs.sizeScale, -1) })}>&minus;</button>
            <span class="step-value" aria-live="polite">{Math.round(subtitlePrefs.sizeScale * 100)}%</span>
            <button class="step-btn" type="button" aria-label="Larger subtitle text" disabled={subtitlePrefs.sizeScale >= SUBTITLE_SIZE_SCALE.max} onclick={() => updateSubtitlePrefs({ ...subtitlePrefs, sizeScale: stepSubtitleSize(subtitlePrefs.sizeScale, 1) })}>+</button>
          </div>
        </div>

        <div class="pref-row">
          <span class="pref-label" id="pref-position-label">Position</span>
          <div class="pref-slider">
            <span class="slider-bound">Bottom</span>
            <input type="range" min={SUBTITLE_POSITION.min} max={SUBTITLE_POSITION.max} step={SUBTITLE_POSITION.step} value={subtitlePrefs.position} aria-labelledby="pref-position-label" aria-valuetext={positionValueText(subtitlePrefs.position)} oninput={(event) => updateSubtitlePrefs({ ...subtitlePrefs, position: Number((event.currentTarget as HTMLInputElement).value) })} />
            <span class="slider-bound">Top</span>
          </div>
        </div>

        <div class="pref-row">
          <span class="pref-label" id="pref-offset-label">Sync offset</span>
          <div class="stepper" role="group" aria-labelledby="pref-offset-label">
            <button class="step-btn" type="button" aria-label="Show subtitles 0.5 seconds earlier" disabled={subtitlePrefs.offsetSeconds <= SUBTITLE_OFFSET.min} onclick={() => updateSubtitlePrefs({ ...subtitlePrefs, offsetSeconds: stepSubtitleOffset(subtitlePrefs.offsetSeconds, -1) })}>&minus;0.5s</button>
            <span class="step-value" aria-live="polite">{formatSubtitleOffset(subtitlePrefs.offsetSeconds)}</span>
            <button class="step-btn" type="button" aria-label="Delay subtitles 0.5 seconds later" disabled={subtitlePrefs.offsetSeconds >= SUBTITLE_OFFSET.max} onclick={() => updateSubtitlePrefs({ ...subtitlePrefs, offsetSeconds: stepSubtitleOffset(subtitlePrefs.offsetSeconds, 1) })}>+0.5s</button>
          </div>
        </div>
        <!-- Same "positive = later" convention the player sheet states. -->
        <p class="pref-hint">Positive delays subtitles &middot; negative shows them earlier</p>

        <div class="pref-row">
          <span class="pref-label" id="pref-color-label">Text colour</span>
          <div class="swatch-row" role="group" aria-labelledby="pref-color-label">
            {#each SUBTITLE_COLOR_PRESETS as preset (preset.key)}
              <button class="swatch" class:selected={subtitlePrefs.color === preset.key} type="button" style={`background: ${preset.hex}`} aria-label={`Subtitle colour ${preset.label}`} aria-pressed={subtitlePrefs.color === preset.key} onclick={() => updateSubtitlePrefs({ ...subtitlePrefs, color: preset.key })}>
                {#if subtitlePrefs.color === preset.key}<Check size={12} />{/if}
              </button>
            {/each}
          </div>
        </div>

        <div class="pref-row">
          <span class="pref-label" id="pref-border-label">Border</span>
          <div class="segmented" role="group" aria-labelledby="pref-border-label">
            {#each BORDER_OPTIONS as option (option.key)}
              <button class="segment" class:selected={subtitlePrefs.borderStyle === option.key} type="button" aria-pressed={subtitlePrefs.borderStyle === option.key} onclick={() => updateSubtitlePrefs({ ...subtitlePrefs, borderStyle: option.key })}>{option.label}</button>
            {/each}
          </div>
        </div>
      </div>

      <!-- Clear local data (device-local stores) -->
      <div class="clear-block">
        <strong class="sub-title"><Eraser size={11} /> Clear local data</strong>
        <div class="clear-rows">
          <div class="clear-row">
            <div class="clear-copy">
              <strong>Recent searches</strong>
              <small>{recentSearchCount === 0 ? 'Nothing stored on this device' : `${recentSearchCount} ${recentSearchCount === 1 ? 'query' : 'queries'} on this device`}</small>
            </div>
            <button class="clear-btn" type="button" disabled={recentSearchCount === 0} onclick={() => openClear('searches')}><RotateCcw size={12} /> Clear</button>
          </div>
          <div class="clear-row">
            <div class="clear-copy">
              <strong>Upcoming reminders</strong>
              <small>{upcomingReminderCount === 0 ? 'Nothing stored on this device' : `${upcomingReminderCount} ${upcomingReminderCount === 1 ? 'reminder' : 'reminders'} on this device`}</small>
            </div>
            <button class="clear-btn" type="button" disabled={upcomingReminderCount === 0} onclick={() => openClear('reminders')}><RotateCcw size={12} /> Clear</button>
          </div>
          <div class="clear-row">
            <div class="clear-copy">
              <strong>Discover feedback</strong>
              <small>{discoverFeedbackCount === 0 ? 'Nothing stored on this device' : `${discoverFeedbackCount} ${discoverFeedbackCount === 1 ? 'signal' : 'signals'} on this device`}</small>
            </div>
            <button class="clear-btn" type="button" disabled={discoverFeedbackCount === 0} onclick={() => openClear('feedback')}><RotateCcw size={12} /> Clear</button>
          </div>
        </div>
      </div>
    </section>

    {#if data.user}
      <!-- SETTINGS — Devices & Sessions -->
      <section class="settings-section" aria-labelledby="sessions-title">
        <div class="section-title-row">
          <span class="section-icon" aria-hidden="true"><Monitor size={14} /></span>
          <h2 id="sessions-title">Devices &amp; Sessions</h2>
        </div>

        <!-- Navigation & Settings Redesign, Phase 3 — "Login With QR"
             (renamed from the legacy big-screen CTA label). Opens the phone-side
             QR scanner so the authenticated user can scan a big screen's
             QR code and approve it. Shown ONLY on QR-scanner devices
             (phone/tablet); desktop/TV are the QR-display side and
             unknown classes hide it (safest fallback). The whole section
             remains inside {#if data.user}. -->
        {#if showQrLogin}
          <div class="login-tv-row">
            <a class="login-tv-btn" href="/settings/scan-tv">
              <QrCode size={14} /> <span>Login With QR</span>
            </a>
          </div>
        {/if}

        {#if sessionsLoading}
          <div class="sessions-loading" role="status" aria-live="polite">
            <LoaderCircle size={16} class="spin" /> Loading sessions…
          </div>
        {:else if sessionsError}
          <div class="sessions-error" role="alert">
            {sessionsError}
            <button class="retry-btn" type="button" onclick={() => loadSessions()}>Retry</button>
          </div>
        {:else if sessions.length === 0}
          <div class="sessions-empty">
            No active sessions found.
          </div>
        {:else}
          <div class="session-list">
            {#each sessions as session (session.id)}
              {@const Icon = deviceIcon(session.deviceType)}
              <div class="session-card" class:current={session.isCurrent}>
                <div class="session-card-head">
                  <span class="session-icon" aria-hidden="true"><Icon size={16} /></span>
                  <div class="session-card-copy">
                    <strong class="session-card-name">{session.deviceName}</strong>
                    <span class="session-card-meta">
                      {deviceTypeLabel(session.deviceType)}
                    </span>
                  </div>
                  {#if session.isCurrent}
                    <span class="current-badge">This device</span>
                  {/if}
                </div>
                <div class="session-card-foot">
                  <div class="session-when">
                    <!-- MAV-21: duration = immutable session START. -->
                    <span class="session-time" title={`Signed in ${absoluteTime(session.createdAt)}`}>Signed in {elapsedSince(session.createdAt)}</span>
                    {#if isRecentlyActive(session)}
                      <span class="session-activity live"><i aria-hidden="true"></i>Active now</span>
                    {:else if session.lastSeenAt}
                      <span class="session-activity" title={`Last active ${absoluteTime(session.lastSeenAt)}`}>Last active {elapsedSince(session.lastSeenAt)}</span>
                    {/if}
                  </div>
                  {#if session.isCurrent}
                    <!-- Phase 3 — the standalone Session section was removed;
                         the CURRENT device's card carries Sign out (same
                         /auth/sign-out flow as before, just relocated) so
                         device management covers signing out as the plan
                         specifies. -->
                    <button class="signout-btn" type="button" onclick={openSignout} disabled={signoutBusy}>
                      <LogOut size={12} /> <span>Sign out</span>
                    </button>
                  {:else}
                    <button class="revoke-btn" type="button" onclick={() => openRevoke(session)} disabled={revokeBusy}>
                      Revoke
                    </button>
                  {/if}
                </div>
              </div>
            {/each}
          </div>
        {/if}

        <!-- Phase 3 — Sign out all OTHER devices. -->
        <!-- Only shown when there is at least one OTHER active session. -->
        {#if !sessionsLoading && !sessionsError && sessions.filter((s) => !s.isCurrent).length > 0}
          <div class="signout-all-row">
            <!-- Newtask §15 — wording matches the endpoint semantics exactly:
                 every OTHER session is revoked; this device stays signed in. -->
            <button type="button" class="signout-all-btn" onclick={openSignoutAll} disabled={signoutAllBusy}>
              <LogOut size={13} /> <span>Sign out all other devices</span>
            </button>
          </div>
        {/if}
      </section>

      <!-- Navigation & Settings Redesign, Phase 3: the standalone
           "Session → Sign out" section was REMOVED per the approved plan —
           active device management already covers it (the CURRENT device's
           session card above carries the Sign out action). -->
    {/if}

    <!-- SETTINGS — About (compact app-info card, after Devices & Sessions
         and before the danger zone per the approved order). The app name
         + tagline, the TMDB attribution, and the SAME appConfig-sourced
         links AppFooter uses. The owner's CineLog link stays reachable
         here as one small link after the promo strip left the settings
         flow. NO version number — the app has no version constant. -->
    <section class="settings-section" aria-labelledby="about-title">
      <div class="section-title-row">
        <span class="section-icon" aria-hidden="true"><Info size={14} /></span>
        <h2 id="about-title">About</h2>
      </div>
      <div class="about-body">
        <strong class="about-brand">MAVERO</strong>
        <span class="about-tagline">Movies, TV Shows, Anime &amp; Live TV — all in one place.</span>
        <a class="about-tmdb" href="https://www.themoviedb.org/about/logos-attribution?language=en-US" target="_blank" rel="noreferrer">This product uses the TMDB API but is not endorsed or certified by TMDB.</a>
        {#if data.appConfig?.telegramUrl || data.appConfig?.discordUrl}
          <div class="about-links">
            {#if data.appConfig?.telegramUrl}
              <a class="about-link" href={data.appConfig.telegramUrl} target="_blank" rel="noreferrer">
                <svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" aria-hidden="true"><path d="M9.78 18.65l.28-4.23 7.68-6.92c.34-.31-.07-.46-.52-.19L7.74 13.3 3.64 12c-.88-.25-.89-.86.2-1.3l15.97-6.16c.73-.33 1.43.18 1.15 1.3l-2.72 12.81c-.19.91-.74 1.13-1.5.71L12.6 16.3l-1.99 1.93c-.23.23-.42.42-.83.42z"/></svg>
                <span>Telegram</span>
              </a>
            {/if}
            {#if data.appConfig?.discordUrl}
              <a class="about-link" href={data.appConfig.discordUrl} target="_blank" rel="noreferrer">
                <svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" aria-hidden="true"><path d="M20.3 4.4A19.8 19.8 0 0 0 15.4 3c-.2.4-.4.9-.6 1.3a18.3 18.3 0 0 0-5.5 0C9.1 3.9 8.9 3.4 8.7 3a19.7 19.7 0 0 0-4.9 1.5C.6 9.1-.2 13.7.2 18.3A19.9 19.9 0 0 0 6.3 21c.4-.6.8-1.2 1.1-1.9-.6-.2-1.2-.5-1.7-.9l.4-.3a14.2 14.2 0 0 0 12.2 0l.4.3c-.5.4-1.1.7-1.7.9.3.7.7 1.3 1.1 1.9a19.8 19.8 0 0 0 6.1-2.7c.5-5.3-.8-9.8-2.5-13.9zM8.5 15.3c-1.2 0-2.2-1.1-2.2-2.4s1-2.4 2.2-2.4 2.2 1.1 2.2 2.4-1 2.4-2.2 2.4zm7 0c-1.2 0-2.2-1.1-2.2-2.4s1-2.4 2.2-2.4 2.2 1.1 2.2 2.4-1 2.4-2.2 2.4z"/></svg>
                <span>Discord</span>
              </a>
            {/if}
          </div>
        {/if}
        <div class="about-links">
          <a class="about-link" href="https://cinelogv2.vercel.app" target="_blank" rel="noreferrer"><Sparkles size={12} /> <span>Try CineLog — your watch history, beautifully organized</span></a>
        </div>
      </div>
    </section>

    {#if data.user}
      <!-- DANGER ZONE -->
      <section class="danger-zone" aria-labelledby="danger-title">
        <div class="section-title-row">
          <span class="section-icon danger-icon" aria-hidden="true"><Trash2 size={14} /></span>
          <h2 id="danger-title">Delete account</h2>
        </div>
        <p class="danger-copy">Permanently delete your account and personal data. This cannot be undone.</p>
        <button class="delete-account-btn" type="button" onclick={openDelete} disabled={deleteBusy}>
          <Trash2 size={13} /> Delete account
        </button>
      </section>

      {#if deleteSuccess}
        <div class="form-note ok global-note" role="status"><Check size={13} /> Account deleted successfully. Returning to Discover…</div>
      {/if}
    {/if}

    <AppFooter telegramUrl={data.appConfig?.telegramUrl ?? null} discordUrl={data.appConfig?.discordUrl ?? null} />
  </div>
</div>

<ConfirmDialog open={signoutOpen} eyebrow="MAVERO / Sign out" title="Sign out?" description="Are you sure you want to sign out of Mavero?" primaryLabel={signoutBusy ? 'Signing out…' : 'Sign out'} primaryDisabled={signoutBusy} cancelDisabled={signoutBusy} onCancel={closeSignout} onPrimary={confirmSignout}>
  {#if signoutError}<p class="dialog-error" role="alert">{signoutError}</p>{/if}
</ConfirmDialog>

<ConfirmDialog open={revokeTarget !== null} eyebrow="MAVERO / Sessions" title="Revoke this session?" description={revokeTarget ? `${revokeTarget.deviceName} will no longer have access to your account.` : ''} primaryLabel={revokeBusy ? 'Revoking…' : 'Revoke'} primaryDisabled={revokeBusy} cancelDisabled={revokeBusy} tone="danger" onCancel={closeRevoke} onPrimary={confirmRevoke} />

<ConfirmDialog open={signoutAllOpen} eyebrow="MAVERO / Sessions" title="Sign out all other devices?" description="This will sign you out from every other device currently using Mavero. This device will remain signed in." primaryLabel={signoutAllBusy ? 'Signing out…' : 'Sign out all'} primaryDisabled={signoutAllBusy} cancelDisabled={signoutAllBusy} tone="danger" onCancel={closeSignoutAll} onPrimary={confirmSignoutAll}>
  {#if signoutAllError}<p class="dialog-error" role="alert">{signoutAllError}</p>{/if}
</ConfirmDialog>

<!-- Settings upgrade — clear-local-data confirmation (one shared dialog;
     copy follows the selected target). Same ConfirmDialog the account
     actions use. -->
<ConfirmDialog
  open={clearTarget !== null}
  eyebrow="MAVERO / Local data"
  title={clearTarget ? CLEAR_COPY[clearTarget].title : ''}
  description={clearTarget ? CLEAR_COPY[clearTarget].description : ''}
  primaryLabel="Clear"
  tone="danger"
  onCancel={closeClear}
  onPrimary={confirmClear}
/>

<ConfirmDialog open={deleteStep === 'initial'} eyebrow="MAVERO / Danger zone" title="Delete your account?" description="This will permanently delete your Mavero account and associated personal data. This action cannot be undone." primaryLabel="Continue" tone="danger" onCancel={closeDelete} onPrimary={continueDelete} />
<ConfirmDialog open={deleteStep === 'final'} eyebrow="MAVERO / Final confirmation" title="Confirm account deletion" description="To permanently delete your account, type DELETE below. This final action cannot be undone." primaryLabel={deleteBusy ? 'Deleting…' : 'Delete account'} primaryDisabled={deleteBusy || deleteConfirmation !== 'DELETE'} cancelDisabled={deleteBusy} tone="danger" onCancel={closeDelete} onPrimary={deleteAccount}>
  <label class="delete-confirm-label" for="delete-confirmation">Type <code>DELETE</code> to continue</label>
  <input id="delete-confirmation" class="delete-confirm-input" type="text" bind:value={deleteConfirmation} autocomplete="off" autocapitalize="characters" spellcheck="false" aria-describedby="delete-confirmation-help" disabled={deleteBusy} />
  <small id="delete-confirmation-help" class="delete-confirm-help">The text is case-sensitive.</small>
  {#if deleteError}<p class="dialog-error" role="alert">{deleteError}</p>{/if}
</ConfirmDialog>

<AdFreeSheet open={adFreeSheetOpen} onClose={() => (adFreeSheetOpen = false)} expiresAt={adFreeStatus === 'expired' ? adFreeExpiresAt : null} />

<AccountSheet open={accountSheetForGuest} onClose={() => (accountSheetForGuest = false)} user={data.user} isAuthenticated={data.isAuthenticated} />

<ScrollToTop />

<style>
  .settings-page {
    --a-gutter: clamp(16px, 4vw, 40px);
    min-height: calc(100dvh - 76px);
    /* Reserved space so the floating mobile nav never covers content. */
    padding-bottom: calc(110px + env(safe-area-inset-bottom, 0px));
  }

  /* ── Compact identity header ── */
  .settings-top {
    padding: 18px var(--a-gutter) 16px;
    border-bottom: 1px solid var(--color-border);
    background:
      radial-gradient(circle at 88% -40%, var(--color-primary-soft), transparent 46%),
      var(--color-bg);
  }
  .top-inner { width: min(800px, 100%); margin-inline: auto; }
  .page-eyebrow {
    display: inline-flex; align-items: center; gap: 6px;
    color: var(--color-primary);
    font-size: .58rem; font-weight: 800;
    letter-spacing: .14em; text-transform: uppercase;
    text-shadow: 0 0 10px rgba(255, 255, 255, .3);
  }
  .identity-row {
    display: grid;
    grid-template-columns: auto 1fr;
    align-items: center;
    gap: 12px;
    margin-top: 10px;
  }
  .avatar {
    display: grid; place-items: center;
    width: 44px; height: 44px;
    border-radius: 50%;
    border: 1px solid var(--color-primary-border);
    color: var(--color-text);
    background:
      radial-gradient(circle at 30% 25%, var(--color-primary-soft), transparent 50%),
      var(--color-surface);
    box-shadow: var(--glow-primary);
    font-size: .95rem; font-weight: 800;
    letter-spacing: .02em;
  }
  .identity-copy { min-width: 0; }
  .page-title {
    margin: 7px 0 0;
    color: var(--color-text);
    font-size: 1.06rem; font-weight: 800;
    letter-spacing: -.015em;
    line-height: 1.15;
  }
  .identity-copy h2 {
    margin: 0;
    color: var(--color-text);
    font-size: 1.14rem; font-weight: 800;
    letter-spacing: -.015em;
    line-height: 1.15;
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .identity-email {
    margin: 3px 0 0;
    color: var(--color-text-muted);
    font-size: .76rem; font-weight: 500;
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .email-unverified {
    margin: 4px 0 0;
    color: var(--color-text-muted);
    font-size: .64rem; font-weight: 600;
  }
  .identity-meta {
    display: inline-flex; align-items: center; gap: 6px;
    margin: 6px 0 0;
    color: var(--color-text-muted);
    font-size: .58rem; font-weight: 700;
    letter-spacing: .08em; text-transform: uppercase;
  }
  .identity-meta > span {
    width: 6px; height: 6px; border-radius: 50%;
    background: var(--sync-idle);
    flex: 0 0 auto;
  }
  /* State → colour mapping — identical to the Account sheet dot and the
     Library status chip (see --sync-* tokens in app.css). */
  .identity-meta > span.ok { background: var(--sync-ok); box-shadow: 0 0 8px rgba(52, 211, 153, .5); }
  .identity-meta > span.syncing { background: var(--sync-busy); animation: pulse 1.6s ease-in-out infinite; }
  .identity-meta > span.pending { background: var(--sync-busy); }
  .identity-meta > span.error { background: var(--sync-error); }
  .identity-meta > span.offline { background: var(--sync-idle); }
  @keyframes pulse { 0%,100% { opacity: .4; } 50% { opacity: 1; } }
  .sign-in-cta {
    grid-column: 1 / -1;
    justify-self: start;
    display: inline-flex; align-items: center; gap: 6px;
    min-height: 40px;
    padding: 0 16px;
    border-radius: 999px;
    color: #050708;
    background: var(--color-primary);
    font-size: .74rem; font-weight: 700;
    text-decoration: none;
    box-shadow: 0 4px 18px rgba(255, 255, 255,.22), var(--glow-primary);
    transition: transform var(--motion-fast) var(--ease-out), filter var(--motion-fast) var(--ease-out);
  }
  .sign-in-cta:hover { transform: translateY(-1px); filter: brightness(1.06); }
  .sign-in-cta:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }
  /* From 560px the sign-in CTA joins the identity row instead of
     spending a full extra header row below it. */
  @media (min-width: 560px) {
    .identity-row { grid-template-columns: auto 1fr auto; }
    .sign-in-cta { grid-column: auto; justify-self: end; }
  }

  /* ── Body ── */
  .settings-body {
    width: min(800px, calc(100% - 2 * var(--a-gutter)));
    margin-inline: auto;
    padding-top: 12px;
  }

  /* ── Sections: single-level, compact outlined groups ── */
  .settings-section {
    margin-top: 12px;
    padding: 13px 14px 15px;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface);
  }
  .section-title-row {
    display: flex; align-items: center; gap: 8px;
    margin-bottom: 2px;
  }
  /* Plain inline glyph — the boxed chip read as decorative bulk. */
  .section-icon {
    display: inline-flex; align-items: center;
    color: var(--color-text-muted);
    flex: 0 0 auto;
  }
  .section-icon :global(svg) { display: block; }
  .section-title-row h2 {
    margin: 0;
    color: var(--color-text);
    font-size: .9rem; font-weight: 800;
    letter-spacing: -.01em;
  }

  /* ── Forms ── */
  .inline-form {
    display: grid;
    grid-template-columns: 1fr auto;
    align-items: end;
    gap: 8px;
    padding: 10px 0 2px;
    border-top: 1px solid var(--color-border);
  }
  .settings-section .inline-form:first-of-type { border-top: 0; }
  .field { display: grid; gap: 5px; min-width: 0; }
  .field-label {
    color: var(--color-text-muted);
    font-size: .56rem; font-weight: 700;
    letter-spacing: .08em; text-transform: uppercase;
  }
  .inline-form input {
    width: 100%; box-sizing: border-box;
    min-height: 44px;
    padding: 0 12px;
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-sm);
    color: var(--color-text);
    background: var(--color-surface-elevated);
    font: inherit;
    font-size: .84rem;
    outline: 0;
    transition: border-color var(--motion-fast) var(--ease-out), background var(--motion-fast) var(--ease-out), box-shadow var(--motion-fast) var(--ease-out);
  }
  .inline-form input:focus { border-color: var(--color-primary); background: var(--color-surface-raised); box-shadow: var(--glow-primary); }
  .inline-form input::placeholder { color: var(--color-text-deep); }
  .form-note {
    grid-column: 1 / -1;
    display: flex; align-items: center; gap: 6px;
    margin: 0;
    color: var(--color-danger);
    font-size: .72rem; line-height: 1.45;
  }
  .form-note.ok { color: var(--color-primary); }

  /* Password disclosure */
  .password-block { border-top: 1px solid var(--color-border); margin-top: 2px; padding-top: 10px; }
  .password-summary {
    display: flex; align-items: center; justify-content: space-between; gap: 12px;
  }
  .password-copy { display: grid; gap: 3px; min-width: 0; }
  .password-copy strong { color: var(--color-text); font-size: .82rem; font-weight: 700; }
  .password-copy small { color: var(--color-text-muted); font-size: .7rem; }
  .password-fields {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }
  #password-form { border-top: 0; padding-top: 10px; }

  /* ── Connected accounts (Google OAuth, 2026-10) ── */
  .connected-accounts-list { display: grid; gap: 10px; }
  .connected-accounts-list .identity-row {
    /* Reuses the existing .identity-row shape but inside the settings
       section — the existing identity-row lives in the header. */
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: 12px;
    padding: 12px 14px;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-sm);
    background: var(--color-surface-raised);
  }
  .connected-accounts-list .identity-row-copy { display: grid; gap: 2px; min-width: 0; }
  .connected-accounts-list .identity-row-copy strong { color: var(--color-text); font-size: .8rem; font-weight: 700; }
  .connected-accounts-list .identity-row-copy small { color: var(--color-text-muted); font-size: .68rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .identity-status {
    display: inline-flex; align-items: center;
    padding: 4px 10px;
    border-radius: 999px;
    border: 1px solid var(--color-border-strong);
    color: var(--color-text-muted);
    background: transparent;
    font-size: .58rem; font-weight: 700;
    letter-spacing: .06em; text-transform: uppercase;
    white-space: nowrap;
  }
  .identity-status.connected {
    color: var(--color-primary);
    border-color: var(--color-primary-border);
    background: var(--color-primary-soft);
  }
  .connected-accounts-actions {
    display: flex; justify-content: flex-end;
    margin-top: 10px;
  }
  .danger-cta {
    display: inline-flex; align-items: center; gap: 6px;
    justify-self: end;
    min-height: 40px;
    padding: 0 15px;
    border-radius: 999px;
    color: #fff;
    background: rgba(220, 60, 60, .9);
    border: 1px solid rgba(220, 60, 60, .9);
    font: inherit;
    font-size: .72rem; font-weight: 700;
    cursor: pointer;
    transition: transform var(--motion-fast) var(--ease-out), background var(--motion-fast) var(--ease-out), opacity var(--motion-fast) var(--ease-out);
  }
  .danger-cta:hover { background: rgba(200, 40, 40, .95); transform: translateY(-1px); }
  .danger-cta:active { transform: scale(.98); }
  .danger-cta:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }
  .danger-cta:disabled { opacity: .55; cursor: not-allowed; transform: none; }
  .confirm-row {
    display: grid; gap: 8px;
    margin-top: 10px;
    padding: 12px 14px;
    border: 1px solid rgba(220, 60, 60, .35);
    border-radius: var(--radius-sm);
    background: rgba(220, 60, 60, .06);
  }
  .confirm-row strong { color: var(--color-text); font-size: .8rem; }
  .confirm-row p { margin: 0; color: var(--color-text-muted); font-size: .7rem; line-height: 1.5; }
  .confirm-actions { display: flex; justify-content: flex-end; gap: 8px; }

  /* ── Buttons ── */
  .secondary-cta {
    display: inline-flex; align-items: center; gap: 6px;
    justify-self: end;
    min-height: 40px;
    padding: 0 15px;
    border-radius: 999px;
    color: var(--color-text);
    background: var(--color-primary-soft);
    border: 1px solid var(--color-border-strong);
    font: inherit;
    font-size: .74rem; font-weight: 700;
    cursor: pointer;
    white-space: nowrap;
    transition: transform var(--motion-fast) var(--ease-out), background var(--motion-fast) var(--ease-out), border-color var(--motion-fast) var(--ease-out), box-shadow var(--motion-fast) var(--ease-out);
  }
  .secondary-cta:hover { background: var(--color-primary-soft); border-color: var(--color-primary-border); box-shadow: var(--glow-primary); }
  .secondary-cta:active { transform: scale(.98); }
  .secondary-cta:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }

  /* ── Toggles ── */
  .toggle-list { display: grid; margin-top: 2px; }
  .toggle-row {
    display: flex; align-items: center; justify-content: space-between; gap: 14px;
    padding: 10px 0;
    border-top: 1px solid var(--color-border);
    cursor: pointer;
  }
  .toggle-row:first-child { border-top: 0; padding-top: 4px; }
  .toggle-copy { display: grid; gap: 3px; min-width: 0; }
  .toggle-copy strong { color: var(--color-text); font-size: .8rem; font-weight: 700; }
  .toggle-copy small { color: var(--color-text-muted); font-size: .7rem; line-height: 1.45; }
  /* Phase 2-J: the .group-label rule was removed — the only consumer was
     the dead "Playback & interface" section (the "Interface" sub-group
     label inside it). When a future section needs a sub-group label, restore
     this rule with its consumer. */
  .toggle-switch { position: relative; flex: 0 0 auto; }
  .toggle-switch input { position: absolute; opacity: 0; pointer-events: none; }
  .toggle-switch i {
    position: relative; display: block;
    width: 42px; height: 24px;
    border-radius: 999px;
    background: var(--color-surface-raised);
    transition: background var(--motion-fast) var(--ease-out), box-shadow var(--motion-fast) var(--ease-out);
  }
  .toggle-switch i::after {
    content: ''; position: absolute;
    top: 3px; left: 3px;
    width: 18px; height: 18px;
    border-radius: 50%;
    background: var(--color-text);
    transition: transform var(--motion-fast) var(--ease-out), background var(--motion-fast) var(--ease-out);
  }
  .toggle-switch input:checked + i { background: var(--color-primary); box-shadow: var(--glow-primary); }
  .toggle-switch input:checked + i::after { transform: translateX(18px); background: #050708; }
  .toggle-switch input:focus-visible + i { outline: 2px solid var(--color-focus); outline-offset: 2px; }
  .renew-btn { align-self: flex-start; height: 36px; padding: 0 16px; border-radius: 10px; border: none; background: var(--color-primary); color: #1a1208; font: inherit; font-size: 13px; font-weight: 650; cursor: pointer; box-shadow: var(--glow-primary); transition: transform var(--motion-fast); }
  .renew-btn:hover { transform: scale(1.02); }
  .renew-btn:active { transform: scale(0.98); }

  /* ── Playback & data (device-local preferences) ── */
  .sub-appear-block { border-top: 1px solid var(--color-border); margin-top: 2px; padding-top: 10px; }
  .sub-appear-head {
    display: flex; align-items: baseline; justify-content: space-between; gap: 10px;
  }
  .sub-title {
    display: inline-flex; align-items: center; gap: 5px;
    color: var(--color-text-muted);
    font-size: .56rem; font-weight: 700;
    letter-spacing: .08em; text-transform: uppercase;
  }
  .sub-title :global(svg) { display: block; opacity: .8; }
  .reset-link {
    border: 0; padding: 0;
    color: var(--color-primary);
    background: transparent;
    font: inherit; font-size: .68rem; font-weight: 700;
    cursor: pointer;
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .reset-link:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; border-radius: 2px; }
  .pref-row {
    display: flex; align-items: center; justify-content: space-between; gap: 10px;
    flex-wrap: wrap;
    padding: 10px 0;
    border-top: 1px solid var(--color-border);
  }
  /* The head sits directly above the first control row — no double line. */
  .sub-appear-head + .pref-row { border-top: 0; padding-top: 8px; }
  .pref-label {
    color: var(--color-text);
    font-size: .78rem; font-weight: 700;
    flex: 0 0 auto;
  }
  .pref-hint { margin: 0 0 4px; color: var(--color-text-muted); font-size: .62rem; line-height: 1.4; }
  .stepper { display: inline-flex; align-items: center; gap: 6px; }
  .step-btn {
    display: inline-grid; place-items: center;
    min-width: 44px; min-height: 36px;
    padding: 0 8px;
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-sm);
    color: var(--color-text);
    background: var(--color-surface-raised);
    font: inherit; font-size: .66rem; font-weight: 700;
    font-variant-numeric: tabular-nums;
    cursor: pointer;
    transition: border-color var(--motion-fast) var(--ease-out), background var(--motion-fast) var(--ease-out), box-shadow var(--motion-fast) var(--ease-out);
  }
  .step-btn:hover:not(:disabled), .step-btn:focus-visible { border-color: var(--color-primary-border); background: var(--color-primary-soft); box-shadow: var(--glow-primary); }
  .step-btn:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }
  .step-btn:disabled { opacity: .4; cursor: default; }
  .step-value { min-width: 56px; text-align: center; color: var(--color-text); font-size: .74rem; font-weight: 700; font-variant-numeric: tabular-nums; }
  .pref-slider { display: inline-flex; align-items: center; gap: 8px; flex: 1 1 180px; max-width: 260px; }
  .slider-bound { color: var(--color-text-muted); font-size: .58rem; white-space: nowrap; }
  .pref-slider input[type='range'] { flex: 1; min-width: 0; accent-color: var(--color-primary); }
  .swatch-row { display: inline-flex; flex-wrap: wrap; gap: 7px; }
  .swatch {
    display: grid; place-items: center;
    width: 30px; height: 30px;
    border: 2px solid var(--color-border-strong);
    border-radius: 50%;
    color: #111;
    cursor: pointer;
    padding: 0;
  }
  .swatch:hover, .swatch:focus-visible { border-color: var(--color-text); }
  .swatch.selected { border-color: var(--color-primary); box-shadow: 0 0 0 2px rgba(255, 255, 255, .18); }
  .swatch:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }
  .segmented { display: inline-flex; flex-wrap: wrap; gap: 5px; }
  .segment {
    display: inline-flex; align-items: center; justify-content: center;
    min-height: 34px; padding: 0 11px;
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-sm);
    color: var(--color-text-muted);
    background: var(--color-surface-raised);
    font: inherit; font-size: .64rem; font-weight: 700;
    cursor: pointer;
    transition: border-color var(--motion-fast) var(--ease-out), background var(--motion-fast) var(--ease-out), color var(--motion-fast) var(--ease-out);
  }
  .segment:hover, .segment:focus-visible { border-color: var(--color-primary-border); background: var(--color-primary-soft); color: var(--color-text); }
  .segment.selected { border-color: var(--color-primary-border); background: var(--color-primary-soft); color: var(--color-text); box-shadow: var(--glow-primary); }
  .segment:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }

  /* Clear local data rows */
  .clear-block { border-top: 1px solid var(--color-border); margin-top: 10px; padding-top: 10px; }
  .clear-rows { display: grid; margin-top: 6px; }
  .clear-row {
    display: flex; align-items: center; justify-content: space-between; gap: 12px;
    padding: 9px 0;
    border-top: 1px solid var(--color-border);
  }
  .clear-row:first-child { border-top: 0; }
  .clear-copy { display: grid; gap: 2px; min-width: 0; }
  .clear-copy strong { color: var(--color-text); font-size: .8rem; font-weight: 700; }
  .clear-copy small { color: var(--color-text-muted); font-size: .68rem; }
  .clear-btn {
    display: inline-flex; align-items: center; gap: 5px;
    min-height: 32px; padding: 0 13px;
    flex: 0 0 auto;
    border: 1px solid var(--color-border-strong); border-radius: 999px;
    color: var(--color-text); background: transparent;
    font: inherit; font-size: .64rem; font-weight: 700; cursor: pointer;
    transition: background var(--motion-fast) var(--ease-out), border-color var(--motion-fast) var(--ease-out);
  }
  .clear-btn:hover:not(:disabled), .clear-btn:focus-visible { border-color: var(--color-primary-border); background: var(--color-primary-soft); }
  .clear-btn:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }
  .clear-btn:disabled { opacity: .45; cursor: not-allowed; }

  /* ── About (compact app-info card) ── */
  .about-body { display: grid; gap: 6px; padding-top: 8px; border-top: 1px solid var(--color-border); margin-top: 2px; }
  .about-brand { color: var(--color-text); font-size: .84rem; font-weight: 800; letter-spacing: .04em; }
  .about-tagline { color: var(--color-text-muted); font-size: .72rem; line-height: 1.45; }
  .about-tmdb {
    color: var(--color-text-deep);
    font-size: .62rem; line-height: 1.45;
    text-decoration: none;
  }
  .about-tmdb:hover { color: var(--color-text-muted); text-decoration: underline; text-underline-offset: 3px; }
  .about-tmdb:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; border-radius: 2px; }
  .about-links { display: flex; flex-wrap: wrap; align-items: center; gap: 14px; margin-top: 4px; }
  .about-link {
    display: inline-flex; align-items: center; gap: 5px;
    color: var(--color-text-muted);
    font-size: .68rem; font-weight: 700;
    text-decoration: none;
    transition: color var(--motion-fast) var(--ease-out);
  }
  .about-link:hover { color: var(--color-text); }
  .about-link:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; border-radius: 2px; }
  .about-link :global(svg) { display: block; opacity: .8; }

  /* ── Sign out (current device's session card action — Phase 3) ── */
  .signout-btn {
    display: inline-flex; align-items: center; gap: 6px;
    min-height: 32px; padding: 0 12px;
    border: 1px solid rgba(255, 77, 109, .3); border-radius: 999px;
    color: var(--color-danger); background: transparent;
    font: inherit; font-size: .64rem; font-weight: 700; cursor: pointer;
    transition: background var(--motion-fast) var(--ease-out), border-color var(--motion-fast) var(--ease-out);
  }
  .signout-btn:hover:not(:disabled) { background: rgba(255, 77, 109, .08); border-color: rgba(255, 77, 109, .5); }
  .signout-btn:active { transform: scale(.98); }
  .signout-btn:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }

  .signout-btn:disabled { opacity: .5; cursor: not-allowed; }

  .danger-zone {
    margin-top: 12px;
    padding: 13px 14px 15px;
    border: 1px solid rgba(255, 77, 109, .22);
    border-radius: var(--radius-md);
    background: rgba(255, 77, 109, .03);
  }
  .danger-icon { color: var(--color-danger); }
  .danger-copy {
    margin: 6px 0 0;
    color: var(--color-text-muted);
    font-size: .7rem; line-height: 1.5;
  }
  .delete-account-btn {
    margin-top: 10px;
    display: inline-flex; align-items: center; gap: 6px;
    min-height: 40px;
    padding: 0 14px;
    border: 1px solid rgba(255, 77, 109, .35);
    border-radius: 999px;
    color: var(--color-danger);
    background: rgba(255, 77, 109, .05);
    font: inherit;
    font-size: .72rem; font-weight: 700;
    cursor: pointer;
    transition: background var(--motion-fast) var(--ease-out), border-color var(--motion-fast) var(--ease-out), color var(--motion-fast) var(--ease-out);
  }
  .delete-account-btn:hover:not(:disabled) { background: rgba(255, 77, 109, .12); border-color: rgba(255, 77, 109, .55); }
  .delete-account-btn:disabled { opacity: .5; cursor: not-allowed; }
  .delete-account-btn:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }

  .global-note { margin-top: 12px; }

  .delete-confirm-label {
    display: block; color: var(--color-text-muted);
    font-size: .72rem; font-weight: 700;
  }
  .delete-confirm-label code {
    color: var(--color-danger);
    font-family: 'JetBrains Mono', ui-monospace, monospace;
    letter-spacing: .14em;
    font-weight: 800;
  }
  .delete-confirm-input {
    margin-top: 8px;
    width: 100%; box-sizing: border-box;
    min-height: 44px;
    padding: 0 14px;
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-sm);
    color: var(--color-text);
    background: var(--color-surface-elevated);
    font: inherit;
    font-size: .84rem;
    outline: 0;
    letter-spacing: .12em;
    font-weight: 800;
  }
  .delete-confirm-input:focus { border-color: var(--color-primary); box-shadow: var(--glow-primary); }
  .delete-confirm-help {
    display: block; margin-top: 7px;
    color: var(--color-text-muted);
    font-size: .64rem;
  }
  .dialog-error { margin: 12px 0 0; color: var(--color-danger); font-size: .72rem; line-height: 1.45; }

  /* ── Responsive ── */
  @media (max-width: 560px) {
    .password-fields { grid-template-columns: 1fr; }
  }
  @media (min-width: 900px) {
    .settings-top { padding-top: 26px; }
    .avatar { width: 52px; height: 52px; font-size: 1.02rem; }
    .identity-copy h2 { font-size: 1.26rem; }
    .settings-section { padding: 15px 18px 17px; }
  }
  /* Large desktop / TV — wider body so the sectioned form layout has room. */
  @media (min-width: 1900px) {
    .settings-body { width: min(1100px, calc(100% - 2 * var(--a-gutter))); }
    .top-inner { width: min(1100px, 100%); }
  }
  @media (prefers-reduced-motion: reduce) {
    .sign-in-cta, .secondary-cta, .toggle-switch i, .toggle-switch i::after, .signout-btn, .delete-account-btn, .step-btn, .segment, .about-link, .identity-meta > span.syncing { transition: none; animation: none; }
  }

  /* ── Device sessions (Phase 2) ── */
  .sessions-loading { display: flex; align-items: center; gap: 8px; padding: 16px 0; color: var(--color-text-muted); font-size: .76rem; }
  .sessions-loading :global(svg.spin) { animation: spin 1s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  .sessions-error { display: flex; align-items: center; gap: 10px; padding: 12px 0; color: var(--color-danger); font-size: .74rem; }
  .retry-btn { border: 1px solid var(--color-border-strong); border-radius: 999px; padding: 4px 12px; background: var(--color-primary-soft); color: var(--color-text); font: inherit; font-size: .68rem; font-weight: 700; cursor: pointer; }
  .retry-btn:hover { border-color: var(--color-primary-border); box-shadow: var(--glow-primary); }
  .retry-btn:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }
  .sessions-empty { padding: 16px 0; color: var(--color-text-deep); font-size: .74rem; }

  .session-list { display: grid; gap: 8px; margin-top: 8px; }
  .session-card {
    display: grid; gap: 8px;
    padding: 12px 14px;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-sm);
    background: var(--color-surface-elevated);
    transition: border-color var(--motion-fast) var(--ease-out);
  }
  .session-card.current { border-color: var(--color-primary-border); box-shadow: var(--glow-primary); }
  .session-card-head {
    display: flex; align-items: center; gap: 10px; min-width: 0;
  }
  .session-icon { display: grid; place-items: center; width: 32px; height: 32px; border-radius: 8px; color: var(--color-primary); background: var(--color-primary-soft); border: 1px solid var(--color-primary-border); flex: 0 0 auto; }
  .session-card-copy { min-width: 0; flex: 1; }
  .session-card-name { display: block; color: var(--color-text); font-size: .78rem; font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .session-card-meta { display: block; margin-top: 2px; color: var(--color-text-deep); font-size: .62rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .current-badge {
    display: inline-flex; align-items: center;
    padding: 3px 9px; border-radius: 999px;
    color: #050708; background: var(--color-primary);
    font-size: .5rem; font-weight: 800; text-transform: uppercase; letter-spacing: .04em;
    flex: 0 0 auto;
  }
  .session-card-foot {
    display: flex; align-items: center; justify-content: space-between; gap: 8px;
  }
  .session-when { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
  .session-time { color: var(--color-text-deep); font-size: .58rem; font-family: 'JetBrains Mono', ui-monospace, monospace; }
  .session-activity { display: inline-flex; align-items: center; gap: 5px; color: var(--color-text-deep); font-size: .56rem; font-family: 'JetBrains Mono', ui-monospace, monospace; opacity: .85; }
  .session-activity.live { color: #3ddc97; opacity: 1; }
  .session-activity i { width: 5px; height: 5px; border-radius: 50%; background: currentColor; flex: 0 0 auto; }
  .session-activity.live i { animation: session-pulse 2.4s ease-in-out infinite; }
  @keyframes session-pulse { 0%, 100% { opacity: 1; } 50% { opacity: .35; } }
  @media (prefers-reduced-motion: reduce) { .session-activity.live i { animation: none; } }
  .revoke-btn {
    display: inline-flex; align-items: center;
    min-height: 32px; padding: 0 12px;
    border: 1px solid rgba(255, 77, 109, .3); border-radius: 999px;
    color: var(--color-danger); background: transparent;
    font: inherit; font-size: .64rem; font-weight: 700; cursor: pointer;
    transition: background var(--motion-fast) var(--ease-out), border-color var(--motion-fast) var(--ease-out);
  }
  .revoke-btn:hover:not(:disabled) { background: rgba(255, 77, 109, .08); border-color: rgba(255, 77, 109, .5); }
  .revoke-btn:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }
  .revoke-btn:disabled { opacity: .5; cursor: not-allowed; }

  .signout-all-row { margin-top: 12px; display: flex; justify-content: flex-start; }
  .signout-all-btn {
    display: inline-flex; align-items: center; gap: 7px;
    min-height: 36px; padding: 0 16px;
    border: 1px solid var(--color-border-strong); border-radius: 999px;
    color: var(--color-text); background: transparent;
    font: inherit; font-size: .72rem; font-weight: 700; cursor: pointer;
    transition: background var(--motion-fast) var(--ease-out), border-color var(--motion-fast) var(--ease-out);
  }
  .signout-all-btn:hover:not(:disabled) { background: var(--color-surface-elevated); border-color: var(--color-danger, #ff4d6d); color: var(--color-danger, #ff4d6d); }
  .signout-all-btn:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }
  .signout-all-btn:disabled { opacity: .5; cursor: not-allowed; }

  /* Phase 3 — Login With QR button (renamed from "Login on TV"). */
  .login-tv-row { margin-bottom: 12px; display: flex; justify-content: flex-start; }
  .login-tv-btn {
    display: inline-flex; align-items: center; gap: 7px;
    min-height: 40px; padding: 0 18px;
    border: 1px solid var(--color-primary-border); border-radius: 999px;
    color: #050708; background: var(--color-primary);
    font: inherit; font-size: .76rem; font-weight: 800;
    text-decoration: none;
    box-shadow: var(--glow-primary);
    transition: transform var(--motion-fast) var(--ease-out), filter var(--motion-fast) var(--ease-out);
  }
  .login-tv-btn:hover { transform: translateY(-1px); filter: brightness(1.06); }
  .login-tv-btn:active { transform: scale(.98); }
  .login-tv-btn:focus-visible { outline: 3px solid var(--color-focus); outline-offset: 3px; }
</style>
