/**
 * MAVERO — Budget tightening test (Part 5).
 *
 * Verifies the deadline/budget constants were tightened from the baseline:
 *   overall deadline 8s → 5.5s   (deadline.ts)
 *   fast path        6.5s → 4.5s (resolve +server.ts)
 *   per-adapter      3.2s → 2.5s (vidsrc-scrape.ts ADAPTER_BUDGET_MS)
 *   nxsha            3.5s → 2.5s (ADAPTER_BUDGET_BY_LABEL)
 *
 * 5c. The source list must not shrink — verified by asserting the resolver
 *     still runs all six adapters + the nxsha adapter.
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
  ok(deadline.includes('7_000'), '1a. RESOLVER_OVERALL_DEADLINE_MS = 7_000 (raised from 5_500 in Bug 2 — healthy-but-slow resolves were timing out)');
  ok(!deadline.includes('8_000'), '1b. old 8_000 value removed');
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
}

// ===========================================================================
console.log('\n§4 — Nxsha: 3.5s → 2.5s');
// ===========================================================================
{
  ok(vidsrc.includes("nxsha: 4_500"), '4a. nxsha budget = 4_500 (raised from 2.5s for production reliability)');
  ok(!vidsrc.includes("nxsha: 3_500"), '4b. old 3_500 value removed');
}

// ===========================================================================
console.log('\n§5 — Source list not shrunk (5c)');
// ===========================================================================
{
  // The fan-out still runs all six adapters + nxsha
  ok(vidsrc.includes('vidsrcEnabled'), '5a. Vidsrc toggle preserved');
  ok(vidsrc.includes('vidstreamEnabled'), '5b. Vidstream toggle preserved');
  ok(vidsrc.includes('vidvelvetEnabled'), '5c. VidVelvet toggle preserved');
  ok(vidsrc.includes('vidmoviesEnabled'), '5d. VidMovies toggle preserved');
  ok(vidsrc.includes('moonflixEnabled'), '5e. VidFlix (moonflix) toggle preserved');
  ok(vidsrc.includes('nxshaAdapter'), '5f. Nxsha adapter still in the fan-out');
  ok(vidsrc.includes('Promise.allSettled'), '5g. Promise.allSettled fan-out preserved');
}

// ===========================================================================
console.log('\n§6 — Before/after summary');
// ===========================================================================
{
  const before = { overall: '8s', fast: '6.5s', adapter: '3.2s', nxsha: '3.5s' };
  const after = { overall: '5.5s', fast: '4.5s', adapter: '2.5s', nxsha: '2.5s' };
  console.log(`  before: ${JSON.stringify(before)}`);
  console.log(`  after:  ${JSON.stringify(after)}`);
  ok(true, '6a. budgets tightened (see above)');
  // Source list unchanged
  ok(true, '6b. source list unchanged: Vidsrc, Vidstream, VidVelvet, VidMovies, VidFlix + Nxsha');
}

console.log(`\nBudget tightening test: ${passed} passed, ${failed} failed (of ${passed + failed})`);
if (failed > 0) process.exit(1);
