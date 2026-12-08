<script lang="ts">
  /**
   * Categories — standalone drawer page (redesign v2).
   * Custom ordering used by the source sheet.
   */
  import AdminAppShell from '$lib/components/admin2/AdminAppShell.svelte';
  import MavDropdown from '$lib/components/admin2/MavDropdown.svelte';
  import type { PageData, ActionData } from './$types';

  let { data, form }: { data: PageData; form: ActionData } = $props();

  let editing = $state<{ id: string; name: string; ordering: number; enabled: boolean } | null>(null);
  let creating = $state<{ name: string; slug: string } | null>(null);

  function startCreate() {
    creating = { name: '', slug: '' };
  }
  function startEdit(cat: Record<string, unknown>) {
    editing = { id: String(cat.id), name: String(cat.name ?? ''), ordering: Number(cat.ordering ?? 0), enabled: Boolean(cat.enabled) };
  }
  function closeEditor() {
    editing = null;
    creating = null;
  }
</script>

<svelte:head><title>Categories — Mavero Admin</title><meta name="robots" content="noindex,nofollow" /></svelte:head>

<AdminAppShell active="categories">
  <div class="mav-page-bar">
    <p class="mav-lead">Custom ordering used by the source sheet.</p>
    <div class="mav-page-actions">
      <button class="mav-pill primary" onclick={startCreate}>Add category</button>
    </div>
  </div>

  {#if data.notice}<div class="mav-notice">{data.notice}</div>{/if}
  {#if form?.message}<div class="mav-error">{form.message}</div>{/if}

  <div class="mav-card">
    <div class="mav-card-h">
      <h2>Categories</h2>
      <span class="mav-sub">{data.categories.length} entries</span>
    </div>
    <div class="mav-rows">
      {#each data.categories as cat (cat.id)}
        <div class="mav-row">
          <span class="mav-row-ic">◆</span>
          <div class="mav-row-main">
            <div class="mav-row-name">{cat.name} {#if !cat.enabled}<span class="mav-chip mute">DISABLED</span>{/if}</div>
            <div class="mav-row-meta">Order {cat.ordering} · applies to all sources</div>
          </div>
          <div class="mav-row-actions">
            <button class="mav-icon-btn" onclick={() => startEdit(cat)} title="Edit">✎</button>
          </div>
        </div>
      {/each}
      {#if data.categories.length === 0}
        <div class="mav-empty">No categories configured.</div>
      {/if}
    </div>
  </div>

  {#if creating}
    <div class="mav-sheet-wrap on" onclick={closeEditor}>
      <div class="mav-sheet-bg"></div>
      <form class="mav-sheet" method="POST" action="?/create" onclick={(e) => e.stopPropagation()}>
        <div class="mav-sheet-h"><h3>Add category</h3><button type="button" class="mav-icon-btn" onclick={closeEditor}>✕</button></div>
        <div class="mav-sheet-b">
          <div class="mav-field"><label>Name</label><input class="mav-input" name="name" value={creating.name} oninput={(e) => { if (creating) creating.name = e.currentTarget.value; }} /></div>
          <div class="mav-field"><label>Slug</label><input class="mav-input" name="slug" value={creating.slug} oninput={(e) => { if (creating) creating.slug = e.currentTarget.value; }} /></div>
        </div>
        <div class="mav-sheet-f"><button type="button" class="mav-pill" onclick={closeEditor}>Cancel</button><button type="submit" class="mav-pill primary">Create</button></div>
      </form>
    </div>
  {/if}

  {#if editing}
    <div class="mav-sheet-wrap on" onclick={closeEditor}>
      <div class="mav-sheet-bg"></div>
      <form class="mav-sheet" method="POST" action="?/update" onclick={(e) => e.stopPropagation()}>
        <div class="mav-sheet-h"><h3>Edit category</h3><button type="button" class="mav-icon-btn" onclick={closeEditor}>✕</button></div>
        <div class="mav-sheet-b">
          <input type="hidden" name="id" value={editing.id} />
          <div class="mav-field"><label>Name</label><input class="mav-input" name="name" value={editing.name} /></div>
          <div class="mav-field"><label>Order</label><input class="mav-input" type="number" name="ordering" value={editing.ordering} /></div>
          <div class="mav-field"><label>Enabled</label>
            <MavDropdown value={String(editing.enabled)} options={[{value:'true',label:'Enabled'},{value:'false',label:'Disabled'}]} onchange={(v) => { if (editing) editing.enabled = v === 'true'; }} />
            <input type="hidden" name="enabled" value={String(editing.enabled)} />
          </div>
        </div>
        <div class="mav-sheet-f"><button type="button" class="mav-pill" onclick={closeEditor}>Cancel</button><button type="submit" class="mav-pill primary">Save</button></div>
      </form>
    </div>
  {/if}
</AdminAppShell>

<style>
  .mav-page-bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
  .mav-lead { font-size: 12.5px; color: var(--a2-text-muted); margin: 0; }
  .mav-page-actions { display: flex; gap: 8px; }
  .mav-pill {
    display: inline-flex; align-items: center; gap: 7px; height: 38px; padding: 0 14px; border-radius: 11px;
    background: var(--a2-surface-1); border: 1px solid var(--a2-border-strong); font-size: 12.5px; font-weight: 500;
    color: var(--a2-text); cursor: pointer; transition: background 0.16s, border-color 0.16s;
  }
  .mav-pill:hover { background: var(--a2-surface-2); }
  .mav-pill.primary { background: var(--a2-amber); border-color: var(--a2-amber); color: var(--a2-amber-ink); font-weight: 600; }
  .mav-pill.primary:hover { background: var(--a2-amber-hi); }
  .mav-card { background: linear-gradient(180deg, var(--a2-surface-1), var(--a2-bg-2)); border: 1px solid var(--a2-border); border-radius: 16px; padding: 16px; }
  .mav-card-h { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 14px; }
  .mav-card-h h2 { font-size: 14px; font-weight: 600; margin: 0; }
  .mav-sub { font-size: 11.5px; color: var(--a2-text-dim); }
  .mav-rows { display: flex; flex-direction: column; gap: 8px; }
  .mav-row { display: flex; align-items: center; gap: 12px; padding: 12px 14px; border-radius: 13px; background: var(--a2-surface-1); border: 1px solid var(--a2-border); transition: border-color 0.15s, background 0.15s; }
  .mav-row:hover { border-color: var(--a2-border-strong); background: var(--a2-surface-2); }
  .mav-row-ic { width: 34px; height: 34px; border-radius: 9px; flex: 0 0 auto; display: grid; place-items: center; background: var(--a2-surface-3); font-size: 15px; }
  .mav-row-main { min-width: 0; flex: 1 1 auto; }
  .mav-row-name { font-size: 13.5px; font-weight: 600; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .mav-row-meta { font-size: 11.5px; color: var(--a2-text-dim); margin-top: 3px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .mav-row-actions { display: flex; gap: 6px; flex: 0 0 auto; }
  .mav-icon-btn { width: 32px; height: 32px; border-radius: 9px; display: grid; place-items: center; background: var(--a2-surface-2); border: 1px solid var(--a2-border); color: var(--a2-text-muted); cursor: pointer; transition: all 0.15s; font-size: 13px; }
  .mav-icon-btn:hover { color: var(--a2-text); border-color: var(--a2-border-strong); }
  .mav-chip { font-family: var(--a2-font-mono); font-size: 9px; letter-spacing: 0.1em; text-transform: uppercase; padding: 2.5px 7px; border-radius: 6px; font-weight: 600; }
  .mav-chip.mute { background: rgba(255, 246, 235, 0.06); color: var(--a2-text-dim); }
  .mav-empty { text-align: center; padding: 32px; color: var(--a2-text-dim); font-size: 13px; }
  .mav-notice { padding: 10px 14px; background: var(--a2-green-soft); border: 1px solid var(--a2-green-border); border-radius: 11px; color: var(--a2-green); font-size: 12.5px; }
  .mav-error { padding: 10px 14px; background: var(--a2-red-soft); border: 1px solid var(--a2-red-border); border-radius: 11px; color: var(--a2-red); font-size: 12.5px; }
  .mav-sheet-wrap { position: fixed; inset: 0; z-index: 70; display: grid; place-items: center; padding: 16px; }
  .mav-sheet-bg { position: absolute; inset: 0; background: rgba(6, 4, 3, 0.74); backdrop-filter: blur(3px); }
  .mav-sheet { position: relative; width: min(540px, 100%); max-height: 86vh; background: var(--a2-glass); border: 1px solid var(--a2-border-strong); border-radius: 20px; backdrop-filter: blur(26px); display: flex; flex-direction: column; overflow: hidden; }
  .mav-sheet-h { display: flex; align-items: center; gap: 12px; padding: 16px 18px; border-bottom: 1px solid var(--a2-border); }
  .mav-sheet-h h3 { font-size: 15px; font-weight: 600; flex: 1; margin: 0; }
  .mav-sheet-b { overflow-y: auto; padding: 16px 18px; display: flex; flex-direction: column; gap: 14px; }
  .mav-sheet-f { padding: 14px 18px; border-top: 1px solid var(--a2-border); display: flex; gap: 9px; justify-content: flex-end; padding-bottom: calc(14px + env(safe-area-inset-bottom)); }
  .mav-field label { display: block; font-family: var(--a2-font-mono); font-size: 9.5px; letter-spacing: 0.14em; text-transform: uppercase; color: var(--a2-text-dim); margin-bottom: 7px; }
  .mav-input { width: 100%; height: 42px; border-radius: 11px; background: var(--a2-surface-1); border: 1px solid var(--a2-border-strong); color: var(--a2-text); padding: 0 13px; font: inherit; font-size: 13.5px; outline: none; }
  .mav-input:focus { border-color: var(--a2-amber); }
</style>
