// Part A — Telegram bot fake failure prevention (2026-12).
//
// Proven cause: three polluters inflated the resolve failure-rate metric:
//   1. The warm endpoint (/api/internal/warm) fetches /api/playback/resolve
//      without a distinguishing header — its outcome is counted like a user play.
//   2. The DetailPage on-mount prefetch fires a resolve and aborts it on
//      navigation away — aborted resolves are counted as failures.
//   3. The retry ladder records 'fail' for the first attempt even when the
//      retry immediately succeeds.
//
// Fix: prefetch/warm send headers (x-mavero-prefetch/x-mavero-warm); the
// resolve route skips recordResolveOutcome for either header, for aborted
// requests, and for 4xx outcomes. MIN_SAMPLES raised 10→20. The excluded
// count is reported in the alert text.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = resolve(fileURLToPath(import.meta.url), '../..');
const read = (p: string) => readFileSync(resolve(root, p), 'utf-8');

const metrics = read('src/lib/server/alerts/metrics.ts');
const resolveRoute = read('src/routes/api/playback/resolve/+server.ts');
const warmRoute = read('src/routes/api/internal/warm/+server.ts');
const detailPage = read('src/lib/components/DetailPage.svelte');

let checks = 0;
function ok(condition: unknown, label: string) { assert.ok(condition, label); checks += 1; }

console.log('\n§1 — warm + prefetch send distinguishing headers');
{
  ok(warmRoute.includes("'x-mavero-warm': '1'"), '1a. warm endpoint sends x-mavero-warm: 1');
  ok(detailPage.includes("'x-mavero-prefetch': '1'"), '1b. DetailPage prefetch sends x-mavero-prefetch: 1');
}

console.log('\n§2 — resolve route skips counting for prefetch/warm/abort/4xx');
{
  ok(resolveRoute.includes("isPrefetch = request.headers.get('x-mavero-prefetch')"), '2a. resolve route reads x-mavero-prefetch');
  ok(resolveRoute.includes("isWarm = request.headers.get('x-mavero-warm')"), '2b. resolve route reads x-mavero-warm');
  ok(resolveRoute.includes('isInternalProbe = isPrefetch || isWarm'), '2c. isInternalProbe = isPrefetch || isWarm');
  // On success: internal probes → recordResolveExcluded (not 'ok').
  ok(resolveRoute.includes('if (isInternalProbe) void recordResolveExcluded();'), '2d. success path: internal probes record excluded (not ok)');
  ok(resolveRoute.includes('else void recordResolveOutcome(\'ok\')'), '2e. success path: genuine plays record ok');
  // On failure: internal probes + abort + 4xx → excluded (not 'fail').
  ok(resolveRoute.includes('const isAborted'), '2f. failure path: checks request.signal.aborted');
  ok(resolveRoute.includes('const isClientError = resolverError.status >= 400 && resolverError.status < 500'), '2g. failure path: checks 4xx (client errors)');
  ok(resolveRoute.includes('if (isInternalProbe || isAborted || isClientError)'), '2h. failure path: excluded when internal/aborted/4xx');
  ok(resolveRoute.includes('void recordResolveExcluded();'), '2i. failure path: excluded → recordResolveExcluded');
  ok(resolveRoute.includes("else {\n      void recordResolveOutcome('fail')"), '2j. failure path: genuine failures still record fail');
}

console.log('\n§3 — MIN_SAMPLES raised + excluded count in alert');
{
  ok(metrics.includes('const MIN_SAMPLES = 20;'), '3a. MIN_SAMPLES raised from 10 to 20');
  ok(metrics.includes('recordResolveExcluded'), '3b. recordResolveExcluded exported');
  ok(metrics.includes('getCounter(`${key}:excluded`)'), '3c. alert reads the excluded counter');
  ok(metrics.includes('(excluded ${excluded} prefetch/warm)'), '3d. alert text includes "excluded N prefetch/warm"');
  // The dedupe (once per window) is preserved.
  ok(metrics.includes('failrate:${key}'), '3e. once-per-window dedupe preserved (sendAlert dedupe key)');
}

console.log(`\nplayer_monitor_false_positives_test: ${checks} checks passed`);
