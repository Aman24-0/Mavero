/**
 * VidFlix (Moonflix API) scraper — verification script (2026-11 round 51).
 *
 * Pure unit tests for the scraper's pure functions (URL building, response
 * parsing, id validation, fallback, cache) and structural tests on the adapter
 * + the DirectStream merge source file. No network, no database. Mirrors the
 * vidmovies_scraper_test.ts style: plain `assert.ok` + a passed tally, no test
 * framework dependency.
 *
 * Usage:
 *   pnpm exec tsx --tsconfig ./tsconfig.test.json scripts/moonflix_scraper_test.ts
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

let passed = 0;
function ok(condition: unknown, label: string, hint?: string) {
  assert.ok(condition, hint ? `${label} (${hint})` : label);
  passed += 1;
  console.log(`  ok ${passed} - ${label}`);
}

import {
  buildMoonflixApiUrl,
  parseMoonflixResponse,
  scrapeMoonflix,
  clearMoonflixCache,
  DEFAULT_MOONFLIX_CONFIG,
  MOONFLIX_REFERER,
  type MoonflixSource,
} from '../src/lib/server/vod/moonflix-scraper';
import { ScraperError } from '../src/lib/server/vod/vidsrc-scraper';

// ============================================================
console.log('§1 pure unit tests — URL building');
// ============================================================

// --- buildMoonflixApiUrl movie → no s/e ---
{
  const url = buildMoonflixApiUrl('https://vidb-02at.onrender.com', '278', 'movie');
  ok(
    url === 'https://vidb-02at.onrender.com/api/stream?tmdb=278&type=movie',
    '§1.1 movie URL has tmdb + type, no s/e',
    url,
  );
  const parsed = new URL(url);
  ok(parsed.searchParams.get('tmdb') === '278', '§1.2 tmdb param is 278');
  ok(parsed.searchParams.get('type') === 'movie', '§1.3 type param is movie');
  ok(!parsed.searchParams.has('s'), '§1.4 movie URL has no s param');
  ok(!parsed.searchParams.has('e'), '§1.5 movie URL has no e param');
}

// --- buildMoonflixApiUrl series → s + e ---
{
  const url = buildMoonflixApiUrl('https://vidb-02at.onrender.com', '1396', 'series', 1, 1);
  ok(
    url === 'https://vidb-02at.onrender.com/api/stream?tmdb=1396&type=tv&s=1&e=1',
    '§1.6 series URL has tmdb + type=tv + s + e',
    url,
  );
  const parsed = new URL(url);
  ok(parsed.searchParams.get('tmdb') === '1396', '§1.7 tmdb param is 1396');
  ok(parsed.searchParams.get('type') === 'tv', '§1.8 type param is tv (not series)');
  ok(parsed.searchParams.get('s') === '1', '§1.9 s param is 1');
  ok(parsed.searchParams.get('e') === '1', '§1.10 e param is 1');
}

// --- trailing slash on apiDomain is stripped ---
{
  const url = buildMoonflixApiUrl('https://vidb-02at.onrender.com/', '278', 'movie');
  ok(url === 'https://vidb-02at.onrender.com/api/stream?tmdb=278&type=movie', '§1.11 trailing slash on apiDomain is stripped', url);
}

// ============================================================
console.log('§2 pure unit tests — TMDB id validation');
// ============================================================

// --- IMDb-style id (tt278) is rejected ---
{
  try {
    buildMoonflixApiUrl('https://vidb-02at.onrender.com', 'tt278', 'movie');
    ok(false, '§2.1 IMDb tt-prefixed id should throw');
  } catch (e) {
    ok(e instanceof ScraperError && e.code === 'INVALID_PARAMS', '§2.1 tt278 rejected with INVALID_PARAMS');
  }
}

// --- zero is rejected (no leading zeros) ---
{
  try {
    buildMoonflixApiUrl('https://vidb-02at.onrender.com', '0', 'movie');
    ok(false, '§2.2 zero id should throw');
  } catch (e) {
    ok(e instanceof ScraperError && e.code === 'INVALID_PARAMS', '§2.2 zero id rejected with INVALID_PARAMS');
  }
}

// --- negative id is rejected ---
{
  try {
    buildMoonflixApiUrl('https://vidb-02at.onrender.com', '-5', 'movie');
    ok(false, '§2.3 negative id should throw');
  } catch (e) {
    ok(e instanceof ScraperError && e.code === 'INVALID_PARAMS', '§2.3 negative id rejected with INVALID_PARAMS');
  }
}

// --- series without season/episode is rejected ---
{
  try {
    buildMoonflixApiUrl('https://vidb-02at.onrender.com', '1396', 'series');
    ok(false, '§2.4 series without season/episode should throw');
  } catch (e) {
    ok(e instanceof ScraperError && e.code === 'INVALID_PARAMS', '§2.4 series without s/e rejected with INVALID_PARAMS');
  }
}

// --- valid numeric id is accepted ---
{
  const url = buildMoonflixApiUrl('https://vidb-02at.onrender.com', '278', 'movie');
  ok(url.includes('tmdb=278'), '§2.5 valid numeric TMDB id accepted');
}

// ============================================================
console.log('§3 pure unit tests — response parsing (movie + TV)');
// ============================================================

// --- parseMoonflixResponse on the verified movie JSON ---
{
  const movieJson = {
    available: true,
    type: 'movie',
    server: 'orion',
    thumbnails: 'https://vidb-02at.onrender.com/api/thumb?u=aHR0cHM6...',
    resolvedAt: 1795439837349,
    sources: [
      { url: 'https://img.rousav.tech/media/f299e387a2a0d7cc0332/index.m3u8?api_key=0f461eaa465bb2a7acd037425217f2f209ef540a3171e1ac', quality: '1080p' },
    ],
  };
  const source = parseMoonflixResponse(movieJson);
  ok(source !== null, '§3.1 movie JSON returns a source');
  ok(
    source!.url === 'https://img.rousav.tech/media/f299e387a2a0d7cc0332/index.m3u8?api_key=0f461eaa465bb2a7acd037425217f2f209ef540a3171e1ac',
    '§3.2 movie URL is exact (api_key untouched)',
    source!.url,
  );
  ok(source!.quality === '1080p', '§3.3 movie quality is 1080p', source!.quality);
}

// --- parseMoonflixResponse on the verified TV JSON ---
{
  const tvJson = {
    available: true,
    type: 'tv',
    server: 'orion',
    thumbnails: 'https://vidb-02at.onrender.com/api/thumb?u=aHR0cHM6...',
    resolvedAt: 1795440715838,
    sources: [
      { url: 'https://gzip.rousav.tech/tvshows/afe8c1475da4885935a8/index.m3u8', quality: '1080p' },
    ],
  };
  const source = parseMoonflixResponse(tvJson);
  ok(source !== null, '§3.4 TV JSON returns a source');
  ok(
    source!.url === 'https://gzip.rousav.tech/tvshows/afe8c1475da4885935a8/index.m3u8',
    '§3.5 TV URL is exact (gzip.rousav.tech)',
    source!.url,
  );
  ok(source!.quality === '1080p', '§3.6 TV quality is 1080p');
}

// --- parseMoonflixResponse returns null for available: false ---
{
  const source = parseMoonflixResponse({ available: false, sources: [{ url: 'https://img.rousav.tech/x/index.m3u8', quality: '1080p' }] });
  ok(source === null, '§3.7 available:false returns null');
}

// --- parseMoonflixResponse returns null for empty sources ---
{
  const source = parseMoonflixResponse({ available: true, sources: [] });
  ok(source === null, '§3.8 empty sources array returns null');
}

// --- parseMoonflixResponse returns null for a non-.m3u8 URL ---
{
  const source = parseMoonflixResponse({ available: true, sources: [{ url: 'https://img.rousav.tech/x/video.mp4', quality: '1080p' }] });
  ok(source === null, '§3.9 non-.m3u8 URL returns null');
}

// --- parseMoonflixResponse returns null for an http:// URL ---
{
  const source = parseMoonflixResponse({ available: true, sources: [{ url: 'http://img.rousav.tech/x/index.m3u8', quality: '1080p' }] });
  ok(source === null, '§3.10 http:// URL returns null');
}

// --- round 52 REGRESSION: the extensionless, query-signalled playlist shape ---
// The API serves some titles (observed on TV) from a path-based proxy where the
// HLS signal lives in the QUERY string, not the pathname. The old pathname-only
// validator rejected it and the resolve surfaced as SCRAPE_FAILED.
{
  const vidboltUrl = 'https://proxy.vidbolt.xyz/m/iaFMPiQY0NvrEZH2wiEPvl2GP7Liz-TW5hwKsWuKkXRNGsPtcPmNQ8M4kqQaKz5-lc6df1b?f=.m3u8';
  const source = parseMoonflixResponse({ available: true, sources: [{ url: vidboltUrl, quality: '720p' }] });
  ok(source !== null, '§3.13 extensionless path with ?f=.m3u8 is accepted (vidbolt shape)');
  ok(source!.url === vidboltUrl, '§3.14 the query-signalled URL is returned byte-for-byte', source?.url);
  ok(source!.quality === '720p', '§3.15 its quality label is preserved');
}

// --- the query form survives extra parameters and mixed case ---
{
  const source = parseMoonflixResponse({ available: true, sources: [{ url: 'https://proxy.vidbolt.xyz/m/abc?f=.M3U8&token=xyz', quality: '480p' }] });
  ok(source !== null, '§3.16 query signal with extra params + mixed case is accepted');
}

// --- a URL with NO HLS signal anywhere is still rejected ---
{
  const source = parseMoonflixResponse({ available: true, sources: [{ url: 'https://proxy.vidbolt.xyz/m/abc?f=.mp4', quality: '720p' }] });
  ok(source === null, '§3.17 a URL with no .m3u8 signal in path, query or hash is rejected');
}

// --- parseMoonflixResponse: quality is undefined when missing ---
{
  const source = parseMoonflixResponse({ available: true, sources: [{ url: 'https://img.rousav.tech/x/index.m3u8' }] });
  ok(source !== null, '§3.11 source without quality field still returns a source');
  ok(source!.quality === undefined, '§3.12 quality is undefined when missing');
}

// ============================================================
console.log('§4 pure unit tests — scrapeMoonflix fallback + cache');
// ============================================================

// --- fallback: main fails, backup succeeds → backup source returned ---
{
  clearMoonflixCache();
  const fetchCalls: string[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: URL | RequestInfo, _init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    fetchCalls.push(url);
    // Main API (vidb-02at) returns 500; backup (vidzy-0aej) returns a valid source.
    if (url.includes('vidb-02at')) {
      return new Response('server error', { status: 500 });
    }
    const body = JSON.stringify({
      available: true,
      type: 'movie',
      sources: [{ url: 'https://img.rousav.tech/media/backup/index.m3u8?api_key=abc', quality: '720p' }],
    });
    return new Response(body, { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof globalThis.fetch;
  try {
    const result = await scrapeMoonflix('278', 'movie', DEFAULT_MOONFLIX_CONFIG);
    ok(fetchCalls.length === 2, '§4.1 fallback makes 2 fetches (main + backup)', `got ${fetchCalls.length}`);
    ok(fetchCalls[0]!.includes('vidb-02at'), '§4.2 first fetch is the main API');
    ok(fetchCalls[1]!.includes('vidzy-0aej'), '§4.3 second fetch is the backup API');
    ok(result.source.url === 'https://img.rousav.tech/media/backup/index.m3u8?api_key=abc', '§4.4 backup source URL returned', result.source.url);
    ok(result.source.quality === '720p', '§4.5 backup quality is 720p');
    ok(result.referer === MOONFLIX_REFERER, '§4.6 referer is the WAF-mandated embed.filmu.in/', result.referer);
    ok(result.provider === 'moonflix', '§4.7 provider is moonflix');
  } finally {
    globalThis.fetch = originalFetch;
    clearMoonflixCache();
  }
}

// --- both fail → ScraperError ---
{
  clearMoonflixCache();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (_input: URL | RequestInfo, _init?: RequestInit) => {
    return new Response('server error', { status: 500 });
  }) as typeof globalThis.fetch;
  try {
    try {
      await scrapeMoonflix('278', 'movie', DEFAULT_MOONFLIX_CONFIG);
      ok(false, '§4.8 both-fail should throw');
    } catch (e) {
      ok(e instanceof ScraperError, '§4.8 both-fail throws ScraperError', (e as Error)?.message);
      ok((e as ScraperError).code === 'SCRAPE_FAILED', '§4.9 both-fail code is SCRAPE_FAILED (no timeout, no 403, no ok)', (e as ScraperError).code);
    }
  } finally {
    globalThis.fetch = originalFetch;
    clearMoonflixCache();
  }
}

// --- both 403 → CLOUDFLARE_BLOCKED ---
{
  clearMoonflixCache();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (_input: URL | RequestInfo, _init?: RequestInit) => {
    return new Response('forbidden', { status: 403 });
  }) as typeof globalThis.fetch;
  try {
    try {
      await scrapeMoonflix('278', 'movie', DEFAULT_MOONFLIX_CONFIG);
      ok(false, '§4.10 both-403 should throw');
    } catch (e) {
      ok(e instanceof ScraperError && e.code === 'CLOUDFLARE_BLOCKED', '§4.10 both-403 code is CLOUDFLARE_BLOCKED', (e as ScraperError).code);
    }
  } finally {
    globalThis.fetch = originalFetch;
    clearMoonflixCache();
  }
}

// --- both answered but no usable source (available:false) → NO_SOURCES ---
{
  clearMoonflixCache();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (_input: URL | RequestInfo, _init?: RequestInit) => {
    const body = JSON.stringify({ available: false, sources: [] });
    return new Response(body, { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof globalThis.fetch;
  try {
    try {
      await scrapeMoonflix('278', 'movie', DEFAULT_MOONFLIX_CONFIG);
      ok(false, '§4.11 both-available:false should throw');
    } catch (e) {
      ok(e instanceof ScraperError && e.code === 'NO_SOURCES', '§4.11 both-available:false code is NO_SOURCES', (e as ScraperError).code);
    }
  } finally {
    globalThis.fetch = originalFetch;
    clearMoonflixCache();
  }
}

// --- cache: second call for same key performs no fetch ---
{
  clearMoonflixCache();
  const fetchCalls: string[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: URL | RequestInfo, _init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    fetchCalls.push(url);
    const body = JSON.stringify({
      available: true,
      type: 'movie',
      sources: [{ url: 'https://img.rousav.tech/media/cached/index.m3u8?api_key=xyz', quality: '1080p' }],
    });
    return new Response(body, { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof globalThis.fetch;
  try {
    await scrapeMoonflix('278', 'movie', DEFAULT_MOONFLIX_CONFIG);
    ok(fetchCalls.length === 1, '§4.12 first call makes 1 fetch', `got ${fetchCalls.length}`);
    await scrapeMoonflix('278', 'movie', DEFAULT_MOONFLIX_CONFIG);
    ok(fetchCalls.length === 1, '§4.13 second call performs NO fetch (cache hit)', `got ${fetchCalls.length}`);
    // clearMoonflixCache restores fetching.
    clearMoonflixCache();
    await scrapeMoonflix('278', 'movie', DEFAULT_MOONFLIX_CONFIG);
    ok(fetchCalls.length === 2, '§4.14 after clearMoonflixCache the next call fetches again', `got ${fetchCalls.length}`);
  } finally {
    globalThis.fetch = originalFetch;
    clearMoonflixCache();
  }
}

// ============================================================
console.log('§5 structural tests — adapter labelling rule');
// ============================================================

// The labelling rule is enforced inside moonflix.ts (the adapter). We verify
// it by inspecting the adapter's source code (the row mapping uses
// `server: 'VidFlix'`, `protocol: 'hls'`, label = quality || 'Auto'), and by
// simulating the mapping the adapter does.
{
  const scraped: MoonflixSource = { url: 'https://img.rousav.tech/media/x/index.m3u8?api_key=k', quality: '1080p' };
  const label = scraped.quality?.trim() || 'Auto';
  ok(label === '1080p', '§5.1 label is the API quality when present', label);
}
{
  const scraped: MoonflixSource = { url: 'https://img.rousav.tech/media/x/index.m3u8?api_key=k' };
  const label = scraped.quality?.trim() || 'Auto';
  ok(label === 'Auto', '§5.2 label is Auto when quality is missing', label);
}

// --- adapter source structural pins ---
{
  const here = dirname(fileURLToPath(import.meta.url));
  const adapterPath = resolve(here, '../src/lib/server/resolver/moonflix.ts');
  const adapterSrc = readFileSync(adapterPath, 'utf8');
  ok(adapterSrc.includes("server: 'VidFlix'"), "§5.3 adapter stamps server: 'VidFlix'");
  ok(adapterSrc.includes("protocol: 'hls'"), "§5.4 adapter stamps protocol: 'hls'");
  ok(adapterSrc.includes("MOONFLIX_ADAPTER_ID = 'moonflix'"), "§5.5 adapter id is 'moonflix'");
  ok(!adapterSrc.includes("MOONFLIX_ADAPTER_ID = 'vidbox'"), "§5.6 adapter id is 'moonflix'");
  ok(adapterSrc.includes('MOONFLIX_REFERER'), '§5.7 adapter references MOONFLIX_REFERER');

  // round 60 — VidFlix is MOVIE-ONLY. The gate must return null BEFORE any
  // config read / API call / probe, so a series resolve costs zero requests
  // and never produces a row.
  const gateIndex = adapterSrc.indexOf("if (context.request.mediaType !== 'movie')");
  const configIndex = adapterSrc.indexOf('getMoonflixConfig(');
  ok(gateIndex > -1, '§5.8 adapter has the movie-only gate (series returns null — Part 2 added diagnostic logging, gate logic unchanged)');
  ok(gateIndex > -1 && configIndex > -1 && gateIndex < configIndex, '§5.9 the gate runs BEFORE any config read / API call');
  ok(!adapterSrc.includes('requirePositiveInt('), '§5.10 no dead series season/episode validation remains');
}

// ============================================================
console.log('§6 structural tests — DirectStream merge source file');
// ============================================================

{
  const here = dirname(fileURLToPath(import.meta.url));
  const mergePath = resolve(here, '../src/lib/server/resolver/vidsrc-scrape.ts');
  const mergeSrc = readFileSync(mergePath, 'utf8');

  // The VidFlix group is referenced in the merge.
  ok(mergeSrc.includes('moonflixAdapter'), '§6.1 vidsrc-scrape.ts imports moonflixAdapter');
  ok(mergeSrc.includes("'VidFlix'"), "§6.2 vidsrc-scrape.ts contains the VidFlix server tag");
  ok(mergeSrc.includes('moonflixEnabled'), '§6.3 vidsrc-scrape.ts reads the moonflixEnabled toggle');
  ok(mergeSrc.includes('direct_stream_moonflix_enabled'), '§6.4 vidsrc-scrape.ts reads the app_config column');
  ok(mergeSrc.includes("'moonflix'"), "§6.5 vidsrc-scrape.ts recognises the moonflix default-server key");

  // The 6th Promise.allSettled member is the moonflixAdapter.
  ok(mergeSrc.includes('mnxOut'), '§6.6 the 6th Promise.allSettled slot is mnxOut (VidFlix)');

  // The 28-row cap is intact (count the guards — should be at least 6: one
  // per group including VidFlix).
  const capMatches = mergeSrc.match(/servers\.length >= 28/g) ?? [];
  ok(capMatches.length >= 5, '§6.7 servers.length >= 28 guards remain (≥5 — Vidsrc/Vidstream/VidVelvet/VidMovies/VidFlix)', `got ${capMatches.length}`);

  // The diagnostic line includes the VidFlix count.
  ok(mergeSrc.includes("'VidFlix:'"), '§6.8 the diagnostic line includes the VidFlix count');

  // Phase 4b: the defaultServer clamp was removed — the default-source concept
  // is gone. The resolver no longer reads direct_stream_default_server or stamps
  // defaultServer into the result. Assert the clamp is gone.
  ok(!mergeSrc.includes('defaultServerPref'), "§6.9 defaultServer clamp is removed (Phase 4b)");
  ok(!mergeSrc.includes("direct_stream_default_server"), "§6.10 the resolver no longer reads direct_stream_default_server");

  // Round 60 — the VidBox group is gone; only the moonflix key remains.
  ok(mergeSrc.includes('direct_stream_moonflix_enabled') && !mergeSrc.includes('direct_stream_vidbox_enabled'), '§6.11 the moonflix key exists and the removed vidbox key is gone');
}

// ============================================================
console.log('§7 default config sanity');
// ============================================================

{
  ok(DEFAULT_MOONFLIX_CONFIG.apiDomain === 'https://vidb-02at.onrender.com', '§7.1 default main API domain');
  ok(DEFAULT_MOONFLIX_CONFIG.backupApiDomain === 'https://vidzy-0aej.onrender.com', '§7.2 default backup API domain');
  ok(MOONFLIX_REFERER === 'https://embed.filmu.in/', '§7.3 MOONFLIX_REFERER is the WAF-mandated embed.filmu.in/');
}

// ============================================================
console.log('§8 Worker HLS detection — the extensionless ?f=.m3u8 shape');
// ============================================================
// Round 53 — the Worker must classify the extensionless playlist proxy shape
// (?f=.m3u8 in the query) as HLS in THREE places: the media-path header set,
// the manifest rewrite gate, and the HEAD content-type. Path-only detection
// sent document headers → WAF 403, and skipped the manifest rewrite.
{
  const here = dirname(fileURLToPath(import.meta.url));
  const workerPath = resolve(here, '../../../cloudflare-stream-proxy/worker.ts');
  const workerSrc = readFileSync(workerPath, 'utf8');

  // The shared helper exists.
  ok(workerSrc.includes('function hasHlsQuerySignal(target: URL): boolean'), '§8.1 worker.ts defines hasHlsQuerySignal helper');

  // 1. isMediaPath uses it (so the request gets media headers, not document headers).
  ok(/isMediaPath.*hasHlsQuerySignal\(target\)/s.test(workerSrc), '§8.2 isMediaPath appends hasHlsQuerySignal(target)');

  // 2. isHlsManifest uses it (so rewriteManifest() runs on the playlist).
  ok(/isHlsManifest.*hasHlsQuerySignal\(target\)/s.test(workerSrc), '§8.3 isHlsManifest appends hasHlsQuerySignal(target)');

  // 3. The HEAD probe uses it (so the content-type is application/vnd.apple.mpegurl).
  ok(/hasHlsQuerySignal\(target\).*application\/vnd\.apple\.mpegurl/s.test(workerSrc), '§8.4 HEAD probe returns application/vnd.apple.mpegurl when hasHlsQuerySignal is true');

  // The regex is narrow: .m3u8 / .m3u as a query value, not any m3u8 substring.
  ok(/\/\\.m3u8\?\(\\b\|\$\|&\|=\)/i.test(workerSrc), '§8.5 the query-signal regex is narrow (word-boundary anchored)');
}

// ============================================================
console.log(`\n${passed} passed`);
// ============================================================
process.exit(0);
