<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { AlertTriangle, Check, Download, Loader2, RotateCw, X, Zap } from 'lucide-svelte';

  /**
   * ONE CLICK — native downloader panel (type='native' providers).
   *
   * Rendered INSIDE the existing DownloadSheet when the selected provider's
   * type is 'native' (the 'oneclick' row). Fetches /api/downloader/oneclick
   * — the SERVER-SIDE streamrip.fun scrape — and renders the parsed cards
   * inline. No iframe: streamrip inside an iframe shows Cloudflare's
   * "Verify you are human" wall and downloads stall; the server-side scrape
   * sidesteps it entirely.
   *
   * EPISODES: the sheet already receives season/episode from
   * openEpisodeDownloadSheet() — they flow straight into the API call (no
   * new entry point).
   *
   * DOWNLOAD FLOW (row state machine):
   *   idle → resolving (spinner on the button) → downloading (progress bar +
   *   cancel) → done · or → error (retry).
   *
   *   The download is triggered by a synthetic <a download> click on the
   *   RESOLVED CDN URL. The CDN sends Content-Disposition: attachment, so
   *   the browser starts a native download and the app NEVER navigates
   *   away. Byte-exact progress is impossible cross-origin (the CDNs do not
   *   send CORS headers — verified), so the row's progress bar is an eased
   *   activity fill over 6 s that marks the row done; the real progress is
   *   the browser's own download indicator. Cancel resets the row to idle.
   *
   * DESIGN: warm charcoal + amber (matches the player's warning-badge amber
   * #d97706 and echoes streamrip's own amber badge language).
   */
  export let mediaType: 'movie' | 'tv' = 'movie';
  export let tmdbId = '';
  export let season: number | undefined = undefined;
  export let episode: number | undefined = undefined;
  export let title = '';
  export let providerName = 'One Click';
  // SHEET POSTER BACKGROUND (task 4): the ACTIVE title's artwork URL — the
  // DetailPage already holds the resolved hero artwork (backdrop, poster as
  // the graceful fallback) and forwards it through the DownloadSheet. NO new
  // fetch happens here: the URL arrives ready and the browser loads the
  // image through the plain CSS background layer below. Empty string → the
  // layer is not rendered at all and the panel keeps the exact previous
  // gradient/surface look (graceful fallback).
  export let posterUrl = '';

  type OneClickRow = {
    source: string;
    quality: string;
    languages: string;
    size: string;
    href: string;
    getUrl: string;
  };

  type RowState = 'idle' | 'resolving' | 'downloading' | 'done' | 'error';

  let loading = true;
  let failed = false;
  let pageTitle = '';
  let qualities: string[] = [];
  let sources: OneClickRow[] = [];
  let selectedQuality = '';
  // Row state keyed by the row's /get?t= href (globally unique upstream).
  let rowStates: Record<string, RowState> = {};
  let rowProgress: Record<string, number> = {};
  const progressTimers: Record<string, ReturnType<typeof setInterval>> = {};

  $: visibleRows = selectedQuality ? sources.filter((row) => row.quality === selectedQuality) : sources;

  function qualityCount(quality: string): number {
    return sources.filter((row) => row.quality === quality).length;
  }

  /** "Size unknown" (and empty) render as "—" — never the literal upstream string. */
  function sizeText(size: string | undefined): string {
    const trimmed = (size ?? '').trim();
    if (!trimmed || trimmed.toLowerCase() === 'size unknown') return '—';
    return trimmed;
  }

  function buildParams(): URLSearchParams {
    const params = new URLSearchParams({ tmdb: tmdbId, type: mediaType });
    if (mediaType === 'tv' && season !== undefined && episode !== undefined) {
      params.set('season', String(season));
      params.set('episode', String(episode));
    }
    return params;
  }

  async function load(): Promise<void> {
    loading = true;
    failed = false;
    clearAllTimers();
    rowStates = {};
    rowProgress = {};
    try {
      const response = await fetch(`/api/downloader/oneclick?${buildParams().toString()}`, {
        headers: { accept: 'application/json' },
      });
      const payload = (await response.json()) as {
        ok?: boolean;
        title?: string;
        qualities?: string[];
        sources?: OneClickRow[];
      };
      if (!response.ok || !payload.ok) throw new Error('unavailable');
      pageTitle = payload.title ?? '';
      qualities = payload.qualities ?? [];
      sources = payload.sources ?? [];
      selectedQuality = qualities[0] ?? '';
    } catch (error) {
      failed = true;
      sources = [];
      qualities = [];
      console.warn('[OneClick] fetch failed', error);
    } finally {
      loading = false;
    }
  }

  async function handleDownload(row: OneClickRow): Promise<void> {
    const key = row.href;
    const state = rowStates[key];
    if (state === 'resolving' || state === 'downloading') return;
    rowStates[key] = 'resolving';
    try {
      const response = await fetch(`/api/downloader/oneclick/resolve?href=${encodeURIComponent(row.href)}`, {
        headers: { accept: 'application/json' },
      });
      const payload = (await response.json()) as { ok?: boolean; url?: string; filename?: string };
      if (!response.ok || !payload.ok || !payload.url) throw new Error('resolve failed');

      // Start the download WITHOUT navigating away: a synthetic anchor with
      // the download attribute + the resolved CDN URL (the same
      // FourKDownload pattern: download + target=_blank + noopener). The CDN
      // responds with Content-Disposition: attachment, so the browser treats
      // this as a native download (the app stays put); _blank additionally
      // guarantees an inline-serving mirror can never replace the app tab.
      // The file is never proxied through Mavero — the browser fetches it
      // directly from the CDN.
      const anchor = document.createElement('a');
      anchor.href = payload.url;
      if (payload.filename) anchor.download = payload.filename;
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();

      rowStates[key] = 'downloading';
      rowProgress[key] = 0;
      startProgress(key);
    } catch (error) {
      console.warn('[OneClick] resolve failed', error);
      rowStates[key] = 'error';
    }
  }

  /**
   * Activity fill: eases 0→100% over 6 s, then marks the row done. The real
   * byte progress is the browser's own download indicator (cross-origin
   * downloads cannot be observed without CORS headers).
   */
  function startProgress(key: string): void {
    if (progressTimers[key]) clearInterval(progressTimers[key]);
    const startedAt = Date.now();
    progressTimers[key] = setInterval(() => {
      const elapsed = Date.now() - startedAt;
      const pct = Math.min(100, Math.round((elapsed / 6000) * 100));
      rowProgress[key] = pct;
      if (pct >= 100) {
        clearInterval(progressTimers[key]);
        delete progressTimers[key];
        rowStates[key] = 'done';
      }
    }, 120);
  }

  function cancelRow(key: string): void {
    if (progressTimers[key]) {
      clearInterval(progressTimers[key]);
      delete progressTimers[key];
    }
    rowStates[key] = 'idle';
    rowProgress[key] = 0;
  }

  function clearAllTimers(): void {
    for (const key of Object.keys(progressTimers)) {
      clearInterval(progressTimers[key]);
      delete progressTimers[key];
    }
  }

  onDestroy(clearAllTimers);
  onMount(load);
</script>

<div class="oc" aria-busy={loading}>
  {#if posterUrl}
    <!-- TITLE POSTER BACKGROUND (task 4): the artwork as the sheet's
         background layer. TWO stacked layers so the blur hits the IMAGE
         ONLY, never the scrim: .oc-bg carries the cover image with a slight
         blur (negative inset so the blur fringe bleeds past the panel edge
         and is clipped, no bright halo), .oc-scrim carries the dark
         readability gradient on top. STATIC — no animation on either layer,
         so prefers-reduced-motion has nothing to change. All interactive
         content sits in .oc-content above them. -->
    <div class="oc-bg" aria-hidden="true" style={`background-image:url('${posterUrl}')`}></div>
    <div class="oc-scrim" aria-hidden="true"></div>
  {/if}
  <div class="oc-content">
  <div class="oc-head">
    <span class="oc-chip"><Zap size={12} /> {providerName || 'One Click'}</span>
    <span class="oc-head-title">{title || pageTitle}</span>
    <span class="oc-head-count" aria-hidden="true">{sources.length} {sources.length === 1 ? 'link' : 'links'}</span>
  </div>

  {#if loading}
    <!-- Skeleton rows (never a blank sheet). -->
    <div class="oc-list" aria-hidden="true">
      {#each Array.from({ length: 5 }) as _, index (index)}
        <div class="oc-row oc-skeleton-row">
          <span class="oc-skel oc-skel-badge"></span>
          <span class="oc-skel oc-skel-line"></span>
          <span class="oc-skel oc-skel-dl"></span>
        </div>
      {/each}
    </div>
  {:else if failed}
    <div class="oc-state oc-state-error" role="status">
      <AlertTriangle size={16} />
      <span>Couldn't load download links.</span>
      <button type="button" class="oc-retry" onclick={load}>Retry</button>
    </div>
  {:else if sources.length === 0}
    <div class="oc-state" role="status">
      <span>No download links for {mediaType === 'tv' ? 'this episode' : 'this title'} yet.</span>
      <button type="button" class="oc-retry" onclick={load}>Retry</button>
    </div>
  {:else}
    {#if qualities.length > 0}
      <!-- QUALITY: ONE flex row, high → low (the API derives + sorts the
           qualities from the rows: 2160/4K → 1080p → 720p → 480p). EVERY
           quality sits in the SAME row regardless of count (2/3/4) — each
           button flexes to an equal share of the width instead of wrapping.
           Narrow screens shrink font/padding; they never wrap and never
           scroll horizontally. -->
      <div class="oc-qualities" role="group" aria-label="Quality filter">
        {#each qualities as quality (quality)}
          <button
            type="button"
            class="oc-qbtn"
            class:active={selectedQuality === quality}
            onclick={() => { selectedQuality = quality; }}
            aria-pressed={selectedQuality === quality}
          >
            <span class="oc-qbtn-label">{quality}</span>
            <span class="oc-qbtn-count">{qualityCount(quality)}</span>
          </button>
        {/each}
      </div>
    {/if}

    <div class="oc-list" role="list" aria-label="Download links">
      {#each visibleRows as row (row.href)}
        <div class="oc-row" data-state={rowStates[row.href] ?? 'idle'}>
          <span class="oc-badge">{row.quality}</span>
          <span class="oc-row-main">
            <span class="oc-row-name">{row.languages || row.source}</span>
            <span class="oc-row-meta">
              <span class="oc-src-chip">{row.source}</span>
              <span class="oc-dot" aria-hidden="true">·</span>
              <span class="oc-row-size">{sizeText(row.size)}</span>
            </span>
          </span>

          {#if rowStates[row.href] === 'downloading'}
            <button
              type="button"
              class="oc-dl oc-dl-cancel"
              onclick={() => cancelRow(row.href)}
              aria-label="Cancel this download"
              title="Cancel"
            ><X size={13} /></button>
          {:else if rowStates[row.href] === 'done'}
            <span class="oc-dl oc-dl-done" aria-label="Download started" title="Download started"><Check size={13} /></span>
          {:else}
            <button
              type="button"
              class="oc-dl"
              class:error={rowStates[row.href] === 'error'}
              onclick={() => void handleDownload(row)}
              aria-label={
                rowStates[row.href] === 'resolving'
                  ? 'Resolving the download link'
                  : rowStates[row.href] === 'error'
                    ? 'Retry the download'
                    : 'Download this file'
              }
              title={rowStates[row.href] === 'error' ? 'Retry' : 'Download'}
            >
              {#if rowStates[row.href] === 'resolving'}<span class="oc-spin"><Loader2 size={13} /></span>
              {:else if rowStates[row.href] === 'error'}<RotateCw size={13} />
              {:else}<Download size={13} />{/if}
            </button>
          {/if}
        </div>
        {#if rowStates[row.href] === 'downloading'}
          <div class="oc-progress" role="progressbar" aria-label="Download progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={rowProgress[row.href] ?? 0}>
            <div class="oc-progress-fill" style={`width:${rowProgress[row.href] ?? 0}%`}></div>
          </div>
        {/if}
      {/each}
    </div>
  {/if}
  </div>
</div>

<style>
  .oc {
    position: relative;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    min-height: 200px;
    /* Warm charcoal + amber — matches the player's warning-badge amber. */
    --oc-amber: #f0b25c;
    --oc-amber-strong: #d97706;
    --oc-amber-soft: rgba(217, 119, 6, 0.16);
    --oc-amber-border: rgba(240, 178, 92, 0.32);
    --oc-charcoal: rgba(33, 29, 24, 0.6);
    --oc-charcoal-deep: rgba(24, 21, 17, 0.72);
    --oc-ink: #f2ece2;
    --oc-ink-dim: rgba(242, 236, 226, 0.62);
    --oc-ink-faint: rgba(242, 236, 226, 0.4);
    --oc-line: rgba(240, 178, 92, 0.14);
    color: var(--oc-ink);
  }

  /* TITLE POSTER BACKGROUND (task 4). Two stacked ABSOLUTE layers behind
     the content. The image layer is oversized (negative inset) so the blur
     fringe bleeds past the panel edges and is clipped by .oc's overflow:
     hidden — no washed-out halo inside the panel. The scrim is the exact
     task gradient (55% → 92% dark by 60% height) so every surface above
     keeps its current readability. Neither layer animates, ever. */
  .oc-bg {
    position: absolute;
    inset: -16px;
    background-size: cover;
    background-position: center;
    filter: blur(10px);
    z-index: 0;
  }
  .oc-scrim {
    position: absolute;
    inset: 0;
    background: linear-gradient(180deg, rgba(10, 9, 8, 0.55), rgba(10, 9, 8, 0.92) 60%);
    z-index: 0;
  }
  /* All interactive content rides above the background layers. */
  .oc-content {
    position: relative;
    z-index: 1;
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-height: 0;
    flex: 1 1 auto;
  }

  /* Header: title + provider chip. */
  .oc-head { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .oc-chip {
    display: inline-flex; align-items: center; gap: 5px; flex: 0 0 auto;
    padding: 3px 9px; border: 1px solid var(--oc-amber-border); border-radius: 999px;
    background: var(--oc-amber-soft); color: var(--oc-amber);
    font-size: 0.6rem; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase;
  }
  .oc-head-title {
    min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    font-size: 0.66rem; font-weight: 700; color: var(--oc-ink-dim);
  }
  .oc-head-count { margin-left: auto; flex: 0 0 auto; font-size: 0.56rem; font-weight: 700; color: var(--oc-ink-faint); }

  /* QUALITY: ONE flex row (task 2) — every quality shares the width evenly,
     regardless of count (2/3/4). flex: 1 1 0 + min-width: 0 make the
     buttons equal partners; labels never wrap. The old 3-column grid (and
     its 480px → 2-column override that dropped a 3rd quality to a second
     row) is gone. */
  .oc-qualities {
    display: flex; gap: 8px;
  }
  .oc-qbtn {
    flex: 1 1 0; min-width: 0;
    display: flex; align-items: center; justify-content: center; gap: 6px;
    padding: 8px 6px; border: 1px solid var(--oc-line); border-radius: var(--radius-sm, 10px);
    background: var(--oc-charcoal); color: var(--oc-ink-dim);
    font: inherit; font-size: 0.66rem; font-weight: 750; cursor: pointer;
    transition: border-color 160ms ease, color 160ms ease, background 160ms ease;
  }
  .oc-qbtn:hover, .oc-qbtn:focus-visible { border-color: var(--oc-amber-border); color: var(--oc-ink); outline: none; }
  .oc-qbtn.active {
    border-color: var(--oc-amber-border); background: var(--oc-amber-soft); color: var(--oc-amber);
  }
  .oc-qbtn-label { letter-spacing: 0.02em; white-space: nowrap; }
  .oc-qbtn-count {
    padding: 1px 5px; border-radius: 999px; background: rgba(0, 0, 0, 0.28);
    color: var(--oc-ink-faint); font-size: 0.56rem; font-weight: 700; font-variant-numeric: tabular-nums;
  }
  .oc-qbtn.active .oc-qbtn-count { background: rgba(0, 0, 0, 0.4); color: var(--oc-amber); }
  /* Four qualities must still fit ONE row on a 360px phone: shrink the
     label font + padding (never wrap, never scroll horizontally). */
  @media (max-width: 480px) {
    .oc-qbtn { padding: 7px 4px; gap: 4px; font-size: 0.6rem; }
    .oc-qbtn-label { letter-spacing: 0; }
    .oc-qbtn-count { padding: 1px 4px; font-size: 0.52rem; }
  }

  /* Rows. */
  .oc-list { display: flex; flex-direction: column; gap: 5px; flex: 1 1 auto; overflow-y: auto; scrollbar-width: thin; min-height: 0; }
  .oc-list::-webkit-scrollbar { width: 3px; }
  .oc-list::-webkit-scrollbar-thumb { background: var(--oc-amber-border); border-radius: 2px; }
  .oc-row {
    display: flex; align-items: center; gap: 8px;
    padding: 7px 9px; border: 1px solid var(--oc-line); border-radius: var(--radius-sm, 10px);
    background: var(--oc-charcoal);
  }
  .oc-row[data-state='downloading'] { border-color: var(--oc-amber-border); background: var(--oc-charcoal-deep); }
  .oc-row[data-state='done'] { border-color: rgba(74, 222, 128, 0.28); }

  .oc-badge {
    display: inline-flex; align-items: center; justify-content: center; flex: 0 0 auto;
    min-width: 2.6rem; padding: 3px 6px; border: 1px solid var(--oc-amber-border); border-radius: 9px;
    background: var(--oc-amber-soft); color: var(--oc-amber);
    font-size: 0.62rem; font-weight: 800; letter-spacing: 0.03em;
  }
  .oc-row-main { display: flex; flex-direction: column; gap: 2px; min-width: 0; flex: 1 1 auto; }
  .oc-row-name {
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    font-size: 0.64rem; font-weight: 700; color: var(--oc-ink);
  }
  .oc-row-meta { display: flex; align-items: center; gap: 5px; min-width: 0; overflow: hidden; font-size: 0.56rem; font-weight: 600; color: var(--oc-ink-faint); }
  .oc-src-chip {
    flex: 0 0 auto; padding: 1px 7px; border: 1px solid var(--oc-line); border-radius: 999px;
    color: var(--oc-ink-dim); letter-spacing: 0.04em;
  }
  .oc-dot { flex: 0 0 auto; }
  .oc-row-size { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-variant-numeric: tabular-nums; }

  /* Download button + states. */
  .oc-dl {
    position: relative; display: grid; place-items: center; flex: 0 0 auto;
    width: 32px; height: 32px; border: 1px solid var(--oc-line); border-radius: var(--radius-sm, 10px);
    background: rgba(0, 0, 0, 0.22); color: var(--oc-ink-dim); cursor: pointer;
    transition: border-color 160ms ease, color 160ms ease, background 160ms ease;
  }
  .oc-dl:hover, .oc-dl:focus-visible { border-color: var(--oc-amber-border); background: var(--oc-amber-soft); color: var(--oc-amber); outline: none; }
  .oc-dl:active { transform: scale(0.95); }
  .oc-dl.error { border-color: rgba(212, 138, 100, 0.45); color: #d48a64; }
  .oc-dl-done { display: grid; place-items: center; width: 32px; height: 32px; border: 1px solid rgba(74, 222, 128, 0.4); border-radius: var(--radius-sm, 10px); background: rgba(74, 222, 128, 0.12); color: #4ade80; cursor: default; }
  .oc-dl-cancel { border-color: var(--oc-amber-border); color: var(--oc-amber); }

  /* Progress bar (activity fill under the row). */
  .oc-progress {
    height: 4px; margin-top: -1px; border-radius: 0 0 var(--radius-sm, 10px) var(--radius-sm, 10px);
    background: rgba(0, 0, 0, 0.3); overflow: hidden;
  }
  .oc-progress-fill {
    height: 100%; border-radius: inherit;
    background: linear-gradient(90deg, var(--oc-amber-strong), var(--oc-amber));
    transition: width 140ms linear;
  }

  /* States (loading / empty / failed). */
  .oc-state {
    display: flex; min-height: 120px; flex: 1 1 auto; align-items: center; justify-content: center;
    gap: 8px; flex-wrap: wrap; padding: 8px; color: var(--oc-ink-dim);
    font-size: 0.66rem; text-align: center;
  }
  .oc-state-error { color: #d48a64; }
  .oc-retry {
    display: inline-flex; align-items: center; gap: 4px;
    border: 1px solid var(--oc-amber-border); border-radius: 999px;
    background: var(--oc-amber-soft); color: var(--oc-amber);
    padding: 4px 10px; font: inherit; font-size: 0.62rem; font-weight: 700; cursor: pointer;
  }
  .oc-retry:hover { background: rgba(217, 119, 6, 0.26); }

  /* Skeleton rows. */
  .oc-skeleton-row { border-color: transparent; background: transparent; padding: 9px 9px; }
  .oc-skel { display: block; border-radius: 8px; background: var(--oc-charcoal); animation: oc-pulse 1.4s ease-in-out infinite; }
  .oc-skel-badge { flex: 0 0 auto; width: 42px; height: 22px; }
  .oc-skel-line { flex: 1 1 auto; height: 14px; }
  .oc-skel-dl { flex: 0 0 auto; width: 32px; height: 32px; border-radius: 10px; }
  @keyframes oc-pulse { 0%, 100% { opacity: 0.45; } 50% { opacity: 1; } }

  .oc-spin { display: grid; place-items: center; animation: oc-spin 0.9s linear infinite; }
  @keyframes oc-spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) {
    .oc-spin { animation: none; }
    .oc-skel { animation: none; }
    .oc-progress-fill { transition: none; }
  }
</style>
