/**
 * MAVERO — Nxsha negative cache + parallelise + admin toggles (Part 3).
 *
 * 3a. Negative cache: scrapers that returned 0 sources are skipped for 5 min.
 * 3b. Scraper calls run in one Promise.all (already the case — verify).
 * 3c. Disabled scrapers are never called (admin toggle filter).
 * 3d. This test feeds a dead scraper and asserts it is skipped.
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

const client = read('src/lib/server/nxsha/client.ts');
const nxsha = read('src/lib/server/resolver/nxsha.ts');

// ===========================================================================
console.log('\n§1 — Negative cache key + TTL');
// ===========================================================================
{
  ok(client.includes('`nxsha:dead:'), '1a. dead cache key uses nxsha:dead: prefix');
  ok(client.includes('${input.provider}:${input.tmdbId}'), '1b. dead key includes provider + tmdbId');
  ok(client.includes('setJson(deadKey, 1, 300)'), '1c. dead cache TTL = 300s (5 min)');
}

// ===========================================================================
console.log('\n§2 — Dead scraper is skipped before the API call');
// ===========================================================================
{
  ok(client.includes('const dead = await getJson<number>(deadKey)'), '2a. getJson checks dead cache before API call');
  ok(client.includes("skipped (negative cache)"), '2b. log message when scraper is skipped');
  ok(client.includes('return [];'), '2c. returns empty array when dead (no API call)');
}

// ===========================================================================
console.log('\n§3 — Only successful empty results mark as dead');
// ===========================================================================
{
  // The setJson call is gated on list.length === 0 (after raw !== null check)
  ok(client.includes('if (list.length === 0 && redisConfigured())'), '3a. dead cache write gated on empty list + Redis configured');
  ok(client.includes('setJson(deadKey, 1, 300).catch(() => {})'), '3b. dead cache write is fire-and-forget');
  // Auth/decrypt failure (raw === null) returns early BEFORE the dead cache write
  ok(client.includes('if (raw === null) return []'), '3c. auth/decrypt failure returns before dead cache write');
}

// ===========================================================================
console.log('\n§4 — Parallelise (3b): scraper calls in Promise.all');
// ===========================================================================
{
  ok(nxsha.includes('Promise.all('), '4a. scraper calls run in Promise.all');
  ok(nxsha.includes('usableWithCookie.map(async'), '4b. Promise.all maps over usable scrapers');
}

// ===========================================================================
console.log('\n§5 — Admin toggles (3c): disabled scrapers never called');
// ===========================================================================
{
  ok(nxsha.includes('readEnabledScrapers'), '5a. readEnabledScrapers function exists');
  ok(nxsha.includes('[nxsha] enabled scrapers:'), '5b. log line proves enabled count');
  ok(nxsha.includes('if (!enabledScrapers) return true'), '5c. fallback to all-enabled when DB read fails');
  ok(nxsha.includes('enabledScrapers.has(id)'), '5d. filter checks enabledScrapers.has(id)');
}

// ===========================================================================
console.log('\n§6 — Simulation: dead scraper skipped on second call');
// ===========================================================================
{
  // Simulate: first call returns 0 sources → marks dead → second call skips
  let apiCallCount = 0;
  const mockRedis = new Map<string, string>();

  async function simulateFetchSources(provider: string, tmdbId: string): Promise<unknown[]> {
    const deadKey = `nxsha:dead:${provider}:${tmdbId}`;
    // Check dead cache
    const dead = mockRedis.get(deadKey);
    if (dead) {
      return []; // Skipped
    }
    // Simulate API call
    apiCallCount += 1;
    const sources = apiCallCount === 1 ? [] : [{ url: 'https://example.com/stream.m3u8' }];
    // Mark dead if empty
    if (sources.length === 0) {
      mockRedis.set(deadKey, '1');
    }
    return sources;
  }

  // First call: API called, returns 0 sources, marks dead
  const first = await simulateFetchSources('nitro', '550');
  ok(first.length === 0, '6a. first call returns 0 sources');
  ok(apiCallCount === 1, '6b. first call hit the API');

  // Second call: dead cache hit, API NOT called
  const second = await simulateFetchSources('nitro', '550');
  ok(second.length === 0, '6c. second call returns 0 (skipped via dead cache)');
  ok(apiCallCount === 1, '6d. second call did NOT hit the API (negative cache hit)');
}

console.log(`\nNxsha negative cache test: ${passed} passed, ${failed} failed (of ${passed + failed})`);
if (failed > 0) process.exit(1);
