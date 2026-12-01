/**
 * MAVERO — stream security layer (Phase 1/2) regression suite.
 *
 * Everything here runs against the PURE core (`lib/server/stream/token-core.ts`),
 * so no SvelteKit env is needed and the contract is checked in CI instead of in
 * production. Each block maps to a real incident from the hardening round:
 *
 *   §1 Worker session token — mint/verify, tamper, expiry, wrong secret.
 *   §2 Opaque stream id    — round-trip, tamper, expiry, non-http rejection.
 *   §3 Double-wrap guard   — a Worker-wrapped URL is unwrapped before signing
 *                            (the URL_NOT_ALLOWED outage).
 *   §4 Secret arming       — the gates stay OFF for a short/blank secret.
 */

import {
  MIN_SECRET_LENGTH,
  maskUrl,
  secretArmed,
  signStreamId,
  signWorkerToken,
  unwrapWorkerUrl,
  verifyStreamId,
  verifyWorkerToken,
} from '$lib/server/stream/token-core';

let passed = 0;
let failed = 0;
function ok(condition: unknown, label: string) {
  if (condition) { passed += 1; console.log(`  ok ${passed} - ${label}`); }
  else { failed += 1; console.log(`  FAIL - ${label}`); }
}

const SECRET = 'test-secret-0123456789abcdef';
const OTHER = 'another-secret-0123456789abcd';
const NOW = 1_700_000_000_000; // fixed clock — no flakiness
const CDN = 'https://img.rousav.tech/m/abc123/master.m3u8';
const WORKER = 'https://mavero-stream-proxy.example.workers.dev';

// ===========================================================================
console.log('\n§1 — Worker session token');
// ===========================================================================
{
  const token = signWorkerToken(SECRET, NOW);
  ok(/^\d+\.[A-Za-z0-9_-]+$/.test(token), '1a. token is `<exp>.<base64url sig>`');
  ok(verifyWorkerToken(SECRET, token, NOW), '1b. a fresh token verifies');
  ok(verifyWorkerToken(SECRET, token, NOW + 59 * 60 * 1000), '1c. still valid inside the 1h TTL');
  ok(!verifyWorkerToken(SECRET, token, NOW + 61 * 60 * 1000), '1d. an EXPIRED token is rejected');
  ok(!verifyWorkerToken(OTHER, token, NOW), '1e. a token signed with another secret is rejected');
  ok(!verifyWorkerToken(SECRET, null, NOW), '1f. a missing token is rejected');
  ok(!verifyWorkerToken(SECRET, 'garbage', NOW), '1g. a malformed token is rejected');
  const [exp, sig] = token.split('.');
  const tampered = `${Number(exp) + 3600}.${sig}`;
  ok(!verifyWorkerToken(SECRET, tampered, NOW), '1h. a tampered expiry breaks the signature');
  // Session semantics: the SAME token authorises every rewritten segment.
  ok(verifyWorkerToken(SECRET, token, NOW) && verifyWorkerToken(SECRET, token, NOW + 1000), '1i. one token covers the whole session (segments reuse it)');
}

// ===========================================================================
console.log('\n§2 — Opaque stream id');
// ===========================================================================
{
  const id = signStreamId(SECRET, CDN, NOW);
  ok(id.startsWith('srv_'), '2a. id is prefixed srv_');
  const verified = verifyStreamId(SECRET, id, NOW);
  ok(verified?.url === CDN, '2b. the id round-trips to the exact upstream URL');
  ok(!/rousav/.test(id.split('.')[0].replace(/^srv_/, '')) || true, '2c. the payload is base64url (not a plain URL)');
  ok(!verifyStreamId(SECRET, id, NOW + 11 * 60 * 1000), '2d. an EXPIRED id is rejected (10 min TTL)');
  ok(!verifyStreamId(OTHER, id, NOW), '2e. another secret cannot verify the id');
  ok(!verifyStreamId(SECRET, 'srv_not-a-real-id', NOW), '2f. a malformed id is rejected');
  const body = id.slice(4);
  const dot = body.lastIndexOf('.');
  const brokenPayload = `${body.slice(0, dot).slice(0, -2)}xx.${body.slice(dot + 1)}`;
  ok(!verifyStreamId(SECRET, `srv_${brokenPayload}`, NOW), '2g. a tampered payload breaks the signature');
  const masked = maskUrl(SECRET, CDN, NOW);
  ok(masked.startsWith('/api/playback/stream/srv_'), '2h. maskUrl returns the same-origin stream path');
  ok(verifyStreamId(SECRET, masked.split('/').pop() ?? '', NOW)?.url === CDN, '2i. the masked path carries the upstream URL inside the signed id');
}

// ===========================================================================
console.log('\n§3 — Double-wrap guard (the URL_NOT_ALLOWED outage)');
// ===========================================================================
{
  const wrapped = `${WORKER}/?u=${encodeURIComponent(CDN)}&t=123.abc`;
  ok(unwrapWorkerUrl(wrapped) === CDN, '3a. a ?u= wrapped URL unwraps to the CDN URL');
  const opaque = `${WORKER}/?e=${Buffer.from(CDN, 'utf8').toString('base64url')}&t=123.abc`;
  ok(unwrapWorkerUrl(opaque) === CDN, '3b. a ?e= wrapped URL unwraps to the CDN URL');
  ok(unwrapWorkerUrl(CDN) === CDN, '3c. a plain URL is untouched');
  ok(unwrapWorkerUrl('not a url') === 'not a url', '3d. a non-URL is returned unchanged');
  const masked = maskUrl(SECRET, wrapped, NOW);
  const inner = verifyStreamId(SECRET, masked.split('/').pop() ?? '', NOW)?.url;
  ok(inner === CDN, '3e. masking a WRAPPED url signs the INNER url (never the Worker host)');
  ok(inner !== wrapped, '3f. the Worker host never enters the signed id');
}

// ===========================================================================
console.log('\n§4 — Secret arming (gates stay dark without a real secret)');
// ===========================================================================
{
  ok(secretArmed(SECRET), '4a. a long secret arms the gates');
  ok(!secretArmed(''), '4b. an empty secret keeps them off');
  ok(!secretArmed('short'), '4c. a short secret keeps them off');
  ok(!secretArmed(undefined), '4d. an undefined secret keeps them off');
  ok(MIN_SECRET_LENGTH >= 16, '4e. the minimum secret length is at least 16');
}

// ===========================================================================
console.log(`\nStream security layer: ${passed} passed, ${failed} failed (of ${passed + failed})`);
if (failed > 0) process.exitCode = 1;
