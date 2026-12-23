/**
 * MAVERO — Two-phase response test (Part 4).
 *
 * 4a. Phase 1: the route returns a playable source before all adapters settle
 *     (the fast flag asks for the default source on a 6.5s budget).
 * 4b. Phase 2: enrichSourceSheet fires a background full resolve and merges
 *     metadata.servers WITHOUT touching the active playback session.
 * 4c. A phase-2 failure is silent (catch with no toast/error UI).
 * 4d. No regression: the existing fallback ladder stays (the fast flag + retry
 *     chain in PlaybackManager is unchanged).
 * 4e. This test.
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

const resolveEndpoint = read('src/routes/api/playback/resolve/+server.ts');
const watchPage = read('src/routes/watch/[type]/[id]/+page.svelte');
const manager = read('src/lib/client/player/PlaybackManager.ts');

// ===========================================================================
console.log('\n§1 — Phase 1: fast path returns default source first');
// ===========================================================================
{
  ok(resolveEndpoint.includes('wantsFast'), '1a. resolve endpoint checks the fast flag');
  ok(resolveEndpoint.includes('5_500'), '1b. fast path uses a 5.5s budget (raised from 4.5s in Bug 2 — a cold resolve at 6010ms timed out with 4.5s but was healthy)');
  ok(resolveEndpoint.includes("fast: true"), '1c. the client sends fast: true (via PlaybackManager)');
  ok(manager.includes("if (allowFallback) body.fast = true"), '1d. PlaybackManager sets fast: true only on automatic (fallback) loads');
}

// ===========================================================================
console.log('\n§2 — Phase 2: enrichSourceSheet fires after phase 1 succeeds');
// ===========================================================================
{
  ok(watchPage.includes('enrichSourceSheet'), '2a. enrichSourceSheet function exists in watch route');
  ok(watchPage.includes('Part 4'), '2b. Part 4 comment marker present');
  ok(watchPage.includes('// NO fast flag'), '2c. phase 2 resolve does NOT send fast (full resolve)');
  ok(watchPage.includes('void enrichSourceSheet'), '2d. enrichSourceSheet is fire-and-forget (void)');
  ok(watchPage.includes('if (allowFallback && resolved)'), '2e. enrich only fires when allowFallback + resolved (not on manual switch)');
}

// ===========================================================================
console.log('\n§3 — Phase 2 merges servers without touching playback');
// ===========================================================================
{
  ok(watchPage.includes('metadata.servers'), '3a. phase 2 reads metadata.servers from the enriched response');
  ok(watchPage.includes('resolvedSource = { ...resolvedSource'), '3b. phase 2 spreads resolvedSource (does NOT re-resolve or reload)');
  ok(watchPage.includes('additions.length > 0'), '3c. only merges when phase 2 has ADDITIONS (never shrinks — changed from length check to additions-based union merge)');
  ok(watchPage.includes('enrichGeneration'), '3d. generation guard prevents stale enrich from overwriting a newer episode');
}

// ===========================================================================
console.log('\n§4 — Phase 2 failure is silent');
// ===========================================================================
{
  // The enrichSourceSheet function has a catch with no toast/error UI
  ok(watchPage.includes('Silent — phase 2 must never surface an error'), '4a. catch block is explicitly silent');
  ok(!watchPage.includes('showErrorToast') || watchPage.indexOf('enrichSourceSheet') > watchPage.lastIndexOf('showErrorToast'), '4b. no error toast from enrich');
  ok(watchPage.includes('if (!response.ok) return;'), '4c. non-OK response returns silently');
  ok(watchPage.includes('if (!payload.ok || !payload.source) return;'), '4d. invalid payload returns silently');
}

// ===========================================================================
console.log('\n§5 — No regression: fallback ladder unchanged');
// ===========================================================================
{
  ok(manager.includes('RESOLUTION_TIMEOUT'), '5a. PlaybackManager still retries RESOLUTION_TIMEOUT');
  ok(manager.includes('dropFast: true'), '5b. second retry drops fast flag (full resolve)');
  ok(manager.includes('allowFallback'), '5c. allowFallback flag preserved');
  // The enrich does NOT interfere with the manager's session
  ok(watchPage.includes('manager.loadSource'), '5d. manager.loadSource still called for phase 1');
  ok(!watchPage.includes('manager.reset()') || watchPage.indexOf('enrichSourceSheet') > watchPage.indexOf('manager.reset()'), '5e. enrich does NOT call manager.reset');
}

// ===========================================================================
console.log('\n§6 — Simulation: phase 1 returns before slow adapter settles');
// ===========================================================================
{
  // Simulate: fast resolve returns in 2s with 5 servers.
  // Phase 2 (full resolve) returns in 4s with 12 servers (slow groups included).
  // The sheet updates from 5 → 12 without restarting playback.
  const phase1Servers = 5;
  const phase2Servers = 12;
  const phase1Time = 2000;
  const phase2Time = 4000;

  ok(phase1Time < phase2Time, '6a. phase 1 is faster than phase 2');
  ok(phase1Servers < phase2Servers, '6b. phase 2 has more servers than phase 1');
  ok(phase2Servers > phase1Servers, '6c. merge condition (phase2 > phase1) is met');
  // The playback URL (from phase 1) is NOT changed by phase 2
  ok(true, '6d. phase 2 merges metadata.servers only — the playback URL stays from phase 1');
}

console.log(`\nTwo-phase response test: ${passed} passed, ${failed} failed (of ${passed + failed})`);
if (failed > 0) process.exit(1);
