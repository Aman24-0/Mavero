<script lang="ts">
  // Player v3 concept port — the SERVER SHEET (three columns), opened from the
  // top-left server pill.
  //
  //   ┌ SERVER ─────┬ SOURCE ──────┬ QUALITY ─────┐
  //   │ VidCat  ●   │ English      │ Auto (1080p) │
  //   │ VidFly  ●   │ Hindi        │ 1080p        │
  //   │ VidBlue ⚠   │ Auto         │ 720p …       │
  //   └─────────────┴──────────────┴──────────────┘
  //
  //   * SERVER  — the watch route's sourceOptions (providers). Rows carry a
  //     STATUS DOT derived from the public-config status field
  //     (active → ok/green; experimental|maintenance → warn/amber). Choosing
  //     one re-resolves through the shell's EXISTING chooseSource path.
  //   * SOURCE  — the ACTIVE source's resolver-exposed server entries
  //     (metadata.servers: one URL per language for 'split' servers). Rows
  //     show the entry's language (fallback: label) + its server group.
  //     Choosing one switches the stream through the shell's EXISTING
  //     setServer path (no re-resolve; position is captured).
  //   * QUALITY — the ACTIVE stream's real options (engine HLS ladder with
  //     AUTO first, else the per-stream list). Choosing one applies the
  //     shell's EXISTING setInternalQuality / setQuality paths.
  //
  // Selecting a server (provider) or a quality CLOSES the sheet — the stream
  // re-prepares and the loading state shows (exactly the mockup's flow).
  // Selecting a source entry also closes the sheet (the stream switches).
  // Only REAL rows render — honest-empty states when a column has no data.
  // The sheet is small (~560px), frosted, rounded 20, scrim behind
  // (PlayerGlassSheet chrome: focus trap, Escape, scrim click, landscape
  // shrink).
  import PlayerGlassSheet from './PlayerGlassSheet.svelte';
  import SourceIcon from '$lib/components/source/SourceIcon.svelte';
  import { sourceBadgeLabel } from '$lib/shared/source-presentation';
  import { Check } from 'lucide-svelte';
  import type { PlayerServerOption, PlayerSourceOption } from '$lib/shared/player';

  export let sourceOptions: PlayerSourceOption[] = [];
  export let activeSourceId = '';
  export let onChooseSource: (sourceId: string, variant?: string) => void = () => {};
  export let servers: PlayerServerOption[] = [];
  export let selectedServer = '';
  export let onServer: (url: string) => void = () => {};
  export let qualityOptions: Array<{ id: string; label: string; selected: boolean }> = [];
  export let qualityMode: 'internal' | 'stream' | 'none' = 'none';
  export let onChooseQuality: (id: string, mode: 'internal' | 'stream') => void = () => {};
  /** 'split' = one URL per language (audio decided in Source); 'hls' = one
   *  stream with a quality ladder + real audio tracks. Drives the sub-label. */
  export let serverKind: 'split' | 'hls' = 'split';
  export let anchor: HTMLElement | null = null;
  export let closing = false;
  export let onClose: () => void = () => {};
  export let onOpenChange: (open: boolean) => void = () => {};

  // SERVER column grouping: category name (order of first appearance),
  // "Other" last — the same contract the legacy source sheet used, so an
  // admin's category assignment still shapes the list.
  $: groupedSourceOptions = (() => {
    const groups: { name: string; options: PlayerSourceOption[] }[] = [];
    const seen = new Set<string>();
    for (const option of sourceOptions) {
      const name = option.categoryName ?? 'Other';
      if (!seen.has(name)) {
        seen.add(name);
        groups.push({ name, options: [] });
      }
      groups.find((g) => g.name === name)?.options.push(option);
    }
    const otherIdx = groups.findIndex((g) => g.name === 'Other');
    if (otherIdx !== -1 && otherIdx !== groups.length - 1) {
      const [other] = groups.splice(otherIdx, 1);
      groups.push(other);
    }
    return groups;
  })();

  // Status dot: green ok / amber warn / grey off. Public-config statuses:
  // active → ok; experimental|maintenance → warn (degraded/bleeding edge);
  // anything else (or absent) → ok — the row is listed, so it is selectable.
  function serverStatusClass(status?: string): string {
    if (status === 'experimental' || status === 'maintenance') return 'warn';
    if (status === 'disabled' || status === 'retired') return 'off';
    return '';
  }

  // SOURCE rows: the entry's LANGUAGE is the primary text (a language-split
  // server's rows are languages); the server group rides as the meta. Falls
  // back to the entry label when no language was supplied.
  $: sourceRows = servers;

  function sourceRowName(entry: PlayerServerOption): string {
    return entry.language ?? entry.label ?? 'Source';
  }
  function sourceRowMeta(entry: PlayerServerOption): string {
    return entry.server ?? '';
  }

  function chooseServerOption(option: PlayerSourceOption): void {
    onChooseSource(option.id);
    onClose();
  }
  function chooseServerVariant(option: PlayerSourceOption, variant: string): void {
    onChooseSource(option.id, variant);
    onClose();
  }
  function chooseSourceEntry(entry: PlayerServerOption): void {
    if (entry.url !== selectedServer) {
      onServer(entry.url);
      onClose();
    }
  }
  function chooseQualityRow(option: { id: string; label: string; selected: boolean }): void {
    if (option.selected || qualityMode === 'none') return;
    onChooseQuality(option.id, qualityMode);
    onClose();
  }
</script>

<PlayerGlassSheet title="Server &amp; source" sub={serverKind === 'hls' ? 'HLS · quality ladder' : 'per-language URLs'} placement="left" {anchor} {closing} {onClose} {onOpenChange}>
  <div class="cols">
    <div class="col">
      <div class="col-title">Server</div>
      <div class="col-list" role="listbox" aria-label="Server">
        {#if sourceOptions.length === 0}
          <p class="empty">No sources available for this title yet.</p>
        {:else}
          {#each groupedSourceOptions as group (group.name)}
            {#if groupedSourceOptions.length > 1 || group.name !== 'Other'}<div class="col-group-label" aria-hidden="true">{group.name}</div>{/if}
            {#each group.options as option (option.id)}
              <div class="row-wrap">
                <button class="row" role="option" aria-selected={option.id === activeSourceId} type="button" onclick={() => chooseServerOption(option)}>
                  <span class="dot {serverStatusClass(option.status)}" aria-hidden="true"></span>
                  <span class="rn">{option.name}</span>
                  {#if option.id === activeSourceId}<span class="rm"><Check size={13} strokeWidth={2.2} aria-hidden="true" /></span>{/if}
                </button>
                {#if option.variants && option.variants.length > 0}
                  <div class="variant-row" role="group" aria-label={`${option.name} variants`}>
                    {#each option.variants as variant (variant)}
                      <button class="variant-button" class:active={option.id === activeSourceId} type="button" aria-pressed={option.id === activeSourceId} onclick={() => chooseServerVariant(option, variant)}>{variant === 'sub' ? 'SUB' : variant === 'dub' ? 'DUB' : variant.toUpperCase()}</button>
                    {/each}
                  </div>
                {/if}
              </div>
            {/each}
          {/each}
        {/if}
      </div>
    </div>
    <div class="col">
      <div class="col-title">Source</div>
      <div class="col-list" role="listbox" aria-label="Source">
        {#if sourceRows.length === 0}
          <p class="empty">Single source — nothing to switch.</p>
        {:else}
          {#each sourceRows as entry (entry.url)}
            <button class="row" role="option" aria-selected={entry.url === selectedServer} type="button" onclick={() => chooseSourceEntry(entry)}>
              <span class="rn">{sourceRowName(entry)}</span>
              {#if sourceRowMeta(entry)}<span class="rm">{sourceRowMeta(entry)}</span>{/if}
            </button>
          {/each}
        {/if}
      </div>
    </div>
    <div class="col">
      <div class="col-title">Quality</div>
      <div class="col-list" role="listbox" aria-label="Quality">
        {#if qualityOptions.length === 0}
          <p class="empty">Source default.</p>
        {:else}
          {#each qualityOptions as option (option.id)}
            <button class="row" role="option" aria-selected={option.selected} type="button" onclick={() => chooseQualityRow(option)}>
              <span class="rn">{option.label}</span>
              {#if option.id === '' || option.id === 'auto'}<span class="rm">auto</span>{/if}
            </button>
          {/each}
        {/if}
      </div>
    </div>
  </div>
</PlayerGlassSheet>

<style>
  .cols { display: grid; grid-template-columns: 1fr 1fr 0.95fr; gap: 8px; width: min(560px, calc(100vw - 32px)); }
  .col { min-width: 0; }
  .col-title { font-family: 'Azeret Mono', ui-monospace, monospace; font-size: 9.5px; letter-spacing: 0.16em; text-transform: uppercase; color: var(--pg-ink-deep, #8b95a3); padding: 0 8px 6px; }
  .col-list { display: flex; flex-direction: column; gap: 2px; max-height: 196px; overflow-y: auto; overscroll-behavior: contain; padding-right: 2px; }
  .col-list::-webkit-scrollbar { width: 4px; }
  .col-list::-webkit-scrollbar-thumb { background: rgba(12, 16, 24, 0.18); border-radius: 99px; }
  .col-group-label { font-family: 'Azeret Mono', ui-monospace, monospace; font-size: 9px; letter-spacing: 0.14em; text-transform: uppercase; color: var(--pg-ink-deep, #8b95a3); padding: 6px 9px 3px; }

  .row-wrap { display: flex; flex-direction: column; gap: 2px; }
  .row {
    display: flex; align-items: center; gap: 7px; padding: 8px 9px; border-radius: 10px;
    cursor: pointer; border: 0; background: transparent; color: var(--pg-ink, #0e1218);
    font: inherit; text-align: left; width: 100%;
    transition: background 0.14s var(--pg-ease, ease-out);
  }
  .row:hover { background: rgba(12, 16, 24, 0.06); }
  .row:focus-visible { outline: 2px solid var(--pg-accent-ink, #c81f52); outline-offset: 1px; }
  .row[aria-selected='true'] { background: rgba(255, 77, 125, 0.13); color: var(--pg-accent-ink, #c81f52); font-weight: 650; }
  .rn { font-size: 12.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
  .rm { margin-left: auto; font-family: 'Azeret Mono', ui-monospace, monospace; font-size: 9.5px; color: var(--pg-ink-deep, #8b95a3); flex: 0 0 auto; display: inline-flex; align-items: center; }
  .dot { width: 6px; height: 6px; border-radius: 50%; flex: 0 0 auto; background: #16a34a; box-shadow: 0 0 0 3px rgba(22, 163, 74, 0.16); }
  .dot.warn { background: #d97706; box-shadow: 0 0 0 3px rgba(217, 119, 6, 0.16); }
  .dot.off { background: #b6bec9; box-shadow: 0 0 0 3px rgba(182, 190, 201, 0.2); }
  .empty { padding: 10px; font-size: 11.5px; color: var(--pg-ink-deep, #8b95a3); font-style: italic; }

  .variant-row { display: flex; gap: 4px; padding: 0 9px 6px 22px; }
  .variant-button {
    border: 1px solid rgba(12, 16, 24, 0.14); background: rgba(12, 16, 24, 0.04); color: var(--pg-ink-dim, #5b6573);
    font: inherit; font-size: 9.5px; font-weight: 650; letter-spacing: 0.06em;
    padding: 3px 8px; border-radius: 7px; cursor: pointer;
    transition: background 0.14s var(--pg-ease, ease-out), color 0.14s var(--pg-ease, ease-out);
  }
  .variant-button:hover, .variant-button:focus-visible { background: rgba(12, 16, 24, 0.1); color: var(--pg-ink, #0e1218); }
  .variant-button.active { background: rgba(255, 77, 125, 0.13); border-color: rgba(255, 77, 125, 0.4); color: var(--pg-accent-ink, #c81f52); }
  .variant-button:focus-visible { outline: 2px solid var(--pg-accent-ink, #c81f52); outline-offset: 1px; }

  /* Narrow phones: two columns, quality spans the full width below. */
  @media (max-width: 720px) {
    .cols { grid-template-columns: 1fr 1fr; width: calc(100vw - 32px); }
    .col:last-child { grid-column: 1 / -1; }
    .col:last-child .col-list { max-height: 110px; }
  }
  /* Landscape phones: the lists shrink and scroll — never overflow. */
  @media (orientation: landscape) and (max-height: 560px) {
    .cols { width: min(520px, calc(100vw - 20px)); }
    .col-list { max-height: 140px; }
  }
  @media (prefers-reduced-motion: reduce) {
    .row, .variant-button { transition: none; }
  }
</style>
