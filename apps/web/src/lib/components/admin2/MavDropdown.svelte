<script lang="ts">
  /**
   * Custom Dropdown — redesign v2 (Part 9).
   * No native <select> popups. Matches the mockup's listbox:
   *   - button with chevron that rotates on open
   *   - popover anchored under the field
   *   - selected option highlighted with amber soft + check icon
   *   - closes on select, outside click, Escape
   *   - keyboard: ArrowUp/Down + Enter + Escape
   */
  import { onMount, onDestroy } from 'svelte';
  import { Check, ChevronDown } from 'lucide-svelte';

  type Option = { value: string; label: string };

  let {
    value = '' as string,
    options = [] as Option[],
    placeholder = 'Select…' as string,
    onchange,
  }: {
    value?: string;
    options?: Option[];
    placeholder?: string;
    onchange?: (value: string) => void;
  } = $props();

  let open = $state(false);
  let container: HTMLElement;

  const selectedLabel = $derived(options.find((o) => o.value === value)?.label ?? placeholder);

  function toggle() {
    open = !open;
  }

  function select(opt: Option) {
    value = opt.value;
    open = false;
    onchange?.(opt.value);
  }

  // 2026-12-30 — OUTSIDE-CLOSE FIX (the Defaults sheet's two dropdowns stayed
  // open together and overlapped). The listener was a BUBBLING document
  // `click`; the sheet's own wrapper calls stopPropagation() (so clicks inside
  // the sheet never reach the backdrop), which also stopped this listener
  // from ever firing — opening a second dropdown never closed the first.
  // A CAPTURE-phase pointerdown runs top-down BEFORE any target handler, so
  // stopPropagation() in the sheet cannot swallow it: pressing anywhere
  // outside this dropdown (including another dropdown's button) closes it.
  function handleOutsidePointer(e: PointerEvent) {
    if (container && !container.contains(e.target as Node)) {
      open = false;
    }
  }

  function handleKeydown(e: KeyboardEvent) {
    if (!open) return;
    if (e.key === 'Escape') {
      open = false;
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const opts = options;
      if (opts.length === 0) return;
      const currentIndex = opts.findIndex((o) => o.value === value);
      let nextIndex: number;
      if (e.key === 'ArrowDown') {
        nextIndex = currentIndex < 0 || currentIndex >= opts.length - 1 ? 0 : currentIndex + 1;
      } else {
        nextIndex = currentIndex <= 0 ? opts.length - 1 : currentIndex - 1;
      }
      value = opts[nextIndex].value;
      onchange?.(opts[nextIndex].value);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      open = false;
    }
  }

  onMount(() => {
    document.addEventListener('pointerdown', handleOutsidePointer, true);
    document.addEventListener('keydown', handleKeydown);
  });
  onDestroy(() => {
    if (typeof document !== 'undefined') {
      document.removeEventListener('pointerdown', handleOutsidePointer, true);
      document.removeEventListener('keydown', handleKeydown);
    }
  });
</script>

<div class="mav-dd" class:open bind:this={container}>
  <button type="button" class="mav-dd-btn" onclick={toggle}>
    <span>{selectedLabel}</span>
    <ChevronDown size={15} class="mav-dd-chev" />
  </button>
  {#if open}
    <div class="mav-dd-list" role="listbox">
      {#each options as opt (opt.value)}
        <button
          type="button"
          class="mav-dd-opt"
          role="option"
          aria-selected={opt.value === value}
          onclick={() => select(opt)}
        >
          <span>{opt.label}</span>
          {#if opt.value === value}
            <Check size={13} class="mav-dd-tick" />
          {/if}
        </button>
      {/each}
    </div>
  {/if}
</div>

<style>
  .mav-dd { position: relative; }
  .mav-dd-btn {
    width: 100%;
    height: 42px;
    border-radius: 11px;
    background: var(--a2-surface-1);
    border: 1px solid var(--a2-border-strong);
    color: var(--a2-text);
    padding: 0 38px 0 13px;
    font: inherit;
    font-size: 13.5px;
    text-align: left;
    position: relative;
    cursor: pointer;
    transition: border-color 0.15s;
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .mav-dd-btn:hover { border-color: rgba(255, 246, 235, 0.2); }
  .mav-dd.open .mav-dd-btn {
    border-color: var(--a2-amber);
    box-shadow: 0 0 0 3px var(--a2-amber-soft);
  }
  .mav-dd-chev {
    position: absolute;
    right: 13px;
    top: 50%;
    transform: translateY(-50%) rotate(0deg);
    transition: transform 0.18s;
    color: var(--a2-text-muted);
  }
  .mav-dd.open .mav-dd-chev { transform: translateY(-50%) rotate(180deg); }
  .mav-dd-list {
    position: absolute;
    left: 0;
    right: 0;
    top: calc(100% + 6px);
    z-index: 30;
    background: var(--a2-surface-2);
    border: 1px solid var(--a2-border-strong);
    border-radius: 12px;
    padding: 5px;
    box-shadow: 0 24px 50px -20px rgba(0, 0, 0, 0.9);
    max-height: 240px;
    overflow-y: auto;
  }
  .mav-dd-opt {
    display: flex;
    align-items: center;
    gap: 9px;
    width: 100%;
    padding: 9px 10px;
    border-radius: 8px;
    font-size: 13px;
    color: var(--a2-text-muted);
    text-align: left;
    transition: background 0.12s, color 0.12s;
    cursor: pointer;
    border: none;
    background: none;
  }
  .mav-dd-opt:hover { background: rgba(255, 246, 235, 0.06); color: var(--a2-text); }
  .mav-dd-opt[aria-selected='true'] {
    background: var(--a2-amber-soft);
    color: var(--a2-amber);
    font-weight: 600;
  }
  .mav-dd-tick { margin-left: auto; }
</style>
