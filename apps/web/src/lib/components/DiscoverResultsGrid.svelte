<script lang="ts">
  // ============================================================
  // Discover redesign P1 — the RESULTS GRID (only when a filter is
  // active). Replaces the rails below the filter bar:
  //   count + one-line filter summary + sort control
  //   2-column poster grid (the SAME MediaCard every other list uses)
  //   load more / infinite scroll (page param)
  //   empty state ("no titles match — loosen a filter")
  //
  // Every card shows the MediaCard rating + MOVIE / SERIES / ANIME
  // badges plus a small "why" line built from the applied filters
  // (the matched include-genres on the row + the active range facts,
  // e.g. "thriller · slasher · ★7+ · 2015+"). Rows carry no TMDB
  // keyword data, so keyword matches are honestly absent from the
  // why line — the line never invents a match.
  //
  // P3 — the why line is HONEST: it shows only what the ROW itself
  // carries (its own matching genre names; matched tag labels only
  // when the row actually has them) — and when nothing specific
  // matches, the plain rating fact ("★ 7.9 · 12k votes") or nothing.
  // The header also carries the P3 vibe session (the phrase + the
  // understood summary) when one is applied.
  //
  // The fetch goes through /api/discover/filter (closed-list server
  // validation); responses are `ok:true + error` on upstream failure
  // (the "section unavailable" convention) — never fixtures.
  // The IntersectionObserver load-more mirrors the Explorer grid.
  // ============================================================
  import { onMount } from 'svelte';
  import { LoaderCircle, RotateCw, Undo2 } from 'lucide-svelte';
  import type { MediaItem } from '$data/content';
  import MediaCard from '$components/MediaCard.svelte';
  import SkeletonCard from '$components/SkeletonCard.svelte';
  import EmptyState from '$components/EmptyState.svelte';
  import { haptic } from '$lib/client/haptics';
  import { openCardActions } from '$lib/client/discover-card-actions.svelte';
  import {
    canonicalDiscoverId,
    clearNotInterested,
    discoverFeedbackVersion,
    getNotInterestedIds
  } from '$lib/shared/discover-feedback.svelte';
  import {
    DISCOVER_FILTER_SORTS,
    DISCOVER_GENRES,
    DISCOVER_TAG_BY_ID,
    serializeDiscoverFilterApiQuery,
    type DiscoverFilterState,
    type DiscoverFilterSort
  } from '$lib/shared/discover-taxonomy';

  let {
    filter,
    /** P2 — the active mood/collection header ("Chilling" + blurb).
     *  Null on a manual filter: the chip-summary line shows instead. */
    presetTitle = null,
    presetBlurb = '',
    /** P3 — the active vibe session: the phrase + the understood
     *  summary. Takes precedence over the preset header (a pure-mood
     *  vibe produces BOTH; the phrase is the more specific story). */
    vibePhrase = null,
    vibeSummary = '',
    /** Sort changes bubble up (the page URL is the source of truth). */
    onSortChange = () => {},
    /** OWNER FEEDBACK — Clear all lives in the header: the grid is
     *  mounted only while a filter / vibe / preset is active, so the
     *  control is ALWAYS visible+reachable (it never rides a chip row
     *  that a vibe session hides). Clearing resets to the default
     *  Discover view (the rails). */
    onClearAll = () => {},
    /** The count the grid loaded with — bubbles to the filter sheet
     *  hint so re-opening the sheet skips its count fetch. */
    onTotalResults = () => {}
  }: {
    filter: DiscoverFilterState;
    presetTitle?: string | null;
    presetBlurb?: string;
    vibePhrase?: string | null;
    vibeSummary?: string;
    onSortChange?: (sort: DiscoverFilterSort) => void;
    onClearAll?: () => void;
    onTotalResults?: (total: number) => void;
  } = $props();

  let items = $state<MediaItem[]>([]);
  let page = $state(1);
  let totalPages = $state(0);
  let totalResults = $state(0);
  let hasNext = $state(false);
  let loading = $state(false);
  let loadingMore = $state(false);
  let upstreamError = $state(false);
  let requestSequence = 0;

  // ============================================================
  // P4 — the FEEDBACK LOOP (device-local not-interested list).
  //
  // Belt AND braces: the not-interested ids ride the endpoint's
  // exclude param (server-side post-filter with bounded extra-page
  // continuation — and NO shared CDN cache while the payload carries
  // device state), AND the freshly loaded items are filtered again
  // client-side (batch/CDN caches can still serve a pre-exclusion
  // copy). A feedback write bumps the store version → hidden cards
  // disappear INSTANTLY, no reload.
  // The "Hidden N titles · Undo" chip sits above the grid only while
  // N > 0; Undo clears the device list and everything comes back.
  // ============================================================
  let feedbackReady = $state(false);
  onMount(() => {
    feedbackReady = true;
  });
  const hiddenIds = $derived.by(() => {
    void discoverFeedbackVersion.version; // subscribe to feedback writes
    return feedbackReady ? getNotInterestedIds() : [];
  });
  const hiddenSet = $derived(new Set(hiddenIds));
  const visibleItems = $derived(items.filter((item) => !hiddenSet.has(canonicalDiscoverId(item))));

  function excludeQuery(): string {
    return hiddenIds.length > 0 ? `&exclude=${encodeURIComponent(hiddenIds.join(','))}` : '';
  }

  // Re-fetch page 1 whenever the filter identity changes (URL edit,
  // popstate restore, share-link load). Keyed on the serialized state
  // so an unrelated rerender never resets the grid.
  const filterKey = $derived(serializeDiscoverFilterApiQuery(filter, 1));
  let lastKey: string | undefined;
  $effect(() => {
    if (filterKey !== lastKey) {
      lastKey = filterKey;
      void loadPage(1);
    }
  });

  async function loadPage(target: number): Promise<void> {
    const seq = ++requestSequence;
    if (target === 1) {
      loading = true;
      upstreamError = false;
    } else {
      loadingMore = true;
    }
    try {
      const response = await fetch(`/api/discover/filter?${serializeDiscoverFilterApiQuery(filter, target)}${excludeQuery()}`);
      const payload = await response.json();
      if (seq !== requestSequence) return;
      if (!payload?.ok) {
        if (target === 1) {
          items = [];
          upstreamError = true;
          totalResults = 0;
          onTotalResults(0);
        }
        return;
      }
      const fresh: MediaItem[] = Array.isArray(payload.items) ? payload.items : [];
      // P4 — belt-and-braces: drop not-interested rows the response may
      // still carry (pre-exclusion CDN/batch copies).
      const freshVisible = fresh.filter((item) => !hiddenSet.has(canonicalDiscoverId(item)));
      totalResults = typeof payload.totalResults === 'number' ? payload.totalResults : fresh.length;
      totalPages = typeof payload.totalPages === 'number' ? payload.totalPages : 0;
      hasNext = payload.hasNextPage === true;
      page = target;
      upstreamError = payload.error !== undefined;
      if (target === 1) {
        items = freshVisible;
        onTotalResults(totalResults);
      } else {
        // Append with the same canonical dedup the server applies —
        // adjacent pages of the type=all merge can share a row when a
        // leg shifts between fetches.
        const seen = new Set(items.map((item) => `${item.type}:${item.id}`));
        for (const item of freshVisible) {
          const key = `${item.type}:${item.id}`;
          if (!seen.has(key)) {
            seen.add(key);
            items.push(item);
          }
        }
      }
    } catch {
      if (seq !== requestSequence) return;
      if (target === 1) {
        items = [];
        upstreamError = true;
      }
    } finally {
      if (seq === requestSequence) {
        loading = false;
        loadingMore = false;
      }
    }
  }

  async function loadMore(): Promise<void> {
    if (loading || loadingMore || !hasNext || page >= totalPages) return;
    haptic();
    await loadPage(page + 1);
  }

  function undoHidden() {
    haptic('light');
    clearNotInterested();
  }

  function retry() {
    void loadPage(1);
  }

  function changeSort(event: Event) {
    const value = (event.currentTarget as HTMLSelectElement).value;
    if (value === 'popularity' || value === 'rating' || value === 'newest') {
      haptic();
      onSortChange(value);
    }
  }

  function clearAll() {
    haptic();
    onClearAll();
  }

  // Infinite scroll (the Explorer grid contract: IntersectionObserver
  // on the sentinel; re-observed whenever the DOM swaps).
  let sentinelEl: HTMLElement | undefined = $state();
  let observer: IntersectionObserver | undefined;
  $effect(() => {
    observer?.disconnect();
    if (!sentinelEl || !hasNext || upstreamError) {
      observer = undefined;
      return;
    }
    const next = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void loadMore();
      },
      { rootMargin: '600px 0px' }
    );
    next.observe(sentinelEl);
    observer = next;
    return () => next.disconnect();
  });

  // ============================================================
  // Discover redesign P3 — "why this" lines are HONEST: a card shows
  // only what the ROW itself carries — its own matching genre names
  // (item.genres) + matched tag labels (only when the row actually
  // carries them — discover rows have no TMDB keyword data, so tag
  // matches are honestly absent rather than invented). When nothing
  // specific matches, the card shows the plain rating fact
  // ("★ 7.9 · 12k votes") or nothing.
  // ------------------------------------------------------------
  // Summary line + per-card "why" line (pure, from the APPLIED filter).
  // ------------------------------------------------------------
  const genreNameById = new Map<number, string>(DISCOVER_GENRES.map((genre) => [genre.id, genre.name]));

  function genreLabel(id: number): string {
    return genreNameById.get(id) ?? `genre ${id}`;
  }

  function yearLabel(): string {
    if (filter.yearFrom !== null && filter.yearTo !== null) return `${filter.yearFrom}–${filter.yearTo}`;
    if (filter.yearFrom !== null) return `${filter.yearFrom}+`;
    return `–${filter.yearTo}`;
  }

  const summary = $derived.by(() => {
    const parts: string[] = [];
    for (const id of filter.genreIds) parts.push(genreLabel(id));
    for (const id of filter.excludeGenreIds) parts.push(`no ${genreLabel(id).toLowerCase()}`);
    if (filter.yearFrom !== null || filter.yearTo !== null) parts.push(yearLabel());
    if (filter.minRating !== null) parts.push(`★${filter.minRating}+`);
    if (filter.minVotes !== null) parts.push(`${filter.minVotes}+ votes`);
    if (filter.maxVotes !== null) parts.push(`≤${filter.maxVotes} votes`);
    if (filter.runtimeMax !== null) parts.push(`≤${filter.runtimeMax}m`);
    if (filter.language) parts.push(filter.language.toUpperCase());
    return parts.slice(0, 6).join(' · ');
  });

  function votesLabel(votes: number): string {
    if (votes >= 1000) {
      const thousands = votes / 1000;
      const rounded = thousands >= 100 ? Math.round(thousands) : Math.round(thousands * 10) / 10;
      return `${rounded}k votes`;
    }
    return `${votes} votes`;
  }

  function whyLine(item: MediaItem): string {
    const parts: string[] = [];
    // The item's OWN matching genres — only what the row actually has.
    // FINAL POLISH C: the genre words render in their display case
    // ("Comedy · Drama"), never lowercased.
    const itemGenres = new Set((item.genres ?? []).map((genre) => genre.toLowerCase()));
    for (const id of filter.genreIds) {
      const name = genreLabel(id);
      if (itemGenres.has(name.toLowerCase())) parts.push(name);
    }
    // Matched tag labels — only when the row genuinely carries them
    // (list rows carry no TMDB keyword data, so this is usually
    // honestly absent).
    if (filter.keywordIds.length > 0 && Array.isArray(item.tags) && item.tags.length > 0) {
      const itemTags = new Set(item.tags.map((tag) => tag.toLowerCase()));
      for (const id of filter.keywordIds) {
        const tag = DISCOVER_TAG_BY_ID.get(id);
        if (tag && (itemTags.has(tag.name) || itemTags.has(tag.label.toLowerCase()))) parts.push(tag.label);
      }
    }
    if (parts.length > 0) return parts.slice(0, 3).join(' · ');
    // Nothing specific matched → the honest rating fact, or nothing.
    if (item.rating > 0) {
      const votes = typeof item.voteCount === 'number' && item.voteCount > 0 ? ` · ${votesLabel(item.voteCount)}` : '';
      return `★ ${item.rating.toFixed(1)}${votes}`;
    }
    return '';
  }
</script>

<div class="dgrid">
  <!-- OWNER FEEDBACK — TWO-LINE header: line 1 = count + summary /
       phrase (wrapping, ellipsised — a long phrase can NEVER push the
       actions off-screen), line 2 = sort + Clear all, ALWAYS visible
       while the grid is mounted (any filter / vibe / preset active).
       The vibe session no longer strands the user without a clear. -->
  <div class="dgrid-head">
    <div class="dgrid-line">
      {#if upstreamError && items.length === 0}
        <h2 class="dgrid-title">Results unavailable</h2>
      {:else}
        <h2 class="dgrid-title">{totalResults.toLocaleString('en-US')} titles</h2>
      {/if}
      {#if vibePhrase}
        <!-- P3 — the vibe header: the phrase + the understood summary
             ("dark thriller under 2 hours" — Thriller · ≤ 120 min). -->
        <p class="dgrid-sub"><strong>“{vibePhrase}”</strong>{vibeSummary ? ` — ${vibeSummary}` : ''}</p>
      {:else if presetTitle}
        <!-- P2 — the mood/collection header: "Chilling — slow-burn
             horror and thrillers". -->
        <p class="dgrid-sub"><strong>{presetTitle}</strong>{presetBlurb ? ` — ${presetBlurb}` : ''}</p>
      {:else if summary}
        <p class="dgrid-sub">{summary}</p>
      {/if}
      {#if hiddenIds.length > 0}
        <!-- P4 — the not-interested feedback chip lives IN the header
             line now: "Hidden N · Undo". Undo clears the device-local
             list and every hidden title returns. -->
        <div class="dgrid-hidden" role="status">
          <span>Hidden {hiddenIds.length} {hiddenIds.length === 1 ? 'title' : 'titles'}</span>
          <button class="dgrid-undo" type="button" onclick={undoHidden}>
            <Undo2 size={12} aria-hidden="true" /> <span>Undo</span>
          </button>
        </div>
      {/if}
    </div>
    <div class="dgrid-actions">
      <label class="dgrid-sort">
        <span class="visually-hidden">Sort results</span>
        <select value={filter.sort} onchange={changeSort}>
          {#each DISCOVER_FILTER_SORTS as option (option.value)}
            <option value={option.value}>{option.label}</option>
          {/each}
        </select>
      </label>
      <!-- ALWAYS reachable: resets to the default Discover view. -->
      <button class="dgrid-clear" type="button" onclick={clearAll}>Clear all</button>
    </div>
  </div>

  {#if upstreamError && items.length === 0}
    <div class="dgrid-error" role="alert">
      <span>The filtered results are temporarily unavailable.</span>
      <button class="dgrid-retry" type="button" onclick={retry}>
        <RotateCw size={14} aria-hidden="true" /> <span>Retry</span>
      </button>
    </div>
  {:else if loading && items.length === 0}
    <div class="dgrid-grid" aria-busy="true" aria-label="Loading results">
      {#each Array(8) as _, index (index)}<SkeletonCard compact />{/each}
    </div>
  {:else if visibleItems.length === 0 && items.length > 0}
    <!-- Every loaded row is hidden on this device — an honest,
         recoverable state (Undo brings them all back). -->
    <div class="dgrid-hidden dgrid-hidden-empty" role="status">
      <span>All {items.length} loaded titles are hidden on this device.</span>
      <button class="dgrid-undo" type="button" onclick={undoHidden}>
        <Undo2 size={12} aria-hidden="true" /> <span>Undo</span>
      </button>
    </div>
  {:else if items.length === 0}
    <EmptyState
      eyebrow="MAVERO / Discover"
      title="No titles match"
      message="No titles match this combination right now. Try loosening a filter or clearing one."
    />
  {:else}
    <div class="dgrid-grid">
      {#each visibleItems as item (item.type + ':' + item.id)}
        <div class="dgrid-card">
          <MediaCard {item} compact editorial feedback onFeedback={(entry) => openCardActions(entry)} />
          {#if whyLine(item)}
            <p class="dgrid-why">{whyLine(item)}</p>
          {/if}
        </div>
      {/each}
      {#if loadingMore}
        {#each Array(4) as _, index (index + items.length)}<SkeletonCard compact />{/each}
      {/if}
    </div>

    {#if hasNext && !loadingMore}
      <div class="dgrid-sentinel-row" aria-live="polite">
        <div class="dgrid-sentinel" bind:this={sentinelEl} aria-hidden="true"></div>
      </div>
    {:else if !hasNext && items.length > 0}
      <div class="dgrid-end" role="status">You've reached the end of the results.</div>
    {/if}
  {/if}
</div>

<style>
  .dgrid {
    display: flex; flex-direction: column; gap: 12px;
    /* The same gutter every DiscoverSection rail owns — the grid aligns
       with the filter bar above it and the rails it replaces. */
    padding: 0 var(--d-gutter, clamp(16px, 5vw, 48px));
    margin-top: 2px;
  }
  /* OWNER FEEDBACK — the two-line header: the count/phrase line wraps
     and ellipsises (never pushes the actions off-screen), and the
     sort + Clear all sit on their own right-aligned line, ALWAYS
     visible while the grid is mounted. */
  .dgrid-head {
    display: flex; flex-direction: column; gap: 6px;
  }
  .dgrid-line {
    display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap;
    flex: 1 1 auto; min-width: 0;
  }
  .dgrid-actions {
    display: flex; align-items: center; justify-content: flex-end; gap: 10px;
  }
  .dgrid-title { margin: 0; font-size: 0.98rem; font-weight: 800; letter-spacing: -0.01em; white-space: nowrap; }
  .dgrid-sub { margin: 0; font-size: 0.64rem; color: var(--color-text-muted); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .dgrid-sub strong { color: var(--color-text); font-weight: 700; }
  /* P4 — the "Hidden N · Undo" chip rides the header line. */
  .dgrid-hidden {
    flex: 0 0 auto;
    display: inline-flex; align-items: center; gap: 7px;
    padding: 3px 8px;
    border: 1px dashed var(--color-border);
    border-radius: 999px;
    color: var(--color-text-muted);
    font-size: .62rem;
    white-space: nowrap;
  }
  .dgrid-undo {
    display: inline-flex; align-items: center; gap: 4px;
    border: 0; background: transparent; padding: 2px 3px;
    border-radius: 8px;
    color: var(--color-text);
    font-size: .62rem; font-weight: 800; cursor: pointer;
  }
  .dgrid-undo:hover { color: var(--color-primary); }
  .dgrid-undo:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 1px; }
  /* The full-width variant — every loaded title hidden on this device
     (a body state, not the header chip). */
  .dgrid-hidden-empty {
    width: 100%;
    justify-content: space-between;
    padding: 7px 12px;
    border-radius: 10px;
    border-style: solid;
    font-size: .66rem;
    white-space: normal;
  }
  .dgrid-sort { margin-left: 0; }
  .dgrid-sort select {
    appearance: none;
    height: 30px;
    border: 1px solid var(--color-border-strong);
    border-radius: 10px;
    padding: 0 10px;
    background: var(--color-surface-raised);
    color: var(--color-text);
    font-size: 0.7rem;
    cursor: pointer;
  }
  /* OWNER FEEDBACK — the always-visible Clear all control. */
  .dgrid-clear {
    flex: 0 0 auto;
    height: 30px;
    padding: 0 12px;
    border: 1px solid var(--color-border-strong);
    border-radius: 999px;
    background: transparent;
    color: var(--color-text);
    font-size: 0.66rem;
    font-weight: 800;
    white-space: nowrap;
    cursor: pointer;
    transition: border-color var(--motion-fast) var(--ease-out), color var(--motion-fast) var(--ease-out);
  }
  .dgrid-clear:hover { border-color: var(--color-primary-border); color: var(--color-text); }
  .dgrid-clear:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 1px; }
  .visually-hidden {
    position: absolute; width: 1px; height: 1px;
    margin: -1px; padding: 0; overflow: hidden;
    clip: rect(0 0 0 0); white-space: nowrap; border: 0;
  }
  .dgrid-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px 10px;
  }
  @media (min-width: 640px) { .dgrid-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
  @media (min-width: 960px) { .dgrid-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
  .dgrid-card { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
  .dgrid-why {
    margin: 0; padding: 0 2px;
    font-size: 0.6rem;
    font-family: ui-monospace, monospace;
    /* FINAL POLISH B — the why-line carries the app's white accent
       (was amber), C: the genre words keep their display case. */
    color: var(--color-primary);
    opacity: .82;
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .dgrid-error {
    display: flex; align-items: center; justify-content: space-between; gap: 10px;
    padding: 12px 14px;
    border: 1px solid var(--color-border);
    border-radius: 12px;
    background: var(--color-surface-raised);
    color: var(--color-text-muted);
    font-size: 0.74rem;
  }
  .dgrid-retry {
    display: inline-flex; align-items: center; gap: 6px;
    border: 1px solid var(--color-border-strong);
    border-radius: 10px;
    padding: 7px 12px;
    background: transparent;
    color: var(--color-text);
    font-size: 0.72rem; font-weight: 700;
    cursor: pointer;
  }
  .dgrid-sentinel-row { display: flex; justify-content: center; padding: 4px 0 8px; }
  .dgrid-sentinel { width: 100%; height: 1px; }
  .dgrid-end { text-align: center; font-size: 0.66rem; color: var(--color-text-deep); padding-bottom: 6px; }
</style>
