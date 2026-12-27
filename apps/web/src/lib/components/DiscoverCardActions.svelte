<script lang="ts">
  // ============================================================
  // MAVERO — Discover redesign P4: the CARD ACTION SHEET.
  //
  // Opened by the MediaCard feedback gesture (long-press ~450ms with a
  // haptic / right-click / the visible "⋯" pill). Mounted ONCE in
  // DiscoverPage; the card only reports the item through the client
  // store — no prop drilling through the rails.
  //
  // Two actions (the P4 spec):
  //   - "Not interested" → the canonical id lands in the device-local
  //     not-interested list (localStorage, TTL 90d, capped). Every
  //     mounted Discover list re-derives against the store version and
  //     drops the card INSTANTLY (no reload); the exclude param keeps
  //     it out of the NEXT server fetches too.
  //   - "More like this" → the item's genres (+ any matched tag labels)
  //     land in the device-local liked list, AND the same ids are
  //     applied as a filter through the SAME URL state the filter bar
  //     uses — the P1 results grid shows the similar titles.
  //
  // Nothing is invented: genres map through the SHARED taxonomy by
  // exact name; a genre/tag the taxonomy does not carry is skipped.
  // ============================================================
  import { tick } from 'svelte';
  import { EyeOff, Sparkles } from 'lucide-svelte';
  import type { MediaItem } from '$data/content';
  import { discoverCardActions, closeCardActions } from '$lib/client/discover-card-actions.svelte';
  import { addNotInterested, addLiked, canonicalDiscoverId } from '$lib/shared/discover-feedback.svelte';
  import { DISCOVER_GENRES, DISCOVER_TAG_BY_NAME, DISCOVER_FILTER_DEFAULT, type DiscoverFilterState } from '$lib/shared/discover-taxonomy';
  import { haptic } from '$lib/client/haptics';
  import { showSuccessToast, showToast } from '$lib/client/toast.svelte';

  let {
    onApplyMoreLikeThis = () => {}
  }: {
    /** The page applies the derived filter through the SAME URL state
     *  (serializeDiscoverFilterParams) — identical to a manual filter. */
    onApplyMoreLikeThis?: (filter: DiscoverFilterState) => void;
  } = $props();

  const open = $derived(discoverCardActions.item !== null);
  const item = $derived(discoverCardActions.item);

  // Focus management — the SelectionSheet pattern. Every programmatic
  // focus here uses `focus({ preventScroll: true })`: the sheet is a
  // fixed overlay, so restoring focus to the card that opened it must
  // NEVER scroll the page (the old `.focus()` scrolled the long-press
  // origin — often far up the page — back into view on close).
  let sheet = $state<HTMLDivElement>();
  let previouslyFocused: HTMLElement | null = null;
  $effect(() => {
    if (open && !previouslyFocused) {
      previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      void tick().then(() => sheet?.querySelector<HTMLElement>('.dca-action')?.focus({ preventScroll: true }));
    } else if (!open && previouslyFocused) {
      previouslyFocused.focus({ preventScroll: true });
      previouslyFocused = null;
    }
  });

  function handleKeydown(event: KeyboardEvent) {
    if (!open) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
  }

  function close() {
    closeCardActions();
  }

  function notInterested() {
    if (!item) return;
    haptic('destructive');
    addNotInterested(canonicalDiscoverId(item));
    close();
  }
  /** The item's genres → taxonomy genre ids (exact lowercase name
   *  match — official TMDB genre names ARE the taxonomy names). */
  function genreIdsFor(item: MediaItem): number[] {
    const byName = new Map(DISCOVER_GENRES.map((genre) => [genre.name.toLowerCase(), genre.id]));
    const ids: number[] = [];
    for (const name of item.genres ?? []) {
      const id = byName.get(name.trim().toLowerCase());
      if (id !== undefined && !ids.includes(id)) ids.push(id);
    }
    return ids;
  }

  /** The item's tag LABELS → verified keyword ids (rows rarely carry
   *  TMDB keyword data — absent means honestly empty). */
  function keywordIdsFor(item: MediaItem): number[] {
    const ids: number[] = [];
    for (const tag of item.tags ?? []) {
      const entry = DISCOVER_TAG_BY_NAME.get(tag.trim().toLowerCase());
      if (entry && !ids.includes(entry.id)) ids.push(entry.id);
    }
    return ids;
  }

  function moreLikeThis() {
    if (!item) return;
    const genres = genreIdsFor(item);
    const keywords = keywordIdsFor(item);
    haptic('light');
    // The liked list feeds the "Picked for you" rail — the SAME ids.
    addLiked({ id: canonicalDiscoverId(item), genres, keywords });
    if (genres.length === 0 && keywords.length === 0) {
      // The row carries nothing the taxonomy knows — honest small note,
      // the liked entry still counts toward "Picked for you".
      showToast('Could not read a genre off that title — it still counts toward Picked for you.', 'info');
      close();
      return;
    }
    showSuccessToast('Finding more like this…');
    onApplyMoreLikeThis({
      ...DISCOVER_FILTER_DEFAULT,
      genreIds: genres.slice(0, 12),
      keywordIds: keywords.slice(0, 10)
    });
    close();
  }
</script>

<svelte:window onkeydown={handleKeydown} />

{#if open && item}
  <div class="dca-layer" role="presentation">
    <button class="dca-backdrop" aria-label="Close actions" onclick={close}></button>
    <div class="dca-sheet" bind:this={sheet} role="dialog" aria-modal="true" aria-labelledby="dca-title" tabindex="-1">
      <div class="dca-handle" aria-hidden="true"></div>
      <header class="dca-header">
        {#if item.poster}
          <img class="dca-poster" src={item.posterSmall || item.poster} alt="" loading="lazy" width="44" height="66" />
        {/if}
        <div class="dca-copy">
          <div class="dca-eyebrow">{item.type === 'movie' ? 'Movie' : item.type === 'series' ? 'Series' : 'Anime'}</div>
          <h2 id="dca-title">{item.title}</h2>
        </div>
      </header>
      <div class="dca-actions">
        <button class="dca-action" type="button" onclick={notInterested}>
          <EyeOff size={16} aria-hidden="true" />
          <span class="dca-action-copy"><strong>Not interested</strong><small>Hidden from Discover on this device</small></span>
        </button>
        <button class="dca-action" type="button" onclick={moreLikeThis}>
          <Sparkles size={16} aria-hidden="true" />
          <span class="dca-action-copy"><strong>More like this</strong><small>Find similar titles</small></span>
        </button>
      </div>
    </div>
  </div>
{/if}

<style>
  .dca-layer { position: fixed; inset: 0; z-index: 90; }
  .dca-backdrop {
    position: absolute; inset: 0; border: 0; padding: 0;
    background: rgba(5, 7, 8, .6); backdrop-filter: blur(3px); cursor: default;
  }
  .dca-sheet {
    position: absolute; left: 0; right: 0; bottom: 0;
    margin: 0 auto;
    width: min(100%, 460px);
    padding: 10px 14px calc(14px + env(safe-area-inset-bottom, 0px));
    border: 1px solid var(--color-border-strong);
    border-radius: 18px 18px 0 0;
    background: var(--color-surface-raised);
    box-shadow: 0 -14px 40px rgba(0, 0, 0, .5);
  }
  .dca-handle {
    width: 40px; height: 4px; margin: 2px auto 12px;
    border-radius: 999px; background: var(--color-border-strong);
  }
  .dca-header { display: flex; align-items: center; gap: 10px; padding: 0 2px 12px; }
  .dca-poster {
    width: 44px; height: 66px; object-fit: cover;
    border-radius: 8px; border: 1px solid var(--color-border);
    background: var(--color-surface-elevated);
  }
  .dca-copy { min-width: 0; }
  .dca-eyebrow {
    font-size: .56rem; font-weight: 800; letter-spacing: .12em;
    text-transform: uppercase; color: var(--color-text-deep);
  }
  .dca-header h2 {
    margin: 2px 0 0;
    font-size: .92rem; font-weight: 800; letter-spacing: -.01em;
    color: var(--color-text);
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .dca-actions { display: grid; gap: 8px; }
  .dca-action {
    display: flex; align-items: center; gap: 12px;
    width: 100%; padding: 12px 14px;
    border: 1px solid var(--color-border);
    border-radius: 12px;
    background: var(--color-surface-elevated);
    color: var(--color-text);
    text-align: left; cursor: pointer;
    transition: border-color var(--motion-fast) var(--ease-out), background var(--motion-fast) var(--ease-out);
  }
  .dca-action:hover { border-color: var(--color-primary-border); background: var(--color-primary-soft); }
  .dca-action:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }
  .dca-action-copy { display: grid; gap: 1px; min-width: 0; }
  .dca-action-copy strong { font-size: .8rem; font-weight: 800; }
  .dca-action-copy small { font-size: .64rem; color: var(--color-text-muted); }
</style>
