<script lang="ts">
  // ============================================================
  // Upcoming upgrade — the DATE RAIL (one section per release date).
  //
  // Replaces the vertical card stack: a date header ("SUN, DEC 27" +
  // count + a Today/Tomorrow pill where it applies) and BELOW it a
  // HORIZONTAL scroll rail of that date's compact cards (scroll-snap,
  // ~2.2 cards visible on a phone, the page never scrolls sideways).
  //
  // Desktop: a right/left edge arrow, rendered ONLY while the rail can
  // actually scroll in that direction (measured, not assumed — a
  // short rail never shows a dead button). Touch devices scroll
  // natively, so the arrows hide under (hover: none).
  //
  // The infinite-scroll sentinel lives on the PAGE (one for all
  // rails) — this component owns only its own scroll geometry.
  // ============================================================
  import { ChevronLeft, ChevronRight } from 'lucide-svelte';
  import { haptic } from '$lib/client/haptics';
  import UpcomingCard from '$components/UpcomingCard.svelte';
  import { upcomingDayRelativeLabel, type UpcomingCardModel } from '$lib/shared/upcoming-view';

  let {
    date,
    label,
    items,
    todayDate,
    reminderIds,
    detailHref = () => null,
    onToggleReminder = () => {}
  }: {
    /** ISO date key (YYYY-MM-DD) — the keyed each() identity. */
    date: string;
    /** "SUN, DEC 27" — precomputed by the page (single month/day tables). */
    label: string;
    items: UpcomingCardModel[];
    todayDate: string;
    /** The device-reminded ids (drives every bell). */
    reminderIds: Set<string>;
    detailHref?: (item: UpcomingCardModel) => string | null;
    onToggleReminder?: (item: UpcomingCardModel) => void;
  } = $props();

  let railEl = $state<HTMLElement | undefined>();
  let canLeft = $state(false);
  let canRight = $state(false);

  const relativeLabel = $derived(upcomingDayRelativeLabel(date, todayDate));

  function measure() {
    const el = railEl;
    if (!el) {
      canLeft = false;
      canRight = false;
      return;
    }
    canLeft = el.scrollLeft > 4;
    canRight = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
  }

  // Re-measure whenever the items change (new rails, appended pages) —
  // the geometry read also makes the effect track railEl bindings.
  $effect(() => {
    void items.length;
    void railEl;
    measure();
  });

  function scrollBy(dir: 1 | -1) {
    const el = railEl;
    if (!el) return;
    haptic();
    const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollBy({ left: dir * Math.max(220, el.clientWidth * 0.72), behavior: reduced ? 'auto' : 'smooth' });
  }
</script>

<svelte:window onresize={measure} />

<section class="urail" aria-label={`Releases on ${label}`}>
  <header class="urail-head">
    <h2 class="urail-label">{label}</h2>
    {#if relativeLabel}
      <span class="urail-relative">{relativeLabel}</span>
    {/if}
    <span class="urail-count">{items.length} {items.length === 1 ? 'title' : 'titles'}</span>
  </header>
  <div class="urail-wrap">
    {#if canLeft}
      <button type="button" class="urail-arrow urail-arrow-left" aria-label={`Scroll the ${label} rail back`} onclick={() => scrollBy(-1)}>
        <ChevronLeft size={16} />
      </button>
    {/if}
    <div class="urail-track" bind:this={railEl} onscroll={measure}>
      {#each items as item (item.id)}
        <UpcomingCard
          {item}
          href={detailHref(item)}
          reminded={reminderIds.has(item.id)}
          {todayDate}
          {onToggleReminder}
        />
      {/each}
    </div>
    {#if canRight}
      <button type="button" class="urail-arrow urail-arrow-right" aria-label={`Scroll the ${label} rail forward`} onclick={() => scrollBy(1)}>
        <ChevronRight size={16} />
      </button>
    {/if}
  </div>
</section>

<style>
  .urail { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
  .urail-head {
    display: flex; align-items: center; gap: 8px;
    padding-bottom: 8px;
    border-bottom: 1px solid var(--color-border);
    min-width: 0;
  }
  .urail-label {
    margin: 0;
    color: var(--color-primary);
    font-size: 0.66rem; font-weight: 800;
    letter-spacing: 0.12em; text-transform: uppercase;
    text-shadow: 0 0 10px rgba(255, 255, 255, 0.25);
    white-space: nowrap;
  }
  .urail-relative {
    padding: 2px 8px;
    border-radius: 999px;
    background: var(--color-primary);
    color: #050708;
    font-size: 0.56rem; font-weight: 800;
    letter-spacing: 0.06em; text-transform: uppercase;
    flex: 0 0 auto;
  }
  .urail-count { margin-left: auto; color: var(--color-text-deep); font-size: 0.6rem; font-weight: 700; white-space: nowrap; }

  .urail-wrap { position: relative; min-width: 0; }
  .urail-track {
    display: flex; gap: 8px;
    overflow-x: auto;
    scroll-snap-type: x proximity;
    scrollbar-width: none;
    -webkit-overflow-scrolling: touch;
    /* Negative-margin trick: the rail bleeds to the section edge so the
       snap line lands flush while the first card aligns with the header. */
    padding-bottom: 4px;
  }
  .urail-track::-webkit-scrollbar { display: none; }
  .urail-track > :global(.ucard) { scroll-snap-align: start; }

  /* Desktop edge arrows — only while the rail can scroll that way. */
  .urail-arrow {
    position: absolute;
    top: 50%;
    transform: translateY(-50%);
    z-index: 2;
    display: grid; place-items: center;
    width: 32px; height: 32px;
    border-radius: 50%;
    border: 1px solid var(--color-border-strong);
    background: rgba(5, 7, 8, 0.78);
    backdrop-filter: blur(8px);
    color: var(--color-text);
    cursor: pointer;
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.4);
    transition: background var(--motion-fast) var(--ease-out), border-color var(--motion-fast) var(--ease-out);
  }
  .urail-arrow:hover { border-color: var(--color-primary-border); background: rgba(5, 7, 8, 0.92); }
  .urail-arrow:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }
  .urail-arrow-left { left: -6px; }
  .urail-arrow-right { right: -6px; }

  /* Touch devices scroll natively — the arrows never appear there. */
  @media (hover: none) {
    .urail-arrow { display: none; }
  }
</style>
