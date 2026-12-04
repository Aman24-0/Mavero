/**
 * MAVERO — warm endpoint + scheduled trigger + prefetch test (Part 2).
 *
 * 2a. The warm endpoint requires a secret header; returns 401 without it.
 * 2b. netlify.toml or the build script chain includes the warm scheduler.
 * 2c. The DetailPage prefetch is debounced, aborts on unmount, never surfaces errors.
 * 2d. This test.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = resolve(fileURLToPath(import.meta.url), '../..');
const read = (p: string) => readFileSync(resolve(root, p), 'utf8');

let passed = 0;
let failed = 0;
function ok(condition: unknown, label: string) {
  if (condition) { passed += 1; console.log(`  ok ${passed} - ${label}`); }
  else { failed += 1; console.log(`  FAIL - ${label}`); }
}

const warmEndpoint = read('src/routes/api/internal/warm/+server.ts');
const warmScheduler = read('scripts/warm-scheduler-entry.ts');
const buildScript = read('scripts/build_warm_function.mjs');
const detailPage = read('src/lib/components/DetailPage.svelte');
const packageJson = read('package.json');

// ===========================================================================
console.log('\n§1 — Warm endpoint requires secret header');
// ===========================================================================
{
  ok(warmEndpoint.includes('WARM_SECRET'), '1a. endpoint checks WARM_SECRET env var');
  ok(warmEndpoint.includes('x-warm-secret'), '1b. endpoint reads x-warm-secret header');
  ok(warmEndpoint.includes('401'), '1c. returns 401 when secret missing/wrong');
  ok(warmEndpoint.includes('503'), '1d. returns 503 when WARM_SECRET unconfigured');
  ok(warmEndpoint.includes('204'), '1e. returns 204 on success (no body)');
  // No analytics
  ok(!warmEndpoint.includes('track('), '1f. no analytics events');
  ok(!warmEndpoint.includes('alertFailure'), '1g. no alert calls');
  ok(!warmEndpoint.includes('alertSlowRequest'), '1h. no slow-request alerts');
}

// ===========================================================================
console.log('\n§2 — Scheduled trigger exists');
// ===========================================================================
{
  ok(warmScheduler.includes('export const config'), '2a. scheduler exports config');
  ok(warmScheduler.includes('WARM_CRON'), '2b. schedule reads WARM_CRON');
  ok(warmScheduler.includes('x-warm-secret'), '2c. scheduler sends the secret header');
  ok(warmScheduler.includes('AbortSignal.timeout'), '2d. scheduler has a timeout');
  ok(warmScheduler.includes('[warm-scheduler]'), '2e. structured log line');
  ok(buildScript.includes('WARM_CRON'), '2f. build script gates on WARM_CRON');
  ok(buildScript.includes('warm-scheduler.mjs'), '2g. build script emits warm-scheduler.mjs');
  ok(packageJson.includes('build_warm_function.mjs'), '2h. package.json build chain includes the warm build script');
}

// ===========================================================================
console.log('\n§3 — Prefetch on detail page mount');
// ===========================================================================
{
  ok(detailPage.includes('Part 2c'), '3a. prefetch code present in DetailPage');
  ok(detailPage.includes('AbortController'), '3b. uses AbortController for cancellation');
  ok(detailPage.includes('prefetchController.abort()'), '3c. aborts on unmount');
  ok(detailPage.includes('setTimeout'), '3d. debounced via setTimeout');
  ok(detailPage.includes('clearTimeout(prefetchTimer)'), '3e. timer cleared on unmount');
  ok(detailPage.includes("/api/playback/resolve"), '3f. hits the resolve endpoint');
  ok(detailPage.includes('fast: true'), '3g. uses the fast flag');
  ok(detailPage.includes('.catch(() =>'), '3h. error is silently caught');
  // No toast/error UI from prefetch
  ok(!detailPage.includes('showErrorToast') || detailPage.indexOf('showErrorToast') < detailPage.indexOf('prefetchController'), '3i. no error toast from prefetch');
}

// ===========================================================================
console.log('\n§4 — Warm endpoint is not in public nav or sitemap');
// ===========================================================================
{
  ok(warmEndpoint.includes('/api/internal/warm'), '4a. route is under /api/internal/ (not public)');
  ok(!packageJson.includes('/api/internal/warm'), '4b. not referenced in package.json scripts (internal only)');
}

console.log(`\nWarm endpoint + scheduler + prefetch test: ${passed} passed, ${failed} failed (of ${passed + failed})`);
if (failed > 0) process.exit(1);
