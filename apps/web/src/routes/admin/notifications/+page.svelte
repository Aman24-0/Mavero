<script lang="ts">
  /**
   * Admin — Notifications (2026-12-02).
   *
   * Publish an in-app announcement to every user and manage what is live.
   * Deliberately small: one form, one list. The broadcast is a single DB row, so
   * there is nothing to fan out and no per-user write storm.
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
        return;
      }
      title = '';
      body = '';
      linkUrl = '';
      linkLabel = '';
      expiresInDays = 0;
      level = 'info';
      message = 'Published — users will see it on their next app open.';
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

  onMount(() => {
    void refresh();
  });
</script>

<svelte:head><title>Notifications · Mavero Admin</title></svelte:head>

<AdminAppShell active="notifications">
<section class="an-page">
  <header class="an-head">
    <p class="an-eyebrow">Mavero / Control</p>
    <h1>Notifications</h1>
    <p class="an-sub">Broadcast an in-app message. Everyone sees it in the bell; first-time messages open as a sheet.</p>
  </header>

  <div class="an-grid">
    <form class="an-card an-form" onsubmit={(event) => { event.preventDefault(); void publish(); }}>
      <label class="an-field">
        <span>Title</span>
        <input bind:value={title} maxlength={120} placeholder="New: Anime season updated" required />
      </label>
      <label class="an-field">
        <span>Message</span>
        <textarea bind:value={body} maxlength={1000} rows={4} placeholder="What do you want users to know?" required></textarea>
      </label>
      <div class="an-row">
        <label class="an-field">
          <span>Level</span>
          <MavDropdown value={level} options={[{value:"info",label:"Info"},{value:"warning",label:"Warning"},{value:"error",label:"Error"}]} onchange={(v) => level = v} />
        </label>
        <label class="an-field">
          <span>Expires in (days)</span>
          <input type="number" min="0" max="90" bind:value={expiresInDays} />
        </label>
      </div>
      <div class="an-row">
        <label class="an-field">
          <span>Link (optional)</span>
          <input bind:value={linkUrl} placeholder="/anime or https://t.me/…" />
        </label>
        <label class="an-field">
          <span>Link label</span>
          <input bind:value={linkLabel} maxlength={40} placeholder="Watch now" />
        </label>
      </div>
      <button type="submit" class="an-submit" disabled={busy || !title.trim() || !body.trim()}>
        <Send size={15} />{busy ? 'Publishing…' : 'Publish notification'}
      </button>
      {#if message}<p class="an-msg">{message}</p>{/if}
    </form>

    <div class="an-card an-list">
      <h2>Published</h2>
      {#if rows.length === 0}
        <p class="an-empty">Nothing published yet.</p>
      {/if}
      {#each rows as row (row.id)}
        {@const Icon = row.level === 'alert' ? AlertTriangle : row.level === 'update' ? Megaphone : Info}
        <article class="an-item">
          <span class="an-item-icon" data-level={row.level}><Icon size={14} /></span>
          <div class="an-item-copy">
            <strong>{row.title}</strong>
            <p>{row.body}</p>
            <span class="an-item-meta">{when(row.published_at)}{row.expires_at ? ` · expires ${when(row.expires_at)}` : ''}</span>
          </div>
          <button type="button" class="an-item-del" aria-label={`Delete ${row.title}`} onclick={() => remove(row.id)}>
            <Trash2 size={14} />
          </button>
        </article>
      {/each}
    </div>
  </div>
</section>
</AdminAppShell>

<style>
  .an-page { display: grid; gap: 20px; padding: 4px 0 32px; }
  .an-head { display: grid; gap: 6px; }
  .an-eyebrow { margin: 0; color: #22d3ee; font-size: .58rem; font-weight: 800; letter-spacing: 1.6px; text-transform: uppercase; }
  .an-head h1 { margin: 0; font-size: 1.6rem; font-weight: 800; letter-spacing: -.02em; }
  .an-sub { margin: 0; color: #8b8b8b; font-size: .72rem; }

  .an-grid { display: grid; gap: 14px; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); align-items: start; }
  .an-card { display: grid; gap: 12px; padding: 18px; border: 1px solid rgba(255, 255, 255, .1); border-radius: 16px; background: rgba(20, 20, 22, .72); }

  .an-field { display: grid; gap: 5px; }
  .an-field span { color: #8b8b8b; font-size: .6rem; font-weight: 700; letter-spacing: .4px; text-transform: uppercase; }
  .an-field input, .an-field textarea, .an-field select {
    width: 100%; padding: 10px 12px; border: 1px solid rgba(255, 255, 255, .12); border-radius: 10px;
    background: rgba(0, 0, 0, .3); color: #eee; font-size: .74rem; font-family: inherit;
  }
  .an-field textarea { resize: vertical; min-height: 84px; }
  .an-field input:focus, .an-field textarea:focus, .an-field select:focus { outline: none; border-color: rgba(34, 211, 238, .5); }
  .an-row { display: grid; gap: 10px; grid-template-columns: 1fr 1fr; }

  .an-submit {
    display: flex; align-items: center; justify-content: center; gap: 8px;
    padding: 11px 16px; border: 0; border-radius: 11px; background: #22d3ee; color: #06222a;
    font-size: .74rem; font-weight: 800; cursor: pointer;
  }
  .an-submit:disabled { opacity: .45; cursor: default; }
  .an-msg { margin: 0; color: #7ce0b0; font-size: .66rem; }

  .an-list h2 { margin: 0; font-size: .84rem; font-weight: 750; }
  .an-empty { margin: 0; color: #7d7d7d; font-size: .68rem; }
  .an-item { display: flex; gap: 10px; padding: 10px; border-radius: 11px; background: rgba(255, 255, 255, .03); }
  .an-item-icon { display: grid; place-items: center; width: 28px; height: 28px; flex: 0 0 28px; border-radius: 8px; background: rgba(34, 211, 238, .12); color: #22d3ee; }
  .an-item-icon[data-level='alert'] { background: rgba(255, 138, 138, .12); color: #ff8a8a; }
  .an-item-copy { display: grid; gap: 2px; min-width: 0; }
  .an-item-copy strong { font-size: .72rem; font-weight: 700; }
  .an-item-copy p { margin: 0; color: #9a9a9a; font-size: .64rem; line-height: 1.45; }
  .an-item-meta { color: #6f6f6f; font-size: .58rem; }
  .an-item-del { margin-left: auto; align-self: flex-start; display: grid; place-items: center; width: 26px; height: 26px; border: 0; border-radius: 7px; background: none; color: #6f6f6f; cursor: pointer; }
  .an-item-del:hover { color: #ff8a8a; background: rgba(255, 138, 138, .1); }
</style>
