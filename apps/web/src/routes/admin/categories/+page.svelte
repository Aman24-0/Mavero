<script lang="ts">
  /**
   * Categories — standalone drawer page (redesign v2, BUG 2 fix).
   * Full feature set: CRUD + source assignment + reordering + delete button.
   */
  import AdminAppShell from '$lib/components/admin2/AdminAppShell.svelte';
  import MavDropdown from '$lib/components/admin2/MavDropdown.svelte';
  import { unwrapAction } from '$lib/shared/action-response';
  import { Edit3, Trash2, Plus, X, ChevronUp, ChevronDown } from 'lucide-svelte';
  import type { PageData, ActionData } from './$types';

  let { data, form }: { data: PageData; form: ActionData } = $props();

  let notice = $state('');
  let errorMsg = $state('');
  let sheetError = $state(''); // BUG 3b: error shown INSIDE the edit sheet

  $effect(() => {
    if (form?.ok) { notice = form.message ?? ''; errorMsg = ''; }
    else if (form?.message) { errorMsg = form.message; notice = ''; }
  });

  let editing = $state<{ id: string; name: string; ordering: number; enabled: boolean } | null>(null);
  let creating = $state<{ name: string; slug: string } | null>(null);
  let confirmingDelete = $state<{ id: string; name: string } | null>(null);

  // Source assignment state inside the edit sheet
  let assignedSources = $state<Array<{ source_id: string; source_name: string; category_id: string }>>([]);
  let addSourceId = $state('');

  function startCreate() {
    creating = { name: '', slug: '' };
  }
  function startEdit(cat: Record<string, unknown>) {
    const catId = String(cat.id);
    editing = { id: catId, name: String(cat.name ?? ''), ordering: Number(cat.ordering ?? 0), enabled: Boolean(cat.enabled) };
    // Load assigned sources for this category
    assignedSources = (data.sourceCategories ?? [])
      .filter((sc: Record<string, unknown>) => String(sc.category_id) === catId)
      .map((sc: Record<string, unknown>) => ({
        source_id: String(sc.source_id ?? ''),
        source_name: String((data.sources ?? []).find((s: Record<string, unknown>) => String(s.id) === String(sc.source_id))?.name ?? sc.source_id ?? ''),
        category_id: catId,
      }));
    addSourceId = '';
  }
  function closeEditor() {
    editing = null;
    creating = null;
  }
  function confirmDelete(cat: Record<string, unknown>) {
    confirmingDelete = { id: String(cat.id), name: String(cat.name ?? '') };
  }
  function closeConfirm() {
    confirmingDelete = null;
  }

  // Sources not yet assigned to the editing category
  const unassignedSources = $derived(
    (data.sources ?? []).filter((s: Record<string, unknown>) =>
      !assignedSources.some((a) => a.source_id === String(s.id))
    ).map((s: Record<string, unknown>) => ({ value: String(s.id), label: String(s.name ?? '') }))
  );

  function moveUp(index: number) {
    if (index <= 0) return;
    const tmp = assignedSources[index];
    assignedSources[index] = assignedSources[index - 1];
    assignedSources[index - 1] = tmp;
    assignedSources = [...assignedSources];
  }
  function moveDown(index: number) {
    if (index >= assignedSources.length - 1) return;
    const tmp = assignedSources[index];
    assignedSources[index] = assignedSources[index + 1];
    assignedSources[index + 1] = tmp;
    assignedSources = [...assignedSources];
  }

  async function addSourceToCategory() {
    if (!editing || !addSourceId) return;
    sheetError = '';
    const formData = new FormData();
    formData.set('source_id', addSourceId);
    formData.set('category_id', editing.id);
    try {
      const res = await fetch('?/assignSource', { method: 'POST', body: formData });
      const { ok, message } = await unwrapAction(res);
      if (ok) {
        // Update the sheet's list from the action's success — no manual refresh.
        const srcName = (data.sources ?? []).find((s: Record<string, unknown>) => String(s.id) === addSourceId)?.name ?? addSourceId;
        assignedSources = [...assignedSources, { source_id: addSourceId, source_name: String(srcName), category_id: editing.id }];
        addSourceId = '';
        sheetError = '';
      } else {
        sheetError = message ?? 'Failed to assign source.';
      }
    } catch {
      sheetError = 'Network error.';
    }
  }

  async function removeSourceFromCategory(sourceId: string) {
    if (!editing) return;
    sheetError = '';
    const formData = new FormData();
    formData.set('source_id', sourceId);
    formData.set('category_id', editing.id);
    try {
      const res = await fetch('?/removeSource', { method: 'POST', body: formData });
      const { ok, message } = await unwrapAction(res);
      if (ok) {
        // Update the sheet's list from the action's success — no manual refresh.
        assignedSources = assignedSources.filter((a) => a.source_id !== sourceId);
        sheetError = '';
      } else {
        sheetError = message ?? 'Failed to remove source.';
      }
    } catch {
      sheetError = 'Network error.';
    }
  }

  async function saveReorder() {
    if (!editing) return;
    sheetError = '';
    const formData = new FormData();
    formData.set('category_id', editing.id);
    for (const a of assignedSources) {
      formData.append('ordered_source_ids', a.source_id);
    }
    try {
      const res = await fetch('?/reorderSources', { method: 'POST', body: formData });
      const { ok, message } = await unwrapAction(res);
      if (ok) { sheetError = ''; }
      else { sheetError = message ?? 'Failed to reorder.'; }
    } catch {
      sheetError = 'Network error.';
    }
  }

  async function deleteCategory() {
    if (!confirmingDelete) return;
    const formData = new FormData();
    formData.set('id', confirmingDelete.id);
    try {
      const res = await fetch('?/delete', { method: 'POST', body: formData });
      const { ok, message } = await unwrapAction(res);
      if (ok) {
        confirmingDelete = null;
        window.location.reload();
      } else {
        errorMsg = message ?? 'Failed to delete.';
        confirmingDelete = null;
      }
    } catch {
      errorMsg = 'Network error.';
      confirmingDelete = null;
    }
  }
</script>

<svelte:head><title>Categories — Mavero Admin</title><meta name="robots" content="noindex,nofollow" /></svelte:head>

<AdminAppShell active="categories">
  <div class="mav-page-bar">
    <p class="mav-lead">Custom ordering used by the source sheet.</p>
    <div class="mav-page-actions">
      <button class="mav-pill primary" onclick={startCreate}><Plus size={15} /> Add category</button>
    </div>
  </div>

  {#if notice}<div class="mav-notice">{notice}</div>{/if}
  {#if errorMsg}<div class="mav-error">{errorMsg}</div>{/if}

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
            <button class="mav-icon-btn" onclick={() => startEdit(cat)} title="Edit"><Edit3 size={15} /></button>
            <button class="mav-icon-btn danger" onclick={() => confirmDelete(cat)} title="Delete"><Trash2 size={15} /></button>
          </div>
        </div>
      {/each}
      {#if data.categories.length === 0}
        <div class="mav-empty">No categories configured.</div>
      {/if}
    </div>
  </div>
</AdminAppShell>

<!-- Create sheet -->
{#if creating}
  <div class="mav-sheet-wrap on" onclick={closeEditor}>
    <div class="mav-sheet-bg"></div>
    <form class="mav-sheet" method="POST" action="?/create" onclick={(e) => e.stopPropagation()}>
      <div class="mav-sheet-h"><h3>Add category</h3><button type="button" class="mav-icon-btn" onclick={closeEditor}><X size={15} /></button></div>
      <div class="mav-sheet-b">
        <div class="mav-field"><label>Name</label><input class="mav-input" name="name" value={creating.name} oninput={(e) => { if (creating) creating.name = e.currentTarget.value; }} required /></div>
        <div class="mav-field"><label>Slug</label><input class="mav-input" name="slug" value={creating.slug} oninput={(e) => { if (creating) creating.slug = e.currentTarget.value; }} required /></div>
      </div>
      <div class="mav-sheet-f"><button type="button" class="mav-pill" onclick={closeEditor}>Cancel</button><button type="submit" class="mav-pill primary">Create</button></div>
    </form>
  </div>
{/if}

<!-- Edit sheet with sources section -->
{#if editing}
  <div class="mav-sheet-wrap on" onclick={closeEditor}>
    <div class="mav-sheet-bg"></div>
    <div class="mav-sheet" onclick={(e) => e.stopPropagation()}>
      <div class="mav-sheet-h"><h3>Edit category</h3><button type="button" class="mav-icon-btn" onclick={closeEditor}><X size={15} /></button></div>
      <div class="mav-sheet-b">
        {#if sheetError}<div class="mav-error">{sheetError}</div>{/if}
        <!-- Identity section -->
        <form method="POST" action="?/update" id="edit-form" style="display:contents;">
          <input type="hidden" name="id" value={editing.id} />
          <div class="mav-field"><label>Name</label><input class="mav-input" name="name" value={editing.name} /></div>
          <div class="mav-field"><label>Order</label><input class="mav-input" type="number" name="ordering" value={editing.ordering} /></div>
          <div class="mav-field"><label>Enabled</label>
            <MavDropdown value={String(editing.enabled)} options={[{value:'true',label:'Enabled'},{value:'false',label:'Disabled'}]} onchange={(v) => { if (editing) editing.enabled = v === 'true'; }} />
            <input type="hidden" name="enabled" value={String(editing.enabled)} />
          </div>
        </form>

        <!-- Sources section -->
        <div class="mav-section-label">Sources in this category</div>
        <div class="mav-rows" style="gap:6px;">
          {#each assignedSources as src, i (src.source_id)}
            <div class="mav-row" style="padding:8px 10px;">
              <span class="mav-row-meta" style="flex:1;">{src.source_name}</span>
              <div class="mav-row-actions" style="gap:4px;">
                <button type="button" class="mav-icon-btn" style="width:26px;height:26px;" onclick={() => moveUp(i)} disabled={i === 0}><ChevronUp size={13} /></button>
                <button type="button" class="mav-icon-btn" style="width:26px;height:26px;" onclick={() => moveDown(i)} disabled={i === assignedSources.length - 1}><ChevronDown size={13} /></button>
                <button type="button" class="mav-icon-btn danger" style="width:26px;height:26px;" onclick={() => removeSourceFromCategory(src.source_id)}><X size={13} /></button>
              </div>
            </div>
          {/each}
          {#if assignedSources.length === 0}
            <div class="mav-empty" style="padding:16px;">No sources assigned yet.</div>
          {/if}
        </div>

        <!-- Add source picker -->
        {#if unassignedSources.length > 0}
          <div class="mav-field">
            <label>Add source</label>
            <div style="display:flex;gap:8px;align-items:center;">
              <div style="flex:1;">
                <MavDropdown value={addSourceId} options={unassignedSources} placeholder="Select source…" onchange={(v) => addSourceId = v} />
              </div>
              <button type="button" class="mav-pill primary" onclick={addSourceToCategory} disabled={!addSourceId}><Plus size={14} /> Add</button>
            </div>
          </div>
        {/if}

        {#if assignedSources.length > 1}
          <button type="button" class="mav-pill" onclick={saveReorder}>Save order</button>
        {/if}
      </div>
      <div class="mav-sheet-f">
        <button type="button" class="mav-pill" onclick={closeEditor}>Cancel</button>
        <button type="submit" form="edit-form" class="mav-pill primary">Save changes</button>
      </div>
    </div>
  </div>
{/if}

<!-- Delete confirm -->
{#if confirmingDelete}
  <div class="mav-sheet-wrap on" onclick={closeConfirm}>
    <div class="mav-sheet-bg"></div>
    <div class="mav-sheet" style="width:min(400px,100%);" onclick={(e) => e.stopPropagation()}>
      <div class="mav-sheet-h"><h3>Delete category?</h3></div>
      <div class="mav-sheet-b">
        <p style="font-size:13px;color:var(--a2-text-muted);margin:0;line-height:1.6;">
          Delete <strong>{confirmingDelete.name}</strong>? This removes the category and all its source assignments. This cannot be undone.
        </p>
      </div>
      <div class="mav-sheet-f">
        <button type="button" class="mav-pill" onclick={closeConfirm}>Cancel</button>
        <button type="button" class="mav-pill primary" style="background:var(--a2-red);border-color:var(--a2-red);color:#fff;" onclick={deleteCategory}>Delete</button>
      </div>
    </div>
  </div>
{/if}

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
  .mav-pill:disabled { opacity: 0.45; cursor: default; }
  .mav-card { background: linear-gradient(180deg, var(--a2-surface-1), var(--a2-bg-2)); border: 1px solid var(--a2-border); border-radius: 16px; padding: 16px; }
  .mav-card-h { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 14px; }
  .mav-card-h h2 { font-size: 14px; font-weight: 600; margin: 0; color: var(--a2-text); }
  .mav-sub { font-size: 11.5px; color: var(--a2-text-dim); }
  .mav-rows { display: flex; flex-direction: column; gap: 8px; }
  .mav-row { display: flex; align-items: center; gap: 12px; padding: 12px 14px; border-radius: 13px; background: var(--a2-surface-1); border: 1px solid var(--a2-border); transition: border-color 0.15s, background 0.15s; }
  .mav-row:hover { border-color: var(--a2-border-strong); background: var(--a2-surface-2); }
  .mav-row-ic { width: 34px; height: 34px; border-radius: 9px; flex: 0 0 auto; display: grid; place-items: center; background: var(--a2-surface-3); font-size: 15px; }
  .mav-row-main { min-width: 0; flex: 1 1 auto; }
  .mav-row-name { font-size: 13.5px; font-weight: 600; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; color: var(--a2-text); }
  .mav-row-meta { font-size: 11.5px; color: var(--a2-text-dim); margin-top: 3px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .mav-row-actions { display: flex; gap: 6px; flex: 0 0 auto; align-items: center; }
  .mav-chip { font-family: var(--a2-font-mono); font-size: 9px; letter-spacing: 0.1em; text-transform: uppercase; padding: 2.5px 7px; border-radius: 6px; font-weight: 600; }
  .mav-chip.mute { background: rgba(255, 246, 235, 0.06); color: var(--a2-text-dim); }
  .mav-icon-btn { width: 32px; height: 32px; border-radius: 9px; display: grid; place-items: center; background: var(--a2-surface-2); border: 1px solid var(--a2-border); color: var(--a2-text-muted); cursor: pointer; transition: all 0.15s; }
  .mav-icon-btn:hover { color: var(--a2-text); border-color: var(--a2-border-strong); background: var(--a2-surface-3); }
  .mav-icon-btn:disabled { opacity: 0.3; cursor: default; }
  .mav-icon-btn.danger:hover { color: var(--a2-red); border-color: rgba(248, 113, 113, 0.35); }
  .mav-empty { text-align: center; padding: 32px; color: var(--a2-text-dim); font-size: 13px; }
  .mav-notice { padding: 10px 14px; background: var(--a2-green-soft); border: 1px solid var(--a2-green-border); border-radius: 11px; color: var(--a2-green); font-size: 12.5px; }
  .mav-error { padding: 10px 14px; background: var(--a2-red-soft); border: 1px solid var(--a2-red-border); border-radius: 11px; color: var(--a2-red); font-size: 12.5px; }
  .mav-sheet-wrap { position: fixed; inset: 0; z-index: 70; display: grid; place-items: center; padding: 16px; }
  .mav-sheet-bg { position: absolute; inset: 0; background: rgba(6, 4, 3, 0.74); backdrop-filter: blur(3px); }
  .mav-sheet { position: relative; width: min(540px, 100%); max-height: 86vh; background: var(--a2-glass); border: 1px solid var(--a2-border-strong); border-radius: 20px; backdrop-filter: blur(26px); display: flex; flex-direction: column; overflow: hidden; box-shadow: 0 40px 90px -40px rgba(0, 0, 0, 0.95); }
  .mav-sheet-h { display: flex; align-items: center; gap: 12px; padding: 16px 18px; border-bottom: 1px solid var(--a2-border); }
  .mav-sheet-h h3 { font-size: 15px; font-weight: 600; flex: 1; margin: 0; color: var(--a2-text); }
  .mav-sheet-b { overflow-y: auto; padding: 16px 18px; display: flex; flex-direction: column; gap: 14px; overscroll-behavior: contain; }
  .mav-sheet-f { padding: 14px 18px; border-top: 1px solid var(--a2-border); display: flex; gap: 9px; justify-content: flex-end; padding-bottom: calc(14px + env(safe-area-inset-bottom)); }
  .mav-section-label { font-family: var(--a2-font-mono); font-size: 9.5px; letter-spacing: 0.16em; text-transform: uppercase; color: var(--a2-amber); padding-bottom: 2px; }
  .mav-field label { display: block; font-family: var(--a2-font-mono); font-size: 9.5px; letter-spacing: 0.14em; text-transform: uppercase; color: var(--a2-text-dim); margin-bottom: 7px; }
  .mav-input { width: 100%; height: 42px; border-radius: 11px; background: var(--a2-surface-1); border: 1px solid var(--a2-border-strong); color: var(--a2-text); padding: 0 13px; font: inherit; font-size: 13.5px; outline: none; transition: border-color 0.15s; }
  .mav-input:focus { border-color: var(--a2-amber); box-shadow: 0 0 0 3px var(--a2-amber-soft); }
</style>
