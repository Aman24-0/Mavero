<script lang="ts">
  /**
   * Embed page — redesign v2.
   * Merged providers + sources into one list. No AdminPage wrapper (shell owns header).
   * No Categories tab, no DirectStream config (those are separate pages).
   * Page-bar: lead + [Defaults] [Add source].
   */
  import AdminAppShell from '$lib/components/admin2/AdminAppShell.svelte';
  import EmbedEditSheet from './EmbedEditSheet.svelte';
  import DefaultsSheet from './DefaultsSheet.svelte';
  import SourceIcon from '$lib/components/source/SourceIcon.svelte';
  import { createOptimisticToggle } from '$lib/shared/optimistic-toggle.svelte';
  import { unwrapAction } from '$lib/shared/action-response';
  import { invalidateAll } from '$app/navigation';
  import { parseSourceBadges } from '$lib/shared/source-presentation';
  import { Check, Plus, SlidersHorizontal, Edit3, Trash2, ArrowUpDown } from 'lucide-svelte';
  import type { PageData, ActionData } from './$types';

  let { data, form }: { data: PageData; form: ActionData } = $props();

  // Build a merged view: each source carries its provider info
  const embedSources = $derived(
    (data.sources ?? []).map((src: Record<string, unknown>) => {
      const provider = (data.providers ?? []).find((p: Record<string, unknown>) => p.id === src.provider_id);
      const caps = src.capabilities as Record<string, unknown> | null;
      const integrationType = String(src.integration_type ?? 'template');
      const visibility = String(src.visibility ?? 'public');
      const status = String(src.status ?? 'active');
      const sourceCount = (data.sources ?? []).filter((s: Record<string, unknown>) => s.provider_id === src.provider_id).length;
      return {
        id: String(src.id),
        name: String(src.name ?? ''),
        slug: String(src.slug ?? ''),
        providerId: String(src.provider_id ?? ''),
        providerName: String(provider?.name ?? ''),
        identifierMode: String(src.identifier_mode ?? 'tmdb_id'),
        integrationType,
        visibility,
        status,
        enabled: Boolean(src.enabled),
        icon: src.icon as string | null,
        movieTemplate: src.movie_template as string | null,
        seriesTemplate: src.series_template as string | null,
        // Item 10 fix: parse the badge JSON string (or legacy single-badge
        // string) into a typed array BEFORE rendering. The DB column is `text`
        // and stores either null, a legacy badge like 'ad-free', or a JSON
        // array string like '[{"id":"ad-free","label":"Ad-Free","variant":"positive"}]'.
        // parseSourceBadges handles ALL three forms and never throws — an
        // invalid value simply yields an empty array (no badge rendered).
        badges: parseSourceBadges(src.badge),
        meta: `${integrationType} · ${visibility} · ${sourceCount} source${sourceCount !== 1 ? 's' : ''}`,
        capabilities: caps,
      };
    })
  );

  // Sheet state
  let editSheetOpen = $state(false);
  let editingSource = $state<Record<string, unknown> | null>(null);
  let defaultsSheetOpen = $state(false);
  let defaultsMessage = $state('');

  function openAddSource() {
    editingSource = null;
    editSheetOpen = true;
  }
  function openEditSource(src: Record<string, unknown>) {
    editingSource = { ...src };
    editSheetOpen = true;
  }
  function closeEditSheet() {
    editSheetOpen = false;
    editingSource = null;
  }
  function openDefaults() {
    defaultsMessage = '';
    defaultsSheetOpen = true;
  }
  function closeDefaults() {
    defaultsSheetOpen = false;
  }
  function onDefaultsSaved(msg: string) {
    defaultsMessage = msg;
    // Re-fetch so reopening the sheet shows the SAVED values (the same rows
    // the saveAllDefaults action wrote). The toggle paths deliberately avoid
    // invalidateAll, but a deliberate defaults save is the right place for it.
    void invalidateAll();
  }

  // Optimistic toggle (BUG 4 FIX: shared helper)
  const toggle = createOptimisticToggle();
  $effect(() => {
    for (const s of embedSources) toggle.init(s.id, s.enabled);
  });

  async function toggleSource(id: string) {
    const current = toggle.states[id] ?? false;
    await toggle.run(id, current, async () => {
      const formData = new FormData();
      formData.set('id', id);
      formData.set('enabled', String(!current));
      const res = await fetch('?/toggleSource', { method: 'POST', body: formData });
      return unwrapAction(res);
    });
  }

  async function deleteSource(id: string, name: string) {
    if (!confirm(`Delete ${name}? This cannot be undone.`)) return;
    const formData = new FormData();
    formData.set('id', id);
    await fetch('?/deleteSource', { method: 'POST', body: formData });
    // Reload to reflect the deletion
    window.location.reload();
  }

  // 2026-12-29 — global source reposition (the ordering the player's source
  // sheet follows). The "Reposition" button switches every row's position
  // number into a text box; the admin types the numbers and saves — the
  // COMPLETE ordering list goes to ?/reorderSources (the server re-validates
  // that every source is present exactly once with distinct positions).
  let repositionMode = $state(false);
  let positions = $state<Record<string, string>>({});
  let reordering = $state(false);
  let reorderError = $state('');

  function openReposition() {
    const next: Record<string, string> = {};
    embedSources.forEach((src, i) => { next[src.id] = String(i + 1); });
    positions = next;
    reorderError = '';
    repositionMode = true;
  }

  function cancelReposition() {
    repositionMode = false;
    reorderError = '';
  }

  async function saveReposition() {
    if (reordering) return;
    const entries = embedSources.map((src) => ({ id: src.id, raw: String(positions[src.id] ?? '').trim() }));
    const values = entries.map((entry) => Number(entry.raw));
    if (entries.some((entry, i) => !/^\d+$/.test(entry.raw) || !Number.isSafeInteger(values[i]) || values[i] < 1)) {
      reorderError = 'Enter a whole number (1 or more) for every source.';
      return;
    }
    if (new Set(values).size !== values.length) {
      reorderError = 'Every source needs a different position.';
      return;
    }
    reordering = true;
    reorderError = '';
    try {
      const formData = new FormData();
      entries.forEach((entry, i) => formData.set(`ordering_${entry.id}`, String(values[i])));
      const res = await fetch('?/reorderSources', { method: 'POST', body: formData });
      const outcome = await unwrapAction(res);
      if (!outcome.ok) {
        reorderError = outcome.message ?? 'Unable to save the new order.';
        return;
      }
      await invalidateAll();
      repositionMode = false;
    } catch {
      reorderError = 'Unable to save the new order.';
    } finally {
      reordering = false;
    }
  }

  const statusChip = (status: string) => {
    if (status === 'active') return { class: 'ok', label: 'ACTIVE' };
    if (status === 'experimental') return { class: 'warn', label: 'EXPERIMENTAL' };
    return { class: 'mute', label: status.toUpperCase() };
  };
</script>

<svelte:head><title>Embed — Mavero Admin</title><meta name="robots" content="noindex,nofollow" /></svelte:head>

<AdminAppShell active="embed">
  <!-- Page bar: lead + actions -->
  <div class="mav-page-bar">
    <p class="mav-lead">Provider + source merged into one entry. Tap Reposition to set each source's number (the player's source sheet follows this order), then toggle, edit or remove inline.</p>
    <div class="mav-page-actions">
      {#if repositionMode}
        <button class="mav-pill" onclick={cancelReposition} disabled={reordering}>Cancel</button>
        <button class="mav-pill primary" onclick={saveReposition} disabled={reordering}>
          <Check size={15} /> {reordering ? 'Saving…' : 'Save order'}
        </button>
      {:else}
        <button class="mav-pill" onclick={openDefaults}>
          <SlidersHorizontal size={15} /> Defaults
        </button>
        <button class="mav-pill" onclick={openReposition}>
          <ArrowUpDown size={15} /> Reposition
        </button>
        <button class="mav-pill primary" onclick={openAddSource}>
          <Plus size={15} /> Add source
        </button>
      {/if}
    </div>
  </div>

  {#if data.notice}<div class="mav-notice"><Check size={14} /> {data.notice}</div>{/if}
  {#if defaultsMessage}<div class="mav-notice"><Check size={14} /> {defaultsMessage}</div>{/if}
  {#if form?.message}<div class="mav-error">{form.message}</div>{/if}
  {#if reorderError}<div class="mav-error">{reorderError}</div>{/if}

  <!-- Source list -->
  <div class="mav-card">
    <div class="mav-card-h">
      <h2>Embedded sources</h2>
      <span class="mav-sub">{embedSources.length} entries</span>
    </div>
    <div class="mav-rows">
      {#each embedSources as src, index (src.id)}
        <div class="mav-row">
          {#if repositionMode}
            <input
              class="mav-pos-input"
              type="number"
              min="1"
              inputmode="numeric"
              aria-label={`Position for ${src.name}`}
              bind:value={positions[src.id]}
            />
          {:else}
            <span class="mav-pos" aria-hidden="true">{index + 1}</span>
          {/if}
          <span class="mav-row-ic"><SourceIcon icon={src.icon} size={20} /></span>
          <div class="mav-row-main">
            <div class="mav-row-name">
              {src.name}
              {#each src.badges as badge (badge.id)}
                <span class="mav-chip badge-{badge.variant}">{badge.label}</span>
              {/each}
              <span class="mav-chip {statusChip(src.status).class}">{statusChip(src.status).label}</span>
            </div>
            <div class="mav-row-meta">{src.meta}</div>
          </div>
          <div class="mav-row-actions">
            <button class="mav-tg" class:on={toggle.states[src.id] ?? src.enabled} onclick={() => toggleSource(src.id)} disabled={toggle.inFlight[src.id]} aria-label="Toggle {src.name}"></button>
            {#if toggle.errors[src.id]}<span class="mav-toggle-err">{typeof toggle.errors[src.id] === 'string' ? toggle.errors[src.id] : 'Update failed.'}</span>{/if}
            <button class="mav-icon-btn" onclick={() => openEditSource(src)} title="Edit"><Edit3 size={15} /></button>
            <button class="mav-icon-btn danger" onclick={() => deleteSource(src.id, src.name)} title="Delete"><Trash2 size={15} /></button>
          </div>
        </div>
      {/each}
      {#if embedSources.length === 0}
        <div class="mav-empty">No embed sources configured. Click "Add source" to create one.</div>
      {/if}
    </div>
  </div>
</AdminAppShell>

<!-- Edit sheet -->
<EmbedEditSheet
  open={editSheetOpen}
  source={editingSource}
  providers={data.providers}
  onClose={closeEditSheet}
/>

<!-- Defaults sheet -->
<DefaultsSheet
  open={defaultsSheetOpen}
  sources={data.sources}
  defaultSlots={data.defaultSlots as Record<string, unknown>[]}
  onClose={closeDefaults}
  onSaved={onDefaultsSaved}
/>

<style>
  .mav-page-bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
  .mav-lead { font-size: 12.5px; color: var(--a2-text-muted); margin: 0; min-width: 0; }
  .mav-page-actions { display: flex; gap: 8px; flex-wrap: wrap; }
  .mav-pill {
    display: inline-flex; align-items: center; gap: 7px; height: 38px; padding: 0 14px; border-radius: 11px;
    background: var(--a2-surface-1); border: 1px solid var(--a2-border-strong); font-size: 12.5px; font-weight: 500;
    color: var(--a2-text); cursor: pointer; transition: background 0.16s, border-color 0.16s;
  }
  .mav-pill:hover { background: var(--a2-surface-2); border-color: rgba(255, 246, 235, 0.22); }
  .mav-pill.primary { background: var(--a2-amber); border-color: var(--a2-amber); color: var(--a2-amber-ink); font-weight: 600; }
  .mav-pill.primary:hover { background: var(--a2-amber-hi); }
  .mav-notice { display: inline-flex; align-items: center; gap: 7px; padding: 10px 14px; background: var(--a2-green-soft); border: 1px solid var(--a2-green-border); border-radius: 11px; color: var(--a2-green); font-size: 12.5px; }
  .mav-error { padding: 10px 14px; background: var(--a2-red-soft); border: 1px solid var(--a2-red-border); border-radius: 11px; color: var(--a2-red); font-size: 12.5px; }
  .mav-card { background: linear-gradient(180deg, var(--a2-surface-1), var(--a2-bg-2)); border: 1px solid var(--a2-border); border-radius: 16px; padding: 16px; }
  .mav-card-h { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 14px; }
  .mav-card-h h2 { font-size: 14px; font-weight: 600; margin: 0; color: var(--a2-text); }
  .mav-sub { font-size: 11.5px; color: var(--a2-text-dim); }
  .mav-rows { display: flex; flex-direction: column; gap: 8px; }
  .mav-row { display: flex; align-items: center; gap: 12px; padding: 12px 14px; border-radius: 13px; background: var(--a2-surface-1); border: 1px solid var(--a2-border); transition: border-color 0.15s, background 0.15s; }
  .mav-row:hover { border-color: var(--a2-border-strong); background: var(--a2-surface-2); }
  .mav-row-ic { width: 34px; height: 34px; border-radius: 9px; flex: 0 0 auto; display: grid; place-items: center; background: var(--a2-surface-3); font-size: 15px; overflow: hidden; }
  .mav-row-main { min-width: 0; flex: 1 1 auto; }
  .mav-row-name { font-size: 13.5px; font-weight: 600; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; color: var(--a2-text); }
  .mav-row-meta { font-size: 11.5px; color: var(--a2-text-dim); margin-top: 3px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .mav-row-actions { display: flex; gap: 6px; flex: 0 0 auto; align-items: center; }
  .mav-chip { font-family: var(--a2-font-mono); font-size: 9px; letter-spacing: 0.1em; text-transform: uppercase; padding: 2.5px 7px; border-radius: 6px; font-weight: 600; }
  .mav-chip.ok { background: rgba(52, 211, 153, 0.15); color: #6ee7b7; }
  .mav-chip.warn { background: rgba(251, 146, 60, 0.16); color: #fdba74; }
  .mav-chip.mute { background: rgba(255, 246, 235, 0.06); color: var(--a2-text-dim); }
  /* Item 10: badge variant colours (matches the player's source-badge palette). */
  .mav-chip.badge-positive { background: rgba(52, 211, 153, 0.15); color: #6ee7b7; }
  .mav-chip.badge-warning { background: rgba(251, 146, 60, 0.16); color: #fdba74; }
  .mav-chip.badge-accent { background: rgba(255, 77, 125, 0.16); color: #f9a8b8; }
  .mav-chip.badge-neutral { background: rgba(255, 246, 235, 0.06); color: var(--a2-text-dim); }
  .mav-icon-btn { width: 32px; height: 32px; border-radius: 9px; display: grid; place-items: center; background: var(--a2-surface-2); border: 1px solid var(--a2-border); color: var(--a2-text-muted); cursor: pointer; transition: all 0.15s; }
  .mav-icon-btn:hover { color: var(--a2-text); border-color: var(--a2-border-strong); background: var(--a2-surface-3); }
  .mav-icon-btn.danger:hover { color: var(--a2-red); border-color: rgba(248, 113, 113, 0.35); }
  .mav-icon-btn:disabled { opacity: 0.35; cursor: default; }
  .mav-pos { flex: 0 0 auto; width: 18px; text-align: center; font-family: var(--a2-font-mono); font-size: 10.5px; color: var(--a2-text-dim); }
  .mav-pos-input {
    flex: 0 0 auto; width: 52px; height: 36px; text-align: center;
    border-radius: 9px; background: var(--a2-surface-2);
    border: 1px solid var(--a2-amber); color: var(--a2-text);
    font: inherit; font-size: 13px; font-weight: 600; outline: none;
  }
  .mav-pos-input:focus { box-shadow: 0 0 0 3px var(--a2-amber-soft); }
  .mav-tg { width: 38px; height: 22px; border-radius: 99px; background: rgba(255, 246, 235, 0.13); position: relative; flex: 0 0 auto; transition: background 0.18s; border: none; cursor: pointer; }
  .mav-tg::after { content: ""; position: absolute; top: 3px; left: 3px; width: 16px; height: 16px; border-radius: 50%; background: #fff; transition: transform 0.18s; }
  .mav-tg.on { background: var(--a2-amber); }
  .mav-tg.on::after { transform: translateX(16px); }
  .mav-empty { text-align: center; padding: 32px; color: var(--a2-text-dim); font-size: 13px; }
  .mav-toggle-err { font-size: 10px; color: var(--a2-red); margin-left: 4px; }
  .mav-tg:disabled { opacity: 0.5; cursor: default; }
</style>
