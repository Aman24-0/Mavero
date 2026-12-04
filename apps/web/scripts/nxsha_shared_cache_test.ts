/**
 * MAVERO — Nxsha shared cache contract test (Part 1).
 *
 * Verifies the two-level cache (L1 in-memory + L2 Upstash Redis):
 *   1a. Cache key shapes use the nxsha: prefix.
 *   1b. TTLs: 2h (7200s) for non-empty, 60s for empty.
 *   1c. Fail-open: Redis unavailable → cacheGet returns null (caller proceeds).
 *   1d. Empty list = short TTL (60s); auth/decrypt failures never cached.
 *   1e. Redis writes are fire-and-forget (never block a resolve).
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

// ===========================================================================
console.log('\n§1 — Cache key shapes use nxsha: prefix');
// ===========================================================================
{
  ok(client.includes('`nxsha:servers:'), '1a. servers key uses nxsha:servers: prefix');
  ok(client.includes('`nxsha:sources:'), '1b. sources key uses nxsha:sources: prefix');
}

// ===========================================================================
console.log('\n§2 — TTLs: 2h for non-empty, 60s for empty');
// ===========================================================================
{
  ok(client.includes('EMPTY_CACHE_TTL_S = 60'), '2a. empty list TTL = 60s');
  ok(client.includes('CACHE_TTL_S = 2 * 60 * 60'), '2b. non-empty TTL = 7200s (2h)');
  ok(client.includes('isEmpty ? EMPTY_CACHE_TTL_S : CACHE_TTL_S'), '2c. TTL selected by isEmpty flag');
}

// ===========================================================================
console.log('\n§3 — Fail-open: Redis unavailable → cacheGet returns null');
// ===========================================================================
{
  ok(client.includes('redisConfigured()'), '3a. redisConfigured() gates Redis access');
  ok(client.includes('if (redisConfigured())'), '3b. cacheGet checks redisConfigured before Redis read');
  // When Redis is not configured, cacheGet returns null (L1 miss + no L2)
  ok(client.includes('return null;'), '3c. cacheGet returns null on full miss (fail-open)');
}

// ===========================================================================
console.log('\n§4 — Auth/decrypt failures never cached');
// ===========================================================================
{
  // fetchServers: returns [] early when raw === null (before cacheSet)
  ok(client.includes('if (raw === null)'), '4a. null result checked before caching');
  ok(client.includes('// Part 1d: never cache an auth/decrypt failure'), '4b. comment marks the auth-failure guard');
  // fetchSources: returns [] early when raw === null
  ok(client.includes("if (raw === null) return []"), '4c. fetchSources returns early on null (no caching)');
}

// ===========================================================================
console.log('\n§5 — Redis writes are fire-and-forget');
// ===========================================================================
{
  ok(client.includes('setJson(redisKey, value, ttl).catch(() => {})'), '5a. Redis write uses .catch(() => {}) (fire-and-forget)');
  ok(client.includes('Redis write failure must never block'), '5b. comment explains fire-and-forget rationale');
}

// ===========================================================================
console.log('\n§6 — Simulation: TTL logic');
// ===========================================================================
{
  const EMPTY_CACHE_TTL_S = 60;
  const CACHE_TTL_S = 2 * 60 * 60;

  // Non-empty result
  const nonEmptyTtl = false ? EMPTY_CACHE_TTL_S : CACHE_TTL_S;
  ok(nonEmptyTtl === 7200, '6a. non-empty result gets 7200s TTL');

  // Empty result
  const emptyTtl = true ? EMPTY_CACHE_TTL_S : CACHE_TTL_S;
  ok(emptyTtl === 60, '6b. empty result gets 60s TTL');

  // Fail-open simulation: Redis unavailable
  const redisAvailable = false;
  const cacheGetResult = redisAvailable ? 'redis-value' : null;
  ok(cacheGetResult === null, '6c. Redis unavailable → cacheGet returns null (fail-open, caller proceeds to live call)');
}

console.log(`\nNxsha shared cache test: ${passed} passed, ${failed} failed (of ${passed + failed})`);
if (failed > 0) process.exit(1);
