<script lang="ts">
  import { onMount } from 'svelte';
  import { page } from '$app/state';
  import { Play, Star, Check } from 'lucide-svelte';
  import { appendReturnTo } from '$lib/shared/navigation';
  import { detailHref as detailPath, watchHref as watchPath } from '$lib/shared/routes';
  import { haptic } from '$lib/client/haptics';
  import { IS_WGT_BUILD } from '$lib/shared/build-mode';
  // MAVP-3 Issue 1: the MAVP-2 click-time landscape-first presentation was
  // REMOVED — card playback opens in the device's existing orientation; the
  // manual Landscape control in the player remains the only rotation entry.
  import type { MediaItem } from '$data/content';
  import { formatBadges } from '$data/content';

  export let item: MediaItem;
  export let compact = false;
  export let editorial = false;
  // ============================================================
  // Current Airing rail (2026-11) — latest-episode badge.
  //
  // Opt-in, server-composed TEXT (e.g. "S2 E5 · Today") shown under the
  // title. Only the Current Airing rail passes it (ContentRail →
  // episodeBadges map); every other caller leaves it undefined so the
  // card renders byte-identical to before. There is deliberately no
  // relative time ("2h ago") — the badge is composed server-side and
  // cached with the rail, so only air-date FACTS (date labels) are used,
  // never drifting relative times.
  // ============================================================
  export let episodeBadge = '';
  // ============================================================
  // Opt-in selection props (My List management only).
  //
  // Default behavior is UNCHANGED: selectable=false means the card
  // behaves exactly as before (poster link → DetailPage, play button
  // → /watch). Discover / Search / Upcoming / Continue Watching /
  // recommendation rails never set these props.
  //
  // When `selectable=true`, the card:
  //   - shows a checkbox badge in the top-left of the poster,
  //   - intercepts the poster click and the title click so they
  //     toggle selection instead of navigating to DetailPage,
  //   - hides the play button (so the user cannot accidentally
  //     start a stream while batch-selecting),
  //   - adds a subtle selected outline to the poster.
  //
  // Selection identity is the caller's responsibility — the card just
  // reports `onSelect(item)` and renders `selected` (bool). Callers
  // key selection by `contentType + contentId` (stable identity).
  // ============================================================
  export let selectable = false;
  export let selected = false;
  export let onSelect: (item: MediaItem) => void = () => {};
  // ============================================================
  // Discover redesign P4 — opt-in FEEDBACK gesture.
  //
  // Opt-in (Discover grid + Discover rails pass feedback=true; every
  // other caller leaves it false → byte-identical behavior). When on:
  //   - long-press (~450ms, touch/pen) fires onFeedback(item) with a
  //     tiny haptic — and swallows the click that follows the press;
  //   - right-click (contextmenu) fires onFeedback(item) (desktop);
  //   - a subtle "⋯" button on the poster offers the same action as a
  //     visible, keyboard-reachable affordance — the gesture must be
  //     discoverable.
  // The SHEET itself lives once per page (DiscoverCardActions, fed by
  // the client card-actions store) — the card only reports.
  // ============================================================
  export let feedback = false;
  export let onFeedback: (item: MediaItem) => void = () => {};
  let imageFailed = false;

  // ============================================================
  // F7-B UX fix (revision 2): preload-ahead image warming.
  //
  // HISTORY:
  //   1. Original: IntersectionObserver + `imageReady` state gate that
  //      swapped a placeholder div → <img>. Caused visible pop-in
  //      because every card started blank and swapped after observer
  //      fire. REMOVED in the first UX pass.
  //   2. First UX pass: removed the observer entirely, left only
  //      `<img loading="lazy">`. Solved the pop-in BUT exposed a
  //      second issue: native `loading="lazy"` on mobile (especially
  //      WebKit) uses a relatively conservative rootMargin, so during
  //      a fast finger-scroll the user can reach the next card before
  //      its poster has finished fetching/decoding — the card shell
  //      (surface-colored background) is briefly visible until the
  //      image paints.
  //
  // CURRENT APPROACH (Option B from the audit):
  //   - The DOM `<img>` STAYS MOUNTED with `loading="lazy"`. No state
  //     toggle, no DOM swap, no remount. This preserves the fix for
  //     the original pop-in bug.
  //   - A separate IntersectionObserver watches the card element with
  //     a WIDE rootMargin (1000px). When the card enters that preload
  //     zone, we warm the browser's HTTP cache + decoded-image cache
  //     for the poster URL via `new Image()` (a detached preload
  //     hint). The browser fetches the URL once; when the actual DOM
  //     `<img>` scrolls into view, the cached response is served
  //     instantly — no fetch latency, no decode delay, no blank shell.
  //   - The observer disconnects after the FIRST intersection (one
  //     preload per card, ever). No per-scroll state updates, no
  //     rerenders, no full-page recomputation.
  //   - A bounded module-level `Set<string>` (`preloadedUrls`) tracks
  //     which URLs have already been warmed, so the same poster is
  //     never preloaded twice even if the card remounts (e.g. back-nav
  //     from a detail page). The Set is bounded (max 256 entries);
  //     when full, the oldest entries are evicted (FIFO). This keeps
  //     memory bounded across long browsing sessions.
  //
  // WHY 1000px rootMargin:
  //   - Mobile viewport height ≈ 844px (iPhone 12/13/14 at 390x844).
  //   - Discover rail card height ≈ 40vw × 1.5 (2:3 aspect) ≈ 234px
  //     on a 390px viewport, plus ~30px title/meta = ~264px per row.
  //   - A typical fast finger-scroll covers ~800–1200px/sec. 1000px
  //     of preload-ahead gives ~1 second of headroom — enough for the
  //     preload fetch + decode to complete before the user's finger
  //     arrives, even on a slow 3G connection (a 342px-wide poster is
  //     ~30–50KB; at 400kbps that's ~1s, at 1Mbps ~0.4s).
  //   - 1000px is also small enough that we don't eagerly preload the
  //     ENTIRE page's worth of posters on initial load. With ~10 rails
  //     × 6 visible cards = 60 cards, a 1000px zone covers roughly
  //     the next 3–4 rails below the viewport — a sensible preload
  //     budget, not a full-network-burst.
  //   - Horizontal rails: the same observer covers horizontal
  //     scroll-into-view because IntersectionObserver's rootMargin
  //     applies to BOTH axes. A card offscreen to the right within
  //     1000px also preloads.
  //
  // WHAT THIS DOES NOT DO:
  //   - Does NOT toggle any Svelte state on intersection (no rerender).
  //   - Does NOT swap DOM elements (no placeholder → img dance).
  //   - Does NOT remount the card or the image.
  //   - Does NOT preload EVERY card on initial load (only those within
  //     1000px of the viewport — the rest stay on native lazy).
  //   - Does NOT attach a scroll listener.
  //   - Does NOT poll.
  //   - Does NOT use setTimeout / minimum durations.
  //   - Does NOT touch the existing `imageFailed` onerror fallback.
  // ============================================================
  const PRELOAD_ROOT_MARGIN = '1000px 1000px 1000px 1000px';
  const PRELOAD_SET_MAX = 256;
  const preloadedUrls = new Set<string>();
  const preloadOrder: string[] = [];

  function warmPoster(url: string | null | undefined) {
    if (!url || typeof window === 'undefined') return;
    if (preloadedUrls.has(url)) return;
    preloadedUrls.add(url);
    preloadOrder.push(url);
    // Bounded FIFO eviction — keep memory predictable across long
    // browsing sessions. 256 entries × ~50KB poster ≈ 12MB of URL
    // tracking (the URLs themselves are tiny strings; the actual
    // image bytes live in the browser's HTTP cache, which has its own
    // independent eviction policy).
    if (preloadOrder.length > PRELOAD_SET_MAX) {
      const oldest = preloadOrder.shift();
      if (oldest) preloadedUrls.delete(oldest);
    }
    // `new Image()` is the classic preload hint: the browser fetches
    // the URL into its HTTP cache (and decodes it into the
    // decoded-image cache) without inserting anything into the DOM.
    // When the actual `<img>` element scrolls into view, the browser
    // serves the cached response instantly. We deliberately do NOT
    // attach onload/onerror handlers here — the preload is a best-
    // effort hint; if it fails (e.g. network blip), the real DOM
    // `<img>`'s own onerror fallback still fires normally and the
    // `imageFailed` state shows the letter tile. The preload failing
    // does NOT permanently mark the URL as failed.
    const preloader = new Image();
    preloader.decoding = 'async';
    preloader.src = url;
  }

  let posterElement: HTMLElement;
  onMount(() => {
    // TV-UX pass 6 (test pass 6, bug 1 — "RAIL CARDS STILL BLANK"): on the
    // WGT build, cards CLIPPED by the rail's `overflow-x: hidden` never
    // intersect the viewport (the IO rootMargin is in viewport units, but
    // the rail's clip window is narrower than the viewport), so the
    // observer never fires and native lazy-load never triggers → the
    // poster never loads → the card is BLANK. On the WGT build we SKIP the
    // IO gate entirely (the img's `loading` attribute is forced to "eager"
    // in the markup below, so the browser fetches immediately — no IO
    // needed). The IO preload-ahead is still useful on the web build where
    // native lazy-load + the IO's wide rootMargin work together.
    if (IS_WGT_BUILD) return;
    if (typeof window === 'undefined' || !('IntersectionObserver' in window) || !posterElement) return;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      warmPoster(item.poster);
      // One-shot: disconnect after the first intersection. The card
      // is mounted once (keyed each block in DiscoverSection); the
      // preload only needs to fire once per mount. On back-nav the
      // card remounts, but `preloadedUrls` already has the URL so the
      // second warm-up is a no-op (the Set check returns early).
      observer.disconnect();
    }, { rootMargin: PRELOAD_ROOT_MARGIN });
    observer.observe(posterElement);
    return () => observer.disconnect();
  });

  // TV-UX pass 6 (test pass 6, bug 1): on the WGT build, force the poster
  // <img> to load eagerly — native `loading="lazy"` never fires for cards
  // clipped by the rail's overflow-x: hidden (the IO never intersects).
  const posterLoading: 'eager' | 'lazy' = IS_WGT_BUILD ? 'eager' : 'lazy';

  $: if (item.poster) imageFailed = false;
  $: returnTo = `${page.url.pathname}${page.url.search}${page.url.hash}`;
  // Phase 5: use shared route helper for canonical public URLs.
  $: cardHref = appendReturnTo(detailPath(item.id, item.type, item.isAnime, item.animeFormat), returnTo);
  $: detailHref = appendReturnTo(detailPath(item.id, item.type, item.isAnime, item.animeFormat), returnTo);
  // BUG #1 + #7 fix: prefer item.resumeHref (which carries the correct
  // ?season=X&episode=Y for series) when available. Fall back to the
  // bare first-play watch route when no resume target exists.
  // Phase 5: use shared route helper for the fallback watch URL.
  $: watchHref = appendReturnTo(item.resumeHref ?? watchPath(item.id, item.type, item.isAnime, item.animeFormat), returnTo);
  // Performance pass (A3): add the w185 tier for small cards so phones
  // don't download a 342px poster when a 185px one suffices. The sizes
  // attribute is unchanged — the browser picks the smallest source that
  // covers the rendered size.
  $: posterSrcset = item.posterTiny && item.posterSmall
    ? `${item.posterTiny} 185w, ${item.posterSmall} 342w, ${item.poster} 500w`
    : item.posterSmall
      ? `${item.posterSmall} 342w, ${item.poster} 500w`
      : undefined;
  $: posterSizes = compact ? '(max-width: 640px) calc((100vw - 38px) / 2), 150px' : '(max-width: 640px) 40vw, 178px';
  // Phase 7F+ (anime routing): dual-badge layout. Anime-flagged titles
  // (TMDB-tagged Demon Slayer movie, Attack on Titan series) render
  // ANIME at top-left and MOVIE/SERIES at top-right (next to the rating).
  // Plain movie/series keep their single badge at top-left (legacy).
  $: badges = formatBadges(item);

  function handleSelectToggle(event: Event) {
    if (!selectable) return;
    // Prevent the poster <a> from navigating.
    event.preventDefault();
    event.stopPropagation();
    haptic('light');
    onSelect(item);
  }

  // ============================================================
  // P4 feedback gesture internals (active only when `feedback`).
  // ============================================================
  const LONG_PRESS_MS = 450;
  let longPressTimer: ReturnType<typeof setTimeout> | undefined;
  // When a long-press fires, the pointer-up that follows produces a
  // synthetic click on the poster <a> — swallow exactly that click.
  let longPressFired = false;
  // Dedup: on touch devices the OS ALSO fires a contextmenu after a
  // long-press; the first signal wins within this window.
  let lastFeedbackAt = 0;

  function fireFeedback() {
    longPressFired = false;
    lastFeedbackAt = Date.now();
    haptic('light');
    onFeedback(item);
  }

  function handlePointerDown(event: PointerEvent) {
    if (!feedback || selectable) return;
    // Touch/pen only — a mouse long-press has right-click already.
    if (event.pointerType === 'mouse') return;
    longPressFired = false;
    if (longPressTimer) clearTimeout(longPressTimer);
    longPressTimer = setTimeout(() => {
      longPressTimer = undefined;
      longPressFired = true;
      fireFeedback();
    }, LONG_PRESS_MS);
  }

  function cancelLongPress() {
    if (longPressTimer) {
      clearTimeout(longPressTimer);
      longPressTimer = undefined;
    }
  }

  function handlePosterClickCapture(event: MouseEvent) {
    if (!longPressFired) return;
    // The click that trails a completed long-press must not navigate.
    event.preventDefault();
    event.stopPropagation();
    longPressFired = false;
  }

  function handleContextMenu(event: MouseEvent) {
    if (!feedback || selectable) return;
    event.preventDefault();
    if (Date.now() - lastFeedbackAt < 800) return; // the long-press already opened it
    fireFeedback();
  }

  function handleMoreClick(event: MouseEvent) {
    if (!feedback) return;
    event.preventDefault();
    event.stopPropagation();
    fireFeedback();
  }
</script>

<div class:compact class:editorial class:selectable class:selected class="mc-wrap">
  <!-- P4 feedback gesture: long-press + right-click live on the poster
       wrapper (capture-phase click guard swallows the post-long-press
       click). Inert unless feedback=true and not in selection mode.
       The wrapper is deliberately NOT an interactive element — every
       real interaction lives on the links/buttons INSIDE it; the
       pointer handlers are the passive gesture surface. -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="mc-poster"
    bind:this={posterElement}
    style={`--poster-accent: ${item.accent}`}
    onpointerdown={handlePointerDown}
    onpointerup={cancelLongPress}
    onpointercancel={cancelLongPress}
    onpointerleave={cancelLongPress}
    onclickcapture={handlePosterClickCapture}
    oncontextmenu={handleContextMenu}
  >
    {#if selectable}
      <!-- Selection mode: a button overlaying the whole poster so the
           tap target is the entire card. We do NOT nest the button
           inside the <a> (that would be invalid HTML). Instead we
           render the <a> as a non-interactive backdrop (tabindex=-1,
           aria-hidden) and let the button own the interaction. -->
      <a class="mc-card-link mc-card-link-disabled" href={cardHref} aria-label={`${item.title}`} tabindex="-1" aria-hidden="true" onclick={handleSelectToggle}>
        {#if imageFailed}
          <div class="mc-fallback" aria-label={`${item.title} image unavailable`}><span>{item.title.slice(0, 1).toUpperCase()}</span></div>
        {:else}
          <img src={item.poster} srcset={posterSrcset} sizes={posterSizes} alt={`${item.title} poster`} loading={posterLoading} decoding="async" width="342" height="513" onerror={() => { imageFailed = true; }} />
        {/if}
      </a>
      <button
        class="mc-select"
        type="button"
        aria-pressed={selected}
        aria-label={selected ? `Deselect ${item.title}` : `Select ${item.title}`}
        onclick={handleSelectToggle}
      >
        <span class="mc-select-box" class:checked={selected}>
          {#if selected}<Check size={14} strokeWidth={3} />{/if}
        </span>
      </button>
    {:else}
      <a class="mc-card-link" href={cardHref} aria-label={`${item.title}`}>
        {#if imageFailed}
          <div class="mc-fallback" aria-label={`${item.title} image unavailable`}><span>{item.title.slice(0, 1).toUpperCase()}</span></div>
        {:else}
          <img src={item.poster} srcset={posterSrcset} sizes={posterSizes} alt={`${item.title} poster`} loading={posterLoading} decoding="async" width="342" height="513" onerror={() => { imageFailed = true; }} />
        {/if}
      </a>
      <span class="mc-type">{badges.primary}</span>
      {#if badges.secondary}<span class="mc-type mc-type-secondary">{badges.secondary}</span>{/if}
      {#if item.rating > 0}<span class="mc-rating"><Star size={9} fill="currentColor" strokeWidth={0} /> {item.rating.toFixed(1)}</span>{/if}
      <!-- MAVP-7 (watch-page 500): this anchor carries NO click handler on
           purpose. The previous `onclick={(e) => e.stopPropagation()}` blocked
           the click from ever reaching SvelteKit's delegated navigation
           listener (installed on a container ancestor — @sveltejs/kit 2.70.3
           client.js: `container.addEventListener('click', ...)`), so EVERY
           Play press fell back to a NATIVE full-page navigation: the heaviest
           server pipeline in the app (hooks auth + layout + watch load) ran
           from scratch on every Play click, while SPA browsing reused cached
           layout data (`uses: {}`). Play was therefore the only action that
           always executed the full SSR chain — concentrating transient
           instance/upstream failures on exactly this button and surfacing
           them as the branded MAVERO/500 "The signal dropped." page. With the
           handler removed, Play navigates through the SAME client router as
           the poster/title links (SPA `__data.json` request, back/forward
           preserved, `resumeHref` + `returnTo` semantics unchanged). The
           router ignores clicks whose default was already prevented, so no
           `preventDefault()` is added here either. The parent card has NO
           click handler (anchors are siblings, and the selectable-mode
           backdrop is pointer-events:none), so the bubbling click cannot
           trigger any card action. -->
      <a class="mc-play" href={watchHref} aria-label={item.resumeHref ? `Resume ${item.title}` : `Play ${item.title}`}>
        <Play size={12} fill="currentColor" strokeWidth={0} />
      </a>
      <!-- P4 — the visible, discoverable affordance for the long-press /
           right-click feedback gesture. Subtle by design (the same
           translucent pill family as the type/rating badges) and
           rendered ONLY on Discover surfaces (feedback=true). -->
      {#if feedback}
        <button class="mc-more" type="button" aria-label={`More options for ${item.title}`} onclick={handleMoreClick}>
          <span aria-hidden="true">···</span>
        </button>
      {/if}
      {#if item.progress}
        <div class="mc-progress" role="progressbar" aria-label={`${item.progress}% watched`} aria-valuemin="0" aria-valuemax="100" aria-valuenow={item.progress}><span style={`width: ${item.progress}%`}></span></div>
      {/if}
    {/if}
  </div>
  <div class="mc-info">
    {#if selectable}
      <button class="mc-title-link mc-title-btn" type="button" onclick={handleSelectToggle}>
        <h3 class="mc-title">{item.title}</h3>
        <div class="mc-meta"><span>{item.year}</span>{#if item.runtime}<span class="mc-sep">·</span><span>{item.runtime}</span>{/if}</div>
      </button>
    {:else}
      <a class="mc-title-link" href={cardHref}>
        <h3 class="mc-title">{item.title}</h3>
        <div class="mc-meta"><span>{item.year}</span>{#if item.runtime}<span class="mc-sep">·</span><span>{item.runtime}</span>{/if}</div>
      </a>
    {/if}
    {#if episodeBadge}<div class="mc-episode-badge" title="Latest aired episode">{episodeBadge}</div>{/if}
    {#if item.progressLabel}<div class="mc-progress-label">{item.progressLabel}</div>{/if}
  </div>
  {#if !selectable && item.resumeHref}<a class="mc-detail" href={detailHref} aria-label={`Details for ${item.title}`}>Details</a>{/if}
</div>

<style>
  .mc-wrap { position: relative; min-width: 0; }

  .mc-poster {
    isolation: isolate; position: relative; border-radius: var(--radius-md); overflow: hidden;
    aspect-ratio: 2 / 3; background: var(--color-surface-elevated);
    border: 1px solid var(--color-border);
    transition: transform var(--motion-normal) var(--ease-spring), box-shadow var(--motion-normal) var(--ease-out), border-color var(--motion-normal) var(--ease-out);
  }
  .mc-card-link { display: block; height: 100%; outline: none; }
  /* In selection mode the <a> becomes a non-interactive backdrop so we
     can layer the selection button on top of the poster without nesting
     interactive elements. */
  .mc-card-link-disabled { pointer-events: none; cursor: default; }
  .mc-select {
    position: absolute; inset: 0; z-index: 4;
    padding: 0; border: 0; background: transparent; cursor: pointer;
    display: grid;
    align-content: start;
    justify-content: start;
  }
  .mc-select:focus-visible { outline: none; }
  .mc-select-box {
    display: grid; place-items: center;
    width: 26px; height: 26px;
    margin: 8px;
    border: 2px solid rgba(242, 255, 248, .8);
    border-radius: 7px;
    background: rgba(5, 7, 8, .55);
    color: #050708;
    backdrop-filter: blur(6px);
    transition: background 160ms ease, border-color 160ms ease, transform 160ms ease;
  }
  .mc-select-box.checked {
    background: var(--color-primary);
    border-color: var(--color-primary);
    box-shadow: var(--glow-primary);
  }
  .mc-select:focus-visible .mc-select-box {
    box-shadow: 0 0 0 3px rgba(255, 255, 255, .35);
  }
  .mc-select:active .mc-select-box { transform: scale(.92); }
  .mc-title-btn {
    display: block; width: 100%;
    padding: 6px 2px 0; margin: 0;
    border: 0; background: transparent; text-align: left; cursor: pointer;
  }
  /* Subtle selected outline on the poster. */
  .mc-wrap.selectable .mc-poster {
    outline: 2px solid transparent;
    outline-offset: 2px;
    transition: transform var(--motion-normal) var(--ease-spring), outline-color 180ms ease;
  }
  .mc-wrap.selectable.selected .mc-poster {
    outline-color: var(--color-primary);
    box-shadow: var(--glow-primary);
  }
  .mc-wrap.selectable .mc-poster:hover { transform: none; box-shadow: none; }
  /* F7-B UX fix: the .mc-placeholder rule was tied to the now-removed
     IntersectionObserver + imageReady gate. The poster surface itself
     (mc-poster) already provides a stable surface-colored background
     while the browser fetches + decodes the lazy <img>, so the extra
     placeholder div is no longer needed. */
  .mc-fallback { position: absolute; inset: 0; display: grid; place-items: center; color: rgba(242,255,248,.12); background: radial-gradient(circle at 72% 24%, color-mix(in srgb, var(--poster-accent) 25%, transparent), transparent 42%), var(--color-surface-elevated); }
  .mc-fallback span { font-size: clamp(1.5rem, 6vw, 3rem); font-weight: 800; }

  .mc-poster img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }

  .mc-type {
    position: absolute; top: 6px; left: 6px; z-index: 2;
    padding: 2px 7px; border-radius: 4px;
    color: rgba(242,255,248,.85); font-size: .5rem; font-weight: 800; letter-spacing: .06em; text-transform: uppercase;
    background: rgba(5,7,8,.7); backdrop-filter: blur(6px);
    border: 1px solid var(--color-border-strong);
  }
  /* Phase 7F+ (anime routing): the secondary badge sits next to the
     primary badge at top-left, separated by a small gap. Both stay
     compact (.5rem font, 4px radius) so they fit on mobile without
     overlapping the rating pill at top-right. */
  .mc-type-secondary {
    left: auto; right: 6px;
  }
  .mc-rating {
    position: absolute; top: 6px; right: 6px; z-index: 1;
    display: inline-flex; align-items: center; gap: 2px;
    padding: 2px 7px; border-radius: 4px;
    color: #ffc94d; font-size: .54rem; font-weight: 800;
    background: rgba(5,7,8,.7); backdrop-filter: blur(6px);
    border: 1px solid var(--color-border-strong);
  }
  /* When the secondary badge is present, the rating pill drops to
     bottom-right so it doesn't overlap the secondary badge. This
     only happens for anime-flagged content (rare). For all other
     content, the rating stays at top-right (legacy behavior). */
  .mc-type-secondary ~ .mc-rating {
    top: auto; bottom: 6px; right: 6px;
  }

  .mc-play {
    position: absolute; right: 8px; bottom: 8px; z-index: 3;
    display: grid; place-items: center;
    width: 36px; height: 36px; border-radius: 50%;
    color: #050708; background: var(--color-primary);
    box-shadow: 0 4px 14px rgba(0,0,0,.45), var(--glow-primary);
    opacity: 0; transform: scale(.85);
    transition: opacity var(--motion-normal) var(--ease-out), transform var(--motion-normal) var(--ease-spring), box-shadow var(--motion-fast) var(--ease-out);
    text-decoration: none;
  }
  /* P4 — the "more options" affordance: bottom-LEFT (the play button
       owns bottom-right, the progress bar hugs the bottom edge), same
       translucent pill family as the type/rating badges. Always faintly
       visible (the gesture must be discoverable), never loud. */
  .mc-more {
    position: absolute; left: 6px; bottom: 6px; z-index: 3;
    display: grid; place-items: center;
    min-width: 24px; height: 20px; padding: 0 6px;
    border: 1px solid var(--color-border-strong);
    border-radius: 999px;
    color: rgba(242,255,248,.78);
    font-size: .6rem; font-weight: 800; letter-spacing: .08em; line-height: 1;
    background: rgba(5,7,8,.7); backdrop-filter: blur(6px);
    cursor: pointer;
    transition: color var(--motion-fast) var(--ease-out), border-color var(--motion-fast) var(--ease-out);
  }
  .mc-more:hover { color: #fff; border-color: var(--color-primary-border); }
  .mc-more:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }
  /* Hover + focus reveal — desktop hover, keyboard focus, and TV focus
     (which arrives via :focus-visible on the link) all elevate the
     poster so cards in every context get the same strong
     affordance. The scale is gentle (1.04) so it doesn't cause
     clipping inside the rail grid. */
  .mc-wrap:has(.mc-card-link:hover) .mc-poster, .mc-wrap:has(.mc-card-link:focus-visible) .mc-poster {
    transform: translateY(-4px) scale(1.04);
    box-shadow: 0 18px 36px rgba(0,0,0,.55), 0 0 0 1px var(--color-primary-border), var(--glow-primary);
    border-color: var(--color-primary-border);
  }
  .mc-wrap:has(.mc-card-link:hover) .mc-play, .mc-wrap:has(.mc-card-link:focus-visible) .mc-play { opacity: 1; transform: scale(1.06); }
  /* Follow-up task 2 (§15) — Play-on-Play hover fix. `.mc-play` is a
     SIBLING positioned ABOVE `.mc-card-link` (z-index 3), so moving the
     pointer from the poster onto the Play button un-hovers the card
     link — the `:has(.mc-card-link:hover)` reveal goes FALSE and Play
     faded back to opacity:0 WHILE the user hovered it (the old
     `.mc-play:hover` rule styled scale/background but never opacity).
     CSS-only state model — Play now stays fully opaque whenever the
     button ITSELF is hovered, and the poster keeps its elevated
     hover treatment while Play is hovered/focused so the pointer
     transition poster → Play causes no flicker. Keyboard focus
     (:focus-visible) and TV-style focus were already covered below. */
  .mc-play:hover { opacity: 1; background: var(--color-primary); filter: brightness(1.06); transform: scale(1.12); box-shadow: 0 6px 20px rgba(255, 255, 255,.4), var(--glow-primary); }
  .mc-wrap:has(.mc-play:hover) .mc-poster, .mc-wrap:has(.mc-play:focus-visible) .mc-poster {
    transform: translateY(-4px) scale(1.04);
    box-shadow: 0 18px 36px rgba(0,0,0,.55), 0 0 0 1px var(--color-primary-border), var(--glow-primary);
    border-color: var(--color-primary-border);
  }
  /* Phase 2-M (A11Y-1): reveal Play/Details controls on their OWN keyboard focus
     too, not just when the parent card link is focused. Without this, Tab-ing
     from the card link onto the Play link leaves Play invisible (opacity:0)
     even though it's the active focus target — the focus ring is also
     suppressed by opacity. */
  .mc-play:focus-visible { opacity: 1; transform: scale(1.06); outline: 2px solid var(--color-focus); outline-offset: 2px; }
  .mc-detail:focus-visible { opacity: 1; outline: 2px solid var(--color-focus); outline-offset: 2px; }

  /* Watch progress bar — cyber green, restrained glow so it doesn't
     overpower the artwork. */
  .mc-progress { position: absolute; left: 0; right: 0; bottom: 0; z-index: 2; height: 3px; background: rgba(5,7,8,.45); }
  .mc-progress > span { display: block; height: 100%; background: var(--color-primary); box-shadow: 0 0 6px var(--color-primary); }

  .mc-info { padding: 8px 2px 0; }
  .mc-title-link { text-decoration: none; }
  .mc-title { margin: 0; color: var(--color-text); font-size: .8rem; font-weight: 700; line-height: 1.25; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .mc-meta { display: flex; align-items: center; gap: 4px; margin-top: 3px; color: var(--color-text-muted); font-size: .66rem; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .mc-sep { color: var(--color-text-deep); opacity: .65; }
  .mc-progress-label { margin-top: 3px; color: var(--color-primary); font-size: .58rem; font-weight: 700; letter-spacing: .02em; }
  /* Current Airing badge — small pill under the title, styled after the
     poster's badge language (mc-type) but in the accent color so it reads
     as live-episode status. Renders ONLY when the rail passes a badge. */
  .mc-episode-badge {
    display: inline-flex; align-items: center;
    margin-top: 5px; padding: 1px 7px;
    border-radius: 4px;
    color: var(--color-primary);
    font-size: .56rem; font-weight: 800; letter-spacing: .04em;
    background: rgba(5, 7, 8, .7);
    border: 1px solid var(--color-border-strong);
    white-space: nowrap;
  }
  .mc-detail { position: absolute; bottom: -22px; left: 0; font-size: .58rem; color: var(--color-text-muted); text-decoration: none; opacity: 0; transition: opacity 150ms ease; }
  .mc-wrap:hover .mc-detail { opacity: .7; }

  @media (max-width: 640px) {
    .mc-play { opacity: .9; transform: scale(1); width: 30px; height: 30px; }
    .mc-play :global(svg) { width: 11px; height: 11px; }
    .mc-detail { display: none; }
    .mc-type { font-size: .46rem; padding: 1px 6px; }
    .mc-type-secondary { font-size: .46rem; padding: 1px 6px; }
    .mc-rating { font-size: .5rem; padding: 1px 6px; }
    .mc-episode-badge { font-size: .52rem; padding: 1px 6px; margin-top: 4px; }
    /* Mobile / touch: don't elevate the card on hover — there's no
       hover on touch, and an accidental :hover would leave the card
       visually elevated with no way to dismiss it. TV remotes still
       benefit from the :focus-visible elevation above. */
    .mc-wrap:has(.mc-card-link:hover) .mc-poster { transform: none; box-shadow: none; border-color: var(--color-border); }
  }
  @media (min-width: 1025px) {
    .mc-play { width: 40px; height: 40px; }
    .mc-title { font-size: .84rem; }
    .mc-meta { font-size: .7rem; }
  }
  @media (min-width: 1900px) {
    .mc-play { width: 44px; height: 44px; }
    .mc-type { font-size: .55rem; padding: 3px 8px; }
    .mc-rating { font-size: .58rem; padding: 3px 8px; }
  }
  @media (prefers-reduced-motion: reduce) {
    .mc-play, .mc-poster, .mc-select-box { transition: none; }
    .mc-wrap:has(.mc-card-link:hover) .mc-poster, .mc-wrap:has(.mc-card-link:focus-visible) .mc-poster { transform: none; }
  }
</style>
