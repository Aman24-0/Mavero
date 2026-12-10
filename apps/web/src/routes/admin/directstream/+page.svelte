<script lang="ts">
  /**
   * DirectStream — native adapters + Nxsha scrapers + config (redesign v2).
   * ALL DirectStream config lives here and ONLY here.
   */
  import AdminAppShell from '$lib/components/admin2/AdminAppShell.svelte';
  import { createOptimisticToggle } from '$lib/shared/optimistic-toggle.svelte';
  import { unwrapAction } from '$lib/shared/action-response';
  import type { PageData, ActionData } from './$types';

  let { data, form }: { data: PageData; form: ActionData } = $props();

  const nativeAdapters = $derived([
    { name: 'Vidsrc', key: 'vidsrcEnabled', enabled: data.dsConfig.vidsrcEnabled, meta: 'Direct adapter · HLS' },
    { name: 'Vidstream', key: 'vidstreamEnabled', enabled: data.dsConfig.vidstreamEnabled, meta: 'Direct adapter · per-language URLs' },
    { name: 'VidVelvet', key: 'vidvelvetEnabled', enabled: data.dsConfig.vidvelvetEnabled, meta: 'Direct adapter · HLS' },
    { name: 'VidMovies', key: 'vidmoviesEnabled', enabled: data.dsConfig.vidmoviesEnabled, meta: 'Direct adapter · MP4' },
    { name: 'VidFlix', key: 'moonflixEnabled', enabled: data.dsConfig.moonflixEnabled, meta: 'Direct adapter · HLS' },
  ]);

  const enabledAdapters = $derived(nativeAdapters.filter(a => a.enabled).length);
  const enabledScrapers = $derived((data.nxshaScrapers ?? []).filter((s: Record<string, unknown>) => s.enabled).length);

  // ── Tabs: Sources (existing config) | Benchmark (new) ─────────────────
  let tab = $state<'sources' | 'benchmark'>('sources');

  // Benchmark state — one title per request so each call stays inside the
  // serverless budget; the UI loops over the matrix and aggregates.
  type Measurement = {
    titleKey: string; titleLabel: string;
    outcome: 'ok' | 'empty' | 'timeout' | 'error';
    totalMs: number; adapterTimings: Record<string, number>;
    servers: Array<{ type: string; host: string; playable: boolean; checkMs: number }>;
    errorCode: string | null; ranAt: string;
  };
  type TitleRow = { key: string; label: string };

  let titles = $state<TitleRow[]>([]);
  let results = $state<Measurement[]>([]);
  let running = $state(false);
  let progress = $state(0);
  let benchError = $state('');

  async function loadTitles() {
    try {
      const res = await fetch('/api/admin/directstream-benchmark');
      const body = await res.json();
      if (body?.ok && Array.isArray(body.titles)) titles = body.titles;
    } catch {
      /* the Run button surfaces the failure */
    }
  }

  async function runBenchmark() {
    if (running) return;
    if (titles.length === 0) await loadTitles();
    if (titles.length === 0) { benchError = 'Could not load the benchmark titles.'; return; }
    running = true; benchError = ''; results = []; progress = 0;
    const collected: Measurement[] = [];
    for (const title of titles) {
      try {
        const res = await fetch('/api/admin/directstream-benchmark', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ titleKey: title.key }),
        });
        const body = await res.json();
        if (body?.ok && body.measurement) collected.push(body.measurement as Measurement);
        else benchError = body?.error ?? 'A benchmark run failed.';
      } catch {
        benchError = 'Network error while running the benchmark.';
      }
      results = [...collected];
      progress += 1;
    }
    running = false;
  }

  // Per-adapter aggregate across every title that ran.
  const adapterStats = $derived.by(() => {
    const map = new Map<string, { samples: number[]; hits: number }>();
    for (const result of results) {
      for (const [label, ms] of Object.entries(result.adapterTimings ?? {})) {
        const entry = map.get(label) ?? { samples: [], hits: 0 };
        entry.samples.push(ms);
        if (result.outcome === 'ok') entry.hits += 1;
        map.set(label, entry);
      }
    }
    return [...map.entries()]
      .map(([label, entry]) => {
        const sorted = [...entry.samples].sort((a, b) => a - b);
        const p50 = sorted[Math.floor(sorted.length * 0.5)] ?? 0;
        const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0;
        return { label, runs: entry.samples.length, p50, p95, max: sorted[sorted.length - 1] ?? 0 };
      })
      .sort((a, b) => a.p50 - b.p50);
  });

  const overallStats = $derived.by(() => {
    if (results.length === 0) return null;
    const totals = results.map((r) => r.totalMs).sort((a, b) => a - b);
    const dead = results.reduce((sum, r) => sum + r.servers.filter((s) => !s.playable).length, 0);
    const alive = results.reduce((sum, r) => sum + r.servers.filter((s) => s.playable).length, 0);
    return {
      p50: totals[Math.floor(totals.length * 0.5)] ?? 0,
      max: totals[totals.length - 1] ?? 0,
      ok: results.filter((r) => r.outcome === 'ok').length,
      failed: results.filter((r) => r.outcome !== 'ok').length,
      dead, alive,
    };
  });

  // BUG 4 FIX: optimistic toggles via shared helper
  const adapterToggle = createOptimisticToggle();
  const scraperToggle = createOptimisticToggle();

  $effect(() => {
    for (const a of nativeAdapters) adapterToggle.init(a.key, a.enabled);
    for (const s of (data.nxshaScrapers ?? []) as Array<Record<string, unknown>>) {
      scraperToggle.init(String(s.scraper_id), Boolean(s.enabled));
    }
  });

  async function toggleAdapter(key: string) {
    const current = adapterToggle.states[key] ?? false;
    await adapterToggle.run(key, current, async () => {
      const form = new FormData();
      form.set('ds_vidsrc_enabled', String(adapterToggle.states.vidsrcEnabled ?? data.dsConfig.vidsrcEnabled));
      form.set('ds_vidstream_enabled', String(adapterToggle.states.vidstreamEnabled ?? data.dsConfig.vidstreamEnabled));
      form.set('ds_vidvelvet_enabled', String(adapterToggle.states.vidvelvetEnabled ?? data.dsConfig.vidvelvetEnabled));
      form.set('ds_vidmovies_enabled', String(adapterToggle.states.vidmoviesEnabled ?? data.dsConfig.vidmoviesEnabled));
      form.set('ds_moonflix_enabled', String(adapterToggle.states.moonflixEnabled ?? data.dsConfig.moonflixEnabled));
      form.set('ds_nxsha_enabled', String(data.dsConfig.nxshaEnabled));
      const res = await fetch('?/saveConfig', { method: 'POST', body: form });
      return unwrapAction(res);
    });
  }

  async function toggleScraper(scraperId: string, currentEnabled: boolean) {
    await scraperToggle.run(scraperId, currentEnabled, async () => {
      const form = new FormData();
      form.set('scraper_id', scraperId);
      form.set('enabled', String(!currentEnabled));
      const res = await fetch('?/toggleScraper', { method: 'POST', body: form });
      return unwrapAction(res);
    });
  }
</script>

<svelte:head><title>DirectStream — Mavero Admin</title><meta name="robots" content="noindex,nofollow" /></svelte:head>

<AdminAppShell active="directstream">
  <div class="mav-page-bar">
    <p class="mav-lead">Mavero's native player: adapters, Nxsha scrapers and their config.</p>
  </div>

  <!-- Tabs: Sources (config) | Benchmark (live measurement) -->
  <div class="mav-tabs" role="tablist" aria-label="DirectStream sections">
    <button class="mav-tab" class:active={tab === 'sources'} role="tab" aria-selected={tab === 'sources'} onclick={() => (tab = 'sources')}>Sources</button>
    <button class="mav-tab" class:active={tab === 'benchmark'} role="tab" aria-selected={tab === 'benchmark'} onclick={() => { tab = 'benchmark'; if (titles.length === 0) void loadTitles(); }}>Benchmark</button>
  </div>

  {#if tab === 'sources'}
  {#if form?.message}<div class="mav-error">{form.message}</div>{/if}

  <!-- Native adapters -->
  <div class="mav-card">
    <div class="mav-card-h"><h2>Native adapters</h2><span class="mav-sub">{enabledAdapters} enabled</span></div>
    <div class="mav-rows">
      {#each nativeAdapters as adapter (adapter.name)}
        <div class="mav-row">
          <span class="mav-row-ic">▶</span>
          <div class="mav-row-main">
            <div class="mav-row-name">
              {adapter.name}
              {#if adapterToggle.states[adapter.key] ?? adapter.enabled}<span class="mav-chip ok">ACTIVE</span>{:else}<span class="mav-chip mute">OFF</span>{/if}
            </div>
            <div class="mav-row-meta">{adapter.meta}</div>
          </div>
          <div class="mav-row-actions">
            <button
              class="mav-tg"
              class:on={adapterToggle.states[adapter.key] ?? adapter.enabled}
              onclick={() => toggleAdapter(adapter.key)}
              disabled={adapterToggle.inFlight[adapter.key]}
              aria-label="Toggle {adapter.name}"
            ></button>
            {#if adapterToggle.errors[adapter.key]}<span class="mav-toggle-err">{adapterToggle.errors[adapter.key]}</span>{/if}
          </div>
        </div>
      {/each}
    </div>
  </div>

  <!-- Nxsha scrapers -->
  <div class="mav-card">
    <div class="mav-card-h"><h2>Nxsha scrapers</h2><span class="mav-sub">{enabledScrapers} enabled</span></div>
    <div class="mav-rows">
      {#each data.nxshaScrapers as scraper (scraper.scraper_id)}
        <div class="mav-row">
          <span class="mav-row-ic">◆</span>
          <div class="mav-row-main">
            <div class="mav-row-name">
              {scraper.scraper_id}
              {#if scraperToggle.states[String(scraper.scraper_id)] ?? scraper.enabled}<span class="mav-chip ok">ACTIVE</span>{:else}<span class="mav-chip mute">OFF</span>{/if}
            </div>
            <div class="mav-row-meta">{scraper.scraper_id}</div>
          </div>
          <div class="mav-row-actions">
            <button
              class="mav-tg"
              class:on={scraperToggle.states[String(scraper.scraper_id)] ?? scraper.enabled}
              onclick={() => toggleScraper(scraper.scraper_id, scraperToggle.states[String(scraper.scraper_id)] ?? scraper.enabled)}
              disabled={scraperToggle.inFlight[String(scraper.scraper_id)]}
              aria-label="Toggle {scraper.scraper_id}"
            ></button>
            {#if scraperToggle.errors[String(scraper.scraper_id)]}<span class="mav-toggle-err">{scraperToggle.errors[String(scraper.scraper_id)]}</span>{/if}
          </div>
        </div>
      {/each}
      {#if (data.nxshaScrapers?.length ?? 0) === 0}
        <div class="mav-empty">No Nxsha scrapers configured.</div>
      {/if}
    </div>
  </div>
  {:else}
  <!-- ── BENCHMARK TAB ───────────────────────────────────────────────
       Runs the REAL resolver against a fixed title set (one title per
       request) and reports per-adapter timings + URL playability.
       Nothing here is simulated: every number comes from production. -->
  <div class="mav-card">
    <div class="mav-card-h">
      <div>
        <h2>Adapter benchmark</h2>
        <span class="mav-sub">Measures the live resolver: per-adapter ms, total ms, and whether each returned URL actually plays.</span>
      </div>
      <button class="mav-run" onclick={runBenchmark} disabled={running}>
        {running ? `Running ${progress}/${titles.length}…` : 'Run benchmark'}
      </button>
    </div>

    {#if benchError}<div class="mav-error">{benchError}</div>{/if}

    {#if overallStats}
      <div class="mav-stats">
        <div class="mav-stat"><span class="mav-stat-k">p50 total</span><span class="mav-stat-v">{overallStats.p50} ms</span></div>
        <div class="mav-stat"><span class="mav-stat-k">slowest</span><span class="mav-stat-v">{overallStats.max} ms</span></div>
        <div class="mav-stat"><span class="mav-stat-k">ok / failed</span><span class="mav-stat-v">{overallStats.ok} / {overallStats.failed}</span></div>
        <div class="mav-stat"><span class="mav-stat-k">playable / dead URLs</span><span class="mav-stat-v">{overallStats.alive} / <span class="mav-bad">{overallStats.dead}</span></span></div>
      </div>
    {/if}

    {#if adapterStats.length > 0}
      <div class="mav-table-wrap">
        <table class="mav-table">
          <thead><tr><th>Adapter</th><th>runs</th><th>p50</th><th>p95</th><th>max</th></tr></thead>
          <tbody>
            {#each adapterStats as row (row.label)}
              <tr>
                <td class="mav-mono">{row.label}</td>
                <td>{row.runs}</td>
                <td class={row.p50 > 3000 ? 'mav-warn' : ''}>{row.p50} ms</td>
                <td class={row.p95 > 4500 ? 'mav-warn' : ''}>{row.p95} ms</td>
                <td>{row.max} ms</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}

    {#if results.length > 0}
      <div class="mav-table-wrap">
        <table class="mav-table">
          <thead><tr><th>Title</th><th>outcome</th><th>total</th><th>servers</th><th>error</th></tr></thead>
          <tbody>
            {#each results as result (result.titleKey)}
              <tr>
                <td>{result.titleLabel}</td>
                <td><span class="mav-chip" class:ok={result.outcome === 'ok'} class:mute={result.outcome !== 'ok'}>{result.outcome}</span></td>
                <td>{result.totalMs} ms</td>
                <td>{result.servers.filter((s) => s.playable).length} / {result.servers.length}</td>
                <td class="mav-mono">{result.errorCode ?? '—'}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {:else if !running}
      <div class="mav-empty">No run yet. Press <strong>Run benchmark</strong> — it takes about {titles.length || 6} × resolve time (roughly a minute).</div>
    {/if}
  </div>
  {/if}
</AdminAppShell>

<style>
  .mav-page-bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
  .mav-lead { font-size: 12.5px; color: var(--a2-text-muted); margin: 0; }
  .mav-card { background: linear-gradient(180deg, var(--a2-surface-1), var(--a2-bg-2)); border: 1px solid var(--a2-border); border-radius: 16px; padding: 16px; }
  .mav-card-h { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 14px; }
  .mav-card-h h2 { font-size: 14px; font-weight: 600; margin: 0; }
  .mav-sub { font-size: 11.5px; color: var(--a2-text-dim); }
  .mav-rows { display: flex; flex-direction: column; gap: 8px; }
  .mav-row { display: flex; align-items: center; gap: 12px; padding: 12px 14px; border-radius: 13px; background: var(--a2-surface-1); border: 1px solid var(--a2-border); transition: border-color 0.15s, background 0.15s; }
  .mav-row:hover { border-color: var(--a2-border-strong); background: var(--a2-surface-2); }
  .mav-row-ic { width: 34px; height: 34px; border-radius: 9px; flex: 0 0 auto; display: grid; place-items: center; background: var(--a2-surface-3); font-size: 15px; }
  .mav-row-main { min-width: 0; flex: 1 1 auto; }
  .mav-row-name { font-size: 13.5px; font-weight: 600; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .mav-row-meta { font-size: 11.5px; color: var(--a2-text-dim); margin-top: 3px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .mav-row-actions { display: flex; gap: 6px; flex: 0 0 auto; }
  .mav-chip { font-family: var(--a2-font-mono); font-size: 9px; letter-spacing: 0.1em; text-transform: uppercase; padding: 2.5px 7px; border-radius: 6px; font-weight: 600; }
  .mav-chip.ok { background: rgba(52, 211, 153, 0.15); color: #6ee7b7; }
  .mav-chip.mute { background: rgba(255, 246, 235, 0.06); color: var(--a2-text-dim); }
  .mav-tg { width: 38px; height: 22px; border-radius: 99px; background: rgba(255, 246, 235, 0.13); position: relative; flex: 0 0 auto; transition: background 0.18s; border: none; cursor: pointer; }
  .mav-tg::after { content: ""; position: absolute; top: 3px; left: 3px; width: 16px; height: 16px; border-radius: 50%; background: #fff; transition: transform 0.18s; }
  .mav-tg.on { background: var(--a2-amber); }
  .mav-tg.on::after { transform: translateX(16px); }
  .mav-empty { text-align: center; padding: 32px; color: var(--a2-text-dim); font-size: 13px; }
  .mav-error { padding: 10px 14px; background: var(--a2-red-soft); border: 1px solid var(--a2-red-border); border-radius: 11px; color: var(--a2-red); font-size: 12.5px; }
  .mav-toggle-err { font-size: 10px; color: var(--a2-red); margin-left: 4px; }
  .mav-tg:disabled { opacity: 0.5; cursor: default; }
  .mav-tabs { display: flex; gap: 6px; margin: 4px 0 14px; border-bottom: 1px solid var(--a2-border); }
  .mav-tab { background: none; border: none; padding: 9px 14px; font-size: 13px; font-weight: 600; color: var(--a2-text-dim); cursor: pointer; border-bottom: 2px solid transparent; transition: color 0.15s, border-color 0.15s; }
  .mav-tab:hover { color: var(--a2-text); }
  .mav-tab.active { color: var(--a2-amber); border-bottom-color: var(--a2-amber); }
  .mav-run { background: var(--a2-amber); color: #1a1205; border: none; border-radius: 10px; padding: 9px 16px; font-size: 12.5px; font-weight: 700; cursor: pointer; transition: transform 0.12s, filter 0.12s; }
  .mav-run:active { transform: scale(0.97); filter: brightness(0.95); }
  .mav-run:disabled { opacity: 0.6; cursor: default; }
  .mav-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 8px; margin-bottom: 14px; }
  .mav-stat { background: var(--a2-surface-1); border: 1px solid var(--a2-border); border-radius: 11px; padding: 10px 12px; display: flex; flex-direction: column; gap: 3px; }
  .mav-stat-k { font-family: var(--a2-font-mono); font-size: 9.5px; letter-spacing: 0.08em; text-transform: uppercase; color: var(--a2-text-dim); }
  .mav-stat-v { font-size: 15px; font-weight: 700; }
  .mav-bad { color: #f87171; }
  .mav-table-wrap { overflow-x: auto; margin-bottom: 12px; }
  .mav-table { width: 100%; border-collapse: collapse; font-size: 12px; }
  .mav-table th { text-align: left; font-family: var(--a2-font-mono); font-size: 9.5px; letter-spacing: 0.08em; text-transform: uppercase; color: var(--a2-text-dim); padding: 7px 8px; border-bottom: 1px solid var(--a2-border); white-space: nowrap; }
  .mav-table td { padding: 8px; border-bottom: 1px solid var(--a2-border); white-space: nowrap; }
  .mav-table tr:last-child td { border-bottom: none; }
  .mav-mono { font-family: var(--a2-font-mono); font-size: 11.5px; }
  .mav-warn { color: #fb923c; font-weight: 600; }
</style>
