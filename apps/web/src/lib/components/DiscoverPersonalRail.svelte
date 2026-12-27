<script lang="ts">
  // ============================================================
  // MAVERO — Discover redesign P4: a PERSONAL RAIL on the default view
  // ("Because you watched …", "Picked for you").
  //
  // Client-loaded LAZILY (IntersectionObserver — the same pattern the
  // collection rails use): the skeleton mirrors the ContentRail
  // geometry so the fetch never shifts the layout, and an empty /
  // failed result skips the rail SILENTLY (never fixtures, never a
  // stub row). Nothing personal is computed anywhere but in this
  // browser: the parent derives the two fetch URLs from data the app
  // already stores (watch progress + the device-local liked list).
  //
  // Fetch chain (the P4 spec):
  //   1. primaryUrl — e.g. the EXISTING /api/content/recommendations
  //      endpoint (similar titles for the last watched title);
  //   2. fallbackUrl — a discover-filter query (e.g. that title's own
  //      genres) used when the primary is empty or fails;
  //   3. skip.
  // Both responses are filtered against the device-local not-interested
  // list (belt and braces — the endpoint queries also carry it) and
  // capped to a rail-sized list. Cards carry the feedback gesture.
  // ============================================================
  import { onMount } from 'svelte';
  import type { MediaItem } from '$lib/data/content';
  import ContentRail from '$components/ContentRail.svelte';
  import { openCardActions } from '$lib/client/discover-card-actions.svelte';
  import { canonicalDiscoverId, discoverFeedbackVersion, getNotInterestedIds } from '$lib/shared/discover-feedback.svelte';

  let {
    title,
    blurb = '',
    viewAllHref = '',
    /** Primary fetch (e.g. /api/content/recommendations/...) — answers
     *  { ok, recommendations: MediaItem[] }. */
    primaryUrl = '',
    /** Fallback fetch (a /api/discover/filter query) — answers
     *  { ok, items: MediaItem[] }. Used when the primary is empty,
     *  absent, or fails. */
    fallbackUrl = '',
    /** Extra device keys to hide on top of not-interested — e.g. the
     *  "Because you watched X" rail hides X itself. */
    hideIds = [] as string[],
    itemCap = 14
  }: {
    title: string;
    blurb?: string;
    viewAllHref?: string;
    primaryUrl?: string;
    fallbackUrl?: string;
    hideIds?: string[];
    itemCap?: number;
  } = $props();

  /** null = not fetched yet (skeleton); [] = empty/failed (skip). */
  let items = $state<MediaItem[] | null>(null);
  let railEl: HTMLElement | undefined = $state();
  let fetchStarted = false;

  // P4 — device-local not-interested (SSR-safe: empty until mounted).
  let feedbackReady = $state(false);
  onMount(() => {
    feedbackReady = true;
  });
  const hiddenSet = $derived.by(() => {
    void discoverFeedbackVersion.version; // subscribe to feedback writes
    if (!feedbackReady) return new Set<string>();
    const set = new Set(getNotInterestedIds());
    for (const id of hideIds) set.add(id);
    return set;
  });
  const visibleItems = $derived((items ?? []).filter((item) => !hiddenSet.has(canonicalDiscoverId(item))));

  async function fetchList(url: string, kind: 'items' | 'recommendations'): Promise<MediaItem[]> {
    const response = await fetch(url);
    if (!response.ok) return [];
    const payload = await response.json();
    if (!payload?.ok) return [];
    const list = kind === 'recommendations' ? payload.recommendations : payload.items;
    return Array.isArray(list) ? (list as MediaItem[]) : [];
  }

  async function load() {
    if (fetchStarted) return;
    fetchStarted = true;
    const exclude = getNotInterestedIds();
    const excludeSuffix = exclude.length > 0 ? `&exclude=${encodeURIComponent(exclude.join(','))}` : '';
    // 1. The primary source (recommendations endpoint) — when present.
    if (primaryUrl) {
      try {
        const primary = await fetchList(primaryUrl, 'recommendations');
        const visible = primary.filter((item) => !hiddenSet.has(canonicalDiscoverId(item))).slice(0, itemCap);
        if (visible.length > 0) {
          items = visible;
          return;
        }
      } catch {
        // Fall through to the filter fallback.
      }
    }
    // 2. The filter fallback (e.g. the source title's own genres).
    if (fallbackUrl) {
      try {
        const response = await fetch(`${fallbackUrl}${excludeSuffix}`);
        const payload = await response.json();
        const list: MediaItem[] = payload?.ok && Array.isArray(payload.items) ? payload.items : [];
        items = list.filter((item) => !hiddenSet.has(canonicalDiscoverId(item))).slice(0, itemCap);
        return;
      } catch {
        items = [];
        return;
      }
    }
    items = [];
  }

  onMount(() => {
    if (typeof IntersectionObserver === 'undefined' || !railEl) {
      void load();
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect();
          void load();
        }
      },
      { rootMargin: '480px 0px' }
    );
    observer.observe(railEl);
    return () => observer.disconnect();
  });
</script>

{#if items === null}
  <!-- Skeleton: mirrors the ContentRail geometry (header + rail floor)
       so the lazy fetch never shifts the layout. -->
  <section class="dprl" aria-label={`${title} — loading`} aria-busy="true" bind:this={railEl}>
    <div class="dprl-head">
      <h2 class="dprl-title">{title}</h2>
    </div>
    <div class="dprl-skel">
      {#each Array(6) as _, index (index)}<div class="dprl-skel-card"></div>{/each}
    </div>
  </section>
{:else if visibleItems.length > 0}
  <ContentRail
    {title}
    eyebrow={blurb}
    items={visibleItems}
    href={viewAllHref}
    feedback
    onFeedback={(item) => openCardActions(item)}
  />
{/if}
<!-- items === [] (or the fetch failed): skip silently. -->

<style>
  /* FINAL POLISH C — the same vertical rhythm as every other rail. */
  .dprl { margin-top: clamp(28px, 4vw, 46px); }
  .dprl-head {
    padding: 0 var(--d-gutter, clamp(16px, 5vw, 48px));
    margin-bottom: 14px;
  }
  .dprl-title {
    margin: 0;
    color: var(--color-text);
    font-size: clamp(1.1rem, 1.8vw, 1.45rem);
    font-weight: 800; letter-spacing: -.02em;
  }
  .dprl-skel {
    display: flex; gap: 10px;
    overflow: hidden;
    padding: 6px var(--d-gutter, clamp(16px, 5vw, 48px)) 14px;
    min-height: 250px;
  }
  .dprl-skel-card {
    flex: 0 0 clamp(140px, 38vw, 200px);
    aspect-ratio: 2 / 3;
    border-radius: 12px;
    background: var(--color-surface-raised);
    animation: dprl-pulse 1.6s ease-in-out infinite;
  }
  @keyframes dprl-pulse {
    0%, 100% { opacity: .55; }
    50% { opacity: .25; }
  }
  @media (prefers-reduced-motion: reduce) {
    .dprl-skel-card { animation: none; }
  }
  @media (max-width: 640px) {
    .dprl { margin-top: 24px; }
    .dprl-skel-card { flex-basis: 42vw; }
  }
</style>
