<script lang="ts">
  // ============================================================
  // Discover redesign P1 — the FILTER BAR (always visible, collapsed
  // by default). Sits at the top of the Discover body, above the
  // rails (default view) or the results grid (active filter):
  //   [ Filters (N) ]        +  type tabs  All | Movies | Shows | Anime
  //   `Thriller ✕` `Slasher ✕` `No Comedy ✕`  +  `Clear all`
  //
  // Pure presentation: the state lives in the page URL (source of
  // truth), chips are built by the shared taxonomy helpers, and every
  // interaction is delegated upward. Mobile-first: the chips wrap,
  // nothing overflows at 360px.
  // ============================================================
  import { SlidersHorizontal, X } from 'lucide-svelte';
  import { haptic } from '$lib/client/haptics';
  import {
    type DiscoverFilterChip,
    type DiscoverFilterType
  } from '$lib/shared/discover-taxonomy';

  let {
    activeCount = 0,
    type = 'all',
    chips = [],
    onOpen = () => {},
    onTypeChange = () => {},
    onRemoveChip = () => {},
    onClearAll = () => {}
  }: {
    activeCount?: number;
    type?: DiscoverFilterType;
    chips?: DiscoverFilterChip[];
    onOpen?: () => void;
    onTypeChange?: (type: DiscoverFilterType) => void;
    onRemoveChip?: (chip: DiscoverFilterChip) => void;
    onClearAll?: () => void;
  } = $props();

  const TYPE_TABS: { value: DiscoverFilterType; label: string }[] = [
    { value: 'all', label: 'All' },
    { value: 'movie', label: 'Movies' },
    { value: 'tv', label: 'Shows' },
    { value: 'anime', label: 'Anime' }
  ];

  function open() {
    haptic();
    onOpen();
  }
  function changeType(next: DiscoverFilterType) {
    if (next === type) return;
    haptic();
    onTypeChange(next);
  }
  function removeChip(chip: DiscoverFilterChip) {
    haptic();
    onRemoveChip(chip);
  }
  function clearAll() {
    haptic();
    onClearAll();
  }
</script>

<div class="dfb">
  <div class="dfb-bar">
    <button class="dfb-open" type="button" onclick={open}>
      <SlidersHorizontal size={14} aria-hidden="true" />
      <span>Filters</span>
      {#if activeCount > 0}<span class="dfb-count">{activeCount}</span>{/if}
    </button>
    <div class="dfb-tabs" role="tablist" aria-label="Content type">
      {#each TYPE_TABS as tab (tab.value)}
        <button
          class="dfb-tab"
          type="button"
          role="tab"
          aria-selected={type === tab.value}
          class:active={type === tab.value}
          onclick={() => changeType(tab.value)}
        >{tab.label}</button>
      {/each}
    </div>
  </div>

  {#if chips.length > 0}
    <div class="dfb-chips" aria-label="Active filters">
      {#each chips as chip (chip.key)}
        <button
          class="dfb-chip"
          class:exclude={chip.tone === 'exclude'}
          type="button"
          aria-label={`Remove filter ${chip.label}`}
          onclick={() => removeChip(chip)}
        >
          <span>{chip.label}</span>
          <X size={11} aria-hidden="true" />
        </button>
      {/each}
      <button class="dfb-clear" type="button" onclick={clearAll}>Clear all</button>
    </div>
  {/if}
</div>

<style>
  .dfb {
    display: flex; flex-direction: column; gap: 9px;
    /* The same gutter every DiscoverSection rail owns — the bar and the
       grid align with the rails they sit above / replace. */
    padding: 0 var(--d-gutter, clamp(16px, 5vw, 48px));
  }
  .dfb-bar { display: flex; align-items: center; gap: 8px; }
  .dfb-open {
    flex: none;
    display: inline-flex; align-items: center; gap: 7px;
    padding: 9px 13px; border-radius: 12px;
    border: 1px solid var(--color-border-strong);
    background: var(--color-surface-raised);
    color: var(--color-text);
    font-size: 0.78rem; font-weight: 700;
    cursor: pointer;
  }
  .dfb-open :global(svg) { color: var(--color-warning); }
  .dfb-count {
    min-width: 18px; text-align: center;
    font-size: 0.6rem; font-weight: 700;
    background: var(--color-warning); color: #1a1205;
    border-radius: 999px; padding: 1px 6px;
  }
  .dfb-tabs { display: flex; gap: 6px; margin-left: auto; }
  .dfb-tab {
    padding: 7px 11px; border-radius: 10px;
    border: 1px solid var(--color-border);
    background: transparent;
    color: var(--color-text-muted);
    font-size: 0.7rem;
    cursor: pointer;
    white-space: nowrap;
  }
  .dfb-tab.active {
    background: var(--color-text); color: #141210;
    border-color: var(--color-text); font-weight: 700;
  }
  .dfb-chips { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
  .dfb-chip {
    display: inline-flex; align-items: center; gap: 5px;
    font-size: 0.64rem; padding: 5px 9px;
    border-radius: 999px;
    border: 1px solid var(--color-warning);
    background: rgba(245, 165, 36, 0.13);
    color: var(--color-warning);
    cursor: pointer;
  }
  .dfb-chip.exclude {
    border-color: var(--color-danger);
    background: rgba(255, 77, 109, 0.12);
    color: var(--color-danger);
  }
  .dfb-chip.exclude span { text-decoration: line-through; }
  .dfb-clear {
    margin-left: 2px;
    font-size: 0.62rem;
    color: var(--color-text-deep);
    background: transparent; border: 0;
    cursor: pointer;
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  @media (max-width: 420px) {
    /* Nothing overflows at 360px: tabs shrink to the four labels and
       the Filters button drops its label text (icon + badge remain). */
    .dfb-open span:not(.dfb-count) { display: none; }
    .dfb-open { padding: 9px 11px; }
    .dfb-tab { padding: 7px 9px; }
  }
</style>
