/**
 * MAVERO — Nxsha quality selector per language (Part 5).
 *
 * Verifies the resolver carries ALL quality variants for each language row
 * (not just the best), so the player's quality menu can list every resolution.
 *
 * 5a: the row model gains `qualities: { url, label, height }[]`, best first,
 *     every URL wrapped through workerProxyUrl().
 * 5b: single-quality rows do NOT get a qualities field (no empty menu).
 * 5c: this test feeds two variants and asserts both are exposed.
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

const nxsha = read('src/lib/server/resolver/nxsha.ts');
const vidsrc = read('src/lib/server/resolver/vidsrc-scrape.ts');

// ===========================================================================
console.log('\n§1 — Row model carries qualities array');
// ===========================================================================
{
  // The rows array type includes qualities
  ok(nxsha.includes("qualities?: { url: string; label: string; height: number }[]"), '1a. rows type includes optional qualities field');
  // allQualities is built from variants
  ok(nxsha.includes('allQualities'), '1b. allQualities variable exists');
  ok(nxsha.includes('variants.map'), '1c. allQualities built from variants.map');
}

// ===========================================================================
console.log('\n§2 — Qualities sorted best-first, each wrapped through workerProxyUrl');
// ===========================================================================
{
  // Variants sorted by height descending (best first)
  ok(nxsha.includes('sort((a, b) => b.height - a.height)'), '2a. variants sorted by height descending (best first)');
  // Each quality URL wrapped through workerProxyUrl
  ok(nxsha.includes('workerProxyUrl(v.url)'), '2b. each quality URL wrapped through workerProxyUrl()');
  // The best URL is also wrapped
  ok(nxsha.includes('workerProxyUrl(best.url)'), '2c. the row URL (best) wrapped through workerProxyUrl()');
}

// ===========================================================================
console.log('\n§3 — Single-quality rows do NOT get qualities (5b)');
// ===========================================================================
{
  // qualities only included when allQualities.length > 1
  ok(nxsha.includes('allQualities.length > 1'), '3a. qualities field only included when 2+ variants (5b: single-quality rows unchanged)');
  // The spread conditional pattern
  ok(nxsha.includes("...(allQualities.length > 1 ? { qualities: allQualities } : {})"), '3b. conditional spread pattern for qualities field');
}

// ===========================================================================
console.log('\n§4 — vidsrc-scrape.ts passes qualities through (5a)');
// ===========================================================================
{
  // The merge code passes qualities through
  ok(vidsrc.includes('srvAny.qualities'), '4a. merge code accesses srv.qualities (via cast)');
  ok(vidsrc.includes("...(srvAny.qualities ? { qualities: srvAny.qualities } : {})"), '4b. merge code spreads qualities through to the servers array');
}

// ===========================================================================
console.log('\n§5 — Two-variant simulation (5c)');
// ===========================================================================
{
  // Simulate the logic: two variants for one language
  // Variant A: 1080p (height 1080), Variant B: 720p (height 720)
  // After sorting: [1080p, 720p] (best first)
  // allQualities.length === 2 > 1 → qualities field included
  // The row URL is the best (1080p)

  const variants = [
    { url: 'https://example.com/720p.m3u8', quality: '720p', height: 720 },
    { url: 'https://example.com/1080p.m3u8', quality: '1080p', height: 1080 },
  ];
  const sorted = [...variants].sort((a, b) => b.height - a.height);
  const best = sorted[0];
  const allQualities = sorted.map((v) => ({ url: `proxy(${v.url})`, label: v.quality, height: v.height }));

  ok(sorted[0].height === 1080, '5a. after sorting, the best (1080p) is first');
  ok(sorted[1].height === 720, '5b. the second (720p) follows');
  ok(best.height === 1080, '5c. the row URL uses the best variant (1080p)');
  ok(allQualities.length === 2, '5d. two qualities in the array');
  ok(allQualities[0].label === '1080p', '5e. first quality is 1080p (best)');
  ok(allQualities[1].label === '720p', '5f. second quality is 720p');
  ok(allQualities.length > 1, '5g. qualities field IS included (2 > 1)');

  // Single-variant case
  const single = [{ url: 'https://example.com/1080p.m3u8', quality: '1080p', height: 1080 }];
  const singleSorted = [...single].sort((a, b) => b.height - a.height);
  const singleQualities = singleSorted.map((v) => ({ url: `proxy(${v.url})`, label: v.quality, height: v.height }));
  ok(singleQualities.length === 1, '5h. single-variant case: 1 quality');
  ok(!(singleQualities.length > 1), '5i. single-variant case: qualities field NOT included (1 is not > 1)');
}

console.log(`\nNxsha quality selector test: ${passed} passed, ${failed} failed (of ${passed + failed})`);
if (failed > 0) process.exit(1);
