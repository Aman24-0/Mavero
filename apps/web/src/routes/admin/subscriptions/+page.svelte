<script lang="ts">
  /**
   * /admin/subscriptions — ad-free subscription list + activate/cancel.
   * How the owner tests ads-off today (NO payment gateway).
   */
  import AdminAppShell from '$lib/components/admin2/AdminAppShell.svelte';
  import { unwrapAction } from '$lib/shared/action-response';
  import { invalidateAll } from '$app/navigation';
  import { CheckCircle2, XCircle } from 'lucide-svelte';
  import type { PageData, ActionData } from './$types';

  let { data, form }: { data: PageData; form: ActionData } = $props();

  let notice = $state('');
  let errorMsg = $state('');
  $effect(() => {
    if (form?.ok) { notice = form.message ?? ''; errorMsg = ''; }
    else if (form?.message) { errorMsg = form.message; notice = ''; }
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
  function statusClass(status: string): string {
    if (status === 'active') return 'ok';
    if (status === 'expired') return 'mute';
    return 'warn';
  }
</script>

<svelte:head><title>Ad-free subscriptions — Mavero Admin</title><meta name="robots" content="noindex,nofollow" /></svelte:head>

<AdminAppShell active="subscriptions">
  <div class="mav-page-bar">
    <p class="mav-lead">Activate 30 days for a user to test ads-off (no payment gateway yet).</p>
  </div>

  {#if notice}<div class="mav-notice">{notice}</div>{/if}
  {#if errorMsg}<div class="mav-error">{errorMsg}</div>{/if}

  <div class="mav-card">
    <div class="mav-card-h">
      <h2>Ad-free subscriptions</h2>
      <span class="mav-sub">{data.subscriptions.length} entries</span>
    </div>
    <div class="mav-table">
      <div class="mav-thead">
        <span>Email</span>
        <span>Status</span>
        <span>Expires</span>
        <span>Amount</span>
        <span></span>
      </div>
      {#each data.subscriptions as sub (sub.user_id)}
        <div class="mav-trow">
          <span class="mav-tcol-email">{sub.email ?? sub.user_id.slice(0, 8) + '…'}</span>
          <span class="mav-chip {statusClass(sub.status)}">{sub.status}</span>
          <span class="mav-tcol-date">{fmtDate(sub.expires_at)}</span>
          <span class="mav-mono">₹{(sub.amount_paise / 100).toFixed(0)}</span>
          <span class="mav-tcol-actions">
            <button class="mav-pill small" onclick={() => activate(sub.user_id)} disabled={sub.status === 'active'}>
              <CheckCircle2 size={13} /> Activate 30d
            </button>
            <button class="mav-pill small danger" onclick={() => cancel(sub.user_id)} disabled={sub.status !== 'active'}>
              <XCircle size={13} /> Cancel
            </button>
          </span>
        </div>
      {/each}
      {#if data.subscriptions.length === 0}
        <div class="mav-empty">No subscriptions yet. Activate a user to test ads-off.</div>
      {/if}
    </div>
  </div>
</AdminAppShell>

<style>
  .mav-page-bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
  .mav-lead { font-size: 12.5px; color: var(--a2-text-muted); margin: 0; }
  .mav-notice { padding: 10px 14px; background: var(--a2-green-soft); border: 1px solid var(--a2-green-border); border-radius: 11px; color: var(--a2-green); font-size: 12.5px; margin-bottom: 12px; }
  .mav-error { padding: 10px 14px; background: var(--a2-red-soft); border: 1px solid var(--a2-red-border); border-radius: 11px; color: var(--a2-red); font-size: 12.5px; margin-bottom: 12px; }
  .mav-card { background: linear-gradient(180deg, var(--a2-surface-1), var(--a2-bg-2)); border: 1px solid var(--a2-border); border-radius: 16px; padding: 16px; }
  .mav-card-h { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 14px; }
  .mav-card-h h2 { font-size: 14px; font-weight: 600; margin: 0; color: var(--a2-text); }
  .mav-sub { font-size: 11.5px; color: var(--a2-text-dim); }
  .mav-table { display: flex; flex-direction: column; gap: 6px; }
  .mav-thead, .mav-trow { display: grid; grid-template-columns: 1.6fr 0.7fr 0.9fr 0.6fr 1.2fr; gap: 10px; align-items: center; padding: 10px 12px; border-radius: 11px; }
  .mav-thead { font-family: var(--a2-font-mono); font-size: 9.5px; letter-spacing: 0.12em; text-transform: uppercase; color: var(--a2-text-dim); }
  .mav-trow { background: var(--a2-surface-1); border: 1px solid var(--a2-border); font-size: 12.5px; color: var(--a2-text); }
  .mav-trow:hover { border-color: var(--a2-border-strong); background: var(--a2-surface-2); }
  .mav-tcol-email { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .mav-tcol-date { font-size: 11px; color: var(--a2-text-dim); }
  .mav-mono { font-family: var(--a2-font-mono); font-size: 11px; color: var(--a2-text-muted); }
  .mav-chip { font-family: var(--a2-font-mono); font-size: 9px; letter-spacing: 0.1em; text-transform: uppercase; padding: 3px 8px; border-radius: 6px; font-weight: 600; }
  .mav-chip.ok { background: rgba(52, 211, 153, 0.15); color: #6ee7b7; }
  .mav-chip.warn { background: rgba(251, 146, 60, 0.16); color: #fdba74; }
  .mav-chip.mute { background: rgba(255, 246, 235, 0.06); color: var(--a2-text-dim); }
  .mav-tcol-actions { display: flex; gap: 6px; }
  .mav-pill { display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 11px; border-radius: 9px; background: var(--a2-surface-2); border: 1px solid var(--a2-border-strong); font-size: 11.5px; font-weight: 500; color: var(--a2-text); cursor: pointer; transition: all 0.15s; }
  .mav-pill.small { height: 30px; padding: 0 10px; font-size: 11px; }
  .mav-pill:hover { background: var(--a2-surface-3); }
  .mav-pill:disabled { opacity: 0.4; cursor: default; }
  .mav-pill.danger { color: var(--a2-red); border-color: rgba(248, 113, 113, 0.3); }
  .mav-empty { text-align: center; padding: 32px; color: var(--a2-text-dim); font-size: 13px; }
  @media (max-width: 640px) { .mav-thead, .mav-trow { grid-template-columns: 1fr; gap: 4px; } .mav-thead { display: none; } }
</style>
