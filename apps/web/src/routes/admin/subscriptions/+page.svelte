<script lang="ts">
  /**
   * /admin/subscriptions — ad-free subscription management.
   * How the owner tests ads-off today (NO payment gateway). Every user
   * appears (LEFT JOIN); a search box filters by email.
   */
  import AdminAppShell from '$lib/components/admin2/AdminAppShell.svelte';
  import { unwrapAction } from '$lib/shared/action-response';
  import { invalidateAll } from '$app/navigation';
  import { CheckCircle2, XCircle, Search } from 'lucide-svelte';
  import type { PageData, ActionData } from './$types';

  let { data, form }: { data: PageData; form: ActionData } = $props();

  let notice = $state('');
  let errorMsg = $state('');
  $effect(() => {
    if (form?.ok) { notice = form.message ?? ''; errorMsg = ''; }
    else if (form?.message) { errorMsg = form.message; notice = ''; }
  });

  // Search box (email) + the "Online only" filter.
  let searchQuery = $state('');
  let onlineOnly = $state(false);
  const filteredUsers = $derived.by(() => {
    const q = searchQuery.trim().toLowerCase();
    return data.users.filter((u) => {
      if (onlineOnly && !data.presence[u.user_id]?.online) return false;
      if (!q) return true;
      return (u.email ?? '').toLowerCase().includes(q);
    });
  });
  const onlineCount = $derived(data.users.filter((u) => data.presence[u.user_id]?.online).length);

  // Presence text: "Online now" or "Last seen 5 min ago / 28 Dec, 9:12 pm".
  function fmtSeen(iso: string | null | undefined): string {
    if (!iso) return 'Never seen';
    const ts = Date.parse(iso);
    if (!Number.isFinite(ts)) return 'Never seen';
    const diffMs = Date.now() - ts;
    if (diffMs < 60_000) return 'just now';
    if (diffMs < 60 * 60_000) return `${Math.floor(diffMs / 60_000)} min ago`;
    if (diffMs < 24 * 60 * 60_000) return `${Math.floor(diffMs / 3_600_000)} h ago`;
    try {
      return new Date(ts).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: 'numeric', minute: '2-digit' });
    } catch {
      return iso;
    }
  }

  // Keep the presence fresh while the admin page stays open (30s, visible
  // tab only). invalidateAll re-runs the server load — last_seen_at is read
  // again, so the dots update without a manual reload.
  $effect(() => {
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      void invalidateAll();
    }, 30_000);
    return () => clearInterval(timer);
  });

  async function activate(userId: string) {
    const fd = new FormData();
    fd.set('user_id', userId);
    const res = await fetch('?/activate', { method: 'POST', body: fd });
    const { ok, message } = await unwrapAction(res);
    if (ok) { notice = message ?? 'Activated.'; void invalidateAll(); }
    else { errorMsg = message ?? 'Failed.'; }
  }
  async function cancel(userId: string) {
    const fd = new FormData();
    fd.set('user_id', userId);
    const res = await fetch('?/cancel', { method: 'POST', body: fd });
    const { ok, message } = await unwrapAction(res);
    if (ok) { notice = message ?? 'Cancelled.'; void invalidateAll(); }
    else { errorMsg = message ?? 'Failed.'; }
  }

  function fmtDate(iso: string | null): string {
    if (!iso) return '—';
    try { return new Date(iso).toLocaleDateString(); } catch { return iso; }
  }
  function statusClass(status: string | null): string {
    if (status === 'active') return 'ok';
    if (status === 'expired') return 'mute';
    if (status === 'pending') return 'warn';
    return 'none';
  }
  function statusLabel(status: string | null): string {
    return status ?? 'none';
  }
</script>

<svelte:head><title>Ad-free subscriptions — Mavero Admin</title><meta name="robots" content="noindex,nofollow" /></svelte:head>

<AdminAppShell active="subscriptions">
  <div class="mav-page-bar">
    <p class="mav-lead">Activate 30 days for any user to test ads-off (no payment gateway yet).</p>
  </div>

  {#if notice}<div class="mav-notice">{notice}</div>{/if}
  {#if errorMsg}<div class="mav-error">{errorMsg}</div>{/if}

  <div class="mav-search-wrap">
    <Search size={15} />
    <input class="mav-search" type="search" placeholder="Search by email…" bind:value={searchQuery} />
    <span class="mav-count">{filteredUsers.length} of {data.users.length}</span>
  </div>

  <div class="mav-presence-bar">
    <span class="mav-online-count"><i class="mav-dot online" aria-hidden="true"></i>{onlineCount} online now</span>
    <button class="mav-pill small" class:on={onlineOnly} onclick={() => (onlineOnly = !onlineOnly)} aria-pressed={onlineOnly}>
      Online only
    </button>
  </div>

  <div class="mav-card">
    <div class="mav-card-h">
      <h2>Users</h2>
      <span class="mav-sub">{data.users.length} total</span>
    </div>
    <div class="mav-table">
      <div class="mav-thead">
        <span>Email</span>
        <span>Status</span>
        <span>Expires</span>
        <span>Joined</span>
        <span></span>
      </div>
      {#each filteredUsers as user (user.user_id)}
        <div class="mav-trow">
          <span class="mav-tcol-user">
            <span class="mav-tcol-email">{user.email ?? user.user_id.slice(0, 8) + '…'}</span>
            {@const presence = data.presence[user.user_id]}
            <span class="mav-presence" class:online={presence?.online}>
              <i class="mav-dot" class:online={presence?.online} aria-hidden="true"></i>
              {presence?.online ? 'Online now' : presence?.lastSeenAt ? `Last seen ${fmtSeen(presence.lastSeenAt)}` : 'Never seen'}
            </span>
          </span>
          <span class="mav-chip {statusClass(user.status)}">{statusLabel(user.status)}</span>
          <span class="mav-tcol-date">{fmtDate(user.expires_at)}</span>
          <span class="mav-tcol-date">{fmtDate(user.created_at)}</span>
          <span class="mav-tcol-actions">
            <button class="mav-pill small" onclick={() => activate(user.user_id)} disabled={user.status === 'active'}>
              <CheckCircle2 size={13} /> Activate 30d
            </button>
            <button class="mav-pill small danger" onclick={() => cancel(user.user_id)} disabled={user.status !== 'active'}>
              <XCircle size={13} /> Cancel
            </button>
          </span>
        </div>
      {/each}
      {#if filteredUsers.length === 0}
        <div class="mav-empty">{#if searchQuery}No users match "{searchQuery}".{:else}No users found.{/if}</div>
      {/if}
    </div>
  </div>
</AdminAppShell>

<style>
  .mav-page-bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
  .mav-lead { font-size: 12.5px; color: var(--a2-text-muted); margin: 0; }
  .mav-notice { padding: 10px 14px; background: var(--a2-green-soft); border: 1px solid var(--a2-green-border); border-radius: 11px; color: var(--a2-green); font-size: 12.5px; margin-bottom: 12px; }
  .mav-error { padding: 10px 14px; background: var(--a2-red-soft); border: 1px solid var(--a2-red-border); border-radius: 11px; color: var(--a2-red); font-size: 12.5px; margin-bottom: 12px; }
  .mav-search-wrap { display: flex; align-items: center; gap: 10px; padding: 0 4px 14px; color: var(--a2-text-muted); }
  .mav-search { flex: 1; height: 40px; border-radius: 11px; background: var(--a2-surface-1); border: 1px solid var(--a2-border-strong); color: var(--a2-text); padding: 0 13px; font: inherit; font-size: 13.5px; outline: none; transition: border-color 0.15s; }
  .mav-search:focus { border-color: var(--a2-amber); box-shadow: 0 0 0 3px var(--a2-amber-soft); }
  .mav-count { font-family: var(--a2-font-mono); font-size: 11px; color: var(--a2-text-dim); flex-shrink: 0; }
  .mav-card { background: linear-gradient(180deg, var(--a2-surface-1), var(--a2-bg-2)); border: 1px solid var(--a2-border); border-radius: 16px; padding: 16px; }
  .mav-card-h { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 14px; }
  .mav-card-h h2 { font-size: 14px; font-weight: 600; margin: 0; color: var(--a2-text); }
  .mav-sub { font-size: 11.5px; color: var(--a2-text-dim); }
  .mav-table { display: flex; flex-direction: column; gap: 6px; }
  .mav-thead, .mav-trow { display: grid; grid-template-columns: 1.6fr 0.7fr 0.9fr 0.9fr 1.3fr; gap: 10px; align-items: center; padding: 10px 12px; border-radius: 11px; }
  .mav-thead { font-family: var(--a2-font-mono); font-size: 9.5px; letter-spacing: 0.12em; text-transform: uppercase; color: var(--a2-text-dim); }
  .mav-trow { background: var(--a2-surface-1); border: 1px solid var(--a2-border); font-size: 12.5px; color: var(--a2-text); }
  .mav-trow:hover { border-color: var(--a2-border-strong); background: var(--a2-surface-2); }
  .mav-tcol-user { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  .mav-tcol-email { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .mav-presence { display: inline-flex; align-items: center; gap: 6px; font-size: 10.5px; color: var(--a2-text-dim); white-space: nowrap; }
  .mav-presence.online { color: #6ee7b7; font-weight: 600; }
  .mav-dot { display: inline-block; width: 7px; height: 7px; border-radius: 50%; background: var(--a2-text-dim); opacity: 0.5; flex: 0 0 auto; }
  .mav-dot.online { background: #34d399; opacity: 1; box-shadow: 0 0 8px rgba(52, 211, 153, 0.7); }
  .mav-presence-bar { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 0 4px 12px; }
  .mav-online-count { display: inline-flex; align-items: center; gap: 7px; font-size: 12px; color: var(--a2-text); font-weight: 600; }
  .mav-pill.on { background: rgba(52, 211, 153, 0.16); border-color: rgba(52, 211, 153, 0.45); color: #6ee7b7; }
  .mav-tcol-date { font-size: 11px; color: var(--a2-text-dim); }
  .mav-chip { font-family: var(--a2-font-mono); font-size: 9px; letter-spacing: 0.1em; text-transform: uppercase; padding: 3px 8px; border-radius: 6px; font-weight: 600; }
  .mav-chip.ok { background: rgba(52, 211, 153, 0.15); color: #6ee7b7; }
  .mav-chip.warn { background: rgba(251, 146, 60, 0.16); color: #fdba74; }
  .mav-chip.mute { background: rgba(255, 246, 235, 0.06); color: var(--a2-text-dim); }
  .mav-chip.none { background: rgba(255, 246, 235, 0.04); color: var(--a2-text-dim); opacity: 0.6; }
  .mav-tcol-actions { display: flex; gap: 6px; }
  .mav-pill { display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 11px; border-radius: 9px; background: var(--a2-surface-2); border: 1px solid var(--a2-border-strong); font-size: 11.5px; font-weight: 500; color: var(--a2-text); cursor: pointer; transition: all 0.15s; }
  .mav-pill.small { height: 30px; padding: 0 10px; font-size: 11px; }
  .mav-pill:hover { background: var(--a2-surface-3); }
  .mav-pill:disabled { opacity: 0.4; cursor: default; }
  .mav-pill.danger { color: var(--a2-red); border-color: rgba(248, 113, 113, 0.3); }
  .mav-empty { text-align: center; padding: 32px; color: var(--a2-text-dim); font-size: 13px; }
  @media (max-width: 640px) { .mav-thead, .mav-trow { grid-template-columns: 1fr; gap: 4px; } .mav-thead { display: none; } }
</style>
