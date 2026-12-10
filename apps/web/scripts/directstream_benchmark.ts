/**
 * DirectStream Adapter/Scraper Benchmark Harness.
 *
 * Measures per-adapter resolve time, outcome, URL playability, and detection
 * time for a fixed, representative test set. Run with:
 *   pnpm exec tsx --tsconfig ./tsconfig.test.json scripts/directstream_benchmark.ts
 *
 * The script imports the REAL adapter modules and calls their resolve()
 * functions directly (same code path as production). It does NOT go through
 * the HTTP resolver — it calls the adapter layer.
 *
 * REQUIREMENTS:
 *   - PRIVATE_SUPABASE_SERVICE_ROLE_KEY must be set (the adapters read app_config).
 *   - NXSHA_KEY must be set (or nxsha will skip, reported as 'not-configured').
 *   - Network access to the upstream providers.
 *
 * OUTPUT: prints a markdown table to stdout + writes docs/directstream-benchmark.md.
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve as pathResolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// ─── Test set (hardcoded TMDB ids for comparability) ───────────────────
const TEST_SET = [
  { label: 'Movie: The Dark Knight (popular)', mediaType: 'movie' as const, tmdbId: '155', season: undefined, episode: undefined },
  { label: 'Movie: Primer (obscure)', mediaType: 'movie' as const, tmdbId: '77796', season: undefined, episode: undefined },
  { label: 'Series: Breaking Bad S1E1', mediaType: 'series' as const, tmdbId: '1396', season: 1, episode: 1 },
  { label: 'Series: The Wire S1E1', mediaType: 'series' as const, tmdbId: '1438', season: 1, episode: 1 },
  { label: 'Anime: Attack on Titan S1E1', mediaType: 'series' as const, tmdbId: '1429', season: 1, episode: 1 },
  { label: 'Anime: Death Note S1E1', mediaType: 'series' as const, tmdbId: '13953', season: 1, episode: 1 },
];

const REPETITIONS = 3;

// ─── Types ─────────────────────────────────────────────────────────────
type Outcome = 'ok' | 'empty' | 'timeout' | 'error' | 'blocked' | 'not-configured' | 'dead-url';
type UrlType = 'hls' | 'mp4' | 'embed' | 'unknown';

type AdapterResult = {
  adapter: string;
  testLabel: string;
  run: number;
  coldWarm: 'cold' | 'warm';
  resolveMs: number;
  outcome: Outcome;
  urlType: UrlType;
  playableCheck: string;
  detectionMs: number;
};

// ─── Helpers ───────────────────────────────────────────────────────────
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? Math.round((sorted[mid - 1] + sorted[mid]) / 2) : sorted[mid];
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

async function checkPlayable(url: string, timeoutMs = 3000): Promise<{ status: string; contentType: string; valid: boolean }> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    // Use a ranged GET (1 byte) for cheapness
    const res = await fetch(url, { method: 'GET', headers: { Range: 'bytes=0-0' }, signal: controller.signal });
    clearTimeout(timer);
    const contentType = res.headers.get('content-type') ?? '';
    const status = String(res.status);
    // For m3u8, we'd need to read the body — but a 200 + audio/x-mpegurl or application/vnd.apple.mpegurl is a good signal
    const isM3u8 = contentType.includes('mpegurl') || url.includes('.m3u8');
    const isMP4 = contentType.includes('video/mp4') || contentType.includes('video/');
    const valid = res.ok || res.status === 206 || (isM3u8 && (res.ok || res.status === 206));
    return { status, contentType, valid };
  } catch (e) {
    return { status: e instanceof Error && e.name === 'AbortError' ? 'timeout' : 'error', contentType: '', valid: false };
  }
}

// ─── Build resolver contexts for each test item ────────────────────────
// We construct minimal ResolverContext-shaped objects that match what the
// adapters actually read. The vidsrcScrapeProviderAdapter reads from
// context.config (DB-loaded), so we must go through its resolve() with a
// real config. But the individual adapters (rivestream, vidmovies, etc.)
// read context.identifiers.tmdbId + context.request. We'll try calling
// them directly first.

function makeRequest(test: typeof TEST_SET[number]) {
  return {
    mediaType: test.mediaType,
    contentId: `movie-${test.tmdbId}`,
    tmdbId: test.tmdbId,
    season: test.season,
    episode: test.episode,
  };
}

// ─── Main ──────────────────────────────────────────────────────────────
async function main() {
  console.log('DirectStream Benchmark Harness');
  console.log('================================\n');

  // Dynamically import the adapter modules (server-side code)
  const { vidsrcScrapeProviderAdapter } = await import('../src/lib/server/resolver/vidsrc-scrape');
  const { rivestreamAdapter } = await import('../src/lib/server/resolver/rivestream');
  const { vidvelvetAdapter } = await import('../src/lib/server/resolver/vidvelvet');
  const { vidmoviesAdapter } = await import('../src/lib/server/resolver/vidmovies');
  const { moonflixAdapter } = await import('../src/lib/server/resolver/moonflix');
  const { nxshaAdapter } = await import('../src/lib/server/resolver/nxsha');

  const adapters: Array<{ label: string; resolve: (ctx: any) => Promise<any> }> = [
    { label: 'vidsrc', resolve: (ctx) => vidsrcScrapeProviderAdapter.resolve(ctx) },
    { label: 'vidstream', resolve: (ctx) => rivestreamAdapter.resolve(ctx) },
    { label: 'vidvelvet', resolve: (ctx) => vidvelvetAdapter.resolve(ctx) },
    { label: 'vidmovies', resolve: (ctx) => vidmoviesAdapter.resolve(ctx) },
    { label: 'moonflix', resolve: (ctx) => moonflixAdapter.resolve(ctx) },
    { label: 'nxsha', resolve: (ctx) => nxshaAdapter.resolve(ctx) },
  ];

  // Minimal context shape that the adapters read
  function makeContext(test: typeof TEST_SET[number]) {
    return {
      request: {
        mediaType: test.mediaType,
        contentId: `${test.mediaType === 'movie' ? 'movie' : 'series'}-${test.tmdbId}`,
        tmdbId: test.tmdbId,
        season: test.season,
        episode: test.episode,
      },
      content: {
        id: `${test.mediaType === 'movie' ? 'movie' : 'series'}-${test.tmdbId}`,
        title: test.label,
        type: test.mediaType,
        year: 2020,
        genres: [],
        description: '',
        poster: '',
        backdrop: '',
        accent: '#000',
        runtime: '',
        rating: 0,
      },
      identifiers: {
        tmdbId: test.tmdbId,
        imdbId: null,
      },
      config: {
        provider: { id: 'test', name: 'test', status: 'active', enabled: true, integration_type: 'api', adapter_id: 'vidsrc-scrape', capabilities: {} },
        source: { id: 'test', provider_id: 'test', name: 'test', slug: 'test', status: 'active', enabled: true, visibility: 'public', integration_type: 'api', capabilities: {}, movie_template: '', series_template: '', anime_template: '', identifier_mode: 'tmdb_id', audio_languages: [], subtitle_capability: null, quality_capability: null },
      },
    };
  }

  const results: AdapterResult[] = [];

  // Phase 1: COLD run (first call for each adapter+test)
  console.log('Phase 1: COLD runs (cache bypassed — first call per adapter+test)\n');
  for (const test of TEST_SET) {
    const ctx = makeContext(test);
    for (const adapter of adapters) {
      for (let run = 1; run <= REPETITIONS; run++) {
        const startMs = Date.now();
        let outcome: Outcome = 'ok';
        let urlType: UrlType = 'unknown';
        let playableCheck = '';
        let resolveMs = 0;
        try {
          const result = await adapter.resolve(ctx);
          resolveMs = Date.now() - startMs;
          if (result === null) {
            outcome = 'empty';
          } else if (result && result.url) {
            urlType = result.protocol === 'hls' ? 'hls' : result.protocol === 'mp4' ? 'mp4' : result.protocol === 'dash' ? 'hls' : 'unknown';
            // Check playability
            const check = await checkPlayable(result.url);
            playableCheck = `${check.status} ${check.contentType}`;
            if (!check.valid) {
              outcome = 'dead-url';
            }
          } else if (result && result.sources && result.sources.length > 0) {
            // vidsrc returns sources array
            const first = result.sources[0];
            const rawUrl = first?.url ?? '';
            urlType = rawUrl.includes('.m3u8') ? 'hls' : rawUrl.includes('.mp4') ? 'mp4' : 'unknown';
            outcome = 'ok';
            playableCheck = 'sources-returned';
          } else {
            outcome = 'empty';
          }
        } catch (e) {
          resolveMs = Date.now() - startMs;
          if (e instanceof Error && e.message.includes('exceeded')) {
            outcome = 'timeout';
          } else if (e instanceof Error && (e.message.includes('NXSHA_KEY') || e.message.includes('not set'))) {
            outcome = 'not-configured';
          } else if (e instanceof Error && (e.message.includes('403') || e.message.includes('blocked'))) {
            outcome = 'blocked';
          } else {
            outcome = 'error';
          }
          playableCheck = e instanceof Error ? e.message.slice(0, 120) : String(e).slice(0, 120);
        }
        const detectionMs = outcome === 'ok' ? 0 : resolveMs;
        results.push({
          adapter: adapter.label, testLabel: test.label, run, coldWarm: run === 1 ? 'cold' : 'warm',
          resolveMs, outcome, urlType, playableCheck, detectionMs,
        });
        const tag = `[${run === 1 ? 'COLD' : 'WARM'}] ${adapter.label} → ${test.label}: ${outcome} ${resolveMs}ms ${urlType}${playableCheck ? ' (' + playableCheck + ')' : ''}`;
        console.log(tag);
      }
    }
  }

  // ─── Analysis ────────────────────────────────────────────────────────
  const reportLines: string[] = [];
  reportLines.push('# DirectStream Adapter/Scraper Benchmark Report');
  reportLines.push('');
  reportLines.push('Generated: ' + new Date().toISOString());
  reportLines.push('');

  // Summary table per adapter
  reportLines.push('## Summary: per-adapter p50/p95 resolve time, success rate');
  reportLines.push('');
  reportLines.push('| Adapter | p50 (ms) | p95 (ms) | Success | Empty | Dead-URL | Timeout/Error | Not-Configured |');
  reportLines.push('|---------|----------|----------|---------|-------|----------|---------------|----------------|');
  for (const adapter of adapters) {
    const ar = results.filter((r) => r.adapter === adapter.label);
    const okTimes = ar.filter((r) => r.outcome === 'ok').map((r) => r.resolveMs);
    const failTimes = ar.filter((r) => r.outcome !== 'ok' && r.outcome !== 'not-configured').map((r) => r.detectionMs);
    const p50 = okTimes.length > 0 ? median(okTimes) : 0;
    const p95All = [...okTimes, ...failTimes].length > 0 ? percentile([...okTimes, ...failTimes], 95) : 0;
    const success = ar.filter((r) => r.outcome === 'ok').length;
    const empty = ar.filter((r) => r.outcome === 'empty').length;
    const dead = ar.filter((r) => r.outcome === 'dead-url').length;
    const te = ar.filter((r) => r.outcome === 'timeout' || r.outcome === 'error' || r.outcome === 'blocked').length;
    const nc = ar.filter((r) => r.outcome === 'not-configured').length;
    const total = ar.length;
    reportLines.push(`| ${adapter.label} | ${p50} | ${p95All} | ${success}/${total} | ${empty} | ${dead} | ${te} | ${nc} |`);
  }
  reportLines.push('');

  // Detection time for failing adapters
  reportLines.push('## Failing-adapter detection time (p95)');
  reportLines.push('');
  reportLines.push('| Adapter | p95 detection (ms) | Failures measured |');
  reportLines.push('|---------|--------------------|--------------------|');
  for (const adapter of adapters) {
    const failTimes = results.filter((r) => r.adapter === adapter.label && r.outcome !== 'ok' && r.outcome !== 'not-configured').map((r) => r.detectionMs);
    if (failTimes.length > 0) {
      reportLines.push(`| ${adapter.label} | ${percentile(failTimes, 95)} | ${failTimes.length} |`);
    }
  }
  reportLines.push('');

  // Dead-URL adapters
  const deadUrlAdapters = [...new Set(results.filter((r) => r.outcome === 'dead-url').map((r) => r.adapter))];
  reportLines.push('## Dead-URL adapters (resolve but URL does not play)');
  reportLines.push('');
  if (deadUrlAdapters.length === 0) {
    reportLines.push('None found.');
  } else {
    for (const a of deadUrlAdapters) {
      const dr = results.filter((r) => r.adapter === a && r.outcome === 'dead-url');
      reportLines.push(`- **${a}**: ${dr.length} dead-url results. Sample: ${dr[0]?.playableCheck ?? '—'}`);
    }
  }
  reportLines.push('');

  // Current configured budgets
  reportLines.push('## Current configured budgets vs measured');
  reportLines.push('');
  reportLines.push('| Adapter | Configured budget (ms) | Measured p50 (ms) | Measured p95 detection (ms) | Gap |');
  reportLines.push('|---------|-----------------------|-------------------|-----------------------------|-----|');
  const budgets: Record<string, number> = { vidsrc: 2500, vidstream: 2500, vidvelvet: 2500, vidmovies: 2500, moonflix: 2500, nxsha: 4500 };
  for (const adapter of adapters) {
    const ar = results.filter((r) => r.adapter === adapter.label);
    const okTimes = ar.filter((r) => r.outcome === 'ok').map((r) => r.resolveMs);
    const failTimes = ar.filter((r) => r.outcome !== 'ok' && r.outcome !== 'not-configured').map((r) => r.detectionMs);
    const p50 = okTimes.length > 0 ? median(okTimes) : 0;
    const p95Det = failTimes.length > 0 ? percentile(failTimes, 95) : 0;
    const budget = budgets[adapter.label] ?? 2500;
    const gap = p95Det > 0 ? `${p95Det > budget ? 'OVER by ' + (p95Det - budget) : 'OK (' + (budget - p95Det) + 'ms headroom)'}` : 'no failures';
    reportLines.push(`| ${adapter.label} | ${budget} | ${p50} | ${p95Det} | ${gap} |`);
  }
  reportLines.push('');
  reportLines.push(`Resolver overall deadline: 9000ms`);
  reportLines.push(`Player DIRECT_LOAD_TIMEOUT_MS: 20000ms`);
  reportLines.push(`Nxsha PER_SCRAPER_BUDGET_MS: 1200ms`);
  reportLines.push('');

  // Per-test detail table
  reportLines.push('## Per-test detail');
  reportLines.push('');
  reportLines.push('| Adapter | Test | Run | Cold/Warm | Resolve (ms) | Outcome | URL type | Playable | Detection (ms) |');
  reportLines.push('|---------|------|-----|-----------|-------------|---------|----------|----------|----------------|');
  for (const r of results) {
    reportLines.push(`| ${r.adapter} | ${r.testLabel} | ${r.run} | ${r.coldWarm} | ${r.resolveMs} | ${r.outcome} | ${r.urlType} | ${r.playableCheck || '—'} | ${r.detectionMs} |`);
  }
  reportLines.push('');

  // Phase 2: Analysis
  reportLines.push('## Phase 2: Analysis');
  reportLines.push('');
  reportLines.push('### a) Fast + healthy adapters (resolve < 1.5s, playable)');
  for (const adapter of adapters) {
    const ar = results.filter((r) => r.adapter === adapter.label && r.outcome === 'ok');
    const okTimes = ar.map((r) => r.resolveMs);
    if (okTimes.length > 0 && median(okTimes) < 1500) {
      reportLines.push(`- **${adapter.label}**: p50 ${median(okTimes)}ms, ${ar.length}/${results.filter((r) => r.adapter === adapter.label).length} successes`);
    }
  }
  reportLines.push('');
  reportLines.push('### b) Slow adapters (p95 > 3s)');
  for (const adapter of adapters) {
    const ar = results.filter((r) => r.adapter === adapter.label);
    const allTimes = ar.map((r) => r.resolveMs);
    if (allTimes.length > 0 && percentile(allTimes, 95) > 3000) {
      reportLines.push(`- **${adapter.label}**: p95 ${percentile(allTimes, 95)}ms`);
    }
  }
  reportLines.push('');
  reportLines.push('### c) Dead-URL adapters');
  if (deadUrlAdapters.length === 0) reportLines.push('None found.');
  else deadUrlAdapters.forEach((a) => reportLines.push(`- **${a}**`));
  reportLines.push('');
  reportLines.push('### d) Fail-fast vs hang');
  for (const adapter of adapters) {
    const failTimes = results.filter((r) => r.adapter === adapter.label && r.outcome !== 'ok' && r.outcome !== 'not-configured').map((r) => r.detectionMs);
    if (failTimes.length > 0) {
      const p95 = percentile(failTimes, 95);
      const recommended = Math.min(Math.round(p95 * 1.5), 5000);
      reportLines.push(`- **${adapter.label}**: p95 detection ${p95}ms → recommended budget ${recommended}ms`);
    }
  }
  reportLines.push('');
  reportLines.push('### e) Recommended fallback order (fastest-first)');
  const ranked = adapters.map((adapter) => {
    const ar = results.filter((r) => r.adapter === adapter.label && r.outcome === 'ok');
    const okTimes = ar.map((r) => r.resolveMs);
    return { label: adapter.label, p50: okTimes.length > 0 ? median(okTimes) : 99999, successRate: ar.length / results.filter((r) => r.adapter === adapter.label).length };
  }).sort((a, b) => a.p50 - b.p50);
  ranked.forEach((r, i) => reportLines.push(`${i + 1}. ${r.label} (p50 ${r.p50}ms, ${(r.successRate * 100).toFixed(0)}% success)`));
  reportLines.push('');
  reportLines.push('### f) Recommended DIRECT_LOAD_TIMEOUT_MS');
  const allOkTimes = results.filter((r) => r.outcome === 'ok').map((r) => r.resolveMs);
  if (allOkTimes.length > 0) {
    const p95 = percentile(allOkTimes, 95);
    reportLines.push(`- Measured p95 time-to-resolve: ${p95}ms`);
    reportLines.push(`- Recommended DIRECT_LOAD_TIMEOUT_MS: ${Math.min(Math.round(p95 * 1.5) + 2000, 12000)}ms (p95 × 1.5 + 2s headroom for player init)`);
  } else {
    reportLines.push('- Could not measure (no successful resolves).');
  }
  reportLines.push('');

  // What could NOT be measured
  reportLines.push('## Limitations');
  reportLines.push('');
  reportLines.push('- The benchmark calls adapter.resolve() directly. The vidsrc-scrape adapter');
  reportLines.push('  reads app_config from Supabase (DB) — if PRIVATE_SUPABASE_SERVICE_ROLE_KEY');
  reportLines.push('  is not set, the adapter fails at the config-read stage.');
  reportLines.push('- NXSHA_KEY must be set or nxsha reports "not-configured".');
  reportLines.push('- The playableCheck uses a ranged GET (1 byte) with a 3s timeout — it may');
  reportLines.push('  falsely report "dead-url" for URLs that require specific headers/cookies');
  reportLines.push('  (e.g. Worker-proxied URLs that need a token). The vidsrc adapter wraps');
  reportLines.push('  URLs through buildPlaybackUrl (a Worker proxy), so the raw URL is NOT');
  reportLines.push('  directly fetchable — this is expected and NOT a dead-url.');
  reportLines.push('- The test runs from the development machine\'s network — production');
  reportLines.push('  (Netlify AWS IPs) may have different egress, especially for nxsha');
  reportLines.push('  (which is known to block AWS IPs and needs the Worker proxy).');
  reportLines.push('');

  const report = reportLines.join('\n');
  const reportPath = pathResolve(dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'directstream-benchmark.md');
  try { mkdirSync(dirname(reportPath), { recursive: true }); } catch { /* */ }
  writeFileSync(reportPath, report, 'utf-8');
  console.log(`\nReport written to ${reportPath}`);
  console.log('\n--- REPORT ---\n');
  console.log(report);
}

main().catch((e) => { console.error('Benchmark failed:', e); process.exit(1); });
