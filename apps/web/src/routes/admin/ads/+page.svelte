<script lang="ts">
  /**
   * /admin/ads — Adsterra ad-slot table + master switch + live status +
   * diagnostics. Change a key/URL here, no deploy needed.
   */
  import AdminAppShell from '$lib/components/admin2/AdminAppShell.svelte';
  import MavDropdown from '$lib/components/admin2/MavDropdown.svelte';
  import AdSlot from '$lib/components/ads/AdSlot.svelte';
  import { createOptimisticToggle } from '$lib/shared/optimistic-toggle.svelte';
  import { unwrapAction } from '$lib/shared/action-response';
  import { invalidateAll } from '$app/navigation';
  import { onMount } from 'svelte';
  import { ExternalLink, Eye, Pencil, X, RefreshCw, Copy, Trash2 } from 'lucide-svelte';
  import {
    getCspViolations, clearCspViolations,
    getAdDiagnostics, clearAdDiagnostics,
    type CspViolation, type AdDiagnostic,
  } from '$lib/client/ads/csp-violations';
  import type { PageData, ActionData } from './$types';

  let { data, form }: { data: PageData; form: ActionData } = $props();

  let notice = $state('');
  let errorMsg = $state('');
  $effect(() => {
    if (form?.ok) { notice = form.message ?? ''; errorMsg = ''; }
    else if (form?.message) { errorMsg = form.message; notice = ''; }
  });

  // FIX 4a: master switch (optimistic).
  const master = createOptimisticToggle();
  $effect(() => { master.init('master', data.adsEnabled); });
  async function toggleMaster() {
    const current = master.states['master'] ?? false;
    await master.run('master', current, async () => {
      const fd = new FormData();
      fd.set('ads_enabled', String(!current));
      const res = await fetch('?/toggleMaster', { method: 'POST', body: fd });
      return unwrapAction(res);
    });
    void invalidateAll();
  }

  // Per-slot enable/disable toggle (optimistic).
  const toggle = createOptimisticToggle();
  $effect(() => {
    for (const s of data.slots) toggle.init(s.placement, s.enabled);
  });

  async function toggleSlot(placement: string) {
    const current = toggle.states[placement] ?? false;
    await toggle.run(placement, current, async () => {
      const fd = new FormData();
      fd.set('placement', placement);
      fd.set('enabled', String(!current));
      const res = await fetch('?/toggle', { method: 'POST', body: fd });
      return unwrapAction(res);
    });
    void invalidateAll();
  }

  // FIX 4b: live status lookup (placement → latest status row).
  function statusFor(placement: string): { status: string; detail: string | null; updated_at: string } | null {
    return data.statuses.find((s) => s.placement === placement) ?? null;
  }
  function statusDot(status: string | null | undefined): 'ok' | 'err' | 'none' {
    if (status === 'filled') return 'ok';
    if (status === 'empty' || status === 'error') return 'err';
    return 'none';
  }

  // FIX 1: diagnostics — CSP violations + ad diagnostics (client-side, in-memory).
  let cspViolations = $state<CspViolation[]>([]);
  let adDiagnostics = $state<AdDiagnostic[]>([]);
  function refreshDiagnostics() {
    cspViolations = getCspViolations();
    adDiagnostics = getAdDiagnostics();
  }
  onMount(() => { refreshDiagnostics(); });
  function copyDiagnostics() {
    const text = JSON.stringify({ cspViolations, adDiagnostics }, null, 2);
    try { void navigator.clipboard.writeText(text); notice = 'Diagnostics copied to clipboard.'; } catch { errorMsg = 'Clipboard unavailable.'; }
  }
  function clearDiagnostics() {
    clearCspViolations();
    clearAdDiagnostics();
    refreshDiagnostics();
  }

  // Edit sheet state.
  let editing = $state<{ placement: string; kind: string; slot_key: string; script_url: string; container_id: string; width: string; height: string; enabled: boolean; notes: string } | null>(null);
  let sheetError = $state('');

  function startEdit(s: typeof data.slots[number]) {
    editing = {
      placement: s.placement,
      kind: s.kind,
      slot_key: s.slot_key,
      script_url: s.script_url,
      container_id: s.container_id ?? '',
      width: s.width != null ? String(s.width) : '',
      height: s.height != null ? String(s.height) : '',
      enabled: s.enabled,
      notes: s.notes ?? '',
    };
    sheetError = '';
  }
  function closeEdit() { editing = null; }

  async function saveSlot() {
    if (!editing) return;
    sheetError = '';
    const fd = new FormData();
    fd.set('placement', editing.placement);
    fd.set('kind', editing.kind);
    fd.set('slot_key', editing.slot_key);
    fd.set('script_url', editing.script_url);
    fd.set('container_id', editing.container_id);
    fd.set('width', editing.width);
    fd.set('height', editing.height);
    fd.set('enabled', String(editing.enabled));
    fd.set('notes', editing.notes);
    try {
      const res = await fetch('?/update', { method: 'POST', body: fd });
      const { ok, message } = await unwrapAction(res);
      if (ok) {
        editing = null;
        notice = message ?? 'Updated.';
        void invalidateAll();
      } else {
        sheetError = message ?? 'Update failed.';
      }
    } catch {
      sheetError = 'Network error.';
    }
  }

  // Preview state — renders the slot live in a sandbox card.
  let previewing = $state<string | null>(null);
  function openPreview(placement: string) { previewing = placement; }
  function closePreview() { previewing = null; }

  function maskKey(key: string): string {
    return key.length > 6 ? `…${key.slice(-6)}` : key;
  }

  function fmtDate(iso: string): string {
    try { return new Date(iso).toLocaleString(); } catch { return iso; }
  }
</script>

<svelte:head><title>Ads — Mavero Admin</title><meta name="robots" content="noindex,nofollow" /></svelte:head>

<AdminAppShell active="ads">
  <div class="mav-page-bar">
    <p class="mav-lead">Adsterra ad slots. Change a key or URL here — no deploy needed.</p>
    <div class="mav-page-actions">
      <a class="mav-pill" href="https://publishers.adsterra.com" target="_blank" rel="noopener noreferrer">
        <ExternalLink size={15} /> Adsterra Dashboard
      </a>
    </div>
  </div>

  <div class="mav-status">{data.statusLine}</div>
  {#if notice}<div class="mav-notice">{notice}</div>{/if}
  {#if errorMsg}<div class="mav-error">{errorMsg}</div>{/if}

  <!-- FIX 4a: MASTER ON/OFF switch -->
  <div class="mav-master-card" class:off={!(master.states['master'] ?? data.adsEnabled)}>
    <div class="mav-master-copy">
      <h2>Ads system</h2>
      <p>{master.states['master'] ?? data.adsEnabled ? 'ON — ads render across the app (Discover, Detail, Hero).' : 'OFF — every AdSlot renders nothing app-wide. No reserved space, no labels.'}</p>
    </div>
    <button
      class="mav-tg large"
      class:on={master.states['master'] ?? data.adsEnabled}
      disabled={master.inFlight['master']}
      onclick={toggleMaster}
      aria-label="Toggle ads system"
    ></button>
  </div>

  <div class="mav-card">
    <div class="mav-card-h">
      <h2>Ad slots</h2>
      <div class="mav-card-actions">
        <span class="mav-sub">{data.slots.length} entries</span>
        <button class="mav-icon-btn" onclick={() => invalidateAll()} title="Refresh status"><RefreshCw size={14} /></button>
      </div>
    </div>
    <div class="mav-table">
      <div class="mav-thead">
        <span>Placement</span>
        <span>Kind</span>
        <span>Size</span>
        <span>Status</span>
        <span>Enabled</span>
        <span></span>
      </div>
      {#each data.slots as s (s.placement)}
        <div class="mav-trow">
          <span class="mav-tcol-pl">{s.placement}</span>
          <span class="mav-tcol-kind">{s.kind}</span>
          <span class="mav-mono">{s.width && s.height ? `${s.width}×${s.height}` : 'native'}</span>
          <span class="mav-status-cell">
            <span class="mav-dot {statusDot(statusFor(s.placement)?.status)}" title={statusFor(s.placement)?.detail ?? 'not tested'}></span>
            <span class="mav-status-detail">{statusFor(s.placement)?.status ?? '—'}</span>
          </span>
          <span>
            <button
              class="mav-tg"
              class:on={toggle.states[s.placement] ?? s.enabled}
              disabled={toggle.inFlight[s.placement]}
              onclick={() => toggleSlot(s.placement)}
              aria-label="Toggle {s.placement}"
            ></button>
          </span>
          <span class="mav-tcol-actions">
            <button class="mav-icon-btn" onclick={() => openPreview(s.placement)} title="Preview"><Eye size={15} /></button>
            <button class="mav-icon-btn" onclick={() => startEdit(s)} title="Edit"><Pencil size={15} /></button>
          </span>
        </div>
      {/each}
    </div>
  </div>

  <!-- FIX 1: Diagnostics — CSP violations + ad fill diagnostics -->
  <div class="mav-card">
    <div class="mav-card-h">
      <h2>Diagnostics</h2>
      <div class="mav-card-actions">
        <button class="mav-pill small" onclick={refreshDiagnostics}><RefreshCw size={13} /> Refresh</button>
        <button class="mav-pill small" onclick={copyDiagnostics}><Copy size={13} /> Copy</button>
        <button class="mav-pill small" onclick={clearDiagnostics}><Trash2 size={13} /> Clear</button>
      </div>
    </div>
    {#if cspViolations.length === 0 && adDiagnostics.length === 0}
      <p class="mav-empty-inline">No CSP violations or ad-fill failures captured this session. Browse the app (Discover/Detail) then Refresh.</p>
    {/if}
    {#if cspViolations.length > 0}
      <div class="mav-diag-section">
        <h3>CSP violations ({cspViolations.length})</h3>
        <div class="mav-diag-table">
          <div class="mav-diag-row mav-diag-head"><span>Directive</span><span>Blocked URI</span><span>Source</span><span>Line</span></div>
          {#each cspViolations as v}
            <div class="mav-diag-row"><span class="mav-mono">{v.directive}</span><span class="mav-mono">{v.blockedURI}</span><span class="mav-mono">{v.sourceFile}</span><span>{v.lineNumber}</span></div>
          {/each}
        </div>
      </div>
    {/if}
    {#if adDiagnostics.length > 0}
      <div class="mav-diag-section">
        <h3>Ad fill failures ({adDiagnostics.length})</h3>
        <div class="mav-diag-table">
          <div class="mav-diag-row mav-diag-head"><span>Placement</span><span>Children</span><span>Duration</span><span>At</span></div>
          {#each adDiagnostics as d}
            <div class="mav-diag-row"><span>{d.placement}</span><span>{d.childrenFound}</span><span class="mav-mono">{d.durationMs}ms</span><span class="mav-mono">{d.at}</span></div>
          {/each}
        </div>
      </div>
    {/if}
  </div>
</AdminAppShell>

<!-- Edit sheet -->
{#if editing}
  <div class="mav-sheet-wrap on" onclick={closeEdit}>
    <div class="mav-sheet-bg"></div>
    <div class="mav-sheet" onclick={(e) => e.stopPropagation()}>
      <div class="mav-sheet-h"><h3>Edit {editing.placement}</h3><button type="button" class="mav-icon-btn" onclick={closeEdit}><X size={15} /></button></div>
      <div class="mav-sheet-b">
        {#if sheetError}<div class="mav-error">{sheetError}</div>{/if}
        <form method="POST" action="?/update" id="ads-edit-form" style="display:contents;">
          <input type="hidden" name="placement" value={editing.placement} />
          <div class="mav-field">
            <label>Kind</label>
            <MavDropdown value={editing.kind} options={[{value:'native',label:'Native'},{value:'banner',label:'Banner'}]} onchange={(v) => { if (editing) editing.kind = v; }} />
            <input type="hidden" name="kind" value={editing.kind} />
          </div>
          <div class="mav-field"><label>Slot key</label><input class="mav-input" name="slot_key" value={editing.slot_key} oninput={(e) => { if (editing) editing.slot_key = e.currentTarget.value; }} /></div>
          <div class="mav-field"><label>Script URL</label><input class="mav-input" name="script_url" value={editing.script_url} oninput={(e) => { if (editing) editing.script_url = e.currentTarget.value; }} /></div>
          {#if editing.kind === 'native'}
            <div class="mav-field"><label>Container ID</label><input class="mav-input" name="container_id" value={editing.container_id} oninput={(e) => { if (editing) editing.container_id = e.currentTarget.value; }} /></div>
          {/if}
          {#if editing.kind === 'banner'}
            <div class="mav-field-row">
              <div class="mav-field"><label>Width</label><input class="mav-input" type="number" name="width" value={editing.width} oninput={(e) => { if (editing) editing.width = e.currentTarget.value; }} /></div>
              <div class="mav-field"><label>Height</label><input class="mav-input" type="number" name="height" value={editing.height} oninput={(e) => { if (editing) editing.height = e.currentTarget.value; }} /></div>
            </div>
          {/if}
          <div class="mav-field"><label>Notes</label><input class="mav-input" name="notes" value={editing.notes} oninput={(e) => { if (editing) editing.notes = e.currentTarget.value; }} /></div>
          <div class="mav-field">
            <label>Enabled</label>
            <MavDropdown value={String(editing.enabled)} options={[{value:'true',label:'Enabled'},{value:'false',label:'Disabled'}]} onchange={(v) => { if (editing) editing.enabled = v === 'true'; }} />
            <input type="hidden" name="enabled" value={String(editing.enabled)} />
          </div>
        </form>
      </div>
      <div class="mav-sheet-f">
        <button type="button" class="mav-pill" onclick={closeEdit}>Cancel</button>
        <button type="submit" form="ads-edit-form" class="mav-pill primary">Save</button>
      </div>
    </div>
  </div>
{/if}

<!-- Preview sheet — renders the slot live (always: admin preview overrides ad-free) -->
{#if previewing}
  <div class="mav-sheet-wrap on" onclick={closePreview}>
    <div class="mav-sheet-bg"></div>
    <div class="mav-sheet" style="width:min(720px,100%);" onclick={(e) => e.stopPropagation()}>
      <div class="mav-sheet-h"><h3>Preview — {previewing}</h3><button type="button" class="mav-icon-btn" onclick={closePreview}><X size={15} /></button></div>
      <div class="mav-sheet-b">
        <p style="font-size:12px;color:var(--a2-text-muted);margin:0 0 12px;">Live render of this slot as it appears in the app (ads-free gate bypassed for the preview).</p>
        <AdSlot placement={previewing} hasActiveAdFree={false} />
      </div>
    </div>
  </div>
{/if}

<style>
  .mav-page-bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
  .mav-lead { font-size: 12.5px; color: var(--a2-text-muted); margin: 0; }
  .mav-page-actions { display: flex; gap: 8px; }
  .mav-pill { display: inline-flex; align-items: center; gap: 7px; height: 38px; padding: 0 14px; border-radius: 11px; background: var(--a2-surface-1); border: 1px solid var(--a2-border-strong); font-size: 12.5px; font-weight: 500; color: var(--a2-text); cursor: pointer; text-decoration: none; transition: background 0.16s, border-color 0.16s; }
  .mav-pill:hover { background: var(--a2-surface-2); }
  .mav-pill.primary { background: var(--a2-amber); border-color: var(--a2-amber); color: var(--a2-amber-ink); font-weight: 600; }
  .mav-status { font-family: var(--a2-font-mono); font-size: 11px; color: var(--a2-amber); margin: 8px 0; letter-spacing: 0.04em; }
  .mav-notice { padding: 10px 14px; background: var(--a2-green-soft); border: 1px solid var(--a2-green-border); border-radius: 11px; color: var(--a2-green); font-size: 12.5px; margin-bottom: 12px; }
  .mav-error { padding: 10px 14px; background: var(--a2-red-soft); border: 1px solid var(--a2-red-border); border-radius: 11px; color: var(--a2-red); font-size: 12.5px; margin-bottom: 12px; }
  .mav-card { background: linear-gradient(180deg, var(--a2-surface-1), var(--a2-bg-2)); border: 1px solid var(--a2-border); border-radius: 16px; padding: 16px; margin-bottom: 16px; }
  .mav-card-h { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 14px; }
  .mav-card-h h2 { font-size: 14px; font-weight: 600; margin: 0; color: var(--a2-text); }
  .mav-card-actions { display: flex; align-items: center; gap: 8px; }
  .mav-sub { font-size: 11.5px; color: var(--a2-text-dim); }
  .mav-table { display: flex; flex-direction: column; gap: 6px; }
  .mav-thead, .mav-trow { display: grid; grid-template-columns: 1.4fr 0.6fr 0.7fr 0.8fr 0.5fr 0.7fr; gap: 10px; align-items: center; padding: 10px 12px; border-radius: 11px; }
  .mav-thead { font-family: var(--a2-font-mono); font-size: 9.5px; letter-spacing: 0.12em; text-transform: uppercase; color: var(--a2-text-dim); }
  .mav-trow { background: var(--a2-surface-1); border: 1px solid var(--a2-border); font-size: 12.5px; color: var(--a2-text); }
  .mav-trow:hover { border-color: var(--a2-border-strong); background: var(--a2-surface-2); }
  .mav-tcol-pl { font-weight: 600; }
  .mav-tcol-kind { font-family: var(--a2-font-mono); font-size: 10px; color: var(--a2-amber); text-transform: uppercase; letter-spacing: 0.08em; }
  .mav-mono { font-family: var(--a2-font-mono); font-size: 11px; color: var(--a2-text-muted); }
  /* FIX 4a: master switch card */
  .mav-master-card { display: flex; align-items: center; justify-content: space-between; gap: 16px; background: linear-gradient(135deg, var(--a2-surface-1), var(--a2-bg-2)); border: 1px solid var(--a2-amber); border-radius: 16px; padding: 18px 20px; margin-bottom: 16px; }
  .mav-master-card.off { border-color: var(--a2-border); opacity: 0.7; }
  .mav-master-copy h2 { font-size: 15px; font-weight: 650; margin: 0 0 4px; color: var(--a2-text); }
  .mav-master-copy p { font-size: 12px; color: var(--a2-text-muted); margin: 0; line-height: 1.5; }
  .mav-tg.large { width: 52px; height: 30px; }
  .mav-tg.large::after { width: 22px; height: 22px; top: 4px; left: 4px; }
  .mav-tg.large.on::after { transform: translateX(22px); }
  /* FIX 4b: live status dots */
  .mav-status-cell { display: flex; align-items: center; gap: 6px; }
  .mav-dot { width: 10px; height: 10px; border-radius: 50%; flex-shrink: 0; }
  .mav-dot.ok { background: #34d399; box-shadow: 0 0 6px rgba(52, 211, 153, 0.5); }
  .mav-dot.err { background: #f87171; box-shadow: 0 0 6px rgba(248, 113, 113, 0.5); }
  .mav-dot.none { background: rgba(255, 246, 235, 0.15); }
  .mav-status-detail { font-size: 11px; color: var(--a2-text-dim); font-family: var(--a2-font-mono); }
  /* FIX 1: diagnostics */
  .mav-empty-inline { font-size: 12px; color: var(--a2-text-dim); margin: 0; padding: 8px 0; }
  .mav-diag-section { margin-top: 12px; }
  .mav-diag-section h3 { font-size: 12px; font-weight: 600; margin: 0 0 8px; color: var(--a2-text); }
  .mav-diag-table { display: flex; flex-direction: column; gap: 4px; }
  .mav-diag-row { display: grid; grid-template-columns: 1fr 1.4fr 1.4fr 0.5fr; gap: 8px; padding: 6px 10px; border-radius: 8px; background: var(--a2-surface-1); border: 1px solid var(--a2-border); font-size: 11px; color: var(--a2-text); }
  .mav-diag-head { font-family: var(--a2-font-mono); font-size: 9px; letter-spacing: 0.1em; text-transform: uppercase; color: var(--a2-text-dim); }
  .mav-pill.small { height: 30px; padding: 0 10px; font-size: 11px; }
  .mav-tcol-date { font-size: 11px; color: var(--a2-text-dim); }
  .mav-tcol-actions { display: flex; gap: 6px; justify-content: flex-end; }
  .mav-icon-btn { width: 30px; height: 30px; border-radius: 8px; display: grid; place-items: center; background: var(--a2-surface-2); border: 1px solid var(--a2-border); color: var(--a2-text-muted); cursor: pointer; transition: all 0.15s; }
  .mav-icon-btn:hover { color: var(--a2-text); border-color: var(--a2-border-strong); }
  .mav-tg { width: 38px; height: 22px; border-radius: 99px; background: rgba(255, 246, 235, 0.13); position: relative; flex: 0 0 auto; transition: background 0.18s; border: none; cursor: pointer; }
  .mav-tg::after { content: ""; position: absolute; top: 3px; left: 3px; width: 16px; height: 16px; border-radius: 50%; background: #fff; transition: transform 0.18s; }
  .mav-tg.on { background: var(--a2-amber); }
  .mav-tg.on::after { transform: translateX(16px); }
  .mav-tg:disabled { opacity: 0.5; cursor: default; }
  .mav-sheet-wrap { position: fixed; inset: 0; z-index: 70; display: grid; place-items: center; padding: 16px; }
  .mav-sheet-bg { position: absolute; inset: 0; background: rgba(6, 4, 3, 0.74); backdrop-filter: blur(3px); }
  .mav-sheet { position: relative; width: min(540px, 100%); max-height: 86vh; background: var(--a2-glass); border: 1px solid var(--a2-border-strong); border-radius: 20px; backdrop-filter: blur(26px); display: flex; flex-direction: column; overflow: hidden; box-shadow: 0 40px 90px -40px rgba(0, 0, 0, 0.95); }
  .mav-sheet-h { display: flex; align-items: center; gap: 12px; padding: 16px 18px; border-bottom: 1px solid var(--a2-border); }
  .mav-sheet-h h3 { font-size: 15px; font-weight: 600; flex: 1; margin: 0; color: var(--a2-text); }
  .mav-sheet-b { overflow-y: auto; padding: 16px 18px; display: flex; flex-direction: column; gap: 14px; overscroll-behavior: contain; }
  .mav-sheet-f { padding: 14px 18px; border-top: 1px solid var(--a2-border); display: flex; gap: 9px; justify-content: flex-end; }
  .mav-field label { display: block; font-family: var(--a2-font-mono); font-size: 9.5px; letter-spacing: 0.14em; text-transform: uppercase; color: var(--a2-text-dim); margin-bottom: 7px; }
  .mav-field-row { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  .mav-input { width: 100%; height: 42px; border-radius: 11px; background: var(--a2-surface-1); border: 1px solid var(--a2-border-strong); color: var(--a2-text); padding: 0 13px; font: inherit; font-size: 13.5px; outline: none; transition: border-color 0.15s; }
  .mav-input:focus { border-color: var(--a2-amber); box-shadow: 0 0 0 3px var(--a2-amber-soft); }
  @media (max-width: 640px) { .mav-thead, .mav-trow { grid-template-columns: 1fr; gap: 4px; } .mav-thead { display: none; } }
</style>
