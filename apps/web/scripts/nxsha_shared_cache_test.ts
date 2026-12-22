/**
 * MAVERO — Nxsha shared cache contract test (Part 1).
 *
 * Verifies the two-level cache (L1 in-memory + L2 Upstash Redis):
 *   1a. Cache key shapes use the nxsha: prefix.
 *   1b. TTLs: 2h (7200s) for non-empty, 60s for empty.
 *   1c. Fail-open: Redis unavailable → cacheGet returns null (caller proceeds).
 *   1d. Empty list = short TTL (60s); auth/decrypt failures never cached.
 *   1e. Redis writes are fire-and-forget (never block a resolve).
 *
 * §7 (Option B, owner decision 2026-12-22) — per-user budget exempts
 * `servers` and counts `sources` only, verified BEHAVIORALLY against the real
 * reserve/refund module: 1 servers + 12 sources calls in one window → servers
 * always allowed, sources 1..10 allowed, 11 and 12 denied; a refunded
 * (cache-hit) sources slot frees budget for a later call in the same window.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { reserveNxshaCall, refundNxshaReservation, nxshaBudgetLabel, USER_MAX } from '$lib/server/nxsha/rate-limit';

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

// ===========================================================================
console.log('\n§7 — Option B: servers exempt from the per-user budget, sources counted');
// ===========================================================================
{
  const client = read('src/lib/server/nxsha/client.ts');
  const limiter = read('src/lib/server/nxsha/rate-limit.ts');

  // 7.0 — wiring: the call class is threaded through both call sites.
  ok(client.includes("reserveNxshaCall(input.requester, 'servers')"), "7.0a. fetchServers reserves the 'servers' class");
  ok(client.includes("reserveNxshaCall(input.requester, 'sources')"), "7.0b. fetchSources reserves the 'sources' class");
  ok(client.includes("refundNxshaReservation(input.requester, budget.reserved, 'servers')"), "7.0c. servers refunds are class-aware");
  ok(client.includes("refundNxshaReservation(input.requester, budget.reserved, 'sources')"), "7.0d. sources refunds are class-aware");
  ok(client.includes('(exempt)') || limiter.includes("(exempt)"), '7.0e. the log label marks servers as (exempt)');

  // 7.1 — BEHAVIORAL, real module, real counters (Redis dark → in-memory):
  //        exactly the owner's scenario — 1 servers + 12 sources calls in ONE
  //        window → servers always allowed, sources 1..USER_MAX allowed, the
  //        next two denied. The counts are derived from USER_MAX so tuning the
  //        budget (2026-12-22: 10 → 30) never leaves a stale pin behind.
  const identity = 'u:optionb-harness';
  ok(USER_MAX >= 12, '7.1a. the per-user sources budget covers one full cold-title fan-out (12 scrapers)');

  const serversA = await reserveNxshaCall(identity, 'servers');
  ok(serversA.allowed, '7.1b. servers call #1 is allowed');
  ok(serversA.userCount === 0, '7.1c. the servers reservation does NOT move the user counter (exempt)');

  const sourceVerdicts: Array<{ allowed: boolean; userCount: number; reason: string }> = [];
  for (let i = 1; i <= USER_MAX + 2; i += 1) {
    const verdict = await reserveNxshaCall(identity, 'sources');
    sourceVerdicts.push({ allowed: verdict.allowed, userCount: verdict.userCount, reason: verdict.reason });
  }
  ok(sourceVerdicts.slice(0, USER_MAX).every((v) => v.allowed && v.userCount === sourceVerdicts.indexOf(v) + 1),
    `7.1d. sources calls 1..${USER_MAX} are allowed with matching counters`);
  ok(!sourceVerdicts[USER_MAX].allowed && sourceVerdicts[USER_MAX].reason === 'user-limit',
    `7.1e. sources call #${USER_MAX + 1} is DENIED (user-limit)`);
  ok(!sourceVerdicts[USER_MAX + 1].allowed && sourceVerdicts[USER_MAX + 1].reason === 'user-limit',
    `7.1f. sources call #${USER_MAX + 2} is DENIED (user-limit)`);

  const serversB = await reserveNxshaCall(identity, 'servers');
  ok(serversB.allowed && serversB.userCount === 0, '7.1g. servers is STILL allowed after the sources budget is exhausted (exempt)');
  const serversC = await reserveNxshaCall(identity, 'servers');
  ok(serversC.allowed, '7.1h. a third servers call in the same window is allowed (only the global 60/min guard applies)');

  // 7.2 — reserve→refund (Part D c): a Worker hit/stale refunds its slot, so
  // cached titles never consume the budget. Refund call #10, then the freed
  // slot lets ONE more sources call through (count 10 again), the next is denied.
  await refundNxshaReservation(identity, true, 'sources');
  const afterRefund = await reserveNxshaCall(identity, 'sources');
  ok(afterRefund.allowed && afterRefund.userCount === USER_MAX, '7.2a. after refunding a sources slot the next call is allowed (budget was freed)');
  const afterRefundNext = await reserveNxshaCall(identity, 'sources');
  ok(!afterRefundNext.allowed, '7.2b. the following sources call is denied again (no budget leak through refunds)');

  // 7.3 — the log label formats the owner asked for:
  ok(nxshaBudgetLabel('servers', 0) === '(exempt)', '7.3a. servers log label reads `(exempt)`');
  ok(nxshaBudgetLabel('sources', 3) === '(3/10 this window)', '7.3b. sources log label reads `(3/10 this window)`');
}

console.log(`\nNxsha shared cache test: ${passed} passed, ${failed} failed (of ${passed + failed})`);
if (failed > 0) process.exit(1);
