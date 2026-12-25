<script lang="ts">
  /**
   * Channel — Telegram auto-post admin (redesign v2).
   * Posts table + status filter · Set Webhook · manual post (search → preview → send now).
   */
  import AdminAppShell from '$lib/components/admin2/AdminAppShell.svelte';
  import { goto, invalidateAll } from '$app/navigation';
  import { unwrapAction } from '$lib/shared/action-response';
  // Forced-source codes (owner spec, 2026-12-25) — the SOURCE selector's
  // options (Auto + the 8 codes); the chosen code rides the watch URL.
  import { SOURCE_CODES, SOURCE_CODE_VALUES } from '$lib/shared/source-codes';
  import type { PageData, ActionData } from './$types';

  let { data, form }: { data: PageData; form: ActionData } = $props();

  // ── Status filter ────────────────────────────────────────────────────────
  const STATUS_OPTIONS = ['pending', 'approved', 'rejected', 'posted', 'failed'] as const;

  function applyFilter(status: string) {
    goto(status ? `/admin/channel?status=${status}` : '/admin/channel');
  }

  const counts = $derived(data.counts ?? {});
  const total = $derived(Object.values(counts).reduce((sum, n) => sum + n, 0));

  function chipClass(status: string): string {
    if (status === 'posted') return 'ok';
    if (status === 'failed') return 'bad';
    if (status === 'rejected') return 'mute';
    if (status === 'pending') return 'warn';
    return 'mute';
  }

  // ── Set Webhook ──────────────────────────────────────────────────────────
  let webhookBusy = $state(false);
  let webhookNote = $state('');
  let webhookOk = $state(false);

  async function setWebhook() {
    if (webhookBusy) return;
    webhookBusy = true; webhookNote = '';
    try {
      const res = await fetch('?/setWebhook', { method: 'POST', body: new FormData() });
      const out = await unwrapAction(res);
      webhookOk = out.ok; webhookNote = out.message ?? (out.ok ? 'Webhook set.' : 'Failed.');
    } catch {
      webhookOk = false; webhookNote = 'Network error while calling setWebhook.';
    }
    webhookBusy = false;
    if (webhookOk) await invalidateAll();
  }

  // ── Manual post: search → preview → send ─────────────────────────────────
  type SearchResult = { tmdbId: number; mediaType: 'movie' | 'tv'; title: string; year: string | null; backdropPath: string | null };
  type PostPreview = {
    kind: string; tmdbId: number; mediaType: 'movie' | 'tv'; season: number | null; episode: number | null; episodeList?: number[];
    title: string; caption: string; backdropUrl: string | null; trailerUrl: string | null; watchUrl: string; releaseDate: string;
  };

  let query = $state('');
  let searching = $state(false);
  let searchNote = $state('');
  let searchResults = $state<SearchResult[]>([]);

  async function runSearch() {
    const q = query.trim();
    if (!q || searching) return;
    searching = true; searchNote = ''; searchResults = [];
    try {
      const res = await fetch('/api/admin/channel-lookup', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mode: 'search', query: q }),
      });
      const body = await res.json();
      if (body?.ok && Array.isArray(body.results)) searchResults = body.results as SearchResult[];
      else searchNote = body?.error ?? 'Search failed.';
    } catch {
      searchNote = 'Network error while searching.';
    }
    searching = false;
  }

  // Sheet state
  let sheetOpen = $state(false);
  let loadingPreview = $state(false);
  let preview = $state<PostPreview | null>(null);
  let previewNote = $state('');
  let selectedKind = $state<string>('movie_ott');
  let selectedSeason = $state(1);
  // MULTI-EPISODE (owner rule, 2026-12-25): the EPISODE field is a
  // MULTI-SELECT — one or more episodes of the chosen season (checkbox list
  // fed by the lookup API's list-episodes mode). One manual post lists every
  // selected episode; single-episode behaviour = tick exactly one box.
  let selectedEpisodes = $state<number[]>([]);
  type EpisodeOption = { episode: number; name: string | null; airDate: string | null };
  let episodeOptions = $state<EpisodeOption[]>([]);
  let loadingEpisodes = $state(false);
  let episodeListNote = $state('');
  // Free-text fallback (comma-separated episode numbers) when the season
  // episode list cannot be loaded — the multi-select semantics survive.
  let manualEpisodesInput = $state('');
  // Forced-source selector (owner spec, 2026-12-25): Auto (default, no code)
  // + the 8 source codes. The chosen source's code is appended to the built
  // "Watch now" URL so the button plays that exact source.
  let selectedSource = $state('auto');
  // 2026-12-25 — the sheet's TITLE identity, set once when it opens. The
  // POST TYPE options key off THIS (not `preview`): a failed preview used to
  // flip `preview?.mediaType ?? 'movie'` to the movie kinds, blanking the
  // select and showing options that did not include the current choice.
  let manualTmdbId = $state<number | null>(null);
  let manualMediaType = $state<'movie' | 'tv'>('movie');

  const KIND_OPTIONS: Record<'movie' | 'tv', Array<{ value: string; label: string }>> = {
    movie: [
      { value: 'movie_ott', label: '📺 OTT release' },
      { value: 'movie_theatre', label: '🎟️ In theatres (CAM)' },
    ],
    tv: [
      { value: 'series_new', label: '🆕 New series' },
      { value: 'season_new', label: '🆕 New season (full drop)' },
      { value: 'episode', label: '▶️ Episode' },
      { value: 'anime_episode', label: '▶️ Anime episode' },
    ],
  };

  function kindNeedsSeason(kind: string): boolean { return kind === 'season_new'; }
  function kindNeedsEpisode(kind: string): boolean { return kind === 'episode' || kind === 'anime_episode'; }

  function toggleEpisode(ep: number, checked: boolean) {
    selectedEpisodes = checked
      ? [...selectedEpisodes, ep].sort((a, b) => a - b)
      : selectedEpisodes.filter((n) => n !== ep);
  }

  function applyManualEpisodes() {
    const parsed = manualEpisodesInput
      .split(',')
      .map((part) => Number(part.trim()))
      .filter((n) => Number.isInteger(n) && n >= 1);
    selectedEpisodes = [...new Set(parsed)].sort((a, b) => a - b);
  }

  async function fetchEpisodeOptions(tmdbId: number, season: number) {
    loadingEpisodes = true;
    episodeListNote = '';
    try {
      const res = await fetch('/api/admin/channel-lookup', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mode: 'list-episodes', tmdbId, season }),
      });
      const body = await res.json();
      if (body?.ok && Array.isArray(body.episodes)) {
        episodeOptions = body.episodes as EpisodeOption[];
      } else {
        episodeOptions = [];
        episodeListNote = body?.error ?? 'Could not load the episode list.';
      }
    } catch {
      episodeOptions = [];
      episodeListNote = 'Network error while loading the episode list.';
    }
    loadingEpisodes = false;
  }

  async function openSheet(result: SearchResult) {
    sheetOpen = true; preview = null; previewNote = '';
    manualTmdbId = result.tmdbId;
    manualMediaType = result.mediaType;
    selectedKind = result.mediaType === 'movie' ? 'movie_ott' : 'series_new';
    selectedSeason = 1;
    selectedEpisodes = [];
    episodeOptions = [];
    episodeListNote = '';
    manualEpisodesInput = '';
    selectedSource = 'auto';
    await fetchPreview(result.tmdbId);
  }

  function closeSheet() { sheetOpen = false; preview = null; previewNote = ''; }

  async function fetchPreview(tmdbId: number) {
    loadingPreview = true; previewNote = '';
    try {
      const isEpisodeKind = kindNeedsEpisode(selectedKind);
      // An episode kind needs at least one ticked episode — nothing to
      // preview before that. Say so and keep the form alive (do NOT hit the
      // API, which would answer with an error and previously nulled the
      // preview, blanking the POST TYPE select).
      if (isEpisodeKind && selectedEpisodes.length === 0) {
        preview = null;
        previewNote = 'Select at least one episode to build the preview.';
        loadingPreview = false;
        return;
      }
      const res = await fetch('/api/admin/channel-lookup', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          mode: 'preview', tmdbId, kind: selectedKind,
          season: kindNeedsSeason(selectedKind) || isEpisodeKind ? selectedSeason : null,
          episodes: isEpisodeKind ? selectedEpisodes : [],
          source: selectedSource,
        }),
      });
      const body = await res.json();
      if (body?.ok && body.preview) preview = body.preview as PostPreview;
      else { preview = null; previewNote = body?.error ?? 'Preview failed.'; }
    } catch {
      preview = null; previewNote = 'Network error while loading the preview.';
    }
    loadingPreview = false;
  }

  // Debounced preview refresh — checkbox ticks fire change events rapidly;
  // one fetch per burst keeps the TMDB traffic bounded.
  let previewRefreshTimer: ReturnType<typeof setTimeout> | undefined;
  function queuePreviewRefresh() {
    if (manualTmdbId === null) return;
    clearTimeout(previewRefreshTimer);
    previewRefreshTimer = setTimeout(() => { void refreshPreview(); }, 400);
  }

  async function refreshPreview() {
    if (manualTmdbId === null) return;
    clearTimeout(previewRefreshTimer);
    await fetchPreview(manualTmdbId);
  }

  /** Season changed → reset the episode selection + reload the episode list. */
  async function onSeasonChange() {
    selectedEpisodes = [];
    manualEpisodesInput = '';
    if (manualTmdbId !== null && kindNeedsEpisode(selectedKind) && Number.isInteger(selectedSeason) && selectedSeason >= 1) {
      void fetchEpisodeOptions(manualTmdbId, selectedSeason);
    }
    await refreshPreview();
  }

  /** Post type changed → episode kinds need the season's episode list loaded. */
  async function onKindChange() {
    selectedEpisodes = [];
    manualEpisodesInput = '';
    if (manualTmdbId !== null && kindNeedsEpisode(selectedKind) && Number.isInteger(selectedSeason) && selectedSeason >= 1) {
      void fetchEpisodeOptions(manualTmdbId, selectedSeason);
    }
    await refreshPreview();
  }

  let sending = $state(false);
  let sendNote = $state('');
  let sendOk = $state(false);

  async function sendPost() {
    if (!preview || sending) return;
    if (kindNeedsEpisode(selectedKind) && selectedEpisodes.length === 0) {
      sendOk = false;
      sendNote = 'Select at least one episode.';
      return;
    }
    sending = true; sendNote = '';
    try {
      const fd = new FormData();
      fd.set('tmdbId', String(manualTmdbId ?? preview.tmdbId));
      fd.set('kind', selectedKind);
      if (kindNeedsSeason(selectedKind) || kindNeedsEpisode(selectedKind)) fd.set('season', String(selectedSeason));
      if (kindNeedsEpisode(selectedKind)) fd.set('episodes', selectedEpisodes.join(','));
      fd.set('source', selectedSource);
      const res = await fetch('?/sendPost', { method: 'POST', body: fd });
      const out = await unwrapAction(res);
      sendOk = out.ok; sendNote = out.message ?? (out.ok ? 'Sent.' : 'Failed.');
      if (out.ok) {
        preview = null;
        await invalidateAll();
        setTimeout(() => { sheetOpen = false; sendNote = ''; }, 1200);
      }
    } catch {
      sendOk = false; sendNote = 'Network error while sending.';
    }
    sending = false;
  }

  function fmtDate(iso: string | null): string {
    if (!iso) return '—';
    return iso.slice(0, 10);
  }
</script>

<svelte:head><title>Channel — Mavero Admin</title><meta name="robots" content="noindex,nofollow" /></svelte:head>

<AdminAppShell active="channel">
  <div class="mav-page-bar">
    <p class="mav-lead">Telegram channel auto-post: scanner → approval → post. Runs 4×/day (IST midnight, 06:00, 12:00, 18:00).</p>
  </div>

  {#if form?.message}<div class="mav-error">{form.message}</div>{/if}

  <!-- Config status -->
  <div class="mav-card">
    <div class="mav-card-h"><h2>Configuration</h2><span class="mav-sub">env booleans only — secrets never leave the server</span></div>
    <div class="mav-config-grid">
      {#each [['Bot token', data.config.bot], ['Channel id', data.config.channelId], ['Alert chat', data.config.alertChat], ['Webhook secret', data.config.webhookSecret], ['Tick secret', data.config.tickSecret]] as [label, on] (label)}
        <div class="mav-config-item">
          <span>{label}</span>
          {#if on}<span class="mav-chip ok">SET</span>{:else}<span class="mav-chip bad">MISSING</span>{/if}
        </div>
      {/each}
    </div>
    <div class="mav-webhook-row">
      <div class="mav-webhook-url">Webhook: <code>{data.webhookUrl}</code></div>
      <button class="mav-run" onclick={setWebhook} disabled={webhookBusy || !data.config.bot || !data.config.webhookSecret}>
        {webhookBusy ? 'Setting…' : 'Set Webhook'}
      </button>
    </div>
    {#if webhookNote}<div class="mav-note" class:ok={webhookOk}>{webhookNote}</div>{/if}
    <div class="mav-note dim">Tick endpoint: <code>{data.tickUrl}</code> — auth header <code>x-channel-secret</code>, called by the GitHub Actions cron.</div>
  </div>

  <!-- Manual post -->
  <div class="mav-card">
    <div class="mav-card-h">
      <div><h2>Manual post</h2><span class="mav-sub">Search a title or paste a TMDB id → preview → send to the channel NOW (recorded as posted, never auto-posted again).</span></div>
    </div>
    <div class="mav-search-row">
      <input
        class="mav-input"
        type="text"
        placeholder="Title or TMDB id…"
        bind:value={query}
        onkeydown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void runSearch(); } }}
      />
      <button class="mav-run" onclick={runSearch} disabled={searching || query.trim().length === 0}>
        {searching ? 'Searching…' : 'Search'}
      </button>
    </div>
    {#if searchNote}<div class="mav-note dim">{searchNote}</div>{/if}
    {#if searchResults.length > 0}
      <div class="mav-search-grid">
        {#each searchResults as r (r.mediaType + '-' + r.tmdbId)}
          <button class="mav-search-item" onclick={() => openSheet(r)}>
            {#if r.backdropPath}
              <img src="https://image.tmdb.org/t/p/w342{r.backdropPath}" alt="" loading="lazy" />
            {:else}
              <div class="mav-search-noimg">🎬</div>
            {/if}
            <span class="mav-search-title">{r.title}</span>
            <span class="mav-search-meta">{r.mediaType === 'movie' ? 'Movie' : 'Series'}{r.year ? ` · ${r.year}` : ''}</span>
          </button>
        {/each}
      </div>
    {/if}
  </div>

  <!-- Posts table -->
  <div class="mav-card">
    <div class="mav-card-h">
      <div><h2>Channel posts</h2><span class="mav-sub">{total} row{total === 1 ? '' : 's'} in channel_posts</span></div>
    </div>
    <div class="mav-filter-row">
      <button class="mav-filter" class:active={!data.filter} onclick={() => applyFilter('')}>All</button>
      {#each STATUS_OPTIONS as s (s)}
        <button class="mav-filter" class:active={data.filter === s} onclick={() => applyFilter(s)}>{s}</button>
      {/each}
    </div>
    {#if data.posts.length === 0}
      <div class="mav-empty">No rows{data.filter ? ` with status “${data.filter}”` : ''} yet. The scanner proposes candidates on every tick (4×/day).</div>
    {:else}
      <div class="mav-table-wrap">
        <table class="mav-table">
          <thead><tr><th>kind</th><th>title</th><th>status</th><th>release</th><th>posted</th><th>error</th></tr></thead>
          <tbody>
            {#each data.posts as post (post.id)}
              <tr>
                <td class="mav-mono">{post.kind}</td>
                <td>
                  {post.title}
                  {#if post.season !== null}<span class="mav-dim"> · S{post.season}{post.episode !== null ? `E${post.episode}` : ''}</span>{/if}
                </td>
                <td><span class="mav-chip {chipClass(post.status)}">{post.status}</span></td>
                <td>{fmtDate(post.release_date)}</td>
                <td>{post.posted_at ? fmtDate(post.posted_at) : '—'}</td>
                <td class="mav-err">{post.error ?? '—'}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  </div>
</AdminAppShell>

{#if sheetOpen}
  <!-- Manual-post sheet -->
  <div class="mav-sheet-backdrop" role="presentation" onclick={(e) => { if (e.target === e.currentTarget) closeSheet(); }}>
    <div class="mav-sheet" role="dialog" aria-modal="true" aria-label="Manual post">
      <div class="mav-sheet-head">
        <h3>Manual channel post</h3>
        <button class="mav-close" onclick={closeSheet} aria-label="Close">✕</button>
      </div>

      <div class="mav-sheet-controls">
        <label class="mav-field">
          <span>Post type</span>
          <select bind:value={selectedKind} onchange={onKindChange}>
            {#each KIND_OPTIONS[manualMediaType] as opt (opt.value)}
              <option value={opt.value}>{opt.label}</option>
            {/each}
          </select>
        </label>
        {#if kindNeedsSeason(selectedKind) || kindNeedsEpisode(selectedKind)}
          <label class="mav-field">
            <span>Season</span>
            <input type="number" min="1" bind:value={selectedSeason} onchange={onSeasonChange} />
          </label>
        {/if}
        {#if kindNeedsEpisode(selectedKind)}
          <div class="mav-field mav-episodes-field">
            <span>Episodes ({selectedEpisodes.length} selected)</span>
            {#if loadingEpisodes}
              <div class="mav-ep-note dim">Loading episode list…</div>
            {:else if episodeOptions.length > 0}
              <div class="mav-ep-list">
                {#each episodeOptions as opt (opt.episode)}
                  <label class="mav-ep-item">
                    <input
                      type="checkbox"
                      checked={selectedEpisodes.includes(opt.episode)}
                      onchange={(e) => { toggleEpisode(opt.episode, (e.currentTarget as HTMLInputElement).checked); queuePreviewRefresh(); }}
                    />
                    <span class="mav-ep-num">E{opt.episode}</span>
                    <span class="mav-ep-name" class:aired={opt.airDate}>{opt.name ?? ''}</span>
                    {#if opt.airDate}<span class="mav-ep-date">{opt.airDate}</span>{/if}
                  </label>
                {/each}
              </div>
            {:else}
              <input
                class="mav-ep-manual"
                type="text"
                placeholder="Episode numbers, e.g. 1,2"
                bind:value={manualEpisodesInput}
                onchange={() => { applyManualEpisodes(); queuePreviewRefresh(); }}
              />
            {/if}
            {#if episodeListNote}<div class="mav-ep-note">{episodeListNote}</div>{/if}
          </div>
        {/if}
        <label class="mav-field">
          <span>Source</span>
          <select bind:value={selectedSource} onchange={refreshPreview}>
            <option value="auto">Auto (default)</option>
            {#each SOURCE_CODE_VALUES as code (code)}
              <option value={code}>{SOURCE_CODES[code]}</option>
            {/each}
          </select>
        </label>
        <button class="mav-run small" onclick={refreshPreview} disabled={loadingPreview || manualTmdbId === null}>
          {loadingPreview ? 'Loading…' : 'Update preview'}
        </button>
      </div>

      {#if loadingPreview}
        <div class="mav-empty">Loading preview…</div>
      {:else if previewNote}
        <div class="mav-error">{previewNote}</div>
      {:else if preview}
        <div class="mav-preview">
          {#if preview.backdropUrl}
            <img class="mav-preview-img" src={preview.backdropUrl} alt="" loading="lazy" />
          {/if}
          <div class="mav-preview-caption">{@html preview.caption}</div>
        </div>
        <div class="mav-preview-links">
          <span class="mav-dim">Watch URL: <code>{preview.watchUrl}</code></span>
          {#if preview.trailerUrl}<span class="mav-dim"> · Trailer attached</span>{/if}
        </div>
      {/if}

      {#if sendNote}<div class="mav-note" class:ok={sendOk}>{sendNote}</div>{/if}

      <div class="mav-sheet-actions">
        <button class="mav-ghost" onclick={closeSheet}>Close</button>
        <button class="mav-run" onclick={sendPost} disabled={sending || !preview || loadingPreview}>
          {sending ? 'Sending…' : 'Send Post'}
        </button>
      </div>
    </div>
  </div>
{/if}

<style>
  .mav-page-bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
  .mav-lead { font-size: 12.5px; color: var(--a2-text-muted); margin: 0; }
  .mav-card { background: linear-gradient(180deg, var(--a2-surface-1), var(--a2-bg-2)); border: 1px solid var(--a2-border); border-radius: 16px; padding: 16px; margin-top: 14px; }
  .mav-card-h { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 14px; }
  .mav-card-h h2 { font-size: 14px; font-weight: 600; margin: 0; }
  .mav-sub { font-size: 11.5px; color: var(--a2-text-dim); }
  .mav-chip { font-family: var(--a2-font-mono); font-size: 9px; letter-spacing: 0.1em; text-transform: uppercase; padding: 2.5px 7px; border-radius: 6px; font-weight: 600; }
  .mav-chip.ok { background: rgba(52, 211, 153, 0.15); color: #6ee7b7; }
  .mav-chip.warn { background: rgba(251, 146, 60, 0.15); color: #fb923c; }
  .mav-chip.bad { background: rgba(248, 113, 113, 0.15); color: #f87171; }
  .mav-chip.mute { background: rgba(255, 246, 235, 0.06); color: var(--a2-text-dim); }
  .mav-run { background: var(--a2-amber); color: #1a1205; border: none; border-radius: 10px; padding: 9px 16px; font-size: 12.5px; font-weight: 700; cursor: pointer; transition: transform 0.12s, filter 0.12s; flex: 0 0 auto; }
  .mav-run.small { padding: 7px 12px; font-size: 11.5px; }
  .mav-run:active { transform: scale(0.97); filter: brightness(0.95); }
  .mav-run:disabled { opacity: 0.6; cursor: default; }
  .mav-ghost { background: none; border: 1px solid var(--a2-border); border-radius: 10px; padding: 9px 16px; font-size: 12.5px; font-weight: 600; color: var(--a2-text-dim); cursor: pointer; }
  .mav-ghost:hover { color: var(--a2-text); border-color: var(--a2-border-strong); }
  .mav-config-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 8px; margin-bottom: 12px; }
  .mav-config-item { display: flex; align-items: center; justify-content: space-between; gap: 8px; background: var(--a2-surface-1); border: 1px solid var(--a2-border); border-radius: 10px; padding: 8px 10px; font-size: 12px; }
  .mav-webhook-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
  .mav-webhook-url { font-size: 11.5px; color: var(--a2-text-dim); overflow-wrap: anywhere; }
  .mav-note { margin-top: 10px; font-size: 12px; padding: 8px 12px; border-radius: 10px; background: rgba(255, 246, 235, 0.04); border: 1px solid var(--a2-border); }
  .mav-note.ok { border-color: rgba(52, 211, 153, 0.4); color: #6ee7b7; }
  .mav-note.dim { color: var(--a2-text-dim); }
  .mav-error { padding: 10px 14px; background: var(--a2-red-soft); border: 1px solid var(--a2-red-border); border-radius: 11px; color: var(--a2-red); font-size: 12.5px; margin-bottom: 10px; }
  .mav-search-row { display: flex; gap: 8px; margin-bottom: 12px; }
  .mav-input { flex: 1 1 auto; background: var(--a2-surface-3); border: 1px solid var(--a2-border); border-radius: 10px; color: var(--a2-text); font-size: 13px; padding: 9px 12px; outline: none; }
  .mav-input:focus { border-color: var(--a2-amber); }
  .mav-search-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 8px; }
  .mav-search-item { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; background: var(--a2-surface-1); border: 1px solid var(--a2-border); border-radius: 12px; padding: 0 0 8px; cursor: pointer; overflow: hidden; text-align: left; transition: border-color 0.15s; }
  .mav-search-item:hover { border-color: var(--a2-amber); }
  .mav-search-item img { width: 100%; aspect-ratio: 16 / 9; object-fit: cover; }
  .mav-search-noimg { width: 100%; aspect-ratio: 16 / 9; display: grid; place-items: center; font-size: 22px; background: var(--a2-surface-3); }
  .mav-search-title { font-size: 12px; font-weight: 600; padding: 0 10px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%; }
  .mav-search-meta { font-size: 10.5px; color: var(--a2-text-dim); padding: 0 10px; }
  .mav-filter-row { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 12px; }
  .mav-filter { background: none; border: 1px solid var(--a2-border); border-radius: 99px; padding: 5px 12px; font-size: 11.5px; color: var(--a2-text-dim); cursor: pointer; }
  .mav-filter:hover { color: var(--a2-text); }
  .mav-filter.active { border-color: var(--a2-amber); color: var(--a2-amber); font-weight: 600; }
  .mav-table-wrap { overflow-x: auto; }
  .mav-table { width: 100%; border-collapse: collapse; font-size: 12px; }
  .mav-table th { text-align: left; font-family: var(--a2-font-mono); font-size: 9.5px; letter-spacing: 0.08em; text-transform: uppercase; color: var(--a2-text-dim); padding: 7px 8px; border-bottom: 1px solid var(--a2-border); white-space: nowrap; }
  .mav-table td { padding: 8px; border-bottom: 1px solid var(--a2-border); }
  .mav-table tr:last-child td { border-bottom: none; }
  .mav-mono { font-family: var(--a2-font-mono); font-size: 11px; }
  .mav-dim { color: var(--a2-text-dim); }
  .mav-err { font-size: 11px; color: #f87171; max-width: 260px; overflow-wrap: anywhere; }
  .mav-empty { text-align: center; padding: 32px; color: var(--a2-text-dim); font-size: 13px; }

  /* Sheet */
  .mav-sheet-backdrop { position: fixed; inset: 0; background: rgba(10, 8, 6, 0.72); backdrop-filter: blur(6px); z-index: 80; display: grid; place-items: center; padding: 18px; }
  .mav-sheet { width: min(560px, 100%); max-height: 90vh; overflow-y: auto; background: var(--a2-bg-2); border: 1px solid var(--a2-border-strong); border-radius: 18px; padding: 16px; }
  .mav-sheet-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 12px; }
  .mav-sheet-head h3 { font-size: 14px; margin: 0; }
  .mav-close { background: none; border: none; color: var(--a2-text-dim); font-size: 15px; cursor: pointer; padding: 4px 8px; }
  .mav-close:hover { color: var(--a2-text); }
  .mav-sheet-controls { display: flex; gap: 8px; align-items: flex-end; flex-wrap: wrap; margin-bottom: 12px; }
  .mav-field { display: flex; flex-direction: column; gap: 4px; }
  .mav-field span { font-size: 9.5px; font-family: var(--a2-font-mono); letter-spacing: 0.08em; text-transform: uppercase; color: var(--a2-text-dim); }
  .mav-field select, .mav-field input { background: var(--a2-surface-3); border: 1px solid var(--a2-border); border-radius: 9px; color: var(--a2-text); font-size: 12.5px; padding: 7px 10px; outline: none; width: 130px; }
  .mav-field select:focus, .mav-field input:focus { border-color: var(--a2-amber); }
  /* Episode MULTI-SELECT (owner rule, 2026-12-25) */
  .mav-episodes-field { min-width: 200px; }
  .mav-ep-list { max-height: 180px; overflow-y: auto; background: var(--a2-surface-3); border: 1px solid var(--a2-border); border-radius: 9px; padding: 4px; }
  .mav-ep-item { display: flex; align-items: center; gap: 6px; padding: 3px 6px; border-radius: 6px; cursor: pointer; font-size: 12px; }
  .mav-ep-item:hover { background: rgba(255, 246, 235, 0.05); }
  .mav-ep-item input { accent-color: var(--a2-amber); flex: 0 0 auto; }
  .mav-ep-num { font-family: var(--a2-font-mono); font-size: 11px; color: var(--a2-amber); flex: 0 0 auto; }
  .mav-ep-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--a2-text-dim); }
  .mav-ep-name.aired { color: var(--a2-text); }
  .mav-ep-date { font-size: 10px; color: var(--a2-text-dim); flex: 0 0 auto; font-family: var(--a2-font-mono); }
  .mav-ep-note { font-size: 11px; color: var(--a2-text-dim); padding: 4px 2px; }
  .mav-ep-note.dim { opacity: 0.7; }
  .mav-ep-manual { background: var(--a2-surface-3); border: 1px solid var(--a2-border); border-radius: 9px; color: var(--a2-text); font-size: 12.5px; padding: 7px 10px; outline: none; width: 200px; }
  .mav-ep-manual:focus { border-color: var(--a2-amber); }
  .mav-preview { border: 1px solid var(--a2-border); border-radius: 14px; overflow: hidden; background: #17222b; }
  .mav-preview-img { width: 100%; aspect-ratio: 16 / 9; object-fit: cover; display: block; }
  .mav-preview-caption { padding: 14px 16px; font-size: 13px; line-height: 1.55; color: #e8e4dd; white-space: pre-wrap; overflow-wrap: anywhere; }
  .mav-preview-links { margin-top: 8px; font-size: 11px; overflow-wrap: anywhere; }
  .mav-sheet-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 14px; }
</style>
