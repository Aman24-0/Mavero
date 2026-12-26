<script lang="ts">
  /**
   * DirectStream — native adapters + config (redesign v2).
   * ALL DirectStream config lives here and ONLY here.
   */
  import AdminAppShell from '$lib/components/admin2/AdminAppShell.svelte';
  import { createOptimisticToggle } from '$lib/shared/optimistic-toggle.svelte';
  import { unwrapAction } from '$lib/shared/action-response';
  import { searchMovieboxSubject, movieboxSearchFailureReason } from '$lib/client/moviebox/search';
  import type { PageData, ActionData } from './$types';

  let { data, form }: { data: PageData; form: ActionData } = $props();

  const nativeAdapters = $derived([
    { name: 'Vidstream', key: 'vidstreamEnabled', enabled: data.dsConfig.vidstreamEnabled, meta: 'Direct adapter · per-language URLs' },
    { name: 'VidMovies', key: 'vidmoviesEnabled', enabled: data.dsConfig.vidmoviesEnabled, meta: 'Direct adapter · MP4' },
    { name: 'VidBox', key: 'vidboxEnabled', enabled: data.dsConfig.vidboxEnabled, meta: 'Direct adapter · MovieBox CDN' },
  ]);

  const enabledAdapters = $derived(nativeAdapters.filter(a => a.enabled).length);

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

  $effect(() => {
    for (const a of nativeAdapters) adapterToggle.init(a.key, a.enabled);
  });

  async function toggleAdapter(key: string) {
    const current = adapterToggle.states[key] ?? false;
    await adapterToggle.run(key, current, async () => {
      const form = new FormData();
      form.set('ds_vidstream_enabled', String(adapterToggle.states.vidstreamEnabled ?? data.dsConfig.vidstreamEnabled));
      form.set('ds_vidmovies_enabled', String(adapterToggle.states.vidmoviesEnabled ?? data.dsConfig.vidmoviesEnabled));
      form.set('ds_vidbox_enabled', String(adapterToggle.states.vidboxEnabled ?? data.dsConfig.vidboxEnabled));
      const res = await fetch('?/saveConfig', { method: 'POST', body: form });
      return unwrapAction(res);
    });
  }

  // ── Test a title (bottom panel) ────────────────────────────────────
  // Runs the REAL DirectStream resolution for ONE title, per adapter, and
  // reports each adapter's health + a playability probe of the first server
  // URL. Nothing is written to production state (no negative cache, no
  // health/cooldown, no Telegram alert, no GA event) — the endpoint calls
  // the member adapters directly.
  type TestProbe = {
    ok: boolean;
    httpStatus: number | null;
    contentType: string | null;
    isHlsManifest: boolean;
    hasExtInf: boolean;
    snippet: string;
    error: string | null;
  };
  type TestAdapterReport = {
    adapter: string;
    label: string;
    status: 'ok' | 'fail';
    errorCode: string | null;
    durationMs: number;
    servers: number;
    subtitles: number;
    protocol: string | null;
    firstServerHost: string | null;
    probe: TestProbe | null;
  };

  let testMediaType = $state<'movie' | 'series'>('movie');
  let testTmdbId = $state<number | null>(null);
  let testTitle = $state('');
  let testSeason = $state<number | null>(1);
  let testEpisode = $state<number | null>(1);
  let testAdapter = $state<'all' | 'vidstream' | 'vidmovies' | 'vidbox'>('all');
  let testRunning = $state(false);
  let testError = $state('');
  let testResults = $state<TestAdapterReport[]>([]);
  let testContentId = $state('');
  /** True when the CLIENT-SIDE VidBox search produced no subjectId. */
  let vidboxSearchFailed = $state(false);

  async function runTest() {
    if (testRunning) return;
    const tmdbId = Number(testTmdbId);
    if (!Number.isSafeInteger(tmdbId) || tmdbId <= 0) {
      testError = 'Enter a positive TMDB id (e.g. 693134 for Dune: Part Two).';
      return;
    }
    if (testMediaType === 'series' && (!Number(testSeason) || !Number(testEpisode))) {
      testError = 'A series test needs a season and an episode.';
      return;
    }
    testRunning = true;
    testError = '';
    testResults = [];
    vidboxSearchFailed = false;
    try {
      // VidBox (2026-12-27): the SERVER cannot search MovieBox (the mobile
      // BFF 403s datacenter IPs) — THIS browser (the admin's residential
      // IP) searches first and hands the subjectId to the test endpoint,
      // exactly like the real resolve. Fail-soft: a failed search only
      // skips VidBox (reported clearly below), never the whole test.
      const needsVidbox = testAdapter === 'vidbox' || testAdapter === 'all';
      let subjectId: string | null = null;
      if (needsVidbox) {
        const title = testTitle.trim();
        if (!title) {
          vidboxSearchFailed = true;
        } else {
          subjectId = await searchMovieboxSubject({ mediaType: testMediaType, tmdbId, title });
          vidboxSearchFailed = !subjectId;
        }
        if (vidboxSearchFailed && testAdapter === 'vidbox') {
          const why = movieboxSearchFailureReason();
          testError = `VidBox: search failed (no subjectId)${why ? ` — ${why}` : ''}. Enter the exact title and try again.`;
          return;
        }
      }
      const res = await fetch('/api/admin/directstream/test', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          mediaType: testMediaType,
          tmdbId,
          ...(testMediaType === 'series' ? { season: Number(testSeason), episode: Number(testEpisode) } : {}),
          ...(testAdapter !== 'all' ? { adapter: testAdapter } : {}),
          ...(subjectId ? { movieboxSubjectId: subjectId } : {}),
        }),
      });
      const body = await res.json();
      if (body?.ok && Array.isArray(body.results)) {
        testResults = body.results as TestAdapterReport[];
        testContentId = typeof body.contentId === 'string' ? body.contentId : '';
      } else {
        testError = body?.error ?? 'The test run failed.';
      }
    } catch {
      testError = 'Network error while running the test.';
    } finally {
      testRunning = false;
    }
  }

  function probeText(report: TestAdapterReport): string {
    const probe = report.probe;
    if (!probe) return '—';
    if (probe.error) return probe.error;
    if (probe.httpStatus === null) return 'no response';
    if (probe.isHlsManifest) return `manifest ${probe.httpStatus}`;
    if (probe.ok) return `${probe.httpStatus} · no #EXTM3U`;
    return String(probe.httpStatus);
  }

  function probeTitle(report: TestAdapterReport): string {
    const probe = report.probe;
    if (!probe) return '';
    const parts = [report.firstServerHost ?? '', probe.contentType ?? '', probe.snippet].filter(Boolean);
    return parts.join('\n');
  }

  /** The VidBox row's honest failure reason when the CLIENT search failed. */
  function vidboxNote(report: TestAdapterReport): string | null {
    if (report.adapter === 'vidbox' && vidboxSearchFailed) {
      const why = movieboxSearchFailureReason();
      return why ? `search failed — ${why}` : 'search failed (no subjectId)';
    }
    return null;
  }

  function errorCodeText(report: TestAdapterReport): string {
    return vidboxNote(report) ?? report.errorCode ?? '—';
  }

  const overallLine = $derived(
    testResults
      .map((report) => {
        const seconds = (report.durationMs / 1000).toFixed(1);
        const servers = `${report.servers} server${report.servers === 1 ? '' : 's'}`;
        const tail = report.status === 'ok' ? (report.probe?.httpStatus != null ? `manifest ${report.probe.httpStatus}` : '') : (vidboxNote(report) ?? report.errorCode ?? 'fail');
        return `${report.label}: ${report.status === 'ok' ? 'OK' : 'FAIL'} · ${seconds}s · ${servers}${tail ? ` · ${tail}` : ''}`;
      })
      .join(' · '),
  );
</script>

<svelte:head><title>DirectStream — Mavero Admin</title><meta name="robots" content="noindex,nofollow" /></svelte:head>

<AdminAppShell active="directstream">
  <div class="mav-page-bar">
    <p class="mav-lead">Mavero's native player: adapters and their config.</p>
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

  <!-- ── TEST A TITLE (bottom of the page, both tabs) ────────────────
       Real per-adapter resolution + a playability probe of the first
       server URL. A new source (VidBox) can be verified here before or
       without a full rollout — nothing is written to production state. -->
  <div class="mav-card test-card">
    <div class="mav-card-h">
      <div>
        <h2>Test a title</h2>
        <span class="mav-sub">Runs the real DirectStream resolution for ONE title, per adapter — with a playability probe of the first server URL. Writes nothing to production state.</span>
      </div>
      <button class="mav-run" onclick={runTest} disabled={testRunning}>
        {testRunning ? 'Resolving…' : 'Run test'}
      </button>
    </div>

    <div class="test-form">
      <label class="test-field">
        <span>Type</span>
        <select bind:value={testMediaType} disabled={testRunning}>
          <option value="movie">Movie</option>
          <option value="series">Series</option>
        </select>
      </label>
      <label class="test-field">
        <span>TMDB id</span>
        <input type="number" min="1" placeholder="693134" bind:value={testTmdbId} disabled={testRunning} />
      </label>
      <label class="test-field test-field-title">
        <span>Title · VidBox search</span>
        <input type="text" placeholder="Dune: Part Two" bind:value={testTitle} disabled={testRunning} />
      </label>
      {#if testMediaType === 'series'}
        <label class="test-field">
          <span>Season</span>
          <input type="number" min="1" bind:value={testSeason} disabled={testRunning} />
        </label>
        <label class="test-field">
          <span>Episode</span>
          <input type="number" min="1" bind:value={testEpisode} disabled={testRunning} />
        </label>
      {/if}
      <label class="test-field">
        <span>Adapter</span>
        <select bind:value={testAdapter} disabled={testRunning}>
          <option value="all">All</option>
          <option value="vidstream">Vidstream</option>
          <option value="vidmovies">VidMovies</option>
          <option value="vidbox">VidBox</option>
        </select>
      </label>
    </div>

    {#if testError}<div class="mav-error">{testError}</div>{/if}
    {#if vidboxSearchFailed && testAdapter === 'all' && !testError}
      <div class="mav-error">VidBox: search failed (no subjectId) — the client-side MovieBox search found nothing for “{testTitle.trim() || '—'}”{movieboxSearchFailureReason() ? ` (${movieboxSearchFailureReason()})` : ''}. The other adapters were still tested.</div>
    {/if}

    {#if testRunning}
      <div class="mav-empty">Resolving {testMediaType === 'series' ? `S${testSeason}E${testEpisode}` : 'movie'} · TMDB {testTmdbId} — this can take a few seconds per adapter…</div>
    {:else if testResults.length > 0}
      <div class="mav-overall">{overallLine}</div>
      <div class="mav-table-wrap">
        <table class="mav-table">
          <thead><tr><th>Adapter</th><th>status</th><th>ms</th><th>servers</th><th>subs</th><th>probe</th></tr></thead>
          <tbody>
            {#each testResults as report (report.adapter)}
              <tr>
                <td class="mav-mono">{report.label}</td>
                <td><span class="mav-chip" class:ok={report.status === 'ok'} class:mute={report.status !== 'ok'}>{report.status}</span></td>
                <td class={report.durationMs > 5000 ? 'mav-warn' : ''}>{report.durationMs} ms</td>
                <td>{report.servers}</td>
                <td>{report.subtitles}</td>
                <td>
                  {#if report.probe}
                    <span class="probe" class:probe-ok={report.probe.ok} title={probeTitle(report)}>{probeText(report)}</span>
                    {#if report.firstServerHost}<span class="probe-host">{report.firstServerHost}</span>{/if}
                  {:else}
                    <span class="mav-mono" class:mav-warn={!!vidboxNote(report)}>{errorCodeText(report)}</span>
                  {/if}
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
      {#if testContentId}<div class="test-meta">tested {testContentId}</div>{/if}
    {/if}
  </div>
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

  /* Test-a-title panel. */
  .test-card { margin-top: 14px; }
  .test-form { display: flex; gap: 10px; flex-wrap: wrap; margin-bottom: 12px; }
  .test-field { display: flex; flex-direction: column; gap: 4px; font-family: var(--a2-font-mono); font-size: 9.5px; letter-spacing: 0.08em; text-transform: uppercase; color: var(--a2-text-dim); }
  .test-field select, .test-field input { background: var(--a2-surface-3); border: 1px solid var(--a2-border); border-radius: 9px; color: var(--a2-text); font-size: 12.5px; padding: 7px 10px; min-width: 110px; }
  .test-field input:focus, .test-field select:focus { outline: none; border-color: var(--a2-cyan); }
  .test-field input[type="number"] { width: 110px; }
  .test-field-title input { min-width: 180px; }
  .mav-overall { font-size: 12.5px; font-weight: 600; padding: 10px 12px; border-radius: 11px; background: var(--a2-surface-1); border: 1px solid var(--a2-border); margin-bottom: 12px; overflow-wrap: anywhere; }
  .probe { font-family: var(--a2-font-mono); font-size: 11.5px; color: var(--a2-text); cursor: help; }
  .probe-ok { color: #6ee7b7; }
  .probe-host { display: block; font-family: var(--a2-font-mono); font-size: 10px; color: var(--a2-text-dim); margin-top: 2px; }
  .test-meta { font-family: var(--a2-font-mono); font-size: 10px; color: var(--a2-text-dim); margin-top: 8px; }
</style>
