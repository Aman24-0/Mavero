<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import { enhance, applyAction } from '$app/forms';
  import { page } from '$app/state';
  import { goto } from '$app/navigation';
  import { Check, LockKeyhole, LogIn, LogOut, Mail, Monitor, ShieldCheck, Smartphone, Sparkles, Trash2, Tv, UserRound, Laptop, LoaderCircle, QrCode, Ban } from 'lucide-svelte';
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
    // Production-hardening round: BOTH first-paint reads are served by the
    // server-load pass-through when present; only a missing/unusable
    // payload falls back to the initial endpoint fetch. Refreshes after
    // this always hit the endpoints (same freshness as before).
    if (!primeSessionsFromLoad()) void loadSessions();
    if (!primeAdultModeFromLoad()) void loadAdultMode();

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
  });
</script>

<svelte:head><title>Settings — Mavero</title><meta name="description" content="Your Mavero settings, account and preferences in one place." /><meta name="robots" content="noindex,nofollow" /></svelte:head>

<div class="settings-page">
  <!-- MAV-21 Workstream D — the page-specific Back control is removed:
       global navigation covers every breakpoint (mobile bottom pill +
       topbar ≤1024px, desktop sidebar ≥1025px), so a page-local back
       affordance is redundant. The header keeps the identity block
       (eyebrow + avatar + name + email + sync state). -->
  <header class="settings-top">
    <div class="top-inner">
      <div class="page-eyebrow"><UserRound size={12} /> MAVERO / Settings</div>
      <div class="identity-row">
        <div class="avatar" aria-hidden="true">{initials()}</div>
        <div class="identity-copy">
          <h1>{accountName()}</h1>
          {#if userEmail}
            <p class="identity-email">{userEmail}</p>
          {/if}
          <p class="identity-meta" aria-live="polite">
            <span class:online={isAuthenticated && syncStatus === 'synced'} class:syncing={syncStatus === 'syncing'}></span>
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

    <!-- SETTINGS — Remove ads (Phase 1 scaffold, NO payment) -->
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

    <!-- CineLog — compact promotion near the session footer -->
    <section class="cinelog-strip" aria-label="Try CineLog">
      <div class="cinelog-copy">
        <div class="cinelog-eyebrow"><Sparkles size={11} /> Try CineLog</div>
        <p>Your watch history, beautifully organized — movies, shows &amp; anime in one vault.</p>
      </div>
      <a class="cinelog-cta" href="https://cinelogv2.vercel.app" target="_blank" rel="noreferrer">Explore <Sparkles size={12} /></a>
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

    <!-- Part C — Febbox cookie.
         FEBBOX GATING: the entire section (heading, hint, saved-cookie row,
         form) renders ONLY when the `showbox-online` scraper is enabled in the
         admin DirectStream page. When the scraper is off, nothing renders here
         — no heading, no hint, no saved-cookie row. The server load also
         auto-clears any previously saved cookie when the scraper is off, so
         re-enabling shows no saved cookie (it was cleared). -->
    {#if data.febboxAvailable}
      <section class="settings-section" id="febbox" aria-labelledby="febbox-title">
        <h2 id="febbox-title">Febbox</h2>
        <p class="section-hint">Paste the cookie from a logged-in febbox.com session. It is stored only for your account and never logged.</p>
        {#if isAuthenticated}
          {#if data.febboxCookie?.saved}
            <div class="febbox-saved">
              <span class="febbox-preview"><Check size={13} /> Cookie saved: <code>{data.febboxCookie.preview}</code></span>
              <form method="POST" action="?/clearFebboxCookie" use:enhance>
                <button type="submit" class="febbox-clear-btn"><Trash2 size={13} /> Clear</button>
              </form>
            </div>
          {:else}
            <form method="POST" action="?/saveFebboxCookie" use:enhance class="febbox-form">
              <input type="password" name="febbox_cookie" placeholder="Paste Febbox cookie…" class="febbox-input" autocomplete="off" />
              <button type="submit" class="febbox-save-btn"><Check size={13} /> Save</button>
            </form>
          {/if}
        {:else}
          <p class="section-hint">Guests: the cookie is saved on this device only (localStorage key <code>mavero:febbox-cookie</code>).</p>
          <form onsubmit={(e) => { e.preventDefault(); const input = (e.currentTarget as HTMLFormElement).querySelector('input') as HTMLInputElement; const val = input.value.trim(); if (val) { localStorage.setItem('mavero:febbox-cookie', val); input.value = ''; } }} class="febbox-form">
            <input type="password" placeholder="Paste Febbox cookie…" class="febbox-input" autocomplete="off" />
            <button type="submit" class="febbox-save-btn"><Check size={13} /> Save to this device</button>
          </form>
          {#if typeof localStorage !== 'undefined' && localStorage.getItem('mavero:febbox-cookie')}
            <div class="febbox-saved">
              <span class="febbox-preview"><Check size={13} /> Cookie saved on this device</span>
              <button type="button" class="febbox-clear-btn" onclick={() => localStorage.removeItem('mavero:febbox-cookie')}><Trash2 size={13} /> Clear</button>
            </div>
          {/if}
        {/if}
      </section>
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
  .identity-copy h1 {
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
  .identity-meta {
    display: inline-flex; align-items: center; gap: 6px;
    margin: 6px 0 0;
    color: var(--color-text-muted);
    font-size: .58rem; font-weight: 700;
    letter-spacing: .08em; text-transform: uppercase;
  }
  .identity-meta > span {
    width: 6px; height: 6px; border-radius: 50%;
    background: var(--color-warning);
    flex: 0 0 auto;
  }
  .identity-meta > span.online { background: var(--color-primary); box-shadow: 0 0 0 3px rgba(255, 255, 255,.18); }
  .identity-meta > span.syncing { background: var(--color-text-muted); animation: pulse 1.6s ease-in-out infinite; }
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
    color: var(--color-warning);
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

  /* ── CineLog compact strip ── */
  .cinelog-strip {
    display: flex; align-items: center; justify-content: space-between; gap: 12px;
    margin-top: 12px;
    padding: 12px 14px;
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-md);
    background:
      radial-gradient(circle at 0% 0%, var(--color-secondary-soft), transparent 55%),
      var(--color-surface);
  }
  .cinelog-eyebrow {
    display: inline-flex; align-items: center; gap: 5px;
    color: var(--color-secondary);
    font-size: .56rem; font-weight: 700;
    letter-spacing: .1em; text-transform: uppercase;
  }
  .cinelog-copy p {
    margin: 4px 0 0;
    color: var(--color-text-muted);
    font-size: .72rem; line-height: 1.45;
  }
  .cinelog-cta {
    display: inline-flex; align-items: center; gap: 5px;
    flex: 0 0 auto;
    min-height: 38px;
    padding: 0 14px;
    border: 1px solid var(--color-border-strong);
    border-radius: 999px;
    color: var(--color-text);
    background: var(--color-primary-soft);
    font-size: .72rem; font-weight: 700;
    text-decoration: none;
    transition: background var(--motion-fast) var(--ease-out), border-color var(--motion-fast) var(--ease-out), box-shadow var(--motion-fast) var(--ease-out);
  }
  .cinelog-cta:hover { background: var(--color-primary-soft); border-color: var(--color-primary-border); box-shadow: var(--glow-primary); }
  .cinelog-cta:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }

  /* ── Sign out (current device's session card action — Phase 3) ── */
  .signout-btn {
    display: inline-flex; align-items: center; gap: 6px;
    min-height: 32px; padding: 0 12px;
    border: 1px solid rgba(255,194,71,.3); border-radius: 999px;
    color: var(--color-warning); background: transparent;
    font: inherit; font-size: .64rem; font-weight: 700; cursor: pointer;
    transition: background var(--motion-fast) var(--ease-out), border-color var(--motion-fast) var(--ease-out), color var(--motion-fast) var(--ease-out);
  }
  .signout-btn:hover:not(:disabled) { background: rgba(255,194,71,.1); border-color: rgba(255,194,71,.55); color: #ffd17a; }
  .signout-btn:active { transform: scale(.98); }
  .signout-btn:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }

  .signout-btn:disabled { opacity: .5; cursor: not-allowed; }

  .danger-zone {
    margin-top: 12px;
    padding: 13px 14px 15px;
    border: 1px solid rgba(255,194,71,.22);
    border-radius: var(--radius-md);
    background: rgba(255,194,71,.025);
  }
  .danger-icon { color: var(--color-warning); }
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
    border: 1px solid rgba(255,194,71,.35);
    border-radius: 999px;
    color: var(--color-warning);
    background: rgba(255,194,71,.05);
    font: inherit;
    font-size: .72rem; font-weight: 700;
    cursor: pointer;
    transition: background var(--motion-fast) var(--ease-out), border-color var(--motion-fast) var(--ease-out), color var(--motion-fast) var(--ease-out);
  }
  .delete-account-btn:hover:not(:disabled) { background: rgba(255,194,71,.12); border-color: rgba(255,194,71,.55); color: #ffd17a; }
  .delete-account-btn:disabled { opacity: .5; cursor: not-allowed; }
  .delete-account-btn:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }

  .global-note { margin-top: 12px; }

  .delete-confirm-label {
    display: block; color: var(--color-text-muted);
    font-size: .72rem; font-weight: 700;
  }
  .delete-confirm-label code {
    color: var(--color-warning);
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
  .dialog-error { margin: 12px 0 0; color: var(--color-warning); font-size: .72rem; line-height: 1.45; }

  /* ── Responsive ── */
  @media (max-width: 560px) {
    .password-fields { grid-template-columns: 1fr; }
  }
  @media (min-width: 900px) {
    .settings-top { padding-top: 26px; }
    .avatar { width: 52px; height: 52px; font-size: 1.02rem; }
    .identity-copy h1 { font-size: 1.26rem; }
    .settings-section { padding: 15px 18px 17px; }
  }
  /* Large desktop / TV — wider body so the sectioned form layout has room. */
  @media (min-width: 1900px) {
    .settings-body { width: min(1100px, calc(100% - 2 * var(--a-gutter))); }
    .top-inner { width: min(1100px, 100%); }
  }
  @media (prefers-reduced-motion: reduce) {
    .sign-in-cta, .secondary-cta, .toggle-switch i, .toggle-switch i::after, .signout-btn, .delete-account-btn, .cinelog-cta, .identity-meta > span.syncing { transition: none; animation: none; }
  }

  /* ── Device sessions (Phase 2) ── */
  .sessions-loading { display: flex; align-items: center; gap: 8px; padding: 16px 0; color: var(--color-text-muted); font-size: .76rem; }
  .sessions-loading :global(svg.spin) { animation: spin 1s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  .sessions-error { display: flex; align-items: center; gap: 10px; padding: 12px 0; color: var(--color-warning); font-size: .74rem; }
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

  /* Part C — Febbox cookie section */
  .febbox-form { display: flex; gap: 8px; margin-top: 12px; }
  .febbox-input { flex: 1; padding: 8px 12px; border: 1px solid var(--color-border-strong); border-radius: 8px; font: inherit; font-size: .8rem; }
  .febbox-save-btn { display: inline-flex; align-items: center; gap: 6px; padding: 0 16px; border: 1px solid var(--color-primary-border); border-radius: 8px; background: var(--color-primary); color: #050708; font: inherit; font-size: .76rem; font-weight: 700; cursor: pointer; }
  .febbox-clear-btn { display: inline-flex; align-items: center; gap: 6px; padding: 0 14px; border: 1px solid var(--color-border-strong); border-radius: 8px; background: transparent; color: var(--color-danger, #ff4d6d); font: inherit; font-size: .76rem; font-weight: 600; cursor: pointer; }
  .febbox-saved { display: flex; align-items: center; justify-content: space-between; margin-top: 12px; padding: 10px 14px; background: var(--color-surface-elevated); border-radius: 8px; }
  .febbox-preview { display: inline-flex; align-items: center; gap: 6px; font-size: .8rem; }
  .febbox-preview code { font-family: monospace; font-size: .76rem; color: var(--color-text-muted); }
</style>
