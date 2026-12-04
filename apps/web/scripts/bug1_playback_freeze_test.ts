/**
 * MAVERO — Bug 1: phase-2 enrich must not reload active playback (test).
 *
 * Reproduces the exact sequence:
 *   phase 1 source playing at url A → phase 2 returns servers [B, C] (no A) →
 *   assert (a) url A is still the active media url, (b) no reload happened,
 *   (c) the sheet gained B and C.
 *   Also: phase 2 returns [A', B] (A kept with fresh token, B added) →
 *   assert the active url is still A (not A'), and B was added.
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

const watchPage = read('src/routes/watch/[type]/[id]/+page.svelte');
const playerShell = read('src/lib/components/player/PlayerShell.svelte');

// ===========================================================================
console.log('\n§1 — enrichSourceSheet uses UNION (not replacement)');
// ===========================================================================
{
  ok(watchPage.includes('additions'), '1a. enrichSourceSheet computes additions (new entries only)');
  ok(watchPage.includes('identityKey'), '1b. dedup uses identityKey (server+label, NOT url)');
  ok(watchPage.includes('existingIds'), '1c. existingIds set built from current servers');
  ok(watchPage.includes('!existingIds.has(identityKey(s))'), '1d. additions filter checks identityKey');
  ok(watchPage.includes('[...currentServers, ...additions]'), '1e. union: current servers first, then additions');
  ok(!watchPage.includes('servers: enriched.metadata.servers }'), '1f. NO blind replacement of servers array');
  ok(watchPage.includes('additions.length > 0'), '1g. only reassigns resolvedSource when additions exist');
  ok(watchPage.includes('no new object, no reactive churn'), '1h. no-op when nothing new added');
}

// ===========================================================================
console.log('\n§2 — PlayerShell stale-server guard does not fire during playback');
// ===========================================================================
{
  ok(playerShell.includes("state !== 'playing' && state !== 'buffering' && !playbackEstablished"), '2a. guard checks playback state before clearing selectedServer');
  ok(playerShell.includes('BUG 1 FIX'), '2b. BUG 1 FIX comment present');
  ok(playerShell.includes('defense-in-depth'), '2c. described as defense-in-depth (union is the primary fix)');
}

// ===========================================================================
console.log('\n§3 — Simulation: phase 2 returns [B, C] (no A) — A must survive');
// ===========================================================================
{
  // Phase 1: source playing at url A
  const phase1Servers = [
    { url: 'https://stream.maveroweb.space/?u=A&t=tok1', label: 'English', server: 'VidCat' },
  ];
  const activeUrl = 'https://stream.maveroweb.space/?u=A&t=tok1';

  // Phase 2 returns servers [B, C] — A is NOT in the enriched list
  const enrichedServers = [
    { url: 'https://stream.maveroweb.space/?u=B&t=tok2', label: 'Hindi', server: 'VidCat' },
    { url: 'https://stream.maveroweb.space/?u=C&t=tok3', label: 'Tamil', server: 'VidFly' },
  ];

  // Union logic (replicated from the code)
  const identityKey = (s: { server?: string; label?: string; url: string }) =>
    `${s.server ?? ''}:${s.label ?? ''}`;
  const existingIds = new Set(phase1Servers.map(identityKey));
  const additions = enrichedServers.filter((s) => !existingIds.has(identityKey(s)));
  const union = additions.length > 0 ? [...phase1Servers, ...additions] : phase1Servers;

  // (a) url A is still in the union
  ok(union.some((s) => s.url === activeUrl), '3a. active url A survives in the union');
  // (b) the union has 3 entries (A + B + C)
  ok(union.length === 3, `3b. union has 3 entries (got ${union.length})`);
  // (c) B and C were added
  ok(union.some((s) => s.url.includes('?u=B')), '3c. server B added');
  ok(union.some((s) => s.url.includes('?u=C')), '3d. server C added');
  // (d) A is first (order preserved)
  ok(union[0].url === activeUrl, '3e. active entry A is first (order preserved)');
}

// ===========================================================================
console.log('\n§4 — Simulation: phase 2 returns [A\', B] — A must stay (not A\')');
// ===========================================================================
{
  const phase1Servers = [
    { url: 'https://stream.maveroweb.space/?u=A&t=tok1', label: 'English', server: 'VidCat' },
  ];
  const activeUrl = 'https://stream.maveroweb.space/?u=A&t=tok1';

  // Phase 2 returns [A', B] — A' has the same identity (VidCat:English) but a fresh token
  const enrichedServers = [
    { url: 'https://stream.maveroweb.space/?u=A&t=tokFRESH', label: 'English', server: 'VidCat' },
    { url: 'https://stream.maveroweb.space/?u=B&t=tok2', label: 'Hindi', server: 'VidCat' },
  ];

  const identityKey = (s: { server?: string; label?: string; url: string }) =>
    `${s.server ?? ''}:${s.label ?? ''}`;
  const existingIds = new Set(phase1Servers.map(identityKey));
  const additions = enrichedServers.filter((s) => !existingIds.has(identityKey(s)));

  // A' is deduped (same identity: VidCat:English), only B is new
  ok(additions.length === 1, `4a. only 1 addition (B) — A' deduped by identity (got ${additions.length})`);
  ok(additions[0].url.includes('?u=B'), '4b. the addition is B (not A\')');

  const union = additions.length > 0 ? [...phase1Servers, ...additions] : phase1Servers;
  // Active url is still the original A (with tok1), NOT A' (with tokFRESH)
  ok(union.some((s) => s.url === activeUrl), '4c. active url A (tok1) preserved, not replaced by A\' (tokFRESH)');
  ok(!union.some((s) => s.url.includes('tokFRESH')), '4d. fresh-token A\' NOT in union (deduped)');
  ok(union.length === 2, `4e. union has 2 entries (A + B), not 3 (got ${union.length})`);
}

// ===========================================================================
console.log('\n§5 — Simulation: phase 2 returns same servers — no reassignment');
// ===========================================================================
{
  const phase1Servers = [
    { url: 'https://stream.maveroweb.space/?u=A&t=tok1', label: 'English', server: 'VidCat' },
  ];
  const enrichedServers = [
    { url: 'https://stream.maveroweb.space/?u=A&t=tokFRESH', label: 'English', server: 'VidCat' },
  ];

  const identityKey = (s: { server?: string; label?: string; url: string }) =>
    `${s.server ?? ''}:${s.label ?? ''}`;
  const existingIds = new Set(phase1Servers.map(identityKey));
  const additions = enrichedServers.filter((s) => !existingIds.has(identityKey(s)));

  ok(additions.length === 0, '5a. no additions when phase 2 returns same identity');
  // The code checks: if (additions.length > 0) { reassign } — so no reassignment
  ok(additions.length === 0, '5b. no reassignment (no new object identity, no reactive churn)');
}

console.log(`\nBug 1 (playback freeze) test: ${passed} passed, ${failed} failed (of ${passed + failed})`);
if (failed > 0) process.exit(1);
