<script lang="ts">
  import { Bookmark, LogOut, Settings, Shield, X } from 'lucide-svelte';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { getSyncStatus, type SyncStatus } from '$lib/client/progress/cloud';
  import { haptic } from '$lib/client/haptics';
  import { track } from '$lib/client/analytics/track';
  import ConfirmDialog from '$components/ConfirmDialog.svelte';

  // Navigation & Settings Redesign, Phase 3 — the compact Account sheet.
  //
  // A WhatsApp-overflow-style sheet opened from the header account
  // control. Per the plan (Phase 3, extended by the Live TV IA change
  // and the 2026-12 account-sheet pass) it contains:
  //   1. A compact identity block (display name, email, cloud sync status)
  //   2. Library
  //   3. Settings
  //   4. (admins only) Admin panel
  //   5. A "Join" social block (Telegram / Discord — outside the <nav>)
  //   6. (authenticated only) Sign out
  //
  // Contracts:
  //   COMPACT     — much smaller than the Settings page; no sections,
  //                 no forms, no device list.
  //   DISMISSIBLE — close button, backdrop click, Escape.
  //   KEYBOARD    — role="dialog" + aria-modal, focus moves into the
  //                 sheet on open, Tab is trapped inside, focus is
  //                 restored to the trigger on close (the trigger is
  //                 refocused by AppShell's onClose via the saved
  //                 previously-focused element).
  //   POSITION — mobile (≤640px): bottom sheet above the nav pill
  //                 with safe-area bottom padding; larger viewports:
  //                 anchored ABOVE/NEAR the Account control that opened it
  //                 (the sidebar chip on desktop, the bottom-pill entry on
  //                 tablet). 2026-11 pass-4 fix (real web bug, visible on
  //                 laptop AND TV browser): the sheet used to park at a
  //                 fixed top-right corner on every viewport ≥641px —
  //                 disconnected from the control that opened it. The sheet
  //                 now measures its own height after mount and anchors
  //                 above the trigger (falls below it near the screen top,
  //                 centres when neither fits). When no visible anchor is
  //                 provided it centres — never the detached top-right
  //                 corner. Engine-safe positioning: computed px only, no
  //                 transform/centering shorthand.
  //   MOTION      — one subtle entry animation, disabled entirely under
  //                 prefers-reduced-motion.
  //
  // HISTORY CONTRACT (Explorer redesign, Change 3): Upcoming, My List and
  // Settings are independent destinations — Back from any must land on
  // whatever preceded the account surfaces, never on another one. Opening
  // the sheet while ALREADY on /upcoming, /library or /settings and
  // choosing another entry therefore navigates with replaceState (the
  // current account-surface entry is replaced, not stacked) — so
  //   Discover → Account → My List → Account → Settings → Back = Discover.
  // From any non-account surface the entries keep normal push navigation
  // — Discover → Account → My List → Back = Discover. The sheet itself
  // never created history entries (it is an overlay), so no global
  // history manipulation is involved.

  let {
    open = false,
    onClose,
    user = null,
    isAuthenticated = false,
    isAdmin = false,
    telegramUrl = null,
    discordUrl = null,
    anchorEl = null
  }: {
    open?: boolean;
    onClose: () => void;
    user?: { id: string; email?: string | null; displayName?: string | null } | null;
    isAuthenticated?: boolean;
    /** Server-derived admin capability (+layout.server.ts → AppShell).
     *  Gates ONLY the "Admin panel" menu row; the /admin route keeps its
     *  own server-side requireAdmin guard as the real boundary. */
    isAdmin?: boolean;
    telegramUrl?: string | null;
    discordUrl?: string | null;
    /** The control that opened the sheet (sidebar chip / bottom-pill
     *  Account button). The sheet anchors ABOVE this control on viewports
     *  ≥641px; omitted/hidden anchors fall back to a centred popover. */
    anchorEl?: HTMLElement | null;
  } = $props();

  let sheetElement: HTMLElement | undefined = $state();
  let closeButton: HTMLButtonElement | undefined = $state();
  let previouslyFocused: HTMLElement | null = null;
  let syncStatus = $state<SyncStatus>('pending');
  // 2026-11 pass-4 fix (bug 9): computed anchor placement. sheetLeft/Top are
  // inline px (engine-safe); sheetPlaced gates visibility so the sheet never
  // flashes at the old top-right corner before the measurement lands.
  let sheetLeft = $state<number | null>(null);
  let sheetTop = $state<number | null>(null);
  let sheetPlaced = $state(false);
  const SHEET_WIDTH = 304;
  const SHEET_MARGIN = 12;

  const accountName = $derived(user?.displayName ?? (user?.email ? user.email.split('@')[0] : 'Guest'));
  const initials = $derived((() => {
    const name = accountName;
    if (!name) return '·';
    const parts = name.trim().split(/\s+/);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return name.slice(0, 2).toUpperCase();
  })());

  const syncLabel = $derived(
    isAuthenticated
      ? ({ synced: 'Synced', syncing: 'Syncing…', pending: 'Sync pending', offline: 'Offline · local', error: 'Sync will retry' } satisfies Record<SyncStatus, string>)[syncStatus]
      : 'Guest · local library'
  );

  // Compact sync status — read from the existing cloud module state (no
  // network roundtrip; syncAuthenticatedState already ran on mount for
  // library-aware routes).
  $effect(() => {
    if (open) {
      try { syncStatus = getSyncStatus(); } catch { /* status stays pending */ }
      previouslyFocused = (document.activeElement as HTMLElement | null) ?? null;
      // Scroll lock (same pattern as the admin sheet).
      document.documentElement.setAttribute('data-account-sheet-open', '');
      // Move focus into the sheet after it mounts.
      requestAnimationFrame(() => closeButton?.focus());
      // ---- anchored placement (bug 9) ----
      // ALL rects are read in VISUAL px (getBoundingClientRect). Under the
      // TV build's body zoom the engine scales CSS lengths at render time,
      // so a visual target must be divided by the zoom factor to get the
      // CSS px the inline style needs (zoom = 1 on the web — identity).
      sheetLeft = null;
      sheetTop = null;
      sheetPlaced = false;
      try {
        const bodyStyle = getComputedStyle(document.body);
        const zoomRaw = parseFloat(bodyStyle.zoom || '1');
        const zoom = Number.isFinite(zoomRaw) && zoomRaw > 0 ? zoomRaw : 1;
        const vw = window.innerWidth;
        const trigger = anchorEl && anchorEl.offsetParent ? anchorEl : null;
        const anchored = Boolean(trigger) && vw >= 641; // ≤640px keeps the bottom sheet
        const widthVisual = Math.min(SHEET_WIDTH * zoom, vw - SHEET_MARGIN * 2);
        if (vw >= 641) {
          if (trigger) {
            const t = trigger.getBoundingClientRect();
            const leftVisual = Math.min(
              Math.max(SHEET_MARGIN, t.left + t.width / 2 - widthVisual / 2),
              Math.max(SHEET_MARGIN, vw - SHEET_MARGIN - widthVisual)
            );
            sheetLeft = Math.round(leftVisual / zoom);
          } else {
            sheetLeft = Math.round(Math.max(SHEET_MARGIN, (vw - widthVisual) / 2) / zoom);
          }
        }
        requestAnimationFrame(() => {
          if (!sheetElement) {
            sheetPlaced = true;
            return;
          }
          const heightVisual = sheetElement.getBoundingClientRect().height;
          const vh = window.innerHeight;
          let topVisual: number;
          if (anchored && trigger) {
            const t = trigger.getBoundingClientRect();
            const above = t.top - 10 - heightVisual;
            if (above >= SHEET_MARGIN) {
              topVisual = above; // the preferred spot: anchored ABOVE the control
            } else {
              const below = t.bottom + 10;
              topVisual = below + heightVisual <= vh - SHEET_MARGIN ? below : Math.max(SHEET_MARGIN, (vh - heightVisual) / 2 - 24);
            }
          } else {
            topVisual = Math.max(64, (vh - heightVisual) / 2 - 24);
          }
          sheetTop = Math.round(Math.max(SHEET_MARGIN, Math.min(topVisual, Math.max(SHEET_MARGIN, vh - heightVisual - SHEET_MARGIN))) / zoom);
          sheetPlaced = true;
        });
      } catch {
        sheetPlaced = true; // measurement failure → the CSS default position
      }
    } else {
      document.documentElement.removeAttribute('data-account-sheet-open');
      sheetLeft = null;
      sheetTop = null;
      sheetPlaced = false;
    }
  });

  // LIVE sync status — the cloud module dispatches a 'mavero:sync-status'
  // CustomEvent on EVERY status change (setSyncStatus in
  // $lib/client/progress/cloud.ts). The sheet used to read getSyncStatus()
  // ONCE when it opened, so a status change while it stayed open (a
  // background sync finishing, an error settling) never showed. The open
  // effect above reads the current value; this subscription keeps the dot
  // live for as long as the sheet is open.
  $effect(() => {
    if (!open) return;
    const handleSyncStatus = (event: Event) => {
      const next = (event as CustomEvent<SyncStatus>).detail;
      if (next) syncStatus = next;
    };
    window.addEventListener('mavero:sync-status', handleSyncStatus);
    return () => window.removeEventListener('mavero:sync-status', handleSyncStatus);
  });

  $effect(() => {
    return () => {
      // Cleanup on unmount: remove the scroll lock and restore focus.
      document.documentElement.removeAttribute('data-account-sheet-open');
      // preventScroll — the same guard the Discover card sheet needed:
      // restoring focus must never scroll-jump the page underneath.
      if (previouslyFocused?.isConnected) previouslyFocused.focus({ preventScroll: true });
    };
  });

  function close() {
    // preventScroll — see the unmount cleanup above.
    if (previouslyFocused?.isConnected) previouslyFocused.focus({ preventScroll: true });
    onClose();
  }

  function handleKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key !== 'Tab' || !sheetElement) return;
    // Focus trap: cycle Tab within the sheet.
    const focusables = sheetElement.querySelectorAll<HTMLElement>('a[href], button:not([disabled])');
    if (focusables.length === 0) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  const ACCOUNT_SURFACES = ['/upcoming', '/library', '/settings'];

  function menuNavigate(event: MouseEvent, href: string) {
    haptic('light');
    close();
    // Change 3 history fix (LT-1): when the sheet is opened while already
    // on an account surface (Upcoming/My List/Settings), choosing another
    // entry REPLACES the current history entry instead of stacking — Back
    // from the destination then returns to whatever preceded the account
    // surfaces (Discover), and two account surfaces never coexist in the
    // history stack.
    if (ACCOUNT_SURFACES.includes(page.url.pathname)) {
      event.preventDefault();
      void goto(href, { replaceState: true });
    }
    // Otherwise the anchor's default push navigation is used — normal
    // SvelteKit client-side navigation, no history manipulation.
  }

  // ── Quick Sign out (authenticated users only) ────────────────────
  // The SAME flow as the Settings page: ConfirmDialog (same copy), then
  // track('logout') → POST /auth/sign-out (accept json, redirect follow)
  // → on success the sheet closes and the followed 303 lands the user on
  // /discover via a clean full-page replacement. Failures render inline
  // inside the dialog (same pattern as Settings' .dialog-error). The
  // guest state keeps the identity block's "Sign in to sync" link.
  let signoutOpen = $state(false);
  let signoutBusy = $state(false);
  let signoutError = $state('');

  function openSignout() {
    haptic('light');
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
    track('logout');
    try {
      const response = await fetch('/auth/sign-out', {
        method: 'POST',
        headers: { accept: 'application/json' },
        redirect: 'follow'
      });
      // A successful sign-out ends with a 303 redirect to /discover.
      // fetch follows it automatically; close the sheet, then navigate
      // via full page replacement so auth cookies are re-read in a
      // clean context.
      if (response.ok || response.redirected || (response.status >= 300 && response.status < 400)) {
        const target = response.redirected && response.url ? response.url : '/discover';
        signoutOpen = false;
        close();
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
</script>

{#if open}
  <!-- Backdrop: click to dismiss; the sheet handles Escape/Tab itself. -->
  <div class="sheet-backdrop" onclick={close} aria-hidden="true"></div>
  <div
    bind:this={sheetElement}
    class="account-sheet"
    role="dialog"
    aria-modal="true"
    aria-label="Account"
    tabindex="-1"
    style={sheetLeft !== null ? `left:${sheetLeft}px;right:auto;top:${sheetTop ?? 'auto'}px;visibility:${sheetPlaced ? 'visible' : 'hidden'};` : ''}
    onkeydown={handleKeydown}
  >
    <button class="sheet-close" type="button" bind:this={closeButton} onclick={close} aria-label="Close account sheet">
      <X size={15} />
    </button>

    <!-- Identity block: name + email + compact sync status -->
    <div class="sheet-identity">
      <div class="identity-avatar" aria-hidden="true">{initials}</div>
      <div class="identity-copy">
        <p class="identity-name">{accountName}</p>
        {#if user?.email}
          <p class="identity-email">{user.email}</p>
        {/if}
        <p class="identity-sync" class:online={isAuthenticated && syncStatus === 'synced'} aria-live="polite">
          <!-- Shared state → colour mapping (app.css --sync-* tokens), the
               SAME mapping the Settings identity header and the Library
               status chip use: synced → ok (green, glow) · syncing → busy
               (yellow, pulse) · pending → busy (yellow, steady) · error →
               red · offline → idle (grey) · guest → idle (grey). -->
          <span
            class="sync-dot"
            class:ok={isAuthenticated && syncStatus === 'synced'}
            class:syncing={isAuthenticated && syncStatus === 'syncing'}
            class:pending={isAuthenticated && syncStatus === 'pending'}
            class:error={isAuthenticated && syncStatus === 'error'}
            class:offline={isAuthenticated && syncStatus === 'offline'}
            aria-hidden="true"
          ></span>
          {syncLabel}
        </p>
        {#if !isAuthenticated}
          <a class="identity-signin" href="/auth/sign-in">Sign in to sync</a>
        {/if}
      </div>
    </div>

    <!-- 2026-12-02 — Upcoming left this sheet: it is a primary navigation
         destination now (Upcoming · Live TV · Discover · Search · Account).
         The sheet keeps Library + Settings. -->
    <nav class="sheet-menu" aria-label="Account menu">
      <a class="menu-row" href="/library" onclick={(event) => menuNavigate(event, '/library')}>
        <span class="menu-icon"><Bookmark size={17} /></span>
        <span class="menu-copy">
          <strong>Library</strong>
          <small>Your saved titles and watch progress</small>
        </span>
      </a>
      <a class="menu-row" href="/settings" onclick={(event) => menuNavigate(event, '/settings')}>
        <span class="menu-icon"><Settings size={17} /></span>
        <span class="menu-copy">
          <strong>Settings</strong>
          <small>Profile, security and devices</small>
        </span>
      </a>
      {#if isAdmin}
        <!-- Admin panel — rendered ONLY for server-derived admins
             (isAdminUser via +layout.server.ts → AppShell → this prop).
             Guests and non-admin accounts see nothing. This row is UI
             only; /admin keeps its own requireAdmin guard. -->
        <a class="menu-row" href="/admin" onclick={(event) => menuNavigate(event, '/admin')}>
          <span class="menu-icon"><Shield size={17} /></span>
          <span class="menu-copy">
            <strong>Admin panel</strong>
            <small>Integrations and platform overview</small>
          </span>
        </a>
      {/if}
    </nav>

    {#if telegramUrl || discordUrl}
      <!-- Social block — a SIBLING of the <nav> (the nav holds only
           navigation links). Compact cluster: a small "Join" caption
           beside the Telegram / Discord buttons, flex-start, small gap —
           the old space-between spread (label pinned to the left edge,
           buttons pinned to the right edge, dead space between) is gone.
           Same padding language as the menu rows. -->
      <div class="social-block">
        <span class="social-caption">Join</span>
        <div class="social-row-links">
          {#if telegramUrl}
            <a class="social-btn" href={telegramUrl} target="_blank" rel="noreferrer" aria-label="Join us on Telegram">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M9.78 18.65l.28-4.23 7.68-6.92c.34-.31-.07-.46-.52-.19L7.74 13.3 3.64 12c-.88-.25-.89-.86.2-1.3l15.97-6.16c.73-.33 1.43.18 1.15 1.3l-2.72 12.81c-.19.91-.74 1.13-1.5.71L12.6 16.3l-1.99 1.93c-.23.23-.42.42-.83.42z"/></svg>
              <span>Telegram</span>
            </a>
          {/if}
          {#if discordUrl}
            <a class="social-btn" href={discordUrl} target="_blank" rel="noreferrer" aria-label="Join our Discord">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M20.3 4.4A19.8 19.8 0 0 0 15.4 3c-.2.4-.4.9-.6 1.3a18.3 18.3 0 0 0-5.5 0C9.1 3.9 8.9 3.4 8.7 3a19.7 19.7 0 0 0-4.9 1.5C.6 9.1-.2 13.7.2 18.3A19.9 19.9 0 0 0 6.3 21c.4-.6.8-1.2 1.1-1.9-.6-.2-1.2-.5-1.7-.9l.4-.3a14.2 14.2 0 0 0 12.2 0l.4.3c-.5.4-1.1.7-1.7.9.3.7.7 1.3 1.1 1.9a19.8 19.8 0 0 0 6.1-2.7c.5-5.3-.8-9.8-2.5-13.9zM8.5 15.3c-1.2 0-2.2-1.1-2.2-2.4s1-2.4 2.2-2.4 2.2 1.1 2.2 2.4-1 2.4-2.2 2.4zm7 0c-1.2 0-2.2-1.1-2.2-2.4s1-2.4 2.2-2.4 2.2 1.1 2.2 2.4-1 2.4-2.2 2.4z"/></svg>
              <span>Discord</span>
            </a>
          {/if}
        </div>
      </div>
    {/if}

    {#if isAuthenticated}
      <!-- Quick Sign out — an ACTION row (not navigation), so it sits
           outside the <nav> but reads as the bottom entry of the menu,
           styled with the same menu-row language. -->
      <div class="signout-block">
        <button class="menu-row signout-row" type="button" onclick={openSignout}>
          <span class="menu-icon"><LogOut size={17} /></span>
          <span class="menu-copy">
            <strong>Sign out</strong>
            <small>End your session on this device</small>
          </span>
        </button>
      </div>
    {/if}
  </div>

  <!-- Sign out confirm — the same ConfirmDialog component and copy the
       Settings page uses. Rendered OUTSIDE .account-sheet so the sheet's
       Tab trap never sees the dialog's buttons (the dialog traps its own
       focus); failures render inline below the description. -->
  <ConfirmDialog
    open={signoutOpen}
    eyebrow="MAVERO / Sign out"
    title="Sign out?"
    description="Are you sure you want to sign out of Mavero?"
    primaryLabel={signoutBusy ? 'Signing out…' : 'Sign out'}
    primaryDisabled={signoutBusy}
    cancelDisabled={signoutBusy}
    onCancel={closeSignout}
    onPrimary={confirmSignout}
  >
    {#if signoutError}<p class="sheet-dialog-error" role="alert">{signoutError}</p>{/if}
  </ConfirmDialog>
{/if}

<style>
  .sheet-backdrop {
    position: fixed; inset: 0; z-index: 70;
    background: rgba(3, 5, 6, .62);
    backdrop-filter: blur(3px);
    -webkit-backdrop-filter: blur(3px);
  }

  .account-sheet {
    position: fixed; top: 76px; right: 22px; z-index: 80;
    width: 304px; box-sizing: border-box;
    padding: 16px 0 8px;
    border: 1px solid var(--color-border-strong);
    border-radius: 16px;
    background: rgba(10, 13, 16, .97);
    backdrop-filter: blur(22px);
    -webkit-backdrop-filter: blur(22px);
    box-shadow: 0 24px 60px rgba(0, 0, 0, .6), 0 0 0 1px rgba(255, 255, 255, .04);
    animation: sheet-pop 160ms cubic-bezier(.22, 1, .36, 1);
  }
  @keyframes sheet-pop {
    from { opacity: 0; transform: translateY(-6px) scale(.98); }
    to { opacity: 1; transform: none; }
  }

  .sheet-close {
    position: absolute; top: 10px; right: 10px;
    display: grid; place-items: center;
    width: 30px; height: 30px;
    border: 1px solid transparent; border-radius: 8px;
    color: var(--color-text-deep); background: transparent; cursor: pointer;
    transition: color var(--motion-fast), background var(--motion-fast);
  }
  .sheet-close:hover { color: var(--color-text); background: var(--color-surface-raised); }
  .sheet-close:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }

  /* ── Identity block ── */
  .sheet-identity {
    display: flex; align-items: center; gap: 12px;
    padding: 4px 16px 14px;
    border-bottom: 1px solid var(--color-border);
  }
  .identity-avatar {
    display: grid; place-items: center;
    width: 42px; height: 42px; flex-shrink: 0;
    border-radius: 13px;
    color: var(--color-primary);
    background: var(--color-primary-soft);
    border: 1px solid var(--color-primary-border);
    box-shadow: var(--glow-primary);
    font-size: .8rem; font-weight: 800; letter-spacing: .04em;
  }
  .identity-copy { min-width: 0; display: grid; gap: 2px; }
  .identity-name {
    margin: 0; color: var(--color-text);
    font-size: .86rem; font-weight: 700; line-height: 1.25;
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .identity-email {
    margin: 0; color: var(--color-text-muted);
    font-size: .68rem; line-height: 1.3;
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .identity-sync {
    display: inline-flex; align-items: center; gap: 6px; margin: 2px 0 0;
    color: var(--color-text-deep); font-size: .62rem; font-weight: 600;
  }
  .sync-dot {
    width: 6px; height: 6px; flex-shrink: 0; border-radius: 50%;
    background: var(--sync-idle);
  }
  .identity-sync.online { color: var(--color-primary); }
  /* State → colour mapping — identical to the Settings identity header
     and the Library status chip (see --sync-* tokens in app.css). */
  .sync-dot.ok { background: var(--sync-ok); box-shadow: 0 0 8px rgba(52, 211, 153, .5); }
  .sync-dot.syncing { background: var(--sync-busy); animation: pulse 1.6s ease-in-out infinite; }
  .sync-dot.pending { background: var(--sync-busy); }
  .sync-dot.error { background: var(--sync-error); }
  .sync-dot.offline { background: var(--sync-idle); }
  @keyframes pulse { 0%, 100% { opacity: .4; } 50% { opacity: 1; } }
  .identity-signin {
    margin-top: 4px; justify-self: start;
    color: var(--color-primary); font-size: .64rem; font-weight: 700;
    text-decoration: none; border-bottom: 1px solid transparent;
  }
  .identity-signin:hover { border-bottom-color: currentColor; }
  .identity-signin:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }

  /* ── Menu rows: the only three entries ── */
  .sheet-menu { display: grid; padding: 6px 8px 4px; }
  .menu-row {
    display: flex; align-items: center; gap: 12px;
    min-height: 52px; padding: 8px 10px;
    border: 1px solid transparent; border-radius: 12px;
    text-decoration: none;
    transition: background var(--motion-fast), border-color var(--motion-fast);
  }
  .menu-row:hover { background: var(--color-surface-raised); border-color: var(--color-border); }
  .menu-row:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 1px; }
  .menu-row:active { transform: scale(.985); }
  /* Social block (outside the <nav>): the "Join" caption and the
     Telegram / Discord buttons sit together in one tight flex-start
     cluster — no space-between spread. Same horizontal padding language
     as the menu rows (8px block margin + 10px inner padding = 18px). */
  .social-block {
    display: flex; align-items: center; gap: 10px;
    margin: 2px 8px 4px; padding: 8px 10px;
    min-height: 52px; box-sizing: border-box;
  }
  .social-caption {
    flex-shrink: 0;
    font-size: .62rem; font-weight: 700;
    color: var(--color-text-deep);
    text-transform: uppercase; letter-spacing: .08em;
  }
  .social-row-links { display: inline-flex; align-items: center; gap: 6px; }
  .social-btn { display: inline-flex; align-items: center; gap: 7px; padding: 8px 12px; border: 1px solid var(--color-border); border-radius: var(--radius-md, 10px); color: var(--color-text-muted); font-size: .72rem; font-weight: 600; text-decoration: none; background: var(--color-surface); transition: border-color 160ms ease, color 160ms ease; }
  .social-btn:hover { color: var(--color-text); border-color: var(--color-border-strong); }

  /* ── Sign out block — an action row outside the <nav>, styled with the
     menu-row language (the button reset mirrors the anchor defaults). ── */
  .signout-block { padding: 0 8px 6px; }
  .signout-row {
    width: 100%; text-align: left;
    font: inherit; color: inherit;
    background: transparent; cursor: pointer;
  }

  /* Inline error inside the sign-out ConfirmDialog (same pattern as the
     Settings page's .dialog-error). */
  .sheet-dialog-error { margin: 12px 0 0; color: var(--color-danger); font-size: .72rem; line-height: 1.45; }
  .menu-icon {
    display: grid; place-items: center;
    width: 34px; height: 34px; flex-shrink: 0;
    border-radius: 10px;
    color: var(--color-text-muted);
    background: var(--color-surface);
    border: 1px solid var(--color-border);
  }
  .menu-copy { display: grid; gap: 1px; min-width: 0; }
  .menu-copy strong { color: var(--color-text); font-size: .78rem; font-weight: 700; }
  .menu-copy small { color: var(--color-text-deep); font-size: .6rem; line-height: 1.35; }

  /* ── Mobile (≤640px): bottom sheet above the nav pill ── */
  @media (max-width: 640px) {
    .account-sheet {
      top: auto; right: 0; left: 0; bottom: 0;
      width: 100%;
      border-radius: 20px 20px 0 0;
      padding: 14px 0 calc(12px + env(safe-area-inset-bottom, 0px));
      animation: sheet-rise 200ms cubic-bezier(.22, 1, .36, 1);
    }
    @keyframes sheet-rise {
      from { opacity: 0; transform: translateY(24px); }
      to { opacity: 1; transform: none; }
    }
    .sheet-identity { padding: 4px 18px 14px; }
    .sheet-menu { padding: 6px 10px 4px; }
    .social-block { margin: 2px 10px 4px; min-height: 56px; }
    .signout-block { padding: 0 10px 6px; }
    /* Comfortable targets above the floating pill. */
    .menu-row { min-height: 56px; }
  }

  @media (prefers-reduced-motion: reduce) {
    .account-sheet { animation: none; }
    .sheet-close, .menu-row { transition: none; }
    .sync-dot.syncing { animation: none; }
  }
</style>
