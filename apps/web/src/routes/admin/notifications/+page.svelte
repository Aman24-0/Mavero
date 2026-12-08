<script lang="ts">
  /**
   * Admin — Notifications (redesign v2).
   * Uses the shell's header — no duplicate eyebrow/title.
   * All tokens are mav-* (warm amber, no cyan).
   */
  import { onMount } from 'svelte';
  import AdminAppShell from '$lib/components/admin2/AdminAppShell.svelte';
  import MavDropdown from '$lib/components/admin2/MavDropdown.svelte';
  import { Send, Trash2, Megaphone, Info, AlertTriangle } from 'lucide-svelte';
  import type { PageData } from './$types';

  let { data }: { data: PageData } = $props();

  type Row = { id: string; title: string; body: string; level: string; link_url: string | null; published_at: string; expires_at: string | null };

  let rows = $state<Row[]>([]);
  let title = $state('');
  let body = $state('');
  let level = $state('info');
  let linkUrl = $state('');
  let linkLabel = $state('');
  let expiresInDays = $state(0);
  let busy = $state(false);
  let message = $state('');
  let messageType = $state<'ok' | 'error'>('ok');

  async function refresh() {
    const response = await fetch('/api/admin/notifications', { headers: { accept: 'application/json' } });
    if (!response.ok) return;
    const payload = (await response.json()) as { items?: Row[] };
    rows = payload.items ?? [];
  }

  async function publish() {
    if (busy || !title.trim() || !body.trim()) return;
    busy = true;
    message = '';
    try {
      const response = await fetch('/api/admin/notifications', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title, body, level, linkUrl, linkLabel, expiresInDays }),
      });
      const payload = (await response.json()) as { ok?: boolean; error?: string };
      if (!payload.ok) {
        message = payload.error ?? 'Could not publish';
        messageType = 'error';
        return;
      }
      title = ''; body = ''; linkUrl = ''; linkLabel = ''; expiresInDays = 0; level = 'info';
      message = 'Published — users will see it on their next app open.';
      messageType = 'ok';
      await refresh();
    } finally {
      busy = false;
    }
  }

  async function remove(id: string) {
    await fetch(`/api/admin/notifications?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
    await refresh();
  }

  function when(iso: string): string {
    return new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  }

  onMount(() => { void refresh(); });
</script>

<svelte:head><title>Notifications · Mavero Admin</title></svelte:head>

<AdminAppShell active="notifications">
  <div class="mav-page-bar">
    <p class="mav-lead">Broadcast an in-app message. Everyone sees it in the bell.</p>
  </div>

  {#if message}<div class={messageType === 'ok' ? 'mav-notice' : 'mav-error'}>{message}</div>{/if}

  <div class="mav-grid">
    <!-- Publish form -->
    <div class="mav-card">
      <div class="mav-card-h"><h2>Publish</h2></div>
      <form onsubmit={(event) => { event.preventDefault(); void publish(); }} style="display:flex;flex-direction:column;gap:14px;">
        <div class="mav-field">
          <label>Title</label>
          <input class="mav-input" bind:value={title} maxlength={120} placeholder="New: Anime season updated" required />
        </div>
        <div class="mav-field">
          <label>Message</label>
          <textarea class="mav-textarea" bind:value={body} maxlength={1000} rows={4} placeholder="What do you want users to know?" required></textarea>
        </div>
        <div class="mav-row-pair">
          <div class="mav-field">
            <label>Level</label>
            <MavDropdown value={level} options={[{value:'info',label:'Info'},{value:'warning',label:'Warning'},{value:'error',label:'Error'}]} onchange={(v) => level = v} />
          </div>
          <div class="mav-field">
            <label>Expires in (days)</label>
            <input class="mav-input" type="number" min="0" max="90" bind:value={expiresInDays} />
          </div>
        </div>
        <div class="mav-row-pair">
          <div class="mav-field">
            <label>Link (optional)</label>
            <input class="mav-input" bind:value={linkUrl} placeholder="/anime or https://t.me/…" />
          </div>
          <div class="mav-field">
            <label>Link label</label>
            <input class="mav-input" bind:value={linkLabel} maxlength={40} placeholder="Watch now" />
          </div>
        </div>
        <button type="submit" class="mav-pill primary" disabled={busy || !title.trim() || !body.trim()}>
          <Send size={15} />{busy ? 'Publishing…' : 'Publish notification'}
        </button>
      </form>
    </div>

    <!-- Published list -->
    <div class="mav-card">
      <div class="mav-card-h"><h2>Published</h2><span class="mav-sub">{rows.length} live</span></div>
      <div class="mav-rows">
        {#if rows.length === 0}
          <div class="mav-empty">Nothing published yet.</div>
        {/if}
        {#each rows as row (row.id)}
          {@const Icon = row.level === 'alert' ? AlertTriangle : row.level === 'update' ? Megaphone : Info}
          <div class="mav-row">
            <span class="mav-row-ic" data-level={row.level}><Icon size={14} /></span>
            <div class="mav-row-main">
              <div class="mav-row-name">{row.title}</div>
              <div class="mav-row-meta">{row.body}</div>
              <div class="mav-row-meta">{when(row.published_at)}{row.expires_at ? ` · expires ${when(row.expires_at)}` : ''}</div>
            </div>
            <div class="mav-row-actions">
              <button type="button" class="mav-icon-btn danger" aria-label={`Delete ${row.title}`} onclick={() => remove(row.id)}>
                <Trash2 size={14} />
              </button>
            </div>
          </div>
        {/each}
      </div>
    </div>
  </div>
</AdminAppShell>

<style>
  .mav-grid { display: grid; gap: 14px; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); align-items: start; }
  .mav-textarea { width: 100%; min-height: 84px; resize: vertical; border-radius: 11px; background: var(--a2-surface-1); border: 1px solid var(--a2-border-strong); color: var(--a2-text); padding: 10px 13px; font: inherit; font-size: 13.5px; outline: none; transition: border-color 0.15s; }
  .mav-textarea:focus { border-color: var(--a2-amber); box-shadow: 0 0 0 3px var(--a2-amber-soft); }
  .mav-row-pair { display: grid; gap: 10px; grid-template-columns: 1fr 1fr; }
  .mav-row-ic[data-level='alert'] { color: var(--a2-red); }
  .mav-row-ic[data-level='update'] { color: var(--a2-amber); }
  @media (max-width: 640px) { .mav-row-pair { grid-template-columns: 1fr; } }
</style>
