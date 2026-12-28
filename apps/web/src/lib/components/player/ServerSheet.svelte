<script lang="ts">
  // Player v3 — the SERVER SHEET (three columns), opened from the top-left
  // server pill. Part 1 data mapping (2026-12):
  //
  //   ┌ SERVER ─────┬ SOURCE ──────┬ QUALITY ─────┐
  //   │ Vidstream ● │ Auto         │ Auto (1080p) │
  //   │ Vidstream ● │ English      │ 1080p        │
  //   │ VidMovies ● │ Hindi        │ 720p …       │
  //   └─────────────┴──────────────┴──────────────┘
  //
  //   * SERVER  — the actual ADAPTERS that produced URLs for this title, flat
  //     (NO group headers, NEVER "DirectStream" — that is the native player's
  //     name, not a source). Derived from `servers[].server` (Vidstream,
  //     Vidstream, VidMovies — the resolver's merged groups).
  //     The field already exists on the resolver result — no hardcoded list,
  //     no resolver change needed. Choosing an adapter switches playback to
  //     that adapter's first URL (the shell's EXISTING setServer — no
  //     re-resolve; position captured) and repopulates SOURCE.
  //   * SOURCE  — the URL rows the SELECTED adapter returned (filtered from
  //     `servers` by the adapter name). Each row shows the language (fallback:
  //     label) + the small provider label. Choosing one switches via setServer.
  //   * QUALITY — the qualities of the SELECTED source row (the entry's own
  //     qualities, else the engine HLS ladder with AUTO first, else the
  //     per-stream list). Honest empty state "Source default." when none.
  //
  // Selecting a source or a quality CLOSES the sheet (the stream re-prepares).
  // Selecting an adapter keeps the sheet open (SOURCE repopulates reactively).
  // The right-side embed pill (PlayerShell source-chip) is a SEPARATE sheet
  // that switches native⇄embed providers — it is NOT this sheet.
  import PlayerGlassSheet from './PlayerGlassSheet.svelte';
  import { Check } from 'lucide-svelte';
  import type { PlayerServerOption } from '$lib/shared/player';

  export let servers: PlayerServerOption[] = [];
  export let selectedServer = '';
  export let onServer: (url: string) => void = () => {};
  // BUG 2: the health ledger from PlayerShell — maps URL → 'untried' | 'green' | 'red'.
  export let serverHealthLedger: Record<string, 'untried' | 'green' | 'red'> = {};
  export let qualityOptions: Array<{ id: string; label: string; selected: boolean }> = [];
  export let qualityMode: 'internal' | 'stream' | 'none' = 'none';
  export let onChooseQuality: (id: string, mode: 'internal' | 'stream') => void = () => {};
  // PART 3 — the QUALITY column shows the SELECTED SOURCE ROW's own qualities,
  // not whatever is currently playing. The selected source row is the one
  // matching selectedServer (highlighted in the SOURCE column). If the playing
  // source is in a different adapter, fall back to the first row in the list.
  // If the row has its own qualities[] ladder, use those. Otherwise fall back
  // to the pre-computed qualityOptions from PlayerControls (engine/stream
  // levels). If neither → "Source default."
  $: selectedSourceRow = sourceRows.find((entry) => entry.url === selectedServer) ?? sourceRows[0];
  $: rowQualities = selectedSourceRow?.qualities ?? [];
  $: effectiveQualityOptions = rowQualities.length > 0
    ? [{ id: '', label: 'Auto', selected: selectedServer === selectedSourceRow?.url }, ...rowQualities.map((q) => ({ id: q.url, label: q.label, selected: q.url === selectedServer }))]
    : qualityOptions;
  /** 'split' = one URL per language (audio decided in Source); 'hls' = one
   *  stream with a quality ladder + real audio tracks. Drives the sub-label. */
  export let serverKind: 'split' | 'hls' = 'split';
  export let anchor: HTMLElement | null = null;
  export let closing = false;
  export let onClose: () => void = () => {};
  export let onOpenChange: (open: boolean) => void = () => {};

  // SERVER column = the unique adapter names from `servers[].server`, in order
  // of first appearance. NEVER "DirectStream" (that is the native player name,
  // not an adapter — it never appears in servers[].server). NO group headers.
  $: adapters = (() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const entry of servers) {
      const name = entry.server ?? 'Source';
      if (!seen.has(name)) { seen.add(name); list.push(name); }
    }
    return list;
  })();

  // The adapter of the currently-playing source row (fallback: the first
  // adapter so the SOURCE column is never empty on open). Part C — this is
  // a LOCAL selection state, NOT derived from selectedServer. Tapping a
  // server (adapter) only updates this local state + repopulates SOURCE;
  // it does NOT trigger onServer/playback. Only tapping a SOURCE row calls
  // onServer (which switches the stream + closes the sheet).
  let selectedAdapterLocal = '';
  // Part C — only sync the local adapter when selectedServer actually changes
  // (sheet open / source switch). chooseAdapter can freely override it without
  // the reactive statement overwriting it.
  let lastSyncedServer = '';
  $: if (selectedServer !== lastSyncedServer) {
    lastSyncedServer = selectedServer;
    selectedAdapterLocal = servers.find((entry) => entry.url === selectedServer)?.server ?? adapters[0] ?? '';
  }

  // SOURCE column = the selected adapter's URL rows (Part C — uses the LOCAL
  // selection, not the playing source's adapter).
  $: sourceRows = servers.filter((entry) => (entry.server ?? 'Source') === selectedAdapterLocal);

  // BUG 2: health lookup for a source row — returns the ledger state by URL.
  function healthFor(url: string): 'untried' | 'green' | 'red' {
    return serverHealthLedger[url] ?? 'untried';
  }

  function sourceRowName(entry: PlayerServerOption): string {
    return entry.language ?? entry.label ?? 'Source';
  }
  // Watch/player fixes (topic 4b) — the SOURCE row's right-side meta USED to
  // render `entry.server` — the ADAPTER NAME the SERVER column already shows
  // (and the very column the user picked to reveal these rows), so every
  // SOURCE row repeated the same string. The redundant meta is DROPPED: the
  // row now shows the health dot + the language/label name only, and no
  // empty meta span is ever rendered.

  // Part C — selecting a server (adapter) ONLY updates the local selection
  // scope + repopulates the SOURCE column. It does NOT trigger onServer or
  // playback. The sheet stays open so the user can pick a source.
  function chooseAdapter(adapter: string): void {
    selectedAdapterLocal = adapter;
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
        {#if adapters.length === 0}
          <p class="empty">No adapters available for this title yet.</p>
        {:else}
          {#each adapters as adapter (adapter)}
            <button class="row" role="option" aria-selected={adapter === selectedAdapterLocal} type="button" onclick={() => chooseAdapter(adapter)}>
              <span class="dot" class:dot-green={adapters.some((a) => a === adapter && servers.filter((e) => (e.server ?? 'Source') === adapter).every((e) => serverHealthLedger[e.url] === 'green'))} class:dot-red={servers.filter((e) => (e.server ?? 'Source') === adapter).every((e) => serverHealthLedger[e.url] === 'red')} aria-hidden="true"></span>
              <span class="rn">{adapter}</span>
              {#if adapter === selectedAdapterLocal}<span class="rm"><Check size={13} strokeWidth={2.2} aria-hidden="true" /></span>{/if}
            </button>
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
            <button class="row" class:row-red={healthFor(entry.url) === 'red'} class:row-green={healthFor(entry.url) === 'green'} role="option" aria-selected={entry.url === selectedServer} type="button" onclick={() => chooseSourceEntry(entry)}>
              <span class="dot" class:dot-green={healthFor(entry.url) === 'green'} class:dot-red={healthFor(entry.url) === 'red'} aria-hidden="true"></span>
              <span class="rn">{sourceRowName(entry)}</span>
            </button>
          {/each}
        {/if}
      </div>
    </div>
    <div class="col">
      <div class="col-title">Quality</div>
      <div class="col-list" role="listbox" aria-label="Quality">
        {#if effectiveQualityOptions.length === 0}
          <p class="empty">Source default.</p>
        {:else}
          {#each effectiveQualityOptions as option (option.id)}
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
  /* FIX 6 — portrait overflow. The old width used VIEWPORT units
     (calc(100vw - 32px) portrait / calc(100vw - 20px) landscape) while the
     glass sheet itself is inset + has its own 14px padding, so the grid
     was wider than the sheet's CONTENT box and the right-hand source label
     (e.g. "Vidstream") spilled past the sheet's right edge. The grid now
     fills the sheet's content box (width: 100%) and every flex child can
     shrink (min-width: 0) with overflow hidden + ellipsis, so nothing ever
     leaves the sheet in portrait or landscape. */
  .cols { display: grid; grid-template-columns: 1fr 1fr 0.95fr; gap: 8px; width: 100%; max-width: 560px; }
  .col { min-width: 0; }
  .col-title { font-family: 'Azeret Mono', ui-monospace, monospace; font-size: 9.5px; letter-spacing: 0.16em; text-transform: uppercase; color: var(--pg-ink-deep, #8b95a3); padding: 0 8px 6px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .col-list { display: flex; flex-direction: column; gap: 2px; max-height: 196px; overflow-y: auto; overscroll-behavior: contain; -webkit-overflow-scrolling: touch; padding-right: 2px; min-width: 0; overflow-x: hidden; }
  .col-list::-webkit-scrollbar { width: 4px; }
  .col-list::-webkit-scrollbar-thumb { background: rgba(12, 16, 24, 0.18); border-radius: 99px; }

  .row {
    display: flex; align-items: center; gap: 7px; padding: 8px 9px; border-radius: 10px;
    cursor: pointer; border: 0; background: transparent; color: var(--pg-ink, #0e1218);
    font: inherit; text-align: left; width: 100%;
    /* FIX 6 — a row can never push wider than its column. */
    min-width: 0; max-width: 100%; overflow: hidden;
    transition: background 0.14s var(--pg-ease, ease-out);
  }
  .row:hover { background: rgba(12, 16, 24, 0.06); }
  .row:focus-visible { outline: 2px solid var(--pg-accent-ink, #c81f52); outline-offset: 1px; }
  .row[aria-selected='true'] { background: rgba(255, 77, 125, 0.13); color: var(--pg-accent-ink, #c81f52); font-weight: 650; }
  .rn { font-size: 12.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
  /* FIX 6 — the right-hand meta label ("Vidstream", "Auto") may shrink too:
     without it the label forced the row past the sheet edge in portrait. */
  .rm { margin-left: auto; font-family: 'Azeret Mono', ui-monospace, monospace; font-size: 9.5px; color: var(--pg-ink-deep, #8b95a3); flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; display: inline-flex; align-items: center; }
  .dot { width: 6px; height: 6px; border-radius: 50%; flex: 0 0 auto; background: rgba(12, 16, 24, 0.16); box-shadow: none; }
  /* BUG 2: health dots — green = played, red = failed, neutral = untried */
  .dot-green { background: #16a34a; box-shadow: 0 0 0 3px rgba(22, 163, 74, 0.16); }
  .dot-red { background: #dc2626; box-shadow: 0 0 0 3px rgba(220, 38, 38, 0.16); }
  /* BUG 2: a red row is dimmed so the user sees it failed */
  .row-red { opacity: 0.45; }
  .row-red .rn { text-decoration: line-through; }
  .empty { padding: 10px; font-size: 11.5px; color: var(--pg-ink-deep, #8b95a3); font-style: italic; }

  /* Narrow phones: two columns, quality spans the full width below. */
  @media (max-width: 720px) {
    .cols { grid-template-columns: 1fr 1fr; }
    .col { min-width: 0; overflow: hidden; }
    .col:last-child { grid-column: 1 / -1; }
    .col:last-child .col-list { max-height: 110px; }
  }
  /* Landscape phones: the lists shrink and scroll — never overflow. */
  @media (orientation: landscape) and (max-height: 560px) {
    .cols { max-width: 520px; }
    .col-list { max-height: 140px; }
  }
  @media (prefers-reduced-motion: reduce) {
    .row { transition: none; }
  }
</style>
