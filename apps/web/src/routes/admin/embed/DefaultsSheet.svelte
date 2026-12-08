<script lang="ts">
  /**
   * DefaultsSheet — redesign v2 (Part 8).
   * ONE sheet, four rows: Movies · Series · Anime · Adult.
   * ONE dropdown per row. ONE "Save all 4" button.
   *
   * Backend mapping: the current config stores default source IDs per content
   * type (single default per type via the `default_source_slots` table or the
   * legacy `defaults` object). This sheet maps the 4 UI selections to the
   * `saveDefaultSlots` action which accepts source IDs per category.
   */
  import MavDropdown from '$lib/components/admin2/MavDropdown.svelte';
  import { X } from 'lucide-svelte';

  let {
    open = false,
    sources = [] as Record<string, unknown>[],
    defaults = null as Record<string, unknown> | null,
    defaultSlots = [] as Record<string, unknown>[],
    onClose,
  }: {
    open?: boolean;
    sources?: Record<string, unknown>[];
    defaults?: Record<string, unknown> | null;
    defaultSlots?: Record<string, unknown>[];
    onClose: () => void;
  } = $props();

  // The 4 content types
  const types = [
    { key: 'movie', label: 'Movies', sub: 'movie' },
    { key: 'tv', label: 'Series', sub: 'tv' },
    { key: 'anime', label: 'Anime', sub: 'anime' },
    { key: 'adult', label: 'Adult', sub: 'adult' },
  ];

  // Build dropdown options from sources + a "none" option
  const sourceOptions = $derived([
    { value: '', label: '— None —' },
    ...(sources ?? []).map((s: Record<string, unknown>) => ({
      value: String(s.id),
      label: String(s.name ?? ''),
    })),
  ]);

  // Current selections (initialized from existing defaults)
  let selections = $state<Record<string, string>>({ movie: '', tv: '', anime: '', adult: '' });

  $effect(() => {
    // Read from defaultSlots (the ordered-slot table) or from legacy defaults
    const init: Record<string, string> = { movie: '', tv: '', anime: '', adult: '' };
    if (defaultSlots && defaultSlots.length > 0) {
      for (const slot of defaultSlots) {
        const cat = String(slot.category ?? '');
        if (cat in init) init[cat] = String(slot.source_id ?? '');
      }
    } else if (defaults) {
      // Legacy: defaults object has movie_default_source_id, tv_default_source_id, etc.
      init.movie = String((defaults as Record<string, unknown>).movie_default_source_id ?? '');
      init.tv = String((defaults as Record<string, unknown>).tv_default_source_id ?? '');
      init.anime = String((defaults as Record<string, unknown>).anime_default_source_id ?? '');
      init.adult = String((defaults as Record<string, unknown>).adult_default_source_id ?? '');
    }
    selections = init;
  });

  // Build the form data for the single save action
  function buildFormData(): FormData {
    const fd = new FormData();
    for (const t of types) {
      fd.set(`slot_${t.key}`, selections[t.key] || '');
    }
    return fd;
  }

  async function saveAll() {
    try {
      await fetch('?/saveDefaultSlots', { method: 'POST', body: buildFormData() });
      onClose();
    } catch {
      // fail soft — keep the sheet open so the user can retry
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
        <button type="button" class="mav-pill primary" onclick={saveAll}>Save all 4</button>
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
  .mav-icon-btn { width: 32px; height: 32px; border-radius: 9px; display: grid; place-items: center; background: var(--a2-surface-2); border: 1px solid var(--a2-border); color: var(--a2-text-muted); cursor: pointer; }
  @media (max-width: 640px) { .mav-def-row { grid-template-columns: 1fr; gap: 6px; } }
</style>
