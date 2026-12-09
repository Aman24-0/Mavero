<script lang="ts">
  /**
   * DefaultsSheet — redesign v2 (Part 8, fixed).
   * ONE sheet, four rows: Movies · Series · Anime · Adult.
   * ONE dropdown per row. ONE "Save all 4" button.
   *
   * FIX 1: content-type keys MUST match the backend's
   * VALID_DEFAULT_CONTENT_TYPES = {movie, series, anime, adult}. The UI
   * previously used 'tv' for the Series row — assertDefaultContentType('tv')
   * throws, so the Series default was never written (the toast still said
   * "Defaults updated."). All four UI keys now use the canonical 'series'.
   * Writes use 'series'; reads resolve both 'series' and any legacy 'tv'
   * row back into the Series selection (backward compatibility).
   */
  import MavDropdown from '$lib/components/admin2/MavDropdown.svelte';
  import { unwrapAction } from '$lib/shared/action-response';
  import { X } from 'lucide-svelte';

  let {
    open = false,
    sources = [] as Record<string, unknown>[],
    defaultSlots = [] as Record<string, unknown>[],
    onClose,
    onSaved,
  }: {
    open?: boolean;
    sources?: Record<string, unknown>[];
    defaultSlots?: Record<string, unknown>[];
    onClose: () => void;
    onSaved?: (message: string) => void;
  } = $props();

  const types = [
    { key: 'movie', label: 'Movies', sub: 'movie' },
    { key: 'series', label: 'Series', sub: 'series' },
    { key: 'anime', label: 'Anime', sub: 'anime' },
    { key: 'adult', label: 'Adult', sub: 'adult' },
  ];

  const sourceOptions = $derived([
    { value: '', label: '— None —' },
    ...(sources ?? []).map((s: Record<string, unknown>) => ({
      value: String(s.id),
      label: String(s.name ?? ''),
    })),
  ]);

  let selections = $state<Record<string, string>>({ movie: '', series: '', anime: '', adult: '' });
  let errorMsg = $state('');
  let saving = $state(false);

  // Pre-select from defaultSlots. The slot rows are keyed by `content_type`
  // (the DB column the saveAllDefaults action writes). FIX 1: the canonical
  // key for the Series row is 'series'; a legacy row stored under 'tv' is
  // resolved back to 'series' so the operator still sees a previously-saved
  // (pre-fix) Series default. All WRITES go out as 'series'.
  $effect(() => {
    const init: Record<string, string> = { movie: '', series: '', anime: '', adult: '' };
    for (const slot of defaultSlots ?? []) {
      let cat = String(slot.category ?? slot.content_type ?? '');
      if (cat === 'tv') cat = 'series'; // legacy backward-compat read
      const sid = String(slot.source_id ?? '');
      if (cat in init && sid) init[cat] = sid;
    }
    selections = init;
  });

  async function saveAll() {
    saving = true;
    errorMsg = '';
    try {
      const fd = new FormData();
      fd.set('slot_movie', selections.movie || '');
      fd.set('slot_series', selections.series || '');
      fd.set('slot_anime', selections.anime || '');
      fd.set('slot_adult', selections.adult || '');

      const res = await fetch('?/saveAllDefaults', { method: 'POST', body: fd });
      const { ok, message } = await unwrapAction(res);

      if (ok) {
        onClose();
        onSaved?.(message ?? 'Defaults updated.');
      } else {
        // Partial failure (one of the four types failed) OR full failure.
        // Keep the sheet open so the admin can read the per-type result and
        // retry — only a fully-successful save closes the sheet.
        errorMsg = message ?? 'Save failed.';
      }
    } catch {
      errorMsg = 'Network error — could not reach the server.';
    } finally {
      saving = false;
    }
  }
</script>

{#if open}
  <div class="mav-sheet-wrap on" onclick={onClose}>
    <div class="mav-sheet-bg"></div>
    <div class="mav-sheet" onclick={(e) => e.stopPropagation()}>
      <div class="mav-sheet-h">
        <h3>Default sources</h3>
        <button type="button" class="mav-icon-btn" onclick={onClose}><X size={15} /></button>
      </div>
      <div class="mav-sheet-b">
        <p style="font-size: 12px; color: var(--a2-text-muted); line-height: 1.6; margin: 0;">
          Pick one default per content type. All four save together.
        </p>
        {#if errorMsg}<div class="mav-error">{errorMsg}</div>{/if}
        <div class="mav-def-grid">
          {#each types as t (t.key)}
            <div class="mav-def-row">
              <div class="mav-def-type">
                {t.label}
                <small>{t.sub}</small>
              </div>
              <MavDropdown
                value={selections[t.key]}
                options={sourceOptions}
                placeholder="Select…"
                onchange={(v) => (selections[t.key] = v)}
              />
            </div>
          {/each}
        </div>
      </div>
      <div class="mav-sheet-f">
        <button type="button" class="mav-pill" onclick={onClose}>Cancel</button>
        <button type="button" class="mav-pill primary" onclick={saveAll} disabled={saving}>
          {saving ? 'Saving…' : 'Save all 4'}
        </button>
      </div>
    </div>
  </div>
{/if}

<style>
  .mav-sheet-wrap { position: fixed; inset: 0; z-index: 70; display: grid; place-items: center; padding: 16px; }
  .mav-sheet-bg { position: absolute; inset: 0; background: rgba(6, 4, 3, 0.74); backdrop-filter: blur(3px); }
  .mav-sheet { position: relative; width: min(540px, 100%); max-height: 86vh; background: var(--a2-glass); border: 1px solid var(--a2-border-strong); border-radius: 20px; backdrop-filter: blur(26px); display: flex; flex-direction: column; overflow: hidden; box-shadow: 0 40px 90px -40px rgba(0, 0, 0, 0.95); }
  .mav-sheet-h { display: flex; align-items: center; gap: 12px; padding: 16px 18px; border-bottom: 1px solid var(--a2-border); }
  .mav-sheet-h h3 { font-size: 15px; font-weight: 600; flex: 1; margin: 0; color: var(--a2-text); }
  .mav-sheet-b { overflow-y: auto; padding: 16px 18px; display: flex; flex-direction: column; gap: 14px; overscroll-behavior: contain; }
  .mav-sheet-f { padding: 14px 18px; border-top: 1px solid var(--a2-border); display: flex; gap: 9px; justify-content: flex-end; padding-bottom: calc(14px + env(safe-area-inset-bottom)); }
  .mav-def-grid { display: flex; flex-direction: column; gap: 12px; }
  .mav-def-row { display: grid; grid-template-columns: 92px 1fr; gap: 10px; align-items: center; }
  .mav-def-type { font-size: 12.5px; font-weight: 600; color: var(--a2-text); }
  .mav-def-type small { display: block; font-family: var(--a2-font-mono); font-size: 9px; color: var(--a2-text-dim); letter-spacing: 0.1em; text-transform: uppercase; margin-top: 2px; }
  .mav-pill { display: inline-flex; align-items: center; gap: 7px; height: 38px; padding: 0 14px; border-radius: 11px; background: var(--a2-surface-1); border: 1px solid var(--a2-border-strong); font-size: 12.5px; font-weight: 500; color: var(--a2-text); cursor: pointer; }
  .mav-pill.primary { background: var(--a2-amber); border-color: var(--a2-amber); color: var(--a2-amber-ink); font-weight: 600; }
  .mav-pill:disabled { opacity: 0.5; cursor: default; }
  .mav-icon-btn { width: 32px; height: 32px; border-radius: 9px; display: grid; place-items: center; background: var(--a2-surface-2); border: 1px solid var(--a2-border); color: var(--a2-text-muted); cursor: pointer; }
  .mav-error { padding: 10px 14px; background: var(--a2-red-soft); border: 1px solid var(--a2-red-border); border-radius: 11px; color: var(--a2-red); font-size: 12.5px; }
  @media (max-width: 640px) { .mav-def-row { grid-template-columns: 1fr; gap: 6px; } }
</style>
