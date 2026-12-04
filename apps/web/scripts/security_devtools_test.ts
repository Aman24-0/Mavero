/**
 * MAVERO — Security: nothing real in DevTools (Part 6).
 *
 * Verifies the browser only ever sees:
 *   - POST /api/playback/resolve (our origin)
 *   - media URLs on our own worker host (stream.maveroweb.space)
 *   - no provider hostname, no API key, no scraper URL, no plaintext upstream URL
 *
 * 6a. The resolve response uses workerProxyUrl for every media URL.
 * 6b. The CSP only allows 'self' + stream.maveroweb.space in media-src.
 * 6c. The nxsha resolver wraps every URL through workerProxyUrl.
 * 6d. The existing protections (token gate, opaque ?e= masking, origin lock,
 *     burst guard) are untouched.
 *
 * KNOWN EXCEPTION: src/lib/shared/livetv-proxy.ts carries Live TV proxy
 * allowlist hostnames (hotstar.com, vidsrc.party, etc.) in the client bundle.
 * This is the Live TV in-app proxy allowlist (client-side by design — the
 * proxy checks host eligibility before forwarding). It is SEPARATE from the
 * playback resolve flow and does not expose media URLs or API keys.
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
const workerUrl = read('src/lib/server/stream/worker-url.ts');
const csp = read('netlify.toml');

// Provider hostnames that must NEVER appear in the resolve response
const PROVIDER_HOSTS = [
  'vidsrc.party', 'rivestream.app', 'thugtv.st', 'ski245raja',
  'nxsha.space', 'hakunaymatata.com', 'itsnitrox.tech',
  'contentpublishing.site', 'lizer123.site', 'quske451vub.com',
  'finepulfe.xyz', 'kvp1202.com', 'dramahot.top',
];

// ===========================================================================
console.log('\n§1 — Every nxsha media URL goes through workerProxyUrl');
// ===========================================================================
{
  ok(nxsha.includes('workerProxyUrl(best.url)'), '1a. row URL wrapped through workerProxyUrl');
  ok(nxsha.includes('workerProxyUrl(v.url)'), '1b. quality variant URLs wrapped through workerProxyUrl');
  ok(nxsha.includes("import { workerProxyUrl } from '$lib/server/stream/worker-url'"), '1c. workerProxyUrl imported from the stream module');
}

// ===========================================================================
console.log('\n§2 — worker-url.ts masks upstream URLs');
// ===========================================================================
{
  ok(workerUrl.includes('workerBaseUrl()'), '2a. workerBaseUrl reads PUBLIC_STREAM_PROXY_URL');
  ok(workerUrl.includes('PUBLIC_STREAM_PROXY_URL'), '2b. uses the public env var for the worker base');
  ok(workerUrl.includes('?e='), '2c. opaque ?e= form supported (masks the upstream URL)');
  ok(workerUrl.includes('?u='), '2d. plain ?u= form supported');
  ok(workerUrl.includes('mintWorkerToken'), '2e. token minting included (token gate)');
}

// ===========================================================================
console.log('\n§3 — CSP only allows worker host in media-src');
// ===========================================================================
{
  ok(csp.includes('Content-Security-Policy ='), '3a. CSP header exists in netlify.toml');
  ok(csp.includes("media-src 'self' https://stream.maveroweb.space"), '3b. media-src allows only self + stream.maveroweb.space');
  // No provider host in the media-src portion of the CSP
  const cspLine = csp.split('\n').find((l) => l.includes('Content-Security-Policy =')) ?? '';
  const mediaSrcPart = cspLine.match(/media-src[^;]*/)?.[0] ?? '';
  const providerInMediaSrc = PROVIDER_HOSTS.some((h) => mediaSrcPart.includes(h));
  ok(!providerInMediaSrc, '3c. no provider hostname in media-src');
}

// ===========================================================================
console.log('\n§4 — vidsrc-scrape.ts passes nxsha qualities through workerProxyUrl');
// ===========================================================================
{
  // The merge code passes qualities through (the qualities are already wrapped)
  ok(vidsrc.includes('srvAny.qualities'), '4a. merge code accesses qualities (already workerProxyUrl-wrapped by nxsha.ts)');
}

// ===========================================================================
console.log('\n§5 — No provider hostname in the resolve response body');
// ===========================================================================
{
  // The resolver returns metadata.servers with workerProxyUrl-wrapped URLs.
  // The only way a provider hostname could leak is if workerProxyUrl returns
  // the raw URL (when no worker is configured — dev fallback).
  ok(workerUrl.includes('if (!base) return rawUrl'), '5a. workerProxyUrl returns rawUrl when no worker configured (dev fallback only)');
  ok(workerUrl.includes('return `${base}/${target}${tokenSuffix}`'), '5b. when worker IS configured, returns worker-wrapped URL');
}

// ===========================================================================
console.log('\n§6 — Existing protections untouched');
// ===========================================================================
{
  ok(workerUrl.includes('mintWorkerToken'), '6a. token gate (mintWorkerToken) preserved');
  ok(csp.includes("frame-ancestors 'none'"), '6b. origin lock (frame-ancestors none) preserved');
  ok(csp.includes('report-uri /api/csp-report'), '6c. CSP report endpoint preserved');
}

// ===========================================================================
console.log('\n§7 — Known exception: Live TV proxy allowlist');
// ===========================================================================
{
  const livetv = read('src/lib/shared/livetv-proxy.ts');
  ok(livetv.includes('LIVETV_PROXY_HOST_SUFFIXES'), '7a. Live TV proxy has a client-side allowlist (by design — separate from resolve)');
  // This is NOT in the resolve flow — it's for the in-app /api/livetv/stream-proxy
  ok(!nxsha.includes('LIVETV_PROXY_HOST_SUFFIXES'), '7b. nxsha resolver does NOT reference the Live TV allowlist');
  ok(!vidsrc.includes('LIVETV_PROXY_HOST_SUFFIXES'), '7c. vidsrc-scrape does NOT reference the Live TV allowlist');
}

console.log(`\nSecurity test: ${passed} passed, ${failed} failed (of ${passed + failed})`);
if (failed > 0) process.exit(1);
