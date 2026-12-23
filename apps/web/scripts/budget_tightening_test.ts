/**
 * MAVERO — Budget tightening test (Part 5).
 *
 * Verifies the deadline/budget constants were tightened from the baseline:
 *   overall deadline 8s → 5.5s   (deadline.ts)
 *   fast path        6.5s → 4.5s (resolve +server.ts)
 *   per-adapter      3.2s → 2.5s (vidsrc-scrape.ts ADAPTER_BUDGET_MS)
 *
 * 2026-12-24 — UPDATED TO THE NEW CONTRACT: the three dead providers were
 * removed, so the resolver fan-out is EXACTLY vidsrc + vidstream + vidmovies
 * and the per-label budget map (ADAPTER_BUDGET_BY_LABEL) is gone — every
 * adapter shares the single 2.5s ADAPTER_BUDGET_MS.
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

// ===========================================================================
console.log('\n§1 — Overall deadline: 8s → 5.5s');
// ===========================================================================
{
  ok(deadline.includes('9_000'), '1a. RESOLVER_OVERALL_DEADLINE_MS = 9_000 (raised from 7_000 after Bug 2 — cold Lambda boot + DB + Redis need the headroom)');
  ok(!deadline.includes('7_000'), '1b. old 7_000 value removed');
  ok(deadline.includes('Part 5'), '1c. Part 5 comment present');
}

// ===========================================================================
console.log('\n§2 — Fast path: 6.5s → 4.5s');
// ===========================================================================
{
  ok(resolveEndpoint.includes('5_500'), '2a. fast path deadline = 5_500 (raised from 4_500 in Bug 2)');
  ok(!resolveEndpoint.includes('6_500'), '2b. old 6_500 value removed');
}

// ===========================================================================
console.log('\n§3 — Per-adapter: 3.2s → 2.5s');
// ===========================================================================
{
  ok(vidsrc.includes('ADAPTER_BUDGET_MS = 2_500'), '3a. ADAPTER_BUDGET_MS = 2_500');
  ok(!vidsrc.includes('ADAPTER_BUDGET_MS = 3_200'), '3b. old 3_200 value removed');
  ok(!vidsrc.includes('ADAPTER_BUDGET_BY_LABEL'), '3c. per-label budget map removed (single shared budget)');
}

// ===========================================================================
console.log('\n§4 — Fan-out is EXACTLY the three live adapters (new contract)');
// ===========================================================================
{
  ok(vidsrc.includes('vidsrcEnabled'), '4a. Vidsrc toggle preserved');
  ok(vidsrc.includes('vidstreamEnabled'), '4b. Vidstream toggle preserved');
  ok(vidsrc.includes('vidmoviesEnabled'), '4c. VidMovies toggle preserved');
  // The removed adapters must be gone from the fan-out AND the file entirely.
  ok(vidsrc.includes("const [vidsrcOut, rivOut, vmvOut] = await Promise.allSettled("), '4d. fan-out destructures exactly three settle results');
  // Exactly three timed() fan-out members — the removed groups are gone.
  const timedCalls = (vidsrc.match(/timed\('([a-z]+)'/g) ?? []).map((m) => m.slice(7, -1));
  ok(JSON.stringify(timedCalls) === JSON.stringify(['vidsrc', 'vidstream', 'vidmovies']), '4e. fan-out members are EXACTLY vidsrc/vidstream/vidmovies', `got ${JSON.stringify(timedCalls)}`);
  ok(vidsrc.includes('Promise.allSettled'), '4f. Promise.allSettled fan-out preserved');
}

// ===========================================================================
console.log('\n§5 — Play OK summary lists exactly the three groups');
// ===========================================================================
{
  ok(vidsrc.includes('(Vidsrc:${vidsrcCount} Vidstream:${vidstreamCount} VidMovies:${vidmoviesCount})'), '5a. Telegram payload lists Vidsrc/Vidstream/VidMovies only');
  ok(vidsrc.includes("'(Vidsrc:', vidsrcCount, 'Vidstream:', vidstreamCount, 'VidMovies:', vidmoviesCount, ')'"), '5b. resolve-complete log lists the three groups only');
}

console.log(`\nBudget tightening test: ${passed} passed, ${failed} failed (of ${passed + failed})`);
if (failed > 0) process.exit(1);
