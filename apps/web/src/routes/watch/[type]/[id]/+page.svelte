<script lang="ts">
  import { browser } from '$app/environment';
  // Production-hardening round — beforeNavigate powers the INSTANT embed
  // iframe teardown: heavy cross-origin provider frames (VidRift / VidCore
  // / vidsrc …) are neutralized (about:blank swap) the moment a navigation
  // away from the player is confirmed, so the browser never blocks the
  // back transition on a multi-second browsing-context destruction.
  import { beforeNavigate, goto } from '$app/navigation';
  import { page } from '$app/state';
  import { onDestroy, onMount } from 'svelte';
  import PlayerShell from '$lib/components/player/PlayerShell.svelte';
  import type { PlayerEpisode, PlayerEpisodeTarget, PlayerProgressEvent, PlayerSeasonOption, PlayerSeasonView, PlayerSource, PlayerSourceOption } from '$lib/shared/player';
  import { normalizePlayerSource } from '$lib/shared/player-guards';
  import { resolveSandboxRuntime } from '$lib/shared/sandbox-policy';
  import { controlsPositionFromCapabilities } from '$lib/shared/player-controls-position';
  import { appendReturnTo, navigateBackOr, safeReturnTo } from '$lib/shared/navigation';
  import { internalContentType, isPublicRouteType, publicRouteType, extractTmdbId, canonicalWatchHref } from '$lib/shared/routes';
  import type { PageData } from './$types';
  import { createProgressWriter, getLocalProgressRecords, getResumeProgress, saveProgress, setFavoriteStatus } from '$lib/client/progress/service';
  import { COMPLETION_TAIL_SECONDS } from '$lib/shared/progress-records';
  import { recordCloudHistory, syncAuthenticatedState } from '$lib/client/progress/cloud';
  import type { PlaybackContext } from '$lib/client/progress/types';
  import { PlaybackManager, type ResolutionState } from '$lib/client/player/PlaybackManager';
  import { nextEpisodeTarget } from '$lib/shared/player-state';
  // TV PLAY CRASH FIX (widget build only — see $lib/tv/watch): the .wgt has
  // no server load, so `data.item` / `data.streamingConfig` / `data.episodes`
  // arrive undefined and the reactive chain below crashed with
  // "Cannot read property 'id' of undefined" the moment PLAY opened this
  // route. On the widget build the page bootstraps the SAME page-load shape
  // from the TV API before the player mounts; production never evaluates the
  // guarded branches (IS_WGT_BUILD is compile-time false) and keeps its
  // server-provided data. Every reactive statement below is ALSO guarded so
  // an in-flight/failed TV fetch degrades to the standby card — never a throw.
  import { IS_WGT_BUILD } from '$lib/shared/build-mode';
  import { fetchTvWatchData } from '$lib/tv/watch';
  // Task 6 — in-sheet season switching: the SAME eligibility contract the
  // detail page's season selector uses (unaired seasons filtered; season 0
  // specials are already excluded by extractSeasonsData upstream).
  import { getEligibleSeasons, isEpisodeReleased } from '$lib/shared/episode-eligibility';
  import { isSourceBadge, parseSourceBadges } from '$lib/shared/source-presentation';
  // Forced-source URL codes (owner spec, 2026-12-25): a watch URL ending in
  // a source code (/watch/tv-show/224377/1/2/ts) STARTS the player from that
  // exact source. Resolved server-side into data.preferredSource (the source
  // NAME); mapped to the public source id here.
  import { sourceIdForPreferredSource } from '$lib/shared/source-codes';
  import { track } from '$lib/client/analytics/track';
  import { markPlayerMilestone } from '$lib/client/player/player-timing';
  // Production-hardening round — instant embed-iframe teardown registry
  // (populated by PlayerViewport; see the beforeNavigate hook below and
  // src/lib/client/player/embed-teardown.ts for the full mechanism).
  import { neutralizeActiveEmbedIframe } from '$lib/client/player/embed-teardown';

  export let data: PageData;

  // TV bootstrap state — 'idle' on the web forever; on the widget build the
  // onMount below flips it while the TV API payload is in flight. The
  // template gates the player shell on `item` and renders the standby card
  // from this state (loading / failed), so an undefined item can never reach
  // PlayerShell or any other dereference.
  let tvWatchState: 'idle' | 'loading' | 'ready' | 'failed' = 'idle';

  // TV PLAY CRASH FIX — bootstrap the page-load shape from the TV API when
  // the stashed server load left `data.item` empty (widget build only).
  // On success `data` is reassigned with { item, streamingConfig, episodes }
  // and every reactive statement below re-runs against REAL data; the
  // standby card is replaced by the player shell. On failure the standby
  // error card renders and Back still works — the route can never throw.
  onMount(() => {
    if (!IS_WGT_BUILD || data.item) return; // production / already-loaded: no-op
    tvWatchState = 'loading';
    const routeTypeParam = page.params.type ?? '';
    const idParam = page.params.id ?? '';
    void fetchTvWatchData(routeTypeParam, idParam).then((tvData) => {
      if (tvData) {
        data = { ...data, item: tvData.item, streamingConfig: tvData.streamingConfig, episodes: tvData.episodes } as PageData;
        tvWatchState = 'ready';
      } else {
        tvWatchState = 'failed';
      }
    });
  });

  $: item = data.item;
  // Phase 5+7 fix: derive contentType from the modern public route type
  // ('tv-show' → 'series', 'anime-series' → 'anime', 'anime-movie' → 'movie')
  // using the shared route helper. Legacy types ('series', 'anime', 'movie')
  // are handled by the fallback. This fixes the critical bug where TV/anime
  // watch URLs were incorrectly classified as 'movie', causing the resolver
  // to reject the request with INVALID_REQUEST.
  $: contentType = isPublicRouteType(page.params.type)
    ? internalContentType(page.params.type)
    : (page.params.type === 'series' || page.params.type === 'anime' ? page.params.type : 'movie') as 'movie' | 'series' | 'anime';
  // The public route type for URL construction (for goto/navigation).
  $: routeType = isPublicRouteType(page.params.type)
    ? page.params.type as ReturnType<typeof publicRouteType>
    : (item ? publicRouteType(contentType, item.isAnime, item.animeFormat) : 'movie');
  // Season/episode — CANONICAL PATH params first (both route forms after
  // the loader's canonicalization redirect: /watch/tv-show/1396/5/6),
  // falling back to the legacy query params for direct query-form reads
  // (season-only deep links keep their historical resume semantics).
  // A path-form segment is strictly validated by the server loader; here a
  // non-positive value simply means "not selected".
  const pathParams = page.params as Record<string, string | undefined>;
  const pathSeason = pathParams.season !== undefined ? (Number.isInteger(Number(pathParams.season)) && Number(pathParams.season) > 0 ? Number(pathParams.season) : undefined) : undefined;
  const pathEpisode = pathParams.episode !== undefined ? (Number.isInteger(Number(pathParams.episode)) && Number(pathParams.episode) > 0 ? Number(pathParams.episode) : undefined) : undefined;
  const querySeason = Number(page.url.searchParams.get('season') || '') || undefined;
  const queryEpisode = Number(page.url.searchParams.get('episode') || '') || undefined;
  let season = pathSeason ?? querySeason;
  let episode = pathSeason !== undefined ? pathEpisode : queryEpisode;
  // MAVP-3 Issue 4: explicit control-position CALIBRATION session — the
  // watch URL parameter `?controls=calibrate` opens the player with the
  // floating controls held visible so a per-source calibration can be
  // inspected reliably (the 5s auto-hide is not armed for this session).
  // Any playback opened without the parameter keeps the normal auto-hide
  // contract; the parameter is opt-in, per-session and documented in the
  // Admin source editor's Player Controls Position section.
  const calibrationMode = page.url.searchParams.get('controls') === 'calibrate';
  $: currentEpisode = season !== undefined && episode !== undefined ? (data.episodes ?? []).find((candidate) => candidate.season === season && candidate.number === episode) : undefined;
  $: playbackContext = ({ contentType, contentId: item?.id ?? '', season, episode, episodeTitle: currentEpisode?.title } satisfies PlaybackContext);
  $: playbackKey = [playbackContext.contentType, playbackContext.contentId, playbackContext.season ?? '-', playbackContext.episode ?? '-'].join(':');
  // VidRift (documented vidrift:nextup-info): Mavero's AUTHORITATIVE
  // next-episode context for the current episode — the exact next entry of
  // the loaded season, the next season's first episode at a season finale
  // (only when a further season exists), null on the series finale, and
  // undefined when episodes must NOT be taken over (movies, or the current
  // episode is not in the loaded list — the provider then self-drives and
  // Mavero follows via the provider's own episode message). Computed from
  // Mavero's episode data; never guessed at the provider side.
  $: nextEpisodeForCurrent = contentType === 'movie'
    ? undefined
    : nextEpisodeTarget(episodes, currentEpisode ? { season: currentEpisode.season, episode: currentEpisode.number } : null, item?.seasons);
  // Source options are built directly from the public streaming config. The
  // MegaPlay-style SUB/DUB variant toggle was removed alongside the Yenime
  // anime provider — all sources are now opaque options selected by name.
  //
  // The legacy "MAVERO Player" virtual source was removed in Phase 1 of the
  // the deleted hosting implementation. The Stremio addon DOWNLOADER
  // surface (Download sheet, external player / download) is the dedicated
  // path for Stremio addon direct files; the native player no longer has an
  // addon-streams entry in the embed/source selector.
  // Task 13: PRIMARY category assignment + category-specific ordering.
  //
  // The public config's sourceCategories mapping can assign ONE source to
  // MULTIPLE categories, but the option model carries a single categoryName
  // (existing semantics). The primary assignment is the mapping whose
  // category comes FIRST in the category registry order — deterministic for
  // multi-assigned sources (previously it was whichever row happened to sort
  // first in a globally-mixed ordering array).
  type SourceCategoryAssignment = { categoryId: string; categoryName: string; ordering: number };
  $: categoryRankById = new Map<string, number>((data.streamingConfig?.categories ?? []).map((category, index) => [category.id, index]));
  $: primaryAssignmentBySourceId = (() => {
    const primary = new Map<string, SourceCategoryAssignment>();
    for (const mapping of data.streamingConfig?.sourceCategories ?? []) {
      const rank = categoryRankById.get(mapping.category_id);
      if (rank === undefined) continue; // mapping whose category is not public — not renderable
      const existing = primary.get(mapping.source_id);
      const existingRank = existing ? categoryRankById.get(existing.categoryId) : undefined;
      if (existing && existingRank !== undefined && existingRank <= rank) continue;
      const category = (data.streamingConfig?.categories ?? []).find((candidate) => candidate.id === mapping.category_id);
      primary.set(mapping.source_id, { categoryId: mapping.category_id, categoryName: category?.name ?? 'Other', ordering: mapping.ordering });
    }
    return primary;
  })();

  // Task 13: category-order-aware option list.
  //   * GROUP order = first appearance in the global source list (previous
  //     behavior preserved; "Other" still moves to the end in PlayerShell).
  //   * WITHIN a group = the category-specific assignment ordering
  //     (streaming_source_categories.ordering). This was previously LOST —
  //     options rendered in global source order inside every group, so an
  //     admin's category reorder never reached the player. It is now derived
  //     here (the watch route owns sourceOptions) so PlayerShell stays
  //     presentation-only.
  //   * Unassigned sources keep the global source order and render in the
  //     trailing "Other" group.
  // Badge/icon are presentation metadata copied straight from the public
  // config (constrained badge enum; safe icon key with render fallback).
  $: sourceOptions = (() => {
    const options: PlayerSourceOption[] = (data.streamingConfig?.sources ?? []).map((source) => {
      const provider = (data.streamingConfig?.providers ?? []).find((provider) => provider.id === source.provider_id);
      const assignment = primaryAssignmentBySourceId.get(source.id);
      const option: PlayerSourceOption = {
        id: source.id,
        name: source.name,
        status: source.status,
        integrationType: source.integration_type ?? undefined,
        // Player UI V2 (Part 1, Phase 1B): the PROVIDER's stable slug from
        // the public config — the identifier provider-scoped player layout
        // changes (Blue Velvet Back/Fullscreen controls) compare. Never a
        // display-name match.
        providerSlug: provider?.slug,
        // Phase 11 (GOAL D): the option carries the EFFECTIVE policy resolved
        // server-side from the public config (source override → provider
        // default → system default). `resolveSandboxRuntime` exposes the
        // configured-vs-effective provenance in one place; the option and
        // the resolved source always agree.
        sandboxPolicy: resolveSandboxRuntime(provider?.capabilities, source.capabilities).effectiveSandboxPolicy,
        categoryName: assignment?.categoryName,
        // Guarded copy: only the constrained enum values ever reach the
        // option — unknown/legacy badge values render no badge.
        badge: isSourceBadge(source.badge) ? source.badge : undefined,
        // MAVP-4 Issue 4: the extensible badge configs (legacy enum mapped;
        // JSON-array values parsed by the total shared parser — invalid
        // values render no badges). Rendering never sees the raw value.
        badges: parseSourceBadges(source.badge),
        icon: source.icon ?? undefined,
        // Player redesign: per-source Landscape-control placement, parsed +
        // bounded ONCE here (malformed capability values → null → the shell
        // keeps the default bottom-right placement).
        controlsPosition: controlsPositionFromCapabilities(source.capabilities),
      };
      return option;
    });
    const groupFirstSeen = new Map<string, number>();
    options.forEach((option, index) => {
      const assignment = option.id ? primaryAssignmentBySourceId.get(option.id) : undefined;
      if (assignment && !groupFirstSeen.has(assignment.categoryId)) groupFirstSeen.set(assignment.categoryId, index);
    });
    const groupRank = (option: PlayerSourceOption): number => {
      const assignment = primaryAssignmentBySourceId.get(option.id);
      if (!assignment) return Number.MAX_SAFE_INTEGER;
      return groupFirstSeen.get(assignment.categoryId) ?? Number.MAX_SAFE_INTEGER;
    };
    return options
      .map((option, index) => ({ option, index }))
      .sort((a, b) => {
        const rankA = groupRank(a.option);
        const rankB = groupRank(b.option);
        if (rankA !== rankB) return rankA - rankB;
        const assignmentA = primaryAssignmentBySourceId.get(a.option.id);
        const assignmentB = primaryAssignmentBySourceId.get(b.option.id);
        // Same category group → category-specific ordering decides.
        if (assignmentA && assignmentB && assignmentA.categoryId === assignmentB.categoryId) return assignmentA.ordering - assignmentB.ordering;
        return a.index - b.index; // stable for ties / unassigned sources
      })
      .map((entry) => entry.option);
  })();
  $: episodes = (data.episodes ?? []).map((candidate) => ({ id: candidate.id, number: candidate.number, season: candidate.season, title: candidate.title, overview: candidate.overview, runtime: candidate.runtime, still: candidate.still, airDate: candidate.airDate })) satisfies PlayerEpisode[];
  // TV PLAY CRASH FIX: while the TV bootstrap is in flight (or has failed)
  // `item` is undefined — a null-safe placeholder keeps the PlayerContentContext
  // type satisfied; PlayerShell only renders once a REAL item exists.
  // Round 50 (paused metadata card): the catalog fields the watch page has
  // ALREADY loaded pass straight through the content context (no new fetch);
  // the shell joins them into the player's metaLine (year · genres · runtime).
  $: playerContent = item
    ? ({ id: item.id, tmdbId: item.externalIds?.tmdb, type: contentType, title: item.title, poster: item.poster, backdrop: item.backdrop, year: item.year, genres: item.genres, runtime: item.runtime, overview: item.description, rating: item.rating })
    : ({ id: '', type: contentType, title: '' });

  // Deep-audit Section 4: the progress/favorite SNAPSHOT carries the anime
  // classification so Continue Watching / My List can render the canonical
  // /anime-movie/ + /watch/anime-movie/ identities for anime movies and
  // /anime-series/ identities for anime series WITHOUT re-fetching TMDB.
  // Previously the snapshot dropped isAnime entirely and the presenters
  // rebuilt legacy /watch/movie/movie-{id} URLs — the duplication source.
  function buildSnapshot() {
    return {
      title: item.title, poster: item.poster, backdrop: item.backdrop, year: item.year, runtime: item.runtime, rating: item.rating, genres: item.genres, description: item.description,
      isAnime: item.isAnime === true,
      animeFormat: item.animeFormat,
    };
  }

  // ----- Phase 1: PlaybackManager owns source resolution + adapter lifecycle -----
  //
  // The manager is the single authoritative owner of:
  //   - resolvedSource
  //   - resolutionState / resolutionMessage / errorCode
  //   - resolver invocation (POST /api/playback/resolve)
  //   - race-condition guards (sessionId, abortController)
  //   - adapter lifecycle (load, destroy)
  //
  // The watch route retains (per Phase 1 scope):
  //   - selectedSourceId (Phase 0 first-source selection — preserved exactly)
  //   - progress writer (writer.update/flush — preserved per Phase 4 boundary)
  //   - Viduki V1→V2 listener (preserved — Phase 3 will move into adapter)
  //   - episode navigation (goto URL sync — preserved)
  //   - resume time (loaded into manager via startPosition on loadSource)
  //
  // Reactive Svelte 4 `let` locals mirror manager state so PlayerShell's
  // existing props continue to work without modification. The manager
  // notifies subscribers on every state patch; this route's subscriber
  // copies the snapshot into these locals.
  const manager = new PlaybackManager();

  let resolvedSource: PlayerSource | null = null;
  let resolutionState: ResolutionState = 'idle';
  let resolutionMessage = '';
  let active = true;
  let resumeTime = 0;
  let duration = 0;
  // Cross-device conflict resolution: the positionUpdatedAt from the
  // existing progress record. Passed to createProgressWriter so
  // runtime-only flushes preserve the position-freshness timestamp
  // instead of stamping now (which would make a stale-position record
  // look fresher than a real-position record from another device).
  let currentPositionUpdatedAt = 0;
  let progressReady = false;
  let writer: ReturnType<typeof createProgressWriter> | undefined;
  let writerKey = '';
  let startedHistory = false;
  let lastHistoryAt = 0;
  // FIX 3: one-shot guard so the tail-window completion branches (favorite
  // 'completed' + history 'completed' + seeding the NEXT episode at 0
  // progress) fire exactly once per episode — the playhead dwells in the
  // final COMPLETION_TAIL_SECONDS for many timeupdate events. Reset when a
  // new episode's writer is set up.
  let tailCompletionSignaled = false;
  // Phase 1 Analytics Foundation — playback-event state (parallel to
  // startedHistory / lastHistoryAt but for analytics, which fires for
  // guests too). Reset on playbackKey change (episode switch).
  let analyticsStartedEmitted = false;
  let lastAnalyticsProgressAt = 0;
  let watchingSavedForSession = false;
  let activePlaybackKey = '';
  let selectedSourceId = '';
  // Phase 2: admin-configured default source id for the current content type.
  let defaultSourceId: string | undefined;
  // Phase 4: saved last-successful source from progress record. Used for
  // resume source selection: saved → admin default → health-ranked fallback.
  let savedSourceId: string | undefined;
  // Phase 4: resume-once flag. Prevents repeated seeks when timeupdate events
  // arrive after the resume position has already been applied. Reset on
  // source switch and episode change.
  let resumeApplied = false;
  // Phase 4: the current playback position, tracked from BOTH direct
  // (handlePlayerProgress) and embed (manager.onEvent) sources. Used to
  // pass the timestamp to the new source when manually switching.
  let currentPlaybackTime = 0;
  // Phase 6 audit fix: embed playback event sink + sequence counter. Pushed
  // into PlayerShell via the embedPlaybackEvent prop whenever the
  // PlaybackManager receives a normalized provider play/pause/ended event.
  // The sourceId field lets PlayerShell reject stale events from an old source
  // after a source switch — the PlaybackManager has its own session guards,
  // but a stale postMessage could still arrive between the source switch and
  // the adapter destroy. Including selectedSourceId here is a safety net.
  // MAVP-4 Issue 1: 'timeupdate'/'ready' are also forwarded (presentation
  // signals for the shell's embed presentation gate).
  // 2026-12-21 (embed auto-fallback fix): manager 'error'/'provider-error'
  // events (EXPLICIT provider error reports from embed adapters — e.g. TGVID's
  // documented error event) are forwarded as type 'error' with the provider's
  // error code. This is the shell's only provider-reported crash evidence
  // (FIX 3a evidence type 3); direct sources never emit manager events, so
  // everything forwarded here is embed-only by construction.
  let embedPlaybackEvent: { type: 'play' | 'pause' | 'ended' | 'timeupdate' | 'ready' | 'error'; _seq: number; sourceId?: string; code?: string } | null = null;
  let embedPlaybackSeq = 0;

  // Subscribe to manager state so the route's reactive locals mirror the
  // manager snapshot. PlayerShell receives these via its existing props.
  const unsubscribeManager = manager.subscribe((snapshot) => {
    resolvedSource = snapshot.source as PlayerSource | null;
    resolutionState = snapshot.resolutionState;
    resolutionMessage = snapshot.resolutionMessage;
    if (snapshot.duration && snapshot.duration !== duration) duration = snapshot.duration;
  });

  // Forward manager playback events to the existing progress writer.
  // Phase 4: this is the UNIFIED progress pipeline for embed sources.
  // Direct sources use handlePlayerProgress (from PlayerShell's onProgress
  // callback) — both paths write to the same ProgressWriter. No double
  // writes because direct sources never emit manager events (the manager's
  // dispatchViewportEvent is never called for direct sources — PlayerShell
  // handles direct video events internally).
  const unsubscribeManagerEvents = manager.onEvent((event) => {
    if (event.type === 'timeupdate' || event.type === 'seeked') {
      const ct = event.currentTime;
      currentPlaybackTime = ct;
      // P1 fix: only use event.duration if it's a valid positive number.
      // A duration=0 or undefined from a provider must NOT erase a
      // previously-persisted valid duration.
      const eventDur = event.type === 'timeupdate' && typeof event.duration === 'number' && event.duration > 0 ? event.duration : undefined;
      const currentDuration = eventDur ?? duration;
      if (currentDuration && currentDuration !== duration) duration = currentDuration;
      // BUG #8 fix: no implicit 90% completion — only the explicit 'ended'
      // event (handled below) marks a record as completed. A movie watched
      // to 90/95/99% but not finished must remain resumable.
      writer?.update(ct, currentDuration, false);
      // Task 2c: embed-path completion signaling — the SAME rule the direct
      // path uses (handlePlayerProgress → signalTailCompletion). VidVault and
      // other postMessage adapters that finish an episode get the tail-window
      // completion side effects (favorite/history 'completed' + next-episode
      // seeding → Continue Watching points at the next episode, or the series
      // drops on a finale). One-shot (tailCompletionSignaled), shared with the
      // direct path so there is no double-fire.
      signalTailCompletion(ct, currentDuration, false);
    } else if (event.type === 'pause') {
      void writer?.pause();
    } else if (event.type === 'ended') {
      const ct = manager.getState().currentTime || currentPlaybackTime;
      void writer?.complete(ct, duration);
      // Task 2c: explicit 'ended' from the embed provider — fire the shared
      // completion side effects (isExplicitEnded=true so it fires even if the
      // tail-window arithmetic edge-cases on an unknown duration).
      signalTailCompletion(ct, duration, true);
    }
    // BUG #9 fix: handle 'duration' and 'ready' events to persist the
    // provider's reported duration EVEN IF no timeupdate has fired yet.
    // Without this, a user who pauses/closes within the first 5 seconds
    // (before the first throttled timeupdate) would persist duration=0,
    // losing the progress bar and remaining-time label.
    // The writer.updateRuntime() method already exists (service.ts ~line 500)
    // and correctly updates lastKnownDuration + sourceRuntimes + schedules a flush.
    if (event.type === 'duration' || event.type === 'ready') {
      const dur = event.type === 'duration' ? event.duration : (event.type === 'ready' && 'duration' in event ? (event as { duration?: number }).duration : undefined);
      if (typeof dur === 'number' && Number.isFinite(dur) && dur > 0 && dur !== duration) {
        duration = dur;
        const sourceId = manager.getSource()?.sourceId ?? selectedSourceId;
        writer?.updateRuntime(sourceId, dur);
      }
    }
    // Phase 6 audit fix: forward normalized embed playback events (play/pause/ended)
    // to PlayerShell via the embedPlaybackEvent prop. PlayerShell uses these to
    // acquire/release the Wake Lock conservatively — only when the provider
    // actually reports playback state changes, NOT merely on iframe DOM load.
    // The _seq counter forces Svelte to re-trigger the reactive block even if
    // the same event type fires twice in a row. The sourceId field lets
    // PlayerShell reject stale events from an old source after a source switch.
    // MAVP-4 Issue 1: 'timeupdate' and 'ready' are forwarded as PRESENTATION
    // signals for the embed presentation gate — the timeupdate-only adapters
    // (Viduki, VidApiQzz) never emit play/pause, so
    // their first progress/ready event is the earliest reliable proof that
    // the provider surface is presenting. Direct sources never emit manager
    // events, so everything forwarded here is embed-only by construction.
    if (event.type === 'play' || event.type === 'pause' || event.type === 'ended' || event.type === 'timeupdate' || event.type === 'ready') {
      embedPlaybackSeq++;
      embedPlaybackEvent = { type: event.type, _seq: embedPlaybackSeq, sourceId: resolvedSource?.sourceId ?? selectedSourceId };
    }
    // 2026-12-21 (embed auto-fallback fix): forward EXPLICIT provider error
    // events ('error' / 'provider-error') to PlayerShell with the provider's
    // error code. The shell treats this as real crash evidence (marks the
    // embed RED + embed fallback), except for 'viduki:all-servers-failed',
    // whose V1→V2 switch is owned by this route's raw window-message
    // listener — the shell only marks RED + reports for that code.
    if (event.type === 'error' || event.type === 'provider-error') {
      embedPlaybackSeq++;
      embedPlaybackEvent = { type: 'error', _seq: embedPlaybackSeq, sourceId: resolvedSource?.sourceId ?? selectedSourceId, code: event.code };
    }
    // VidRift (documented vidrift:nextup-play / vidrift:episode): the
    // provider's Up Next action fired. Navigate through the EXISTING episode
    // navigation (handleEpisodeChange) — never a parallel navigation system.
    //   - Without a target: Mavero's own computed next episode (the same
    //     authoritative context supplied to the provider via nextup-info).
    //   - With a target: the provider moved itself to that episode — navigate
    //     to MATCH it so playback context and progress never desync. The
    //     target is validated against Mavero's own data first: same-season
    //     targets must exist in the loaded episode list; cross-season targets
    //     must be within the series' season count.
    if (event.type === 'next-episode') {
      let target: PlayerEpisodeTarget | null = null;
      if (typeof event.season === 'number' && typeof event.episode === 'number'
        && Number.isInteger(event.season) && Number.isInteger(event.episode) && event.season >= 1 && event.episode >= 1) {
        if (event.season === season) {
          const match = episodes.find((candidate) => candidate.season === event.season && candidate.number === event.episode);
          target = match ? { season: match.season, episode: match.number } : null;
        } else if (typeof item.seasons !== 'number' || event.season <= item.seasons) {
          target = { season: event.season, episode: event.episode };
        }
      } else {
        target = nextEpisodeForCurrent ?? null;
      }
      if (target) void handleEpisodeChange(target);
    }
    // Authenticated history bookkeeping (preserved from Phase 0).
    if (page.data.user) {
      if ((event.type === 'timeupdate' || event.type === 'play') && !startedHistory) {
        const currentTime = 'currentTime' in event ? event.currentTime : 0;
        if (currentTime > 0) {
          startedHistory = true;
          void sendHistory('started', currentTime, duration);
        }
      }
      if (event.type === 'timeupdate') {
        const currentTime = event.currentTime;
        if (currentTime - lastHistoryAt >= 60) {
          lastHistoryAt = currentTime;
          void sendHistory('progressed', currentTime, duration);
        }
      }
      if (event.type === 'ended') {
        const currentTime = manager.getState().currentTime;
        const snapshot = buildSnapshot();
        void completionFavoriteStatus().then((status) => setFavoriteStatus(contentType, item.id, snapshot, status)).then(() => void syncAuthenticatedState());
        void sendHistory('completed', currentTime, duration);
      }
    }
    // Phase 1 Analytics Foundation — client-side playback events. These
    // fire for BOTH guests and authenticated users (no `page.data.user`
    // script — it silently no-ops until the script has loaded (and if it
    // is blocked), so it can never throw or block playback. Event names
    // and payloads are UNCHANGED from the Phase 1 taxonomy.
    if (event.type === 'timeupdate' || event.type === 'play') {
      const currentTime = 'currentTime' in event ? event.currentTime : 0;
      if (currentTime > 0 && !analyticsStartedEmitted) {
        analyticsStartedEmitted = true;
        track('watch_start', {
          content_id: item.id,
          content_type: contentType,
          provider_id: resolvedSource?.providerId,
          source_id: resolvedSource?.sourceId ?? (selectedSourceId || undefined),
          metadata: { season, episode, title: item.title },
        });
      }
    }
    if (event.type === 'timeupdate') {
      const currentTime = 'currentTime' in event ? event.currentTime : 0;
      if (currentTime - lastAnalyticsProgressAt >= 60) {
        lastAnalyticsProgressAt = currentTime;
        track('watch_progress', {
          content_id: item.id,
          content_type: contentType,
          provider_id: resolvedSource?.providerId,
          source_id: resolvedSource?.sourceId,
          metadata: { season, episode, position_seconds: Math.floor(currentTime), duration: duration || undefined },
        });
      }
    }
    if (event.type === 'ended') {
      const currentTime = manager.getState().currentTime;
      track('watch_complete', {
        content_id: item.id,
        content_type: contentType,
        provider_id: resolvedSource?.providerId,
        source_id: resolvedSource?.sourceId,
        metadata: { season, episode, position_seconds: Math.floor(currentTime), duration: duration || undefined },
      });
    }
  });

  $: if (browser && playbackKey !== activePlaybackKey) {
    activePlaybackKey = playbackKey;
    // Episode changed — reset the manager session so a stale in-flight
    // resolution cannot overwrite the new episode's state.
    manager.reset();
    progressReady = false;
    watchingSavedForSession = false;
    resumeApplied = false;
    currentPlaybackTime = 0;
    // Player UI V2 (Part 2, Phase 5): the previous episode's stream duration
    // must never leak into the new episode's progress writes — the writer is
    // re-created from the NEW episode's record (initialDuration) and the new
    // media re-reports its own duration; until then duration stays unknown.
    duration = 0;
    // Phase 4: clear savedSourceId so the new episode's progress record
    // is loaded fresh (different episode = different progressKey).
    savedSourceId = undefined;
    // Phase 1 Analytics: reset playback-event state so the new episode
    // emits a fresh watch_start and the progress cadence restarts.
    analyticsStartedEmitted = false;
    lastAnalyticsProgressAt = 0;
  }
  $: if (browser && playbackKey !== writerKey) void setupProgressContext();
  // Phase 2: select the admin-configured default source for this content type
  // as the initial source. Falls back to sourceOptions[0].id (Phase 0/1
  // behavior) when no default is configured or the default source is not in
  // the public sources list (the public config reader already filtered out
  // invalid/disabled defaults, so a present default is guaranteed eligible).
  // The default is only used for the INITIAL selection — manual source
  // switches set selectedSourceId directly and pass allowFallback=false, so
  // the default is NOT forced back after a manual switch.
  //
  // Post-release fix (adult default source): Adult-tagged titles use the
  // dedicated 'adult' default when one is configured. This page only renders
  // for ADULT titles when the Phase 6 server guard has ALREADY authorized the
  // request (unauthorized adult access is a non-disclosing 404 before any of
  // this code runs), so the adult default can never affect unauthorized
  // users — with Adult Mode OFF the watch route 404s adult titles and this
  // selection never executes for them. When no adult default is configured,
  // the content-type default applies exactly as before (unchanged behavior).
  $: isAdultTitle = item?.tags?.includes('Adult') === true;
  $: defaultSourceId = (isAdultTitle ? data.streamingConfig?.defaults?.adult : undefined) ?? data.streamingConfig?.defaults?.[contentType];
  // MAVP-5 (Issue 6): the admin-configured ORDERED default sources for the
  // current content type (primary → secondary → tertiary), resolved from
  // the public config's `defaultsOrder`. Adult-tagged titles use the
  // dedicated 'adult' order when one is configured (the same post-release
  // override the single default applies); otherwise the content-type order
  // applies. The legacy single default is honored as a one-entry order for
  // configs that were never normalized into slots. Only used for the
  // INITIAL resolution (allowFallback=true) — manual source switches never
  // re-enter the default chain.
  $: defaultSourceIds = (isAdultTitle ? data.streamingConfig?.defaultsOrder?.adult : undefined)
    ?? data.streamingConfig?.defaultsOrder?.[contentType]
    ?? (defaultSourceId ? [defaultSourceId] : []);
  // Forced-source URL codes: data.preferredSource (the source NAME resolved
  // by the watch loader from the URL's trailing code segment) maps to the
  // PUBLIC streaming source id here — name OR slug, normalized. Null when
  // no code was present, the code is unknown, or the named source is not in
  // the public config (disabled/deleted) — every one of those keeps today's
  // default-source behaviour (never breaks playback, never 404s). The forced
  // source only orders the INITIAL selection for this pageview — it is never
  // written to any preference store (the admin default still wins on the
  // next code-less visit).
  $: preferredSourceId = sourceIdForPreferredSource(data.preferredSource, data.streamingConfig?.sources);
  // Phase 9 fix: source selection MUST wait for progressReady before selecting.
  // The old code used `!selectedSourceId` which fired as soon as sourceOptions
  // was populated — before savedSourceId was loaded from IndexedDB. This caused
  // sourceOptions[0] to be selected instead of the admin default or saved source.
  // Now we gate on progressReady so the saved/default source is known first.
  $: if (browser && progressReady && !selectedSourceId && sourceOptions.length) {
    // Cross-device source-selection fix: the admin-configured default
    // source is AUTHORITATIVE for initial playback on ALL content types.
    //
    // Previous behavior (movies): saved → default → fallback. A stale
    // local savedSourceId from an old session on Device B
    // would override the admin-configured default, causing
    // the user to see the wrong provider on cross-device resume.
    //
    // New behavior: default → saved → fallback.
    //   1. If the admin configured a default source for this content
    //      type (movie/series/anime/adult), use it. This is the
    //      authoritative source policy — it applies identically across
    //      all devices.
    //   2. If NO default is configured, fall back to the saved source
    //      (the user's last-used source on this device). This preserves
    //      the "last manually selected source" behavior for deployments
    //      where no default is set.
    //   3. If neither default nor saved is available/valid, use the
    //      first source in the admin-ordered source list.
    //
    // The user can still manually switch sources at any time — the
    // manual switch calls handleSourceChange() which sets
    // selectedSourceId directly, bypassing this reactive block.
    //
    // Forced-source URL codes (owner spec, 2026-12-25): when the URL carried
    // a valid code AND the named source is public/eligible, it wins the
    // INITIAL selection over the admin default and the saved source — the
    // player STARTS from exactly that source. If that source yields nothing
    // for the title, the resolver's health-ranked fallback walks on
    // (allowFallback stays true below) — playback never breaks. A code-less
    // (or invalid-code, or non-public-source) URL keeps the exact
    // default → saved → first behaviour.
    const forcedValid = preferredSourceId && sourceOptions.some((s) => s.id === preferredSourceId);
    const defaultValid = defaultSourceId && sourceOptions.some((s) => s.id === defaultSourceId);
    const savedValid = savedSourceId && sourceOptions.some((s) => s.id === savedSourceId);
    selectedSourceId = forcedValid
      ? preferredSourceId!
      : (defaultValid ? defaultSourceId! : (savedValid ? savedSourceId! : (sourceOptions[0]?.id ?? '')));
    // Phase 1 Analytics Foundation — provider_selected event for the
    // initial source. Emitted once per playbackKey change (the reactive
    // block only fires when selectedSourceId is empty). track
    // switch) — later phases may distinguish 'saved' vs 'default' vs
    // 'fallback' if the dashboard needs it. provider_id is looked up
    // from the streaming config (PlayerSourceOption does not carry it).
    if (selectedSourceId) {
      const sourceConfig = (data.streamingConfig?.sources ?? []).find((s) => s.id === selectedSourceId);
      track('provider_selected', {
        content_id: item.id,
        content_type: contentType,
        provider_id: sourceConfig?.provider_id,
        source_id: selectedSourceId,
        metadata: { reason: forcedValid ? 'forced-source' : 'initial', season, episode },
      });
    }
  }
  $: if (browser && progressReady && selectedSourceId && resolutionState === 'idle') void prepareSource();

  onMount(() => {
    active = true;
    // BUG #4 + #5 fix: await writer.pause() (which flushes to IndexedDB)
    // BEFORE calling syncAuthenticatedState() — otherwise the sync reads
    // stale local state and writes it over the newer cloud record.
    const flushWhenHidden = async () => {
      if (!document.hidden) return;
      try { await writer?.pause(); } catch { /* writer may be disposed */ }
      if (page.data.user) void syncAuthenticatedState();
    };
    const flushBeforeUnload = () => { void writer?.flush(); };
    // Mobile progress flush: pagehide is the reliable lifecycle event on
    // mobile Safari (beforeunload is unreliable on iOS — it does not fire
    // when the user switches tabs or backgrounds the app). pagehide fires
    // on both desktop and mobile when the page is being unloaded or put
    // into the back/forward cache. We flush progress on pagehide so the
    // user's last playback position is persisted before the page is
    // discarded. The flush is fire-and-forget (the page is being torn
    // down — we cannot await), but IndexedDB writes are fast enough to
    // complete in the brief window before the page is destroyed.
    const flushOnPageHide = () => { void writer?.flush(); };
    document.addEventListener('visibilitychange', flushWhenHidden);
    window.addEventListener('beforeunload', flushBeforeUnload);
    window.addEventListener('pagehide', flushOnPageHide);

    // Viduki V1 → V2 automatic fallback.
    // Viduki (https://www.viduki.net) posts a 'viduki:all-servers-failed' message
    // when all backend servers in the current API fail. When the currently-selected
    // source is a Viduki V1 source, automatically switch to the sibling Viduki V2
    // source (same provider, different source). Only accepts events from the
    // documented origin. Does not trust arbitrary window messages. Does not allow
    // the iframe to inject arbitrary URLs — the switch only selects known
    // hard-coded Viduki provider endpoints already registered in Mavero.
    //
    // Phase 1: preserved here (not yet moved into a VidukiPlayerAdapter —
    // that is Phase 3 work). The listener calls prepareSource(v2.id, false)
    // which delegates to manager.loadSource() with allowFallback=false.
    const vidukiFallback = (event: MessageEvent) => {
      if (event.origin !== 'https://www.viduki.net') return;
      if (!event.data || typeof event.data !== 'object') return;
      const data = event.data as { type?: unknown };
      if (data.type !== 'viduki:all-servers-failed') return;
      const current = sourceOptions.find((source) => source.id === selectedSourceId);
      if (!current) return;
      const v2 = sourceOptions.find((source) => source.id !== current.id && source.name?.includes('V2'));
      if (!v2) return;
      if (!current.name?.includes('V1')) return;
      void prepareSource(v2.id, false);
    };
    window.addEventListener('message', vidukiFallback);

    return () => {
      active = false;
      document.removeEventListener('visibilitychange', flushWhenHidden);
      window.removeEventListener('beforeunload', flushBeforeUnload);
      window.removeEventListener('pagehide', flushOnPageHide);
      window.removeEventListener('message', vidukiFallback);
      void writer?.flush();
      writer?.dispose();
    };
  });

  onDestroy(() => {
    active = false;
    unsubscribeManager();
    unsubscribeManagerEvents();
    // E) manager.dispose() may already have been called by beforeNavigate,
    // but calling it again is a safe no-op (it checks this.active).
    manager.dispose();
    void writer?.flush();
    writer?.dispose();
    // Task 6: invalidate any in-flight sheet-season fetch.
    seasonViewSeq += 1;
    seasonViewController?.abort();
    seasonViewController = undefined;
  });

  // ── Production-hardening round: INSTANT back-navigation from the player ──
  //
  // SYMPTOM (user report): with a heavy cross-origin provider embed
  // (VidRift / VidCore / vidsrc …) playing, Back took 3-4 seconds.
  //
  // DIAGNOSIS: everything in this route's teardown is already
  // non-blocking (progress flushes are fire-and-forget IndexedDB,
  // manager.dispose() is synchronous, the close path awaits nothing) —
  // the delay was the BROWSER, not app logic. At the end of a client-side
  // navigation Svelte detaches the live cross-origin <iframe>, and the
  // engine destroys that browsing context SYNCHRONOUSLY inside the
  // navigation's DOM-update task: every worker, media decoder and open
  // connection the provider page spawned is torn down on the main thread
  // at once. Heavy embeds → multi-second main-thread block → the back
  // transition appears to hang.
  //
  // FIX: neutralize the embed the moment a navigation AWAY from this route
  // is confirmed (beforeNavigate runs before any data load / DOM swap).
  // neutralizeActiveEmbedIframe() (1) hides the frame instantly — the user
  // sees the dark viewport + the global nav progress bar instead of a
  // frozen provider page — and (2) swaps its document to about:blank,
  // which starts the provider document's unload ASYNCHRONOUSLY right then
  // and there. By the time Svelte detaches the element, the frame hosts an
  // empty document and its destruction is trivial: the router proceeds
  // instantly.
  //
  // SCOPE GUARD: this hook fires for EVERY navigation while the player is
  // mounted, including same-route parameter changes (season/episode
  // switches in the sheet). Those keep the current behavior — the old
  // iframe keeps playing until the new source resolves — because
  // blanking it there would black out the player during the resolver
  // roundtrip for no teardown benefit (the swap is expected and
  // user-initiated). Only genuinely LEAVING the player (different route
  // id, or a full document unload where `to` is null) neutralizes.
  beforeNavigate((navigation) => {
    const leavingPlayer = navigation.to === null || navigation.to.route.id !== navigation.from?.route.id;
    if (leavingPlayer) {
      neutralizeActiveEmbedIframe();
      // E) Abort the in-flight resolver immediately on navigation away.
      // manager.dispose() is called in onDestroy, but SvelteKit may queue
      // the next route's load BEFORE onDestroy fires — the resolver fetch
      // keeps running and blocks the back navigation's data load. Aborting
      // here ensures the fetch is cancelled synchronously.
      manager.dispose();
    }
  });

  async function setupProgressContext() {
    if (!browser || !playbackKey || playbackKey === writerKey) return;

    // TV PLAY CRASH FIX (widget build only): the writer-key effect fires at
    // component init, BEFORE the TV bootstrap has fetched `item` — the
    // writer creation path calls buildSnapshot() which dereferences
    // item.title. The progress context is meaningless without a real item:
    // no-op here and let the playbackKey change (when the TV payload lands
    // and contentId becomes the real id) re-run this effect. Production
    // always has item at init — this branch is inert on the web.
    if (!item) return;
    writerKey = playbackKey;
    watchingSavedForSession = false;
    progressReady = false;
    resumeApplied = false;
    currentPlaybackTime = 0;
    await writer?.flush();
    const existingRuntimes = writer?.getSourceRuntimes();
    writer?.dispose();
    // Cross-device conflict resolution: await cloud sync BEFORE reading
    // local progress. The previous implementation read from IndexedDB
    // only — if the user navigated to the watch route before background
    // sync converged, the watch page would use a STALE local position
    // (e.g. 28m from Device B) instead of the authoritative cloud
    // position (e.g. 1h29m from Device A). Awaiting syncAuthenticatedState()
    // ensures the local IDB has the merged (cloud-authoritative) record
    // before getResumeProgress reads it.
    //
    // syncAuthenticatedState is a singleton (syncInFlight dedup) — if the
    // root layout already started a sync, this call shares the same
    // promise and does NOT trigger a duplicate network roundtrip. If the
    // user is offline or the sync fails, getResumeProgress still returns
    // the best available local record (graceful degradation).
    //
    // For guests (no user), syncAuthenticatedState returns immediately
    // with { authenticated: false } — no network call, no delay.
    //
    // STALL GATE (2026-11 hardening — the "player never starts / infinite
    // Loading player" fix): this await gates `progressReady`, which gates
    // source selection AND the resolver start. The sync's `/api/account/sync`
    // fetch has NO socket timeout — a wedged connection (network flake on a
    // mobile carrier) kept the promise pending FOREVER, `prepareSource()`
    // never ran, and the player showed its loading card indefinitely. The
    // sync is now raced against a 1.5s gate: on timeout the route proceeds
    // with the best LOCAL (IndexedDB) record — the exact graceful
    // degradation the offline path already documents — while the sync
    // CONTINUES in the background (it is a shared singleton; its merged
    // records land in IndexedDB for the next visit). Healthy networks
    // (sync < 1.5s) behave exactly as before: cloud-authoritative resume
    // position and saved source.
    const SYNC_GATE_TIMEOUT_MS = 1_500;
    if (data.user) {
      try {
        await Promise.race([
          syncAuthenticatedState(),
          new Promise((resolve) => setTimeout(resolve, SYNC_GATE_TIMEOUT_MS))
        ]);
      } catch { /* offline/failed — use local */ }
    }
    // Phase 9 fix: load existing progress BEFORE creating the writer so
    // sourceRuntimes from the record are available at writer initialization.
    // (The previous getLocalPersistenceState read fed only the removed red
    // loading screen's storage label — dropping it removes an IndexedDB
    // roundtrip from the startup path without touching persistence itself.)
    const [resume] = await Promise.all([getResumeProgress(playbackContext)]);
    if (!active || writerKey !== playbackKey) return;
    resumeTime = resume.resumeTime;
    duration = resume.record?.duration ?? 0;
    currentPositionUpdatedAt = resume.record?.positionUpdatedAt ?? 0;
    // Phase 9: only use savedSourceId for INCOMPLETE progress. Completed
    // records should NOT force the old source — they should use admin default.
    if (resume.record && resume.record.completionState !== 'completed') {
      savedSourceId = resume.record.selectedSourceId;
    } else {
      savedSourceId = undefined;
    }
    // Phase 9 fix: initialize sourceRuntimes from the existing record.
    // If the record has no sourceRuntimes but has selectedSourceId + duration,
    // lazily initialize the map for backward compatibility.
    let sourceRuntimes = resume.record?.sourceRuntimes;
    if (!sourceRuntimes && resume.record?.selectedSourceId && resume.record.duration > 0) {
      sourceRuntimes = { [resume.record.selectedSourceId]: { duration: resume.record.duration, updatedAt: resume.record.updatedAt } };
    }
    const snapshot = buildSnapshot();
    // Phase 20 fix: pass initialDuration from the existing record so the
    // ProgressWriter's lastKnownDuration is initialized correctly. This
    // prevents a later update() call with duration=0/undefined from
    // overwriting a previously persisted valid duration.
    // Cross-device fix: pass initialPositionUpdatedAt so runtime-only
    // flushes preserve the existing position-freshness timestamp instead
    // of stamping now (which would make a stale-position record look
    // fresher than a real-position record from another device).
    // The previous episode's writer is dead from here on (its events are already
    // gated out above); dispose it so its flush timer cannot write stale state.
    writer?.dispose();
    writer = createProgressWriter({ ...playbackContext, selectedSourceId: selectedSourceId || undefined, sourceRuntimes, snapshot, initialCurrentTime: resume.record?.currentTime ?? 0, initialDuration: resume.record?.duration ?? 0, initialPositionUpdatedAt: currentPositionUpdatedAt });
    progressReady = true;
    // FIX 3: a new episode's writer is ready — reset the one-shot tail-window
    // completion guard so the new episode can signal completion on its own.
    tailCompletionSignaled = false;
  }

  async function replaceProgressSource(sourceId: string) {
    if (!browser || !writer || sourceId === selectedSourceId) return;
    // Phase 9 fix: flush + capture sourceRuntimes + known position BEFORE disposing.
    await writer.flush();
    const sourceRuntimes = writer.getSourceRuntimes();
    const knownCurrentTime = writer.getKnownCurrentTime();
    writer.dispose();
    selectedSourceId = sourceId;
    const snapshot = buildSnapshot();
    // Phase 9 fix: pass the accumulated sourceRuntimes + knownCurrentTime
    // into the new writer so per-source runtimes survive source switches
    // within the same episode, and the known position is never reset to 0.
    // Phase 20 fix: also pass the last known duration.
    // Cross-device fix: pass initialPositionUpdatedAt so the new writer
    // preserves the position-freshness timestamp across source switches
    // (a source switch is NOT a position advancement — it's a metadata
    // change. The new writer must not stamp positionUpdatedAt = now on
    // its first runtime-only flush).
    const knownDuration = duration;
    writer = createProgressWriter({ ...playbackContext, selectedSourceId, sourceRuntimes, snapshot, initialCurrentTime: knownCurrentTime, initialDuration: knownDuration, initialPositionUpdatedAt: currentPositionUpdatedAt });
  }

  /**
   * Delegate source resolution to the PlaybackManager. The manager owns:
   *   - POST /api/playback/resolve invocation
   *   - race-condition guards (sessionId, AbortController)
   *   - adapter lifecycle (pick adapter, load, destroy)
   *   - resolvedSource / resolutionState / resolutionMessage state
   *
   * The route retains:
   *   - sourceId selection (Phase 0 behaviour — first source by admin ordering)
   *   - allowFallback flag (true on initial resolution, false on manual switch)
   *   - progress writer swap (replaceProgressSource — preserved)
   *   - "watching" favorite promotion on first successful resolution
   *
   * If the manager selects a different sourceId (resolver walked the
   * fallback candidate list and the request source failed), the writer
   * is swapped to the new sourceId.
   */
  async function prepareSource(sourceId = selectedSourceId, allowFallback = true) {
    const selected = sourceOptions.find((source) => source.id === sourceId);
    if (!selected) {
      resolutionState = 'unavailable';
      resolutionMessage = 'No authorized source is available for this title.';
      resolvedSource = null;
      return;
    }
    await replaceProgressSource(sourceId);
    if (!active) return;
    selectedSourceId = sourceId;
    // Phase 4: reset resume-once flag for the new source session.
    resumeApplied = false;
    // Phase 4: pass the current playback position as startPosition so the
    // manager can append startAt URL params for embed providers that
    // support it (VidSrc, VidAPI.qzz.io).
    // For the INITIAL load, startPosition = resumeTime (from saved progress).
    // For MANUAL source switches, startPosition = currentPlaybackTime
    // (the position the user was at in the previous source).
    const startPosition = allowFallback ? resumeTime : currentPlaybackTime;
    {
      // PROVIDER PLAYBACK REQUEST vs PUBLIC ROUTE IDENTITY (deep-audit
      // Section 3 — demonstrated root cause of "The playback request is
      // invalid"): the resolver's mediaType contract is 'movie' | 'series'
      // and the strict identity check requires request.mediaType to equal
      // the loaded content's type. Anime-series pages load TMDB TV content
      // (content.type='series') — requesting it with the internal 'anime'
      // classification failed the check. Anime movies already map to
      // 'movie' (internalContentType('anime-movie')). The internal 'anime'
      // identity is PRESERVED for progress/history/favorites via
      // playbackContext — only the PROVIDER request uses the mapped type.
      const playbackMediaType: 'movie' | 'series' = contentType === 'anime' ? 'series' : (contentType === 'series' ? 'series' : 'movie');
      // Provider contract: movies never carry season/episode (the resolver
      // rejects that shape outright).
      const requestSeason = playbackMediaType === 'series' ? season : undefined;
      const requestEpisode = playbackMediaType === 'series' ? episode : undefined;
      const request: Parameters<typeof manager.loadSource>[0] = { sourceId, contentId: item.id, mediaType: playbackMediaType, season: requestSeason, episode: requestEpisode };
      // VidRift (documented vidrift:nextup-info): forward Mavero's
      // authoritative next-episode context. Client-side only — the resolver
      // POST body is built field-by-field and does not include it. Adapters
      // without a parent-driven Up Next contract ignore it.
      request.nextEpisode = nextEpisodeForCurrent;
      // P9: For SERIES/ANIME, ALWAYS forward the content-type default
      // source — the series default must always win.
      // For MOVIES, preserve the saved-source resume protection from BUG #3.
      const isSeriesLike = contentType === 'series' || contentType === 'anime';
      const isResumeWithSavedSource = !isSeriesLike && sourceId === savedSourceId && savedSourceId !== defaultSourceId;
      if (allowFallback && defaultSourceId && !isResumeWithSavedSource) {
        request.defaultSourceId = defaultSourceId;
      }
      // MAVP-5 (Issue 6): forward the ORDERED default sources (primary →
      // secondary → tertiary) under the SAME allowFallback + resume policy
      // as the single default. The resolver attempts each in order before
      // health-ranked fallback; manual switches (allowFallback=false) and
      // the movie saved-source resume path are excluded identically.
      if (allowFallback && defaultSourceIds.length && !isResumeWithSavedSource) {
        request.defaultSourceIds = defaultSourceIds;
      }
      await manager.loadSource(
        request,
        startPosition,
        allowFallback,
      );
    }
    if (!active) return;
    const resolved = manager.getSource();
    // Phase 4: if the resolver walked the fallback list and selected a
    // different source, swap the writer to that source's id. This records
    // the ACTUAL successful source in the progress record's selectedSourceId.
    if (resolved && resolved.sourceId !== selectedSourceId) {
      await replaceProgressSource(resolved.sourceId);
      selectedSourceId = resolved.sourceId;
    }

    // Part 4 — TWO-PHASE RESPONSE: after the fast resolve succeeds and
    // playback starts, fire a background FULL resolve (without fast) to
    // enrich the source sheet with adapters that the
    // fast path's 6.5s deadline cut off. The result updates
    // resolvedSource.metadata.servers WITHOUT touching the active playback
    // session (no reload, no toast, no re-resolve of the playing URL).
    // A phase-2 failure is completely silent.
    if (allowFallback && resolved) {
      const enMediaType: 'movie' | 'series' = contentType === 'anime' ? 'series' : (contentType === 'series' ? 'series' : 'movie');
      const enSeason = enMediaType === 'series' ? season : undefined;
      const enEpisode = enMediaType === 'series' ? episode : undefined;
      void enrichSourceSheet(sourceId, item.id, enMediaType, enSeason, enEpisode);
    }

    if (resolved && !watchingSavedForSession) {
      watchingSavedForSession = true;
      const snapshot = buildSnapshot();
      try {
        await setFavoriteStatus(contentType, item.id, snapshot, 'watching');
        if (active && page.data.user) void syncAuthenticatedState();
      } catch {
        // Playback remains available even if local list promotion is unavailable.
      }
    }
  }

  // Part 4 — TWO-PHASE RESPONSE: enrich the source sheet after playback starts.
  // Fires a background full resolve (without fast) and merges the resulting
  // metadata.servers into resolvedSource WITHOUT touching the active playback
  // session. A phase-2 failure is completely silent (no toast, no error UI).
  // Uses a generation guard so a stale enrich cannot overwrite a newer episode.
  let enrichGeneration = 0;
  async function enrichSourceSheet(srcId: string, contentId: string, mediaType: 'movie' | 'series', season?: number, episode?: number) {
    const generation = ++enrichGeneration;
    try {
      const body: Record<string, unknown> = {
        sourceId: srcId,
        contentId,
        mediaType,
        enableFallback: true,
        // NO fast flag — this is the FULL resolve that includes slow adapters.
      };
      if (season !== undefined) body.season = season;
      if (episode !== undefined) body.episode = episode;
      if (defaultSourceIds.length) body.defaultSourceIds = defaultSourceIds;
      else if (defaultSourceId) body.defaultSourceId = defaultSourceId;

      const response = await fetch('/api/playback/resolve', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (generation !== enrichGeneration) return; // superseded by a newer episode
      if (!response.ok) return; // silent — phase 2 failure stays invisible
      const payload = await response.json() as { ok?: boolean; source?: unknown };
      if (!payload.ok || !payload.source) return; // silent
      const enriched = normalizePlayerSource(payload.source);
      if (!enriched?.metadata?.servers) return;
      // BUG 1 FIX — enrich MUST NEVER touch active playback. The previous code
      // blindly REPLACED the servers array with the phase-2 result, which had
      // FRESH tokens/URLs. The currently-playing URL disappeared from the list,
      // PlayerShell's stale-server guard reset selectedServer, mediaUrl changed,
      // and the <video> reloaded from 0 — the "frozen but shows PLAYING" bug.
      //
      // The fix: UNION the new servers into the existing list, deduping on
      // server+label identity (NOT on url — urls carry fresh tokens). Never
      // remove or reorder the currently-playing entry. If nothing new is added,
      // do NOT reassign resolvedSource (no new object identity, no reactive churn).
      const currentServers = resolvedSource?.metadata?.servers ?? [];
      const activeUrl = resolvedSource?.url ?? '';
      // Identity key: server name + label (the human-visible identity), NOT url.
      const identityKey = (s: { server?: string; label?: string; url: string }) =>
        `${s.server ?? ''}:${s.label ?? ''}`;
      const existingIds = new Set(currentServers.map(identityKey));
      const additions = enriched.metadata.servers.filter(
        (s) => !existingIds.has(identityKey(s)),
      );
      if (additions.length > 0) {
        // Union: current servers first (preserves order + active entry), then new.
        const union = [...currentServers, ...additions];
        resolvedSource = { ...resolvedSource!, metadata: { ...resolvedSource!.metadata!, servers: union } };
      }
      // If additions.length === 0, do nothing — no new object, no reactive churn.
    } catch {
      // Silent — phase 2 must never surface an error.
    }
  }

  /**
   * FIX 3 + Task 2c: the SHARED completion-signaling routine. Called from
   * BOTH progress paths — the direct path (handlePlayerProgress, via
   * PlayerShell's onProgress) AND the embed path (manager.onEvent, fed by
   * postMessage adapters like VidVault) — so an episode finished via an
   * embed provider gets the EXACT SAME treatment as the native player:
   *   - favorite → 'completed' + history 'completed' (once per episode)
   *   - if a NEXT episode exists → seed it at 0 progress so Continue
   *     Watching points at it (not the finished one)
   *   - if NO next episode (finale / movie) → the completed record stays
   *     excluded → the title drops out of Continue Watching entirely
   * The completion rule itself (COMPLETION_TAIL_SECONDS = 180) lives in
   * completionFor at the write side; this fires the SIDE EFFECTS once when
   * the tail window is entered (or on an explicit 'ended'). One-shot per
   * episode (tailCompletionSignaled, reset when a new writer is set up).
   * No double-write: a source is either direct OR embed — only ONE path
   * feeds the shared writer and calls this for a given session.
   */
  // 2026-12-28 — a SERIES is "completed" only when no RELEASED episode is
  // left unwatched. Finishing one episode (e.g. a season finale while a
  // further season exists) used to mark the whole series completed — the
  // owner-reported "Beef shows Completed while S2 E3 is still running" bug.
  // Movies keep the unconditional completed status.
  async function completionFavoriteStatus(): Promise<'completed' | 'watching'> {
    if (contentType === 'movie') return 'completed';
    try {
      const records = await getLocalProgressRecords();
      const done = new Set<string>();
      for (const record of records) {
        if (record.contentType !== contentType || record.contentId !== item.id) continue;
        if (record.completionState !== 'completed') continue;
        if (typeof record.season !== 'number' || typeof record.episode !== 'number') continue;
        done.add(`${record.season}:${record.episode}`);
      }
      // The episode that just finished counts as watched even if its
      // completed record has not been flushed yet.
      if (typeof season === 'number' && typeof episode === 'number') done.add(`${season}:${episode}`);
      const released = episodes.filter((candidate) => isEpisodeReleased(candidate, { hasConfirmedPlayableSource: true }));
      const allWatched = released.length > 0 && released.every((candidate) => done.has(`${candidate.season}:${candidate.number}`));
      const moreSeasons = typeof item.seasons === 'number' && typeof season === 'number' && item.seasons > season;
      return allWatched && !moreSeasons ? 'completed' : 'watching';
    } catch {
      return 'watching';
    }
  }

  function signalTailCompletion(position: number, currentDuration: number, isExplicitEnded = false): void {
    const inTailWindow = currentDuration > 0 && currentDuration - position <= COMPLETION_TAIL_SECONDS;
    if (!(isExplicitEnded || inTailWindow)) return;
    if (tailCompletionSignaled) return;
    tailCompletionSignaled = true;
    const snapshot = buildSnapshot();
    void completionFavoriteStatus().then((status) => setFavoriteStatus(contentType, item.id, snapshot, status)).then(() => { if (page.data.user) void syncAuthenticatedState(); });
    if (page.data.user) void sendHistory('completed', position, currentDuration);
    // Point Continue Watching at the next episode (0 progress). The seeded
    // record is in_progress with a valid season/episode, so
    // getLatestResumeTarget picks it up as the family's resume target. A
    // finale (null) / movie leaves the completed record excluded → drops out.
    if (nextEpisodeForCurrent) {
      void saveProgress({
        ...playbackContext,
        season: nextEpisodeForCurrent.season,
        episode: nextEpisodeForCurrent.episode,
        episodeTitle: nextEpisodeForCurrent.title,
        currentTime: 0,
        duration: 0,
        snapshot,
        completed: false,
      });
    }
  }

  function handlePlayerProgress(event: PlayerProgressEvent) {
    // BUG (#6) — a new episode's events arrive while setupProgressContext() is
    // still awaiting the sync gate / resume read, i.e. while `writer` is STILL
    // the previous episode's writer. Writing them landed the new episode's
    // progress (and its 'ended' completion) on the OLD record: finishing E12
    // left the row at E11 and Continue-watching never advanced. Drop events that
    // belong to a playback session whose writer is not ready yet.
    if (writerKey !== playbackKey) return;
    duration = event.duration || duration;
    // Embed progress-position fix (VidRift integration): for EMBED sources
    // the shell's currentTime is only ever its initialProgress — the
    // provider's real position is tracked through the manager's adapter
    // events into currentPlaybackTime. The shell's close/visibility
    // emissions must therefore persist the AUTHORITATIVE tracked position;
    // writing the shell's stale value would zero a real provider position
    // on page close/hide. Direct sources keep the exact previous behavior
    // (the video element is the source of truth there). Black-box embeds
    // (no adapter progress events) keep currentPlaybackTime = 0 — the same
    // stub-record behavior as before.
    const isEmbedPlayback = resolvedSource?.type === 'embed';
    const position = isEmbedPlayback ? currentPlaybackTime : event.currentTime;
    if (!isEmbedPlayback) currentPlaybackTime = event.currentTime;
    // Player V2 final remediation (Issue 3): an INITIAL zero-position event
    // must never erase a saved position before the pending resume seek has
    // been applied. Before the delayed resume lands (or while the seek
    // waits for a seekable range), the media reports near-zero positions —
    // writing them through update() (which has no zero guard by design and
    // stamps positionUpdatedAt=now) would downgrade a valid 1h29m record to
    // 0:00 in one flush. Once the position advances past the pre-resume
    // floor, updates flow exactly as before. Completion (ended) is never
    // filtered — an ended event is an explicit user/completion fact.
    const preResumeZeroEvent = resumeTime > 0 && position < 1 && event.reason !== 'ended';
    if (!preResumeZeroEvent) writer?.update(position, duration, event.completed);
    if (event.reason === 'pause' || event.reason === 'source-change' || event.reason === 'close' || event.reason === 'visibility') void writer?.pause();
    if (event.reason === 'ended') void writer?.complete(position, duration);
    if (page.data.user && !startedHistory && position > 0) {
      startedHistory = true;
      void sendHistory('started', position, duration);
    }
    if (page.data.user && position - lastHistoryAt >= 60) {
      lastHistoryAt = position;
      void sendHistory('progressed', position, duration);
    }
    // FIX 3 + Task 2c: completion tail window. completionFor (the write side)
    // already marks the record 'completed' on save when ≤ COMPLETION_TAIL_SECONDS
    // remain; signalTailCompletion fires the SIDE EFFECTS (favorite/history
    // 'completed' + next-episode seeding → Continue Watching points at the
    // next episode, or the series drops on a finale) once. Shared with the
    // embed path (manager.onEvent) so VidVault/embed providers get the SAME
    // rule. `event.completed` covers the explicit 'ended' case (direct path).
    signalTailCompletion(position, duration, event.completed);
  }

  async function sendHistory(eventType: 'started' | 'progressed' | 'completed', currentTime: number, currentDuration: number) {
    await recordCloudHistory({
      eventKey: `${playbackContext.contentType}:${playbackContext.contentId}:${playbackContext.season ?? '-'}:${playbackContext.episode ?? '-'}:${eventType}:${Math.floor(currentTime)}`,
      eventType,
      contentType: playbackContext.contentType,
      contentId: playbackContext.contentId,
      season: playbackContext.season,
      episode: playbackContext.episode,
      currentTime,
      duration: currentDuration,
      completionState: eventType === 'completed' ? 'completed' : 'in_progress',
      // Task 2: the history snapshot carries the anime discriminator too —
      // the analytics/account-history projections must be able to rebuild
      // the /anime-movie/ identity exactly like the progress snapshot.
      snapshot: { title: item.title, poster: item.poster, backdrop: item.backdrop, year: item.year, runtime: item.runtime, rating: item.rating, genres: item.genres, description: item.description, isAnime: item.isAnime === true, animeFormat: item.animeFormat },
      occurredAt: Date.now()
    });
  }

  // Phase 9 fix: serialized source-switch chain. Rapid A→B→C must not
  // interleave writer mutations. Each prepareSource chains after the previous.
  let sourceSwitchChain: Promise<void> = Promise.resolve();
  // Phase 9 fix: generation token — the latest source switch wins.
  let sourceSwitchGeneration = 0;

  function handleSourceChange(sourceId: string) {
    // Phase 9 fix: removed the separate void writer?.flush() call.
    // replaceProgressSource() inside prepareSource() already does the flush.
    // This was causing a double-flush race.
    // Phase 1 Analytics Foundation — provider_switched event. Emitted
    // BEFORE the chain so we capture the user's intent even if the
    // switch is later aborted by a newer switch. track no-ops
    // recorded in metadata for the provider analytics page (Phase 5). provider_id
    // is looked up from the streaming config (PlayerSourceOption does
    // not carry it).
    if (sourceId && sourceId !== selectedSourceId) {
      const fromSourceConfig = (data.streamingConfig?.sources ?? []).find((s) => s.id === selectedSourceId);
      const toSourceConfig = (data.streamingConfig?.sources ?? []).find((s) => s.id === sourceId);
      track('provider_switched', {
        content_id: item.id,
        content_type: contentType,
        provider_id: toSourceConfig?.provider_id,
        source_id: sourceId,
        metadata: {
          from_source_id: selectedSourceId || null,
          from_provider_id: fromSourceConfig?.provider_id ?? null,
          to_source_id: sourceId,
          to_provider_id: toSourceConfig?.provider_id ?? null,
          reason: 'manual_switch',
          season,
          episode,
        },
      });
    }
    const generation = ++sourceSwitchGeneration;
    sourceSwitchChain = sourceSwitchChain.then(() => {
      // If a newer source switch was initiated while we were waiting, abort.
      if (generation !== sourceSwitchGeneration) return;
      // Pass allowFallback=false (manual switch — do NOT walk fallback).
      return prepareSource(sourceId, false);
    }).catch(() => {
      // Swallow — prepareSource handles its own errors via resolutionState.
    });
  }

  async function handleEpisodeChange(target: PlayerEpisodeTarget) {
    season = target.season;
    episode = target.episode;
    // MAVP-5 (Issue 4) — ACTIVE-SOURCE PRESERVATION ACROSS EPISODES.
    //
    // The previous behavior (the Phase-11 "P11" rule) reset
    // selectedSourceId on every episode change so the content-type DEFAULT
    // was re-selected for the new episode. That rule is SUPERSEDED by the
    // MAVP-5 source-preservation contract (documented intentional contract
    // change): a user watching episode 7 through a NON-default source who
    // opens the episode sheet and selects episode 8 MUST
    // stay on the SAME source. The active source is preserved by keeping
    // selectedSourceId set — the reactive selection block only runs when
    // selectedSourceId is empty, so the default/saved re-selection cannot
    // fire. prepareSource() then re-resolves the SAME source for the new
    // episode; if that source cannot resolve the new episode, the EXISTING
    // explicit source-failure behavior applies (typed resolver error +
    // retry/switch controls) — never a silent provider switch.
    //
    // Everything else in the reset below is unchanged: the new episode is a
    // new playback session (fresh resume state, fresh progress writer
    // context, cleared resolution session), and the manager is reset so a
    // stale in-flight resolution cannot overwrite the new episode's state.
    savedSourceId = '';
    resumeApplied = false;
    currentPlaybackTime = 0;
    resumeTime = 0;
    duration = 0;
    resolutionState = 'idle';
    resolvedSource = null;
    const params = new URLSearchParams(page.url.searchParams);
    params.delete('season');
    params.delete('episode');
    const forwardedQuery = params.toString();
    // Canonical PATH form: /watch/tv-show/1396/5/6 — season + episode are
    // path segments, never query params. Other query params (from,
    // controls) are preserved. The bare TMDB ID keeps the URL canonical
    // (the prefixed item.id would trigger an extra redirect hop).
    const bareId = extractTmdbId(item.id) ?? item.id;
    await goto(`${canonicalWatchHref(routeType, bareId, target.season, target.episode)}${forwardedQuery ? `?${forwardedQuery}` : ''}`, { replaceState: true, keepFocus: true, noScroll: true });
  }

  $: sheetSeasonOptions = getEligibleSeasons(item?.seasonsData).map((season) => ({ number: season.number, episodeCount: season.episodeCount }));

  function isDetailPath(value: string) {
    // Phase 5: recognize both legacy (/movie/, /series/, /anime/) and
    // modern (/tv-show/, /anime-series/, /anime-movie/) route types.
    return /^\/(movie|series|anime|tv-show|anime-series|anime-movie)\/[^/?#]+(?:[?#].*)?$/.test(value);
  }

  // ---------------------------------------------------------------------
  // Task 6 — IN-SHEET SEASON SWITCHING (data side).
  //
  // The sheet's season row lists the SAME eligible seasons the detail
  // page's selector shows (getEligibleSeasons over item.seasonsData —
  // unaired seasons filtered; season 0 specials never reach here because
  // extractSeasonsData already skips them). Selecting a season fetches its
  // episodes through the EXISTING /api/content/series/[id]/season/[season]
  // contract — no new API, no second playback state system. Results are
  // cached per season; a fast season switch is guarded by a request
  // sequence + AbortController so a stale response can never replace the
  // latest season's list.
  // (Legacy-mode reactivity — this component is not in runes mode.)
  // ---------------------------------------------------------------------
  let seasonView: PlayerSeasonView | null = null;
  let seasonViewSeq = 0;
  let seasonViewController: AbortController | undefined;
  let lastRequestedSheetSeason: number | null = null;
  const seasonEpisodesCache = new Map<number, PlayerEpisode[]>();

  function mapSeasonEpisodes(episodes: Array<{ id: string; number: number; season: number; title: string; overview?: string; runtime?: string; still?: string; airDate?: string }>): PlayerEpisode[] {
    return episodes.map((episode) => ({
      id: episode.id,
      number: episode.number,
      season: episode.season,
      title: episode.title ?? `Episode ${episode.number}`,
      overview: episode.overview,
      runtime: episode.runtime,
      still: episode.still,
      airDate: episode.airDate,
    }));
  }

  async function loadSeasonEpisodes(season: number): Promise<void> {
    if (!Number.isInteger(season) || season < 1) return;
    const seq = ++seasonViewSeq;
    seasonViewController?.abort();
    const controller = new AbortController();
    seasonViewController = controller;
    lastRequestedSheetSeason = season;
    // Cache-first: a revisited season never re-fetches.
    const cached = seasonEpisodesCache.get(season);
    if (cached) {
      seasonView = { season, episodes: cached, state: 'ready' };
      return;
    }
    // Clear the list while loading — the PREVIOUS season's episodes must
    // never remain on screen as though they belonged to the new season.
    seasonView = { season, episodes: [], state: 'loading' };
    try {
      const res = await fetch(`/api/content/series/${encodeURIComponent(item.id)}/season/${season}`, { signal: controller.signal });
      if (seq !== seasonViewSeq || controller.signal.aborted) return; // superseded — silent
      if (!res.ok) throw new Error('season-load-failed');
      const payload = await res.json() as { ok?: boolean; season?: { episodes?: unknown } };
      if (seq !== seasonViewSeq || controller.signal.aborted) return;
      if (!payload?.ok || !Array.isArray(payload.season?.episodes)) throw new Error('season-load-failed');
      const episodes = mapSeasonEpisodes(payload.season!.episodes as Parameters<typeof mapSeasonEpisodes>[0]);
      seasonEpisodesCache.set(season, episodes);
      seasonView = { season, episodes, state: 'ready' };
    } catch (err) {
      if (seq !== seasonViewSeq || controller.signal.aborted) return;
      seasonView = { season, episodes: [], state: 'error' };
    }
  }

  function handleSeasonSelect(season: number): void {
    void loadSeasonEpisodes(season);
  }

  function handleSeasonRetry(): void {
    if (lastRequestedSheetSeason !== null) void loadSeasonEpisodes(lastRequestedSheetSeason);
  }

  function closePlayer() {
    // MAV-20 Phase D — REAL back navigation + immediate progress flush.
    //
    // The old implementation always did goto(destination, { replaceState:
    // true }). That REPLACED the watch history entry with the detail
    // entry, so after listing → detail → Play → Close the stack became
    // [listing, detail, detail'] — Back from the post-player detail page
    // returned to the SAME detail page again (the reported duplicate
    // destination), and a listing-origin player (hero Play) skipped the
    // origin entirely. It also meant the navigation waited on the
    // destination's server load with zero escape hatch.
    //
    // The new policy (shared/navigation.ts navigateBackOr):
    //   * An in-app previous entry exists (the normal case — the watch
    //     page was PUSHED from the detail page or the origin listing) →
    //     history.back() returns to the ACTUAL previous page, preserving
    //     its history entry, query state, SvelteKit snapshot and forward
    //     history. Episode changes use replaceState, so the watch entry
    //     is still the one the origin pushed — back() is correct.
    //   * No in-app origin (deep link to /watch) → the fallback goto
    //     with replaceState (the old destination computation: the detail
    //     page, carrying `from`).
    //
    // Progress durability: pause() initiates the final IndexedDB flush
    // immediately (fire-and-forget — it does NOT block the navigation;
    // IndexedDB writes complete independently), and onDestroy's
    // writer.flush() is the backstop. The navigation itself starts
    // instantly — nothing in this path awaits network cleanup.
    void writer?.pause();
    const returnTo = safeReturnTo(page.url.searchParams.get('from'));
    // Bare TMDB ID — the prefixed item.id would land on a 308 redirect hop.
    const bareId = extractTmdbId(item.id) ?? item.id;
    const fallbackDestination = returnTo && isDetailPath(returnTo) ? returnTo : appendReturnTo(`/${routeType}/${bareId}`, returnTo ?? '/discover');
    navigateBackOr(() => {
      void goto(fallbackDestination, { replaceState: true, keepFocus: true });
    });
  }

  function openDetails() {
    const returnTo = safeReturnTo(page.url.searchParams.get('from'));
    // Bare TMDB ID — see closePlayer.
    const bareId = extractTmdbId(item.id) ?? item.id;
    const destination = appendReturnTo(`/${routeType}/${bareId}`, returnTo && !isDetailPath(returnTo) ? returnTo : '/discover');
    void goto(destination, { replaceState: true, keepFocus: true });
  }
  $: resolutionErrorForwarded = resolutionState === 'provider-error' || resolutionState === 'unsupported' || resolutionState === 'unavailable' || resolutionState === 'network-error' || resolutionState === 'title-unavailable' ? resolutionMessage : '';
  // Player UI V2 (Part 1, Phase 1C): the DISPLAY name of the source the user
  // last requested (the failing resolution's context). Used only by the
  // title-unavailable card heading ("Title not available on {name}"); empty
  // for every other state.
  $: resolutionSourceName = resolutionState === 'title-unavailable' ? sourceOptions.find((option) => option.id === selectedSourceId)?.name ?? '' : '';
</script>

<svelte:head><title>Watching {item?.title ?? ''} — Mavero</title></svelte:head>

<!-- TV PLAY CRASH FIX — the player shell renders ONLY with a real item.
     On the web the server load guarantees one (404s otherwise), so the
     {#if item} branch is ALWAYS the one taken and the rendered markup is
     byte-identical. On the widget build the TV bootstrap fills `data`
     async: while it is in flight (or after a failure) the standby card
     below renders instead — the Play press can never crash the app. -->
{#if item}
<!-- Player startup (MAVERO player redesign): the shell renders IMMEDIATELY —
     local progress preparation (IndexedDB + cloud sync) no longer gates the
     UI. While progressReady is false the shell shows its single lightweight
     loading card ('preparing'); source selection still waits for the saved
     progress record (Phase 9 contract — resume correctness), and resolution
     starts the moment the selected source is known. The obsolete red
     full-screen loading screen and its duplicate transitions are removed. -->
{#key playbackKey}
<PlayerShell source={resolvedSource} content={playerContent} initialProgress={resumeTime} sourceOptions={sourceOptions} {episodes} currentEpisode={currentEpisode ? { season: currentEpisode.season, episode: currentEpisode.number, title: currentEpisode.title } : null} resolving={resolutionState === 'resolving'} calibrationMode={calibrationMode} resolutionError={resolutionErrorForwarded} resolutionKind={resolutionState === 'unsupported' ? 'unsupported' : resolutionState === 'unavailable' ? 'unavailable' : resolutionState === 'title-unavailable' ? 'title-unavailable' : 'provider-error'} resolutionSourceName={resolutionSourceName} resolutionMessage={resolutionState === 'resolving' ? resolutionMessage : ''} onProgress={handlePlayerProgress} onSourceChange={handleSourceChange} onRetry={() => handleSourceChange(selectedSourceId)} onEpisodeChange={handleEpisodeChange} onClose={closePlayer} onDetails={openDetails} onIframeReady={(iframe) => manager.setIframe(iframe)} {embedPlaybackEvent} seasons={sheetSeasonOptions} {seasonView} onSeasonSelect={handleSeasonSelect} onSeasonRetry={handleSeasonRetry} />
{/key}
{:else if tvWatchState === 'loading'}
  <!-- TV standby (widget build only): the TV API payload is in flight. -->
  <div class="tv-watch-standby" role="status">Loading title…</div>
{:else if tvWatchState === 'failed'}
  <!-- TV failure (widget build only): the title could not be fetched —
       honest message + Back keeps working (the focus manager's Back pops
       the route). The app must NEVER crash on a Play press. -->
  <div class="tv-watch-standby" role="alert">This title could not be loaded right now. Press Back to return.</div>
{/if}

<style>
  /* TV PLAY CRASH FIX — the standby/error card for the widget build's
     async bootstrap (see the template gates above). On the web the server
     load always provides `data.item`, so these branches never render and
     the styles are inert; they exist so the TV's loading/failed state is a
     readable, centered card instead of a blank screen. */
  .tv-watch-standby {
    min-height: 60vh;
    display: grid;
    place-items: center;
    padding: 48px 24px;
    color: var(--color-text, #f2fff8);
    background: transparent;
    font-size: 1rem;
    font-weight: 600;
    text-align: center;
  }
</style>
