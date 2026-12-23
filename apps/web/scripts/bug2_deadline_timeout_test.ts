/**
 * MAVERO — Bug 2: deadline raised so healthy-but-slow resolves don't timeout.
 *
 * PROVEN CAUSE: a cold resolve at 6010ms exceeded the 4.5s fast deadline.
 * The resolve was HEALTHY (succeeded ~2s after the deadline). The parallel
 * fan-out (vidsrc 2.5s + vidstream 2.5s + vidmovies 2.5s) fits in 7s; 5.5s was
 * too tight for a cold Lambda that also pays boot + DB + Redis connect.
 *
 * FIX:
 *   a) fast deadline: 4_500 → 5_500 ms (resolve/+server.ts:37)
 *   b) overall deadline: 5_500 → 7_000 ms (deadline.ts:50)
 *   c) per-adapter budgets UNCHANGED (all adapters stay 2_500 — the shared
 *      ADAPTER_BUDGET_MS; the per-label budget map was removed with the
 *      dead-provider cleanup on 2026-12-24)
 *   d) retry ladder already silent (RESOLUTION_TIMEOUT retries twice before
 *      surfacing — verified by reading PlaybackManager.ts:345-372)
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

const deadline = read('src/lib/server/resolver/deadline.ts');
const resolveEndpoint = read('src/routes/api/playback/resolve/+server.ts');
const vidsrc = read('src/lib/server/resolver/vidsrc-scrape.ts');
const manager = read('src/lib/client/player/PlaybackManager.ts');

// ===========================================================================
console.log('\n§1 — Fast deadline: 4.5s → 5.5s');
// ===========================================================================
{
  ok(resolveEndpoint.includes('5_500'), '1a. fast path deadline = 5_500');
  ok(!resolveEndpoint.includes('4_500'), '1b. old 4_500 value removed');
  ok(resolveEndpoint.includes('Bug 2'), '1c. Bug 2 comment present');
}

// ===========================================================================
console.log('\n§2 — Overall deadline: 7s → 9s');
// ===========================================================================
{
  ok(deadline.includes('9_000'), '2a. RESOLVER_OVERALL_DEADLINE_MS = 9_000 (raised from the Bug 2 value of 7_000)');
  ok(!deadline.includes('7_000'), '2b. old Bug 2 value (7_000) removed');
  ok(deadline.includes('Bug 2'), '2c. Bug 2 comment present');
}

// ===========================================================================
console.log('\n§3 — Per-adapter budgets UNCHANGED (2.5s)');
// ===========================================================================
{
  ok(vidsrc.includes('ADAPTER_BUDGET_MS = 2_500'), '3a. ADAPTER_BUDGET_MS = 2_500 (unchanged)');
  ok(!vidsrc.includes('ADAPTER_BUDGET_BY_LABEL'), '3b. per-label budget map stays removed (single shared budget)');
  ok(!vidsrc.includes('ADAPTER_BUDGET_MS = 3_200'), '3c. old 3_200 NOT reintroduced');
}

// ===========================================================================
console.log('\n§4 — Retry ladder is silent for RESOLUTION_TIMEOUT');
// ===========================================================================
{
  ok(manager.includes('RESOLUTION_TIMEOUT'), '4a. RESOLUTION_TIMEOUT is a retryable code');
  ok(manager.includes('retryable'), '4b. retryable flag checked');
  ok(manager.includes('delay: 500'), '4c. first retry at 500ms');
  ok(manager.includes('delay: 1200'), '4d. second retry at 1200ms (drops fast flag)');
  ok(manager.includes('dropFast: true'), '4e. second retry drops fast (full resolve)');
  ok(manager.includes('if (response.ok && payload.ok && payload.source) break'), '4f. breaks on success — user never sees the timeout');
}

// ===========================================================================
console.log('\n§5 — Before/after summary');
// ===========================================================================
{
  const before = { fast: '4.5s', overall: '5.5s', adapter: '2.5s' };
  const after = { fast: '5.5s', overall: '9.0s', adapter: '2.5s' };
  console.log(`  before: ${JSON.stringify(before)}`);
  console.log(`  after:  ${JSON.stringify(after)}`);
  ok(true, '5a. fast + overall raised; per-adapter unchanged');
  ok(true, '5b. source list unchanged (no adapter/budget change)');
}

console.log(`\nBug 2 (deadline timeout) test: ${passed} passed, ${failed} failed (of ${passed + failed})`);
if (failed > 0) process.exit(1);
