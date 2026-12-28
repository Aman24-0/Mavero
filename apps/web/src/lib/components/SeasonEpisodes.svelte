<script lang="ts">
  import { onMount } from 'svelte';
  import { page } from '$app/state';
  import { goto } from '$app/navigation';
  // MAVP-3 Issue 1: the MAVP-2 click-time landscape-first presentation was
  // REMOVED — episode playback opens in the device's existing orientation;
  // the manual Landscape control in the player remains the only rotation
  // entry point.
  import { AlertTriangle, Check, ChevronDown, Download, LoaderCircle, Play } from 'lucide-svelte';
  import { appendReturnTo } from '$lib/shared/navigation';
  import { watchHref as watchPath } from '$lib/shared/routes';
  import { markEpisodeAsResumeTarget, getLocalProgressRecords } from '$lib/client/progress/service';
  import type { WatchProgressRecord } from '$lib/client/progress/types';
  // MAV-FOCUSED Issue 4 (2026-10): pure eligibility helpers — hide
  // Play/Download for unreleased episodes and hide season tabs for
  // announced / unstarted seasons. The helpers are pure functions of
  // (episode/season, now) — no DOM, no fetches, no side effects.
  import { isEpisodeReleased, getEligibleSeasons, type EligibleSeason } from '$lib/shared/episode-eligibility';
  import type { Season, Episode } from '$lib/data/content';

  // ============================================================
  // MAV-21 Workstream E — season response cache + request-race guard.
  //
  // CACHE: switching seasons used to re-fetch EVERY selection — S1 →
  // S2 → S1 was three HTTP roundtrips for the same payloads (the
  // server SWR cache made them cheap server-side, but the client
  // still paid the roundtrip + re-parse + full spinner). Seasons are
  // immutable facts of a finished/airing show, so a short-TTL
  // module-level cache (shared across mounts — back-nav to the detail
  // page renders the season instantly) is safe. Bounded, same
  // expired-first-then-FIFO eviction pattern as the server's
  // heartbeat/revocation caches.
  //
  // RACE GUARD: rapid tab taps could resolve out of order — a slow S1
  // response overwrote an already-rendered S2 (selectedSeason said 2,
  // the list said Season 1). Every load now carries a sequence number;
  // a response that is no longer the NEWEST request is dropped.
  // ============================================================
  type SeasonCacheEntry = { season: Season; cachedAt: number };
  const seasonCache = new Map<string, SeasonCacheEntry>();
  const SEASON_CACHE_TTL_MS = 10 * 60 * 1000;
  const SEASON_CACHE_MAX_ENTRIES = 60;

  function seasonCacheKey(seriesId: string, seasonNumber: number): string {
    return `${seriesId}:${seasonNumber}`;
  }

  function readCachedSeason(seriesId: string, seasonNumber: number): Season | undefined {
    const key = seasonCacheKey(seriesId, seasonNumber);
    const entry = seasonCache.get(key);
    if (!entry) return undefined;
    if (Date.now() - entry.cachedAt > SEASON_CACHE_TTL_MS) {
      seasonCache.delete(key);
      return undefined;
    }
    // Refresh recency for bounded FIFO eviction.
    seasonCache.delete(key);
    seasonCache.set(key, entry);
    return entry.season;
  }

  function writeCachedSeason(seriesId: string, seasonNumber: number, season: Season): void {
    const key = seasonCacheKey(seriesId, seasonNumber);
    if (seasonCache.size >= SEASON_CACHE_MAX_ENTRIES) {
      // Expired entries first; then the oldest (Map preserves insertion
      // order — same pattern as the server-side bounded caches).
      const now = Date.now();
      for (const [k, v] of seasonCache) {
        if (now - v.cachedAt > SEASON_CACHE_TTL_MS) seasonCache.delete(k);
      }
      while (seasonCache.size >= SEASON_CACHE_MAX_ENTRIES) {
        const oldest = seasonCache.keys().next().value as string | undefined;
        if (oldest === undefined) break;
        seasonCache.delete(oldest);
      }
    }
    seasonCache.set(key, { season, cachedAt: Date.now() });
  }

  export let id: string;
  export let seasonCount = 1;
  // MAV-FOCUSED Issue 4 (2026-10): per-season metadata (season_number +
  // air_date + episode_count) from the TMDB TV detail response. When
  // present, SeasonEpisodes filters out announced / unstarted seasons
  // from the season selector (e.g. The Gentlemen S3, Black Clover S2).
  // When absent (older callers, list-shaped data, or local-dev fixtures),
  // SeasonEpisodes falls back to the existing count-based behavior —
  // every season from 1..seasonCount gets a tab.
  export let seasonsData: Season[] | undefined = undefined;
  // Phase 7F+ (anime routing): the URL type segment for watch links.
  // Defaults to 'series'. For anime content loaded via /anime/ route,
  // pass 'anime' so episode links go to /watch/anime/{id}?season=1&episode=N.
  export let watchType: 'series' | 'anime' = 'series';
  // Phase 2 downloader refinement: optional callback the episode card fires
  // when the user clicks its Download button. DetailPage owns the
  // DownloadSheet, so this callback just forwards the clicked episode's
  // season + episode number to the parent. SeasonEpisodes does NOT
  // duplicate provider filtering, URL building, or iframe logic — the
  // existing downloader module stays the single source of truth.
  // The callback is optional so existing callers that don't supply it
  // (e.g. tests) keep working unchanged.
  export let onDownload: ((season: number, episode: number) => void) | undefined = undefined;
  // P3+P4: optional content snapshot for the parent's content item,
  // used by markEpisodeAsResumeTarget to create a zero-progress stub
  // when the episode has no existing progress record.
  export let contentSnapshot: { title: string; poster: string; backdrop?: string; year?: number; runtime?: string; rating?: number; genres?: string[]; description?: string } | undefined = undefined;
  let selectedSeason = 1;
  let season: Season | undefined;
  let loading = true;
  let errorMessage = '';
  // MAV-21 Workstream E — the monotonically increasing request
  // sequence. A response is only allowed to render (and to populate
  // the cache) while it is still the NEWEST request for this mount.
  let requestSequence = 0;

  // MAV-FOCUSED Issue 4 (2026-10): the eligibility-filtered season
  // list. Computed once on mount (and re-evaluated if seasonsData ever
  // changes). When seasonsData is absent, we fall back to the count-based
  // behavior: every season from 1..seasonCount gets a tab. The
  // eligibility helpers are PURE functions of (season, now) — the
  // filtering is deterministic and tested in isolation by
  // scripts/mav_focused_issue4_eligibility_test.ts.
  // TV-UX pass 5 (test pass 5, bug 12 — "The TV season identifier is
  // invalid"): SANITIZE the eligible list to only contain positive
  // integers. A malformed TV payload (or a stale cache entry) could carry
  // season entries with number: 0 / NaN / undefined / negative — those
  // would propagate to loadSeason and throw at the TMDB adapter gate. The
  // sanitized list guarantees loadSeason always receives a valid season
  // number, and the fallback to [1] ensures an empty/malformed list still
  // shows season 1 (never throws, never leaves the episode list blank).
  $: eligibleSeasonNumbers = (() => {
    if (seasonsData && seasonsData.length > 0) {
      const eligible = getEligibleSeasons(seasonsData as EligibleSeason[]);
      const sanitized = eligible
        .map((s) => s.number)
        .filter((n): n is number => typeof n === 'number' && Number.isInteger(n) && n > 0)
        .sort((a, b) => a - b);
      if (sanitized.length > 0) return sanitized;
      // seasonsData was supplied but no season has started airing yet, OR
      // every season number was invalid. Fall back to season 1 so the user
      // still sees SOMETHING — but only if seasonCount says there is at
      // least one season. (This is the conservative path: a brand-new
      // series with all seasons in the future shows S1's empty state, not
      // a hidden selector.)
      return seasonCount > 0 ? [1] : [];
    }
    // No seasonsData — fall back to the existing count-based behavior.
    return Array.from({ length: Math.max(seasonCount, 1) }, (_, i) => i + 1);
  })();

  async function loadSeason(number: number) {
    // TV-UX pass 5 (test pass 5, bug 12 — "The TV season identifier is
    // invalid"): guard the season number BEFORE the fetch. A NaN / undefined
    // / non-positive value would reach the API and throw. Fall back to
    // season 1 (the contracted "never throw, show season 1" behavior).
    const safeNumber = (typeof number === 'number' && Number.isInteger(number) && number > 0) ? number : 1;
    selectedSeason = safeNumber;
    // Detail upgrade (fix 3): every season (re)render re-reads the local
    // progress records (fire-and-forget — the UI never waits for it).
    refreshEpisodeProgress();
    // Cache hit — render synchronously: no spinner flash, no HTTP
    // roundtrip, no race window at all.
    const cached = readCachedSeason(id, safeNumber);
    if (cached) {
      requestSequence += 1;
      season = cached;
      loading = false;
      errorMessage = '';
      return;
    }
    const sequence = ++requestSequence;
    loading = true;
    errorMessage = '';
    try {
      const response = await fetch(`/api/content/series/${encodeURIComponent(id)}/season/${safeNumber}`);
      const payload = await response.json();
      // Stale response — a newer season selection superseded this
      // request while it was in flight. Drop it entirely: no render, no
      // cache write, no loading-state change (the newer request owns
      // those).
      if (sequence !== requestSequence) return;
      if (!response.ok || !payload.ok) throw new Error(payload.error?.message || 'Episodes are temporarily unavailable.');
      season = payload.season as Season;
      writeCachedSeason(id, safeNumber, season);
    } catch (error) {
      if (sequence !== requestSequence) return;
      // TV-UX pass 5 (test pass 5, bug 12 — "The TV season identifier is
      // invalid"): if the requested season failed (e.g., the TMDB adapter
      // threw NOT_FOUND for an invalid season), fall back to SEASON 1
      // instead of showing an error — the contract is "show the episode
      // list for season 1, never throw". Only retry with season 1 if we
      // weren't already trying season 1 (avoids an infinite loop).
      const message = error instanceof Error ? error.message : 'Episodes are temporarily unavailable.';
      if (safeNumber !== 1) {
        try {
          const fallback = await fetch(`/api/content/series/${encodeURIComponent(id)}/season/1`);
          const fallbackPayload = await fallback.json();
          if (sequence !== requestSequence) return;
          if (fallback.ok && fallbackPayload.ok) {
            season = fallbackPayload.season as Season;
            writeCachedSeason(id, 1, season);
            selectedSeason = 1;
            errorMessage = '';
            return;
          }
        } catch {
          /* fall through to the error display */
        }
      }
      errorMessage = message;
      season = undefined;
    } finally {
      if (sequence === requestSequence) loading = false;
    }
  }

  $: returnTo = `${page.url.pathname}${page.url.search}${page.url.hash}`;

  // MAV-FOCUSED Issue 4 (2026-10): on mount, pick the LATEST ELIGIBLE
  // season as the default selection. The previous behavior always
  // defaulted to S1 (the oldest season) — fine for completed shows, but
  // for a currently-airing show the user typically wants the latest
  // season. We still LOAD S1's data first if no seasonsData is present
  // (preserving the existing behavior for backward compatibility).
  // TV-UX pass 6 (test pass 6, bug 12 — "TV SERIES — FIRST LOAD STILL
  // ERRORS"): the episode list errors on FIRST open ("The TV season
  // identifier is invalid") because the seasons aren't present in the
  // initial TV detail payload (the TV detail fetch is async and may
  // arrive after SeasonEpisodes mounts). The fix: auto-retry ONCE
  // silently after a short delay if the first load errors — so the
  // episode list loads on first open without a manual "Try again".
  let firstLoadRetried = false;
  onMount(() => {
    // Detail upgrade (fix 3) — the live watch state: read once on mount
    // and again on every cloud sync (the same 'mavero:sync-status'
    // window event the cloud module dispatches on setSyncStatus).
    refreshEpisodeProgress();
    const handleSyncStatus = () => refreshEpisodeProgress();
    window.addEventListener('mavero:sync-status', handleSyncStatus);
    // Watch/player fixes (topic 1c) — outside-tap close for the season
    // dropdown (removed again in the cleanup below).
    document.addEventListener('pointerdown', handleDocumentPointerDown);
    const initialSeason = (eligibleSeasonNumbers.length > 0)
      ? eligibleSeasonNumbers[eligibleSeasonNumbers.length - 1]
      : 1;
    void loadSeason(initialSeason).then(() => {
      // Auto-retry once if the first load errored (the seasons may not
      // have been present in the initial payload — a second fetch after
      // the detail payload lands usually succeeds).
      if (errorMessage && !firstLoadRetried) {
        firstLoadRetried = true;
        setTimeout(() => {
          void loadSeason(initialSeason);
        }, 600);
      }
    });
    return () => {
      window.removeEventListener('mavero:sync-status', handleSyncStatus);
      document.removeEventListener('pointerdown', handleDocumentPointerDown);
    };
  });

  // MAV-FOCUSED Issue 4 (2026-10): episode release-eligibility check.
  // Pure wrapper around the shared helper. An episode with a future
  // airDate is NOT released — its Play/Download buttons are hidden.
  // Missing/invalid airDate falls back to the conservative default
  // (released == true) so a real catalog episode with no air_date
  // stays playable — the existing trusted-availability rules apply.
  function episodeIsReleased(episode: Episode): boolean {
    return isEpisodeReleased(episode, { hasConfirmedPlayableSource: true });
  }

  // Episode-card Download click handler. Forwards the EXACT selected
  // season + clicked episode number to the parent. The parent owns the
  // DownloadSheet + the download target state. We do NOT use the parent's
  // resume-episode state or fall back to S1E1 here — the user clicked a
  // specific episode, so that exact episode is what the download URL
  // must target.
  function handleEpisodeDownload(episode: Episode) {
    onDownload?.(selectedSeason, episode.number);
  }

  // ============================================================
  // Detail upgrade (fix 3) — EPISODE WATCH STATE. A READ-ONLY consumer
  // of the local progress store: NO writes, NO DB mutation, NO server
  // call from this component. Each WatchProgressRecord carries
  // contentType ('series' | 'anime' — exactly the watchType prop),
  // contentId (this series id), season, episode, currentTime, duration,
  // completionState ('in_progress' | 'completed') and lastWatchedAt.
  // Records are read on mount, on EVERY season (re)load (loadSeason
  // calls refreshEpisodeProgress — the season list re-render trigger)
  // and on the 'mavero:sync-status' window event the cloud module
  // dispatches on every sync — so a background sync updates the ticks
  // without a reload.
  //
  // Derivation per episode row:
  //   completed   → watched tick on the thumbnail + muted title
  //   in progress → thin progress bar on the thumbnail bottom edge
  //                 (currentTime/duration, clamped 0-100%) + a
  //                 "Resume · mm:ss / % left" hint
  //   no record   → exactly the plain row (no extra chrome)
  // ============================================================
  let episodeProgress: WatchProgressRecord[] = [];

  function refreshEpisodeProgress(): void {
    void getLocalProgressRecords()
      .then((records) => {
        episodeProgress = records.filter((record) => record.contentType === watchType && record.contentId === id);
      })
      .catch(() => { episodeProgress = []; });
  }

  // Per-episode lookup for the SELECTED season. When two records
  // somehow share an episode key, the most recently watched one wins.
  // (season/episode are optional on the record contract — only records
  // carrying BOTH for this season participate.)
  $: episodeProgressMap = (() => {
    const map = new Map<number, WatchProgressRecord>();
    for (const record of episodeProgress) {
      const episodeNumber = record.episode;
      if (record.season !== selectedSeason || typeof episodeNumber !== 'number' || episodeNumber <= 0) continue;
      const existing = map.get(episodeNumber);
      if (!existing || record.lastWatchedAt > existing.lastWatchedAt) map.set(episodeNumber, record);
    }
    return map;
  })();

  // Season header summary — records ordered by the season's episode list
  // (records for episodes absent from the list are ignored).
  $: selectedSeasonRecords = season?.episodes?.length
    ? season.episodes
        .map((episode) => episodeProgressMap.get(episode.number))
        .filter((record): record is WatchProgressRecord => Boolean(record))
    : [];
  // "N of M watched" — watched means COMPLETED (the same predicate the
  // row tick uses).
  $: seasonWatchedCount = selectedSeasonRecords.filter((record) => record.completionState === 'completed').length;
  // Shared play handler — the EXACT contract the row play button had
  // (markEpisodeAsResumeTarget before navigation when a snapshot
  // exists, then the episode watch href with the returnTo context).
  // The season header "Continue S·E" button reuses it unchanged.
  async function playEpisode(episodeNumber: number) {
    if (contentSnapshot) {
      try {
        await markEpisodeAsResumeTarget(
          { contentType: watchType, contentId: id, season: selectedSeason, episode: episodeNumber },
          contentSnapshot,
        );
      } catch { /* local persistence failure is non-fatal — navigation still proceeds */ }
    }
    void goto(appendReturnTo(watchPath(id, watchType, watchType === 'anime', watchType === 'anime' ? 'series' : undefined, selectedSeason, episodeNumber), returnTo));
  }

  // "Resume · <mm:ss or % left>" — the in-progress hint. Duration known →
  // remaining percent; otherwise the position as m:ss.
  function episodeResumeHint(record: WatchProgressRecord): string {
    if (record.duration > 0) {
      const pct = Math.min(100, Math.max(0, Math.round((record.currentTime / record.duration) * 100)));
      return `${Math.max(0, 100 - pct)}% left`;
    }
    const total = Math.max(0, Math.floor(record.currentTime));
    const minutes = Math.floor(total / 60);
    const seconds = total % 60;
    return `${minutes}:${String(seconds).padStart(2, '0')}`;
  }

  // Season dropdown state (TV pass 7: replaced the tab row with a single
  // "Season N ▾" dropdown button that opens a focusable list).
  let seasonDropdownOpen = false;
  let seasonDropdownEl: HTMLElement | undefined;

  // Watch/player fixes (topic 1c) — OUTSIDE-TAP CLOSE. The dropdown only
  // closed on select/Escape/Back until now; a tap anywhere else on the page
  // left it hanging open. A single document-level `pointerdown` listener
  // closes it when the event target is NOT inside the dropdown (the trigger
  // button and the option list both live inside `.season-dropdown`, so taps
  // there never close it here — the trigger's own onclick toggles). The
  // listener is registered on mount and removed in the mount cleanup, and
  // exits immediately while the dropdown is closed — a no-op for every
  // pointer event of normal browsing.
  function handleDocumentPointerDown(event: PointerEvent) {
    if (!seasonDropdownOpen) return;
    const target = event.target;
    if (target instanceof Element && target.closest('.season-dropdown')) return;
    seasonDropdownOpen = false;
  }

  // Detail upgrade (fix 7) — the season dropdown carries the episode
  // count from seasonsData (season.episodeCount — the same fields the
  // component already reads; NO new fetch). Unknown count → the plain
  // "Season N" label (never "· undefined").
  $: selectedSeasonEpisodeCount = seasonsData?.find((entry) => entry.number === selectedSeason)?.episodeCount;

  function toggleSeasonDropdown() {
    seasonDropdownOpen = !seasonDropdownOpen;
  }

  function selectSeason(seasonNumber: number) {
    seasonDropdownOpen = false;
    void loadSeason(seasonNumber);
  }

  function handleSeasonDropdownKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape' || event.key === 'Back') {
      event.preventDefault();
      event.stopPropagation();
      seasonDropdownOpen = false;
      seasonDropdownEl?.focus();
    }
  }
</script>

<section class="ep-section" aria-labelledby="ep-heading">
  <div class="ep-head">
    <div class="ep-head-copy">
      <div class="ep-eyebrow">MAVERO / Series guide</div>
      <h2 class="ep-title" id="ep-heading">Episodes</h2>
      {#if season?.episodes?.length && seasonWatchedCount > 0}
        <!-- 2026-12-28 — the season header keeps ONLY the compact
             "N of M watched" caption. The "Continue S·E" button was
             removed: the page's main Continue Watching button above the
             hero already owns that action (no duplicate). -->
        <div class="ep-season-progress">
          <span class="ep-watched-count">{seasonWatchedCount} of {season.episodes.length} watched</span>
        </div>
      {/if}
    </div>
    {#if eligibleSeasonNumbers.length > 1}
      <!-- TV pass 7: replaced the season-tabs row with a single dropdown
           button. A "Season N ▾" chip (≥44px, accent focus ring) opens a
           focusable list of seasons. Selecting one loads that season.
           Closes on select/Back/Escape. -->
      <div class="season-dropdown">
        <button
          type="button"
          class="season-dropdown-trigger"
          class:open={seasonDropdownOpen}
          bind:this={seasonDropdownEl}
          aria-haspopup="listbox"
          aria-expanded={seasonDropdownOpen}
          onclick={toggleSeasonDropdown}
          onkeydown={handleSeasonDropdownKeydown}
        >
          <span>Season {selectedSeason}{#if selectedSeasonEpisodeCount} · {selectedSeasonEpisodeCount} episode{selectedSeasonEpisodeCount === 1 ? '' : 's'}{/if}</span>
          <ChevronDown size={16} aria-hidden="true" />
        </button>
        {#if seasonDropdownOpen}
          <!-- svelte-ignore a11y_no_noninteractive_element_interactions a11y_no_noninteractive_tabindex -->
          <ul class="season-dropdown-list" role="listbox" tabindex="0" onkeydown={handleSeasonDropdownKeydown}>
            {#each eligibleSeasonNumbers as seasonNumber (seasonNumber)}
              {@const optionCount = seasonsData?.find((entry) => entry.number === seasonNumber)?.episodeCount}
              <li>
                <button
                  type="button"
                  class="season-dropdown-option"
                  class:active={selectedSeason === seasonNumber}
                  role="option"
                  aria-selected={selectedSeason === seasonNumber}
                  onclick={() => selectSeason(seasonNumber)}
                >Season {seasonNumber}{#if optionCount} · {optionCount} episode{optionCount === 1 ? '' : 's'}{/if}</button>
              </li>
            {/each}
          </ul>
        {/if}
      </div>
    {/if}
  </div>

  {#if loading}
    <div class="ep-loading"><LoaderCircle size={15} /> Loading episodes…</div>
  {:else if errorMessage}
    <div class="ep-error" role="alert"><AlertTriangle size={15} /> {errorMessage}<button class="retry-btn" onclick={() => loadSeason(selectedSeason)}>Try again</button></div>
  {:else if season?.episodes?.length}
    <div class="ep-list">
      {#each season.episodes as episode}
        <!-- Detail upgrade (fix 3) — the episode's LOCAL progress record
             (read-only): completed → tick + muted title, in-progress →
             thumbnail progress bar + resume hint, no record → exactly
             the plain row. -->
        {@const watched = episodeProgressMap.get(episode.number)}
        <article class="ep-row">
          <!-- Thumbnail is the primary visual anchor on every
               breakpoint. The episode number overlays the top-left
               corner of the still so the row stays compact without a
               dedicated number column. -->
          <div class="ep-thumb-wrap">
            {#if episode.still}
              <img src={episode.still} alt={`${episode.title} still`} loading="lazy" width="320" height="180" />
            {:else}
              <div class="ep-still" aria-hidden="true"></div>
            {/if}
            <span class="ep-num" aria-hidden="true">{String(episode.number).padStart(2, '0')}</span>
            {#if watched?.completionState === 'completed'}
              <span class="ep-watched-tick" aria-hidden="true"><Check size={12} strokeWidth={2.6} /></span>
            {:else if watched && watched.currentTime > 0}
              {@const pct = watched.duration > 0 ? Math.min(100, Math.max(0, Math.round((watched.currentTime / watched.duration) * 100))) : null}
              <div class="ep-progress" aria-hidden="true">
                {#if pct !== null}<span style={`width: ${pct}%`}></span>{/if}
              </div>
            {/if}
          </div>
          <div class="ep-copy">
            <h3 class:muted={watched?.completionState === 'completed'}>{episode.title}</h3>
            <div class="ep-meta">{episode.runtime ?? 'Episode'}{#if episode.airDate}<span>·</span>{episode.airDate}{/if}{#if watched && watched.completionState !== 'completed' && watched.currentTime > 0}<span>·</span><span class="ep-resume-hint">Resume · {episodeResumeHint(watched)}</span>{/if}</div>
            <p>{episode.overview || 'Episode details are not available yet.'}</p>
          </div>
          <div class="ep-actions">
            {#if episodeIsReleased(episode)}
              <button
                type="button"
                class="ep-play"
                aria-label={`Watch ${episode.title}`}
                onclick={() => void playEpisode(episode.number)}
              >
                <Play size={13} fill="currentColor" strokeWidth={0} />
              </button>
              {#if onDownload}
                <button
                  type="button"
                  class="ep-download"
                  onclick={() => handleEpisodeDownload(episode)}
                  aria-label={`Download ${episode.title}`}
                  title={`Download ${episode.title}`}
                >
                  <Download size={12} />
                </button>
              {/if}
            {:else}
              <!-- MAV-FOCUSED Issue 4 (2026-10): the episode's release date
                   is in the future. Play and Download are HIDDEN — no
                   placeholder action buttons on unreleased content. The
                   episode row stays visible (the airDate + overview render
                   as-is) so the user can see what's coming, but no
                   misleading actionable control is rendered. -->
              <span class="ep-upcoming-badge" aria-label="Upcoming episode">Upcoming</span>
            {/if}
          </div>
        </article>
      {/each}
    </div>
  {:else}
    <div class="ep-empty">No episode metadata is available for this season yet.</div>
  {/if}
</section>

<style>
  /* MAV-23 Fix 2 — the Seasons/Episodes guide consumes the ACTIVE
     title's artwork-derived palette through the DetailPage's scoped
     --dp-* custom properties (CSS-var inheritance from .detail-page).
     Every former global-green usage now reads a --dp-* var with the
     ORIGINAL value as its fallback, so a standalone render (no palette
     ancestor) keeps the exact previous look. No second color-extraction
     system — the MAV-22 palette engine remains the single source. */
  .ep-section { margin-top: clamp(28px, 4vw, 40px); }
  /* Watch/player fixes (topic 1a) — ONE ROW at every breakpoint: the left
     block (eyebrow + title + watched caption) sits against the season
     dropdown on the right. The dropdown hugs its trigger and never wraps
     onto its own line; the left block shrinks first (min-width: 0). */
  .ep-head {
    display: flex; align-items: center; justify-content: space-between;
    flex-wrap: nowrap;
    gap: 16px;
    padding-bottom: 14px;
    border-bottom: 1px solid var(--color-border);
  }
  .ep-head-copy { min-width: 0; }
  .ep-eyebrow {
    display: inline-flex; align-items: center; gap: 7px;
    color: var(--dp-accent, var(--color-primary));
    font-size: .58rem; font-weight: 800;
    letter-spacing: .12em; text-transform: uppercase;
    text-shadow: 0 0 10px var(--dp-glow, rgba(255, 255, 255, .3));
  }
  .ep-title {
    color: var(--color-text);
    font-size: clamp(1.1rem, 1.6vw, 1.3rem);
    font-weight: 800; letter-spacing: -.02em;
    margin: 4px 0 0;
  }

  /* Detail upgrade (fix 3) — the selected season's watch summary row. */
  .ep-season-progress {
    display: flex; align-items: center; flex-wrap: wrap;
    gap: 10px; margin-top: 8px;
  }
  .ep-watched-count {
    color: var(--color-text-deep);
    font-size: .6rem; font-weight: 700;
    letter-spacing: .05em; text-transform: uppercase;
    white-space: nowrap;
  }

  /* Detail upgrade (fix 3) — per-episode watch state. */
  /* Completed: a watched tick pinned to the thumbnail's top-right
     corner — the SAME green family as the app's sync-ok lights. */
  .ep-watched-tick {
    position: absolute; top: 6px; right: 6px;
    display: grid; place-items: center;
    width: 20px; height: 20px; border-radius: 50%;
    color: #050708;
    background: var(--sync-ok, var(--dp-accent, var(--color-primary)));
    box-shadow: 0 2px 8px rgba(0, 0, 0, .45);
  }
  .ep-copy h3.muted { color: var(--color-text-muted); }
  /* In progress: a thin bar along the thumbnail's bottom edge. */
  .ep-progress {
    position: absolute; left: 0; right: 0; bottom: 0; height: 3px;
    background: rgba(255, 255, 255, .18);
  }
  .ep-progress span {
    position: absolute; inset: 0 auto 0 0;
    background: var(--dp-accent, var(--color-primary));
    box-shadow: 0 0 8px var(--dp-glow, rgba(255, 255, 255, .3));
  }
  .ep-resume-hint { color: var(--dp-accent, var(--color-primary)); }

  /* TV pass 7: season dropdown (replaced the tab row). A single
     "Season N ▾" button that opens a focusable list. */
  /* Watch/player fixes (topic 1a+1b) — the dropdown container hugs its
     trigger (auto width, never stretches, never wraps), so the absolutely
     positioned menu's `right: 0` now anchors it under the BUTTON instead
     of the page's right edge (it was the page edge only while the mobile
     override stretched the container to 100%). */
  .season-dropdown { position: relative; flex: 0 0 auto; width: auto; }
  .season-dropdown-trigger {
    display: inline-flex; align-items: center; gap: 8px;
    min-height: 44px; padding: 8px 18px;
    border: 1px solid var(--color-border-strong); border-radius: 999px;
    color: var(--color-text); background: var(--dp-surface, #1a2128);
    font: inherit; font-size: .82rem; font-weight: 700;
    cursor: pointer;
    transition: background var(--motion-fast) var(--ease-out), border-color var(--motion-fast) var(--ease-out);
  }
  .season-dropdown-trigger:hover, .season-dropdown-trigger:focus-visible {
    border-color: var(--dp-accent, #00d9a3);
    outline: 2px solid var(--dp-accent, #00d9a3); outline-offset: 2px;
  }
  .season-dropdown-trigger :global(svg) { transition: transform var(--motion-fast) var(--ease-out); }
  .season-dropdown-trigger.open :global(svg) { transform: rotate(180deg); }
  .season-dropdown-list {
    position: absolute; top: calc(100% + 8px); right: 0; z-index: 10;
    /* Watch/player fixes (topic 1b) — a long season list may never
       overflow the viewport: hard cap with the standard 16px gutters. */
    max-width: calc(100vw - 32px);
    display: flex; flex-direction: column; gap: 2px;
    min-width: 180px; padding: 6px;
    list-style: none; margin: 0;
    border: 1px solid var(--color-border-strong); border-radius: var(--radius-md);
    background: #0d0f12;
    box-shadow: 0 12px 32px rgba(0, 0, 0, .6);
  }
  .season-dropdown-option {
    display: flex; align-items: center; width: 100%;
    min-height: 44px; padding: 8px 14px;
    border: 0; border-radius: var(--radius-sm);
    color: var(--color-text-muted); background: transparent;
    font: inherit; font-size: .82rem; font-weight: 600; text-align: left;
    cursor: pointer;
    transition: background var(--motion-fast) var(--ease-out), color var(--motion-fast) var(--ease-out);
  }
  .season-dropdown-option:hover, .season-dropdown-option:focus-visible {
    background: var(--dp-accent-soft, rgba(255, 255, 255, .08));
    color: var(--color-text);
    outline: 2px solid var(--dp-accent, #00d9a3); outline-offset: -2px;
  }
  .season-dropdown-option.active {
    color: #050708;
    background: var(--dp-accent, #00d9a3);
    font-weight: 700;
  }

  .ep-loading, .ep-error, .ep-empty {
    display: flex; align-items: center; gap: 9px;
    padding: 22px 0;
    border-bottom: 1px solid var(--color-border);
    color: var(--color-text-muted);
    font-size: .76rem;
  }
  .ep-error { color: var(--color-warning); }
  .retry-btn {
    margin-left: auto;
    border: 1px solid var(--color-border-strong); border-radius: 999px;
    padding: 4px 10px;
    background: transparent;
    cursor: pointer;
    color: var(--color-text);
    font-size: .68rem; font-weight: 700;
    transition: background var(--motion-fast) var(--ease-out), border-color var(--motion-fast) var(--ease-out);
  }
  .retry-btn:hover { background: var(--dp-accent-soft, var(--color-primary-soft)); border-color: var(--dp-accent-border, var(--color-primary-border)); }
  .retry-btn:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }

  .ep-list { padding-top: 8px; }
  /* Desktop episode row: a single horizontal composition with thumbnail,
     copy, and actions aligned to the row center. The row is wider on
     large viewports but bounded so very wide screens don't stretch
     the description line indefinitely. */
  .ep-row {
    display: grid;
    grid-template-columns: 220px minmax(0, 1fr) auto;
    align-items: center; gap: 20px;
    padding: 14px 12px;
    border-bottom: 1px solid var(--color-border);
    border-radius: var(--radius-sm);
    transition: background var(--motion-fast) var(--ease-out);
  }
  .ep-row:hover { background: var(--dp-surface, rgba(255, 255, 255, .03)); }
  .ep-row:focus-within {
    background: var(--dp-surface, rgba(255, 255, 255, .04));
    /* TV / keyboard focus: lift the row slightly with a palette-derived
       left rail so the focused episode is unambiguous. */
    box-shadow: inset 2px 0 0 var(--dp-accent, var(--color-primary));
  }

  /* Thumbnail wrapper — preserves aspect-ratio so images never cause
     layout shift, and the episode number overlays its top-left corner. */
  .ep-thumb-wrap {
    position: relative;
    aspect-ratio: 16 / 9;
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-sm);
    overflow: hidden;
    background: var(--color-surface-elevated);
  }
  .ep-thumb-wrap img, .ep-still {
    width: 100%; height: 100%; object-fit: cover;
    transition: transform 320ms var(--ease-out);
  }
  .ep-row:hover .ep-thumb-wrap img { transform: scale(1.04); }
  .ep-still {
    background:
      radial-gradient(circle at 30% 30%, var(--dp-accent-soft, rgba(255, 255, 255, .05)), transparent 55%),
      var(--color-surface-elevated);
  }
  .ep-num {
    position: absolute; top: 6px; left: 6px;
    padding: 2px 7px; border-radius: 4px;
    color: rgba(242,255,248,.88);
    font-family: 'JetBrains Mono', ui-monospace, monospace;
    font-size: .58rem; font-weight: 700;
    letter-spacing: .04em;
    background: rgba(5,7,8,.7); backdrop-filter: blur(6px);
    border: 1px solid var(--color-border-strong);
  }

  .ep-copy { min-width: 0; }
  .ep-copy h3 {
    margin: 0 0 4px;
    color: var(--color-text);
    font-size: .82rem; font-weight: 700;
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .ep-meta {
    display: flex; gap: 6px;
    color: var(--color-text-deep);
    font-size: .6rem; font-weight: 600;
  }
  .ep-copy p {
    /* Description stays visible at every breakpoint but clamps to a
       bounded number of lines on small viewports so the row stays
       compact. */
    max-width: 580px;
    margin: 6px 0 0;
    overflow: hidden;
    color: var(--color-text-muted);
    font-size: .72rem; line-height: 1.55;
    display: -webkit-box; -webkit-box-orient: vertical;
    -webkit-line-clamp: 2; line-clamp: 2;
  }
  /* Episode action cluster: Play + Download sit side-by-side so the
     layout doesn't grow taller. Both share the same circular shape +
     30px footprint (base mobile size); Download is visually
     secondary (outline style, smaller icon) so Play remains the
     primary CTA. Larger viewports scale both up via media queries. */
  .ep-actions { display: inline-flex; align-items: center; gap: 8px; }
  .ep-play {
    display: grid; place-items: center;
    width: 30px; height: 30px; border-radius: 50%;
    color: #050708; background: var(--dp-accent, var(--color-primary));
    box-shadow: 0 4px 14px rgba(0, 0, 0, .4), 0 0 16px var(--dp-glow, rgba(255, 255, 255, .15));
    text-decoration: none;
    transition: transform var(--motion-fast) var(--ease-out), filter var(--motion-fast) var(--ease-out);
  }
  .ep-play:hover { filter: brightness(1.08); transform: scale(1.08); }
  .ep-play:active { transform: scale(.94); }
  .ep-play:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 3px; }
  .ep-download {
    display: grid; place-items: center;
    width: 30px; height: 30px; border-radius: 50%;
    border: 1px solid var(--color-border-strong);
    color: var(--color-text);
    background: rgba(255,255,255,.03);
    cursor: pointer;
    transition: transform var(--motion-fast) var(--ease-out), background var(--motion-fast) var(--ease-out), border-color var(--motion-fast) var(--ease-out);
  }
  .ep-download:hover {
    transform: scale(1.08);
    background: var(--dp-accent-soft, var(--color-primary-soft));
    border-color: var(--dp-accent-border, var(--color-primary-border));
  }
  .ep-download:active { transform: scale(.94); }
  .ep-download:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }

  /* MAV-FOCUSED Issue 4 (2026-10): the "Upcoming" badge rendered in
     place of Play/Download for future-dated episodes. Visually subdued
     (muted text + outline pill) so it reads as an informational label,
     not as an actionable control. Same footprint as the Play/Download
     pair so the row layout doesn't shift when an episode crosses its
     release date. */
  .ep-upcoming-badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 30px;
    padding: 0 12px;
    border: 1px solid var(--color-border-strong);
    border-radius: 999px;
    color: var(--color-text-muted);
    background: transparent;
    font: inherit;
    font-size: .58rem;
    font-weight: 700;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    white-space: nowrap;
  }

  /* ---- TABLET ---- */
  @media (min-width: 641px) and (max-width: 1024px) {
    .ep-row { grid-template-columns: 180px minmax(0, 1fr) auto; gap: 16px; padding: 12px 8px; }
    .ep-copy p { -webkit-line-clamp: 2; line-clamp: 2; }
  }

  /* ---- DESKTOP / TV ---- */
  @media (min-width: 1025px) {
    .ep-row { grid-template-columns: 260px minmax(0, 1fr) auto; gap: 24px; padding: 16px 14px; }
    .ep-copy h3 { font-size: .9rem; }
    .ep-copy p { font-size: .76rem; -webkit-line-clamp: 2; line-clamp: 2; max-width: 720px; }
    .ep-play, .ep-download { width: 40px; height: 40px; }
  }
  @media (min-width: 1900px) {
    .ep-row { grid-template-columns: 320px minmax(0, 1fr) auto; gap: 32px; }
    .ep-copy h3 { font-size: .96rem; }
    .ep-copy p { font-size: .8rem; max-width: 820px; -webkit-line-clamp: 3; line-clamp: 3; }
  }

  /* ---- MOBILE ----
     Compact card layout: thumbnail with play overlay, title beneath,
     description collapses to 1 line so multiple episodes fit on the
     screen. The play affordance becomes a small overlay on the
     thumbnail so the row stays single-tap-target-friendly. */
  @media (max-width: 640px) {
    /* Watch/player fixes (topic 1a) — the two overrides that dropped the
       dropdown BELOW the heading (column layout + 100% width) are REMOVED:
       the header row stays one row at every breakpoint and the dropdown
       hugs its trigger on phones exactly like on desktop. */
    .ep-list { padding-top: 4px; }
    .ep-row {
      grid-template-columns: 96px minmax(0, 1fr) auto;
      gap: 12px; padding-inline: 4px; padding-block: 10px;
    }
    .ep-thumb-wrap { border-radius: 8px; }
    .ep-num { top: 4px; left: 4px; font-size: .52rem; padding: 1px 5px; }
    .ep-copy h3 { font-size: .76rem; }
    .ep-meta { font-size: .56rem; }
    .ep-copy p { font-size: .68rem; -webkit-line-clamp: 1; line-clamp: 1; }
    .ep-play, .ep-download { width: 32px; height: 32px; }
    .ep-actions { gap: 6px; }
  }

  /* ---- LANDSCAPE MOBILE (short viewport) ----
     The episode row stays compact so multiple episodes remain
     visible without scrolling. */
  @media (max-width: 1024px) and (orientation: landscape) and (max-height: 480px) {
    .ep-row { grid-template-columns: 120px minmax(0, 1fr) auto; gap: 12px; padding-block: 8px; }
    .ep-copy p { -webkit-line-clamp: 1; line-clamp: 1; }
  }

  @media (prefers-reduced-motion: reduce) {
    .ep-row, .ep-play, .ep-download, .season-dropdown-trigger, .season-dropdown-option, .ep-thumb-wrap img { transition: none; }
    .ep-row:hover .ep-thumb-wrap img { transform: none; }
  }
</style>
