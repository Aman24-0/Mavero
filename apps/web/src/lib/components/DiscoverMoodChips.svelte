<script lang="ts">
  // ============================================================
  // Discover redesign P2 — the MOOD CHIPS ROW (the discovery layer on
  // the default view, above the filter bar). Horizontal scroll row of
  // preset pills, the mockup's mood-pill look:
  //   Edge of your seat · Feel-good · Mind-bending · Chilling ·
  //   Laugh out loud · Epic · Cozy
  //
  // Tap → the page writes ?mood=<id> (the SAME URL state the filter
  // uses — shareable, back-button-safe) and the results grid renders
  // the mood bundle with the mood header. The active pill stays
  // tappable: tapping it again returns to the default view. Pure
  // presentation — the state lives in the page URL, the bundles in the
  // shared taxonomy; the page decides apply-vs-clear.
  // Mobile-first: pills scroll horizontally (no wrap), nothing
  // overflows at 360px.
  // ============================================================
  import { DISCOVER_MOODS } from '$lib/shared/discover-taxonomy';
  import { haptic } from '$lib/client/haptics';

  let {
    activeId = null,
    onSelect = () => {}
  }: {
    /** The active mood id (from the URL) or null (default view). */
    activeId?: string | null;
    /** Bubbles EVERY tap — the page toggles (same id again = clear). */
    onSelect?: (id: string) => void;
  } = $props();

  function tap(id: string) {
    haptic();
    onSelect(id);
  }
</script>

<div class="dmc" role="group" aria-label="Browse by mood">
  <div class="dmc-row">
    {#each DISCOVER_MOODS as mood (mood.id)}
      <button
        class="dmc-pill"
        class:on={activeId === mood.id}
        type="button"
        aria-pressed={activeId === mood.id}
        onclick={() => tap(mood.id)}
      >{mood.label}</button>
    {/each}
  </div>
</div>

<style>
  .dmc-row {
    display: flex; gap: 8px;
    overflow-x: auto; scrollbar-width: none;
    -webkit-overflow-scrolling: touch;
    /* The same gutter the filter bar below and the rails own. */
    padding: 0 var(--d-gutter, clamp(16px, 5vw, 48px)) 2px;
  }
  .dmc-row::-webkit-scrollbar { display: none; }
  .dmc-pill {
    flex: 0 0 auto;
    padding: 8px 14px;
    border-radius: 999px;
    border: 1px solid var(--color-border);
    background: var(--color-surface-raised);
    color: var(--color-text-muted);
    font-size: 0.76rem; font-weight: 600;
    white-space: nowrap;
    cursor: pointer;
    transition: border-color var(--motion-fast) var(--ease-out), color var(--motion-fast) var(--ease-out), background var(--motion-fast) var(--ease-out);
  }
  .dmc-pill:hover { border-color: var(--color-border-strong); color: var(--color-text); }
  .dmc-pill.on {
    border-color: var(--color-warning);
    background: rgba(245, 165, 36, 0.13);
    color: var(--color-warning);
    font-weight: 700;
  }
  .dmc-pill:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }
  @media (prefers-reduced-motion: reduce) {
    .dmc-pill { transition: none; }
  }
</style>
