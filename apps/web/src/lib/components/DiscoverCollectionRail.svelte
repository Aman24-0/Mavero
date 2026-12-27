<script lang="ts">
  // ============================================================
  // Discover redesign P2 — a COLLECTION RAIL on the default view
  // ("Slasher nights", "Heist central", … and "Hidden gems").
  //
  // A normal horizontal rail (title + "View all →") whose items come
  // from the collection filter's page 1, served through the SAME
  // /api/discover/filter module (rail=1 → the server's rail helper
  // forces page 1 and caps the list — no second TMDB pipeline).
  //
  // Loads LAZILY: the fetch fires when the rail scrolls near the
  // viewport (IntersectionObserver) — the default view never fires the
  // whole collection set up front; the skeleton mirrors the ContentRail
  // geometry so nothing shifts while loading; an empty or failed
  // result skips the rail silently (never fixtures, never a stub).
  //
  // "View all →" applies the collection to the results grid through
  // the SAME URL state as the filter (?collection=<id>) — ONE code
  // path with the mood chips (bundle → state → serialiser).
  // ============================================================
  import { onMount } from 'svelte';
  import type { MediaItem } from '$lib/data/content';
  import ContentRail from '$components/ContentRail.svelte';
  // P4 — the not-interested list rides the endpoint's exclude param
  // (the SAME shape the rail endpoint already accepts) AND a
  // client-side filter (belt and braces); cards get the feedback
  // gesture (long-press / right-click / "⋯" → the action sheet).
  import { openCardActions } from '$lib/client/discover-card-actions.svelte';
  import { canonicalDiscoverId, discoverFeedbackVersion, getNotInterestedIds } from '$lib/shared/discover-feedback.svelte';

  let {
    title,
    blurb = '',
    viewAllHref,
    query,
    itemCap = 14
  }: {
    title: string;
    /** Optional one-liner shown as the rail eyebrow. */
    blurb?: string;
    /** The "View all" href — the preset URL (?collection=<id>). */
    viewAllHref: string;
    /** The /api/discover/filter page-1 query (preset params). */
    query: string;
    /** Client-side belt-and-suspenders cap (the server also caps). */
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
    return feedbackReady ? new Set(getNotInterestedIds()) : new Set<string>();
  });
  const visibleItems = $derived((items ?? []).filter((item) => !hiddenSet.has(canonicalDiscoverId(item))));

  async function load() {
    if (fetchStarted) return;
    fetchStarted = true;
    try {
      // P4 — append the not-interested exclude list (the SAME param
      // shape /api/discover/rail accepts; the filter endpoint's
      // post-filter refills the rail slice server-side too).
      const exclude = getNotInterestedIds();
      const excludeSuffix = exclude.length > 0 ? `&exclude=${encodeURIComponent(exclude.join(','))}` : '';
      const response = await fetch(`/api/discover/filter?${query}&rail=1${excludeSuffix}`);
      const payload = await response.json();
      const fresh: MediaItem[] = payload?.ok && Array.isArray(payload.items) ? payload.items : [];
      items = fresh.filter((item) => !hiddenSet.has(canonicalDiscoverId(item))).slice(0, itemCap);
    } catch {
      // Silent fail — the rail skips (the "section unavailable"
      // convention: never a fixture, never a fake row).
      items = [];
    }
  }

  onMount(() => {
    // Lazy trigger: fetch when the (skeleton) rail approaches the
    // viewport. Without IntersectionObserver, fetch immediately.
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
  <section class="dcrl" aria-label={`${title} — loading`} aria-busy="true" bind:this={railEl}>
    <div class="dcrl-head">
      <h2 class="dcrl-title">{title}</h2>
    </div>
    <div class="dcrl-skel">
      {#each Array(6) as _, index (index)}<div class="dcrl-skel-card"></div>{/each}
    </div>
  </section>
{:else if visibleItems.length > 0}
  <ContentRail {title} eyebrow={blurb} items={visibleItems} href={viewAllHref} linkLabel="View all" feedback onFeedback={(item) => openCardActions(item)} />
{/if}
<!-- items === [] (or the fetch failed): skip silently. -->

<style>
  /* FINAL POLISH C — the same vertical rhythm as every other rail. */
  .dcrl { margin-top: clamp(28px, 4vw, 46px); }
  .dcrl-head {
    padding: 0 var(--d-gutter, clamp(16px, 5vw, 48px));
    margin-bottom: 14px;
  }
  .dcrl-title {
    margin: 0;
    color: var(--color-text);
    font-size: clamp(1.1rem, 1.8vw, 1.45rem);
    font-weight: 800; letter-spacing: -.02em;
  }
  .dcrl-skel {
    display: flex; gap: 10px;
    overflow: hidden;
    padding: 6px var(--d-gutter, clamp(16px, 5vw, 48px)) 14px;
    min-height: 250px;
  }
  .dcrl-skel-card {
    flex: 0 0 clamp(140px, 38vw, 200px);
    aspect-ratio: 2 / 3;
    border-radius: 12px;
    background: var(--color-surface-raised);
    animation: dcrl-pulse 1.6s ease-in-out infinite;
  }
  @keyframes dcrl-pulse {
    0%, 100% { opacity: .55; }
    50% { opacity: .25; }
  }
  @media (prefers-reduced-motion: reduce) {
    .dcrl-skel-card { animation: none; }
  }
  @media (max-width: 640px) {
    .dcrl { margin-top: 24px; }
    .dcrl-skel-card { flex-basis: 42vw; }
  }
</style>
