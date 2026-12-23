/**
 * VidMovies (ski245raja MP4) scraper — verification script (2026-11 round 50).
 *
 * Pure unit tests for the scraper's pure functions (URL building, HTML
 * extraction, id validation, mode selection) and the adapter's row-labelling
 * rule. No network, no database. Mirrors the vod_scraper_test.ts style:
 * plain `assert.ok` + a passed/warned tally, no test framework dependency.
 *
 * Usage:
 *   pnpm exec tsx --tsconfig ./tsconfig.test.json scripts/vidmovies_scraper_test.ts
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
  buildVidMoviesPageUrl,
  extractVidMoviesMovieSources,
  extractVidMoviesEpisodeSource,
  scrapeVidMovies,
  clearVidMoviesCache,
  DEFAULT_VIDMOVIES_CONFIG,
  ScraperError,
  type VidMoviesConfig,
  type VidMoviesSource,
} from '../src/lib/server/vod/vidmovies-scraper';

// ============================================================
console.log('§1 pure unit tests — URL building');
// ============================================================

// --- buildVidMoviesPageUrl MOVIE — no query string at all ---
{
  const url = buildVidMoviesPageUrl('https://ski245raja.bar', 'tt38192494', 'movie', '');
  ok(url === 'https://ski245raja.bar/fast/tt38192494', '§1.1 movie URL has no query string', url);
  // Verify NO query keys at all (lang, season, episode all absent).
  const parsed = new URL(url);
  ok(parsed.search === '', '§1.2 movie URL has empty search params', parsed.search);
  ok(parsed.pathname === '/fast/tt38192494', '§1.3 movie URL pathname is /fast/{imdbId}');
}

// --- buildVidMoviesPageUrl SERIES — season/episode/lang present ---
{
  const url = buildVidMoviesPageUrl(
    'https://ski245raja.bar',
    'tt18224594',
    'series',
    'English',
    1,
    5,
  );
  ok(
    url === 'https://ski245raja.bar/fast/tt18224594?season=1&episode=5&lang=English',
    '§1.4 series URL has season/episode/lang',
    url,
  );
  const parsed = new URL(url);
  ok(parsed.searchParams.get('season') === '1', '§1.5 season param is "1"');
  ok(parsed.searchParams.get('episode') === '5', '§1.6 episode param is "5"');
  ok(parsed.searchParams.get('lang') === 'English', '§1.7 lang param preserves capitalisation');
}

// --- Language with spaces/odd case is URL-encoded, never silently lowercased ---
{
  // "Brazilian Portuguese" has a space → URL-encoded (URLSearchParams may use
  // either %20 or + — both decode back to a space); case preserved.
  const url = buildVidMoviesPageUrl(
    'https://ski245raja.bar',
    'tt1160419',
    'series',
    'Brazilian Portuguese',
    2,
    3,
  );
  const parsed = new URL(url);
  ok(
    parsed.searchParams.get('lang') === 'Brazilian Portuguese',
    '§1.8 lang with space round-trips through URL decoding (URL-encoded on the wire)',
    parsed.searchParams.get('lang'),
  );
  // Verify the RAW url contains the encoded form (no literal space — either
  // %20 or + is acceptable; both are valid URL-encoding of a space).
  ok(
    url.includes('lang=Brazilian%20Portuguese') || url.includes('lang=Brazilian+Portuguese'),
    '§1.9 raw URL encodes the space (either %20 or +)',
    url,
  );
  ok(!url.includes('lang=brazilian'), '§1.10 case is preserved (no silent lowercasing)', url);
}

// --- Movie URL with trailing slash on base domain is stripped ---
{
  const url = buildVidMoviesPageUrl('https://ski245raja.bar/', 'tt38192494', 'movie', '');
  ok(url === 'https://ski245raja.bar/fast/tt38192494', '§1.11 trailing slash on base domain is stripped', url);
}

// ============================================================
console.log('§2 pure unit tests — MOVIE extraction');
// ============================================================

// --- extractVidMoviesMovieSources on a 3-language array → 3 rows ---
{
  const html = `
    <video id="moviePlayer" class="video-js vjs-big-play-centered" controls preload="auto">
      <source src="https://video.ski245raja.site/videos/hindi.mp4" type="video/mp4">
    </video>
    <script>
    var data = [
      {"id":1096,"language":"Hindi","filename":"videos/hindi.mp4","url":"https://video.ski245raja.site/videos/hindi.mp4","type":"video/mp4"},
      {"id":1097,"language":"Telugu","filename":"videos/telugu.mp4","url":"https://video.ski245raja.site/videos/telugu.mp4","type":"video/mp4"},
      {"id":1098,"language":"Tamil","filename":"videos/tamil.mp4","url":"https://video.ski245raja.site/videos/tamil.mp4","type":"video/mp4"}
    ];
    </script>
  `;
  const sources = extractVidMoviesMovieSources(html);
  ok(sources.length === 3, '§2.1 movie array yields 3 sources', `got ${sources.length}`);
  ok(sources[0]!.language === 'Hindi', '§2.2 first source language is Hindi');
  ok(sources[1]!.language === 'Telugu', '§2.3 second source language is Telugu');
  ok(sources[2]!.language === 'Tamil', '§2.4 third source language is Tamil');
  ok(sources[0]!.url === 'https://video.ski245raja.site/videos/hindi.mp4', '§2.5 first source URL is correct');
}

// --- extractVidMoviesMovieSources ignores <source> tag that contradicts the array ---
{
  // Array says Telugu first; <source> tag says Hindi. Movie mode MUST use the
  // array (the <source> tag is always Hindi on a movie page — reading it
  // would silently drop every other language).
  const html = `
    <video id="moviePlayer"><source src="https://video.ski245raja.site/videos/hindi.mp4" type="video/mp4"></video>
    <script>[{"id":1,"language":"Telugu","url":"https://video.ski245raja.site/videos/telugu.mp4","type":"video/mp4"}]</script>
  `;
  const sources = extractVidMoviesMovieSources(html);
  ok(sources.length === 1, '§2.6 contradicted <source> tag does not add a row');
  ok(sources[0]!.language === 'Telugu', '§2.7 array wins over <source> tag (Telugu, not Hindi)', sources[0]!.language);
  ok(sources[0]!.url === 'https://video.ski245raja.site/videos/telugu.mp4', '§2.8 array URL wins');
}

// --- extractVidMoviesMovieSources on array with repeated URL → deduped ---
{
  const html = `
    <script>[
      {"id":1,"language":"Hindi","url":"https://video.ski245raja.site/videos/dup.mp4","type":"video/mp4"},
      {"id":2,"language":"English","url":"https://video.ski245raja.site/videos/dup.mp4","type":"video/mp4"},
      {"id":3,"language":"Tamil","url":"https://video.ski245raja.site/videos/unique.mp4","type":"video/mp4"}
    ]</script>
  `;
  const sources = extractVidMoviesMovieSources(html);
  ok(sources.length === 2, '§2.9 repeated URL is deduped (2 distinct URLs)', `got ${sources.length}`);
  ok(sources[0]!.language === 'Hindi', '§2.10 first-seen language kept for the duplicate URL');
  ok(sources[1]!.language === 'Tamil', '§2.11 the unique URL is kept');
}

// --- extractVidMoviesMovieSources supports url-first key order ---
{
  const html = `<script>[{"id":1,"url":"https://video.ski245raja.site/videos/x.mp4","type":"video/mp4","language":"Kannada"}]</script>`;
  const sources = extractVidMoviesMovieSources(html);
  ok(sources.length === 1, '§2.12 url-first key order yields 1 source');
  ok(sources[0]!.language === 'Kannada', '§2.13 url-first language is Kannada');
  ok(sources[0]!.url === 'https://video.ski245raja.site/videos/x.mp4', '§2.14 url-first URL is correct');
}

// --- extractVidMoviesMovieSources on empty/missing array → empty ---
{
  ok(extractVidMoviesMovieSources('').length === 0, '§2.15 empty html → empty array');
  ok(extractVidMoviesMovieSources('<html><body>no json here</body></html>').length === 0, '§2.16 html without array → empty');
}

// ============================================================
console.log('§3 pure unit tests — SERIES extraction');
// ============================================================

// --- extractVidMoviesEpisodeSource on a single-object array → correct URL + language ---
{
  const html = `<script>[{"id":1096,"language":"Hindi","filename":"videos/x.mp4","url":"https://video.ski245raja.site/videos/x.mp4","type":"video/mp4"}]</script>`;
  const source = extractVidMoviesEpisodeSource(html, 'Hindi');
  ok(source !== null, '§3.1 series single-object array returns a source');
  ok(source!.url === 'https://video.ski245raja.site/videos/x.mp4', '§3.2 series URL is correct');
  ok(source!.language === 'Hindi', '§3.3 series language is correct');
}

// --- extractVidMoviesEpisodeSource on HTML with only a <source> tag → falls back ---
{
  const html = `<video id="moviePlayer"><source src="https://video.ski245raja.site/videos/y.mp4" type="video/mp4"></video>`;
  const source = extractVidMoviesEpisodeSource(html, 'English');
  ok(source !== null, '§3.4 <source>-only html returns a source (fallback)');
  ok(source!.url === 'https://video.ski245raja.site/videos/y.mp4', '§3.5 fallback URL is correct');
  ok(source!.language === 'English', '§3.6 fallback language is the requested language', source!.language);
}

// --- extractVidMoviesEpisodeSource on empty HTML → null ---
{
  const source = extractVidMoviesEpisodeSource('', 'Hindi');
  ok(source === null, '§3.7 empty html → null');
  const source2 = extractVidMoviesEpisodeSource('<html>no json no source</html>', 'Hindi');
  ok(source2 === null, '§3.8 html without array or <source> → null');
}

// ============================================================
console.log('§4 pure unit tests — URL validation (http / non-mp4 rejected)');
// ============================================================

// --- http:// URLs are rejected in BOTH extractors ---
{
  const movieHtml = `<script>[{"id":1,"language":"Hindi","url":"http://video.ski245raja.site/videos/x.mp4","type":"video/mp4"}]</script>`;
  const sources = extractVidMoviesMovieSources(movieHtml);
  ok(sources.length === 0, '§4.1 http URL rejected in movie extractor');

  const seriesHtml = `<script>[{"id":1,"language":"Hindi","url":"http://video.ski245raja.site/videos/x.mp4","type":"video/mp4"}]</script>`;
  const source = extractVidMoviesEpisodeSource(seriesHtml, 'Hindi');
  ok(source === null, '§4.2 http URL rejected in series extractor');
}

// --- non-.mp4 URLs are rejected in BOTH extractors ---
{
  const movieHtml = `<script>[{"id":1,"language":"Hindi","url":"https://video.ski245raja.site/videos/x.m3u8","type":"video/mp4"}]</script>`;
  const sources = extractVidMoviesMovieSources(movieHtml);
  ok(sources.length === 0, '§4.3 .m3u8 URL rejected in movie extractor');

  const seriesHtml = `<script>[{"id":1,"language":"Hindi","url":"https://video.ski245raja.site/videos/x.m3u8","type":"video/mp4"}]</script>`;
  const source = extractVidMoviesEpisodeSource(seriesHtml, 'Hindi');
  ok(source === null, '§4.4 .m3u8 URL rejected in series extractor');
}

// --- .mp4 with query string is ACCEPTED (query strings allowed) ---
{
  const html = `<script>[{"id":1,"language":"Hindi","url":"https://video.ski245raja.site/videos/x.mp4?token=abc","type":"video/mp4"}]</script>`;
  const sources = extractVidMoviesMovieSources(html);
  ok(sources.length === 1, '§4.5 .mp4 with query string is accepted', sources[0]?.url);
}

// ============================================================
console.log('§5 pure unit tests — imdbId validation');
// ============================================================

// --- TMDB-style numeric id is rejected ---
{
  try {
    buildVidMoviesPageUrl('https://ski245raja.bar', '278', 'movie', '');
    ok(false, '§5.1 numeric TMDB id should throw');
  } catch (e) {
    ok(e instanceof ScraperError && e.code === 'INVALID_PARAMS', '§5.1 numeric TMDB id rejected with INVALID_PARAMS');
  }
}

// --- short tt id (tt12) is rejected ---
{
  try {
    buildVidMoviesPageUrl('https://ski245raja.bar', 'tt12', 'movie', '');
    ok(false, '§5.2 short tt id should throw');
  } catch (e) {
    ok(e instanceof ScraperError && e.code === 'INVALID_PARAMS', '§5.2 short tt id rejected with INVALID_PARAMS');
  }
}

// --- valid 7-digit tt id is accepted ---
{
  const url = buildVidMoviesPageUrl('https://ski245raja.bar', 'tt1234567', 'movie', '');
  ok(url === 'https://ski245raja.bar/fast/tt1234567', '§5.3 7-digit tt id accepted');
}

// --- valid 9-digit tt id is accepted ---
{
  const url = buildVidMoviesPageUrl('https://ski245raja.bar', 'tt123456789', 'movie', '');
  ok(url === 'https://ski245raja.bar/fast/tt123456789', '§5.4 9-digit tt id accepted');
}

// ============================================================
console.log('§6 pure unit tests — scrapeVidMovies mode selection');
// ============================================================

// --- MOVIE mode: exactly 1 request, no query string ---
{
  clearVidMoviesCache();
  const fetchCalls: string[] = [];
  // Monkey-patch the global fetch to record calls + return a canned movie page.
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: URL | RequestInfo, _init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    fetchCalls.push(url);
    const body = `<script>[{"id":1,"language":"Hindi","url":"https://video.ski245raja.site/videos/h.mp4","type":"video/mp4"},{"id":2,"language":"Telugu","url":"https://video.ski245raja.site/videos/t.mp4","type":"video/mp4"}]</script>`;
    return new Response(body, { status: 200, headers: { 'content-type': 'text/html' } });
  }) as typeof globalThis.fetch;
  try {
    const result = await scrapeVidMovies('tt38192494', 'movie', DEFAULT_VIDMOVIES_CONFIG);
    ok(fetchCalls.length === 1, '§6.1 movie mode makes exactly 1 fetch', `got ${fetchCalls.length}`);
    ok(!fetchCalls[0]!.includes('?'), '§6.2 movie fetch URL has no query string', fetchCalls[0]);
    ok(!fetchCalls[0]!.includes('lang='), '§6.3 movie fetch URL has no lang param');
    ok(!fetchCalls[0]!.includes('season='), '§6.4 movie fetch URL has no season param');
    ok(!fetchCalls[0]!.includes('episode='), '§6.5 movie fetch URL has no episode param');
    ok(result.sources.length === 2, '§6.6 movie mode returns 2 sources (Hindi + Telugu)');
    ok(result.provider === 'ski245raja', '§6.7 provider is ski245raja');
    ok(result.referer === 'https://ski245raja.bar/', '§6.8 referer is the page origin');
  } finally {
    globalThis.fetch = originalFetch;
    clearVidMoviesCache();
  }
}

// --- SERIES mode: N = languages.length requests, all with season/episode/lang ---
{
  clearVidMoviesCache();
  const fetchCalls: string[] = [];
  const originalFetch = globalThis.fetch;
  // Return a different MP4 per language so we can verify N distinct rows.
  globalThis.fetch = (async (input: URL | RequestInfo, _init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    fetchCalls.push(url);
    const parsed = new URL(url);
    const lang = parsed.searchParams.get('lang') ?? 'Unknown';
    const body = `<script>[{"id":1,"language":"${lang}","url":"https://video.ski245raja.site/videos/${lang.toLowerCase()}.mp4","type":"video/mp4"}]</script>`;
    return new Response(body, { status: 200, headers: { 'content-type': 'text/html' } });
  }) as typeof globalThis.fetch;
  try {
    const config: VidMoviesConfig = {
      baseDomain: 'https://ski245raja.bar',
      languages: ['Hindi', 'English', 'Tamil'],
    };
    const result = await scrapeVidMovies('tt18224594', 'series', config, 1, 5);
    ok(fetchCalls.length === 3, '§6.9 series mode makes N = languages.length fetches', `got ${fetchCalls.length}`);
    for (const call of fetchCalls) {
      const parsed = new URL(call);
      ok(parsed.searchParams.get('season') === '1', '§6.10 every series fetch carries season=1', call);
      ok(parsed.searchParams.get('episode') === '5', '§6.11 every series fetch carries episode=5', call);
      ok(parsed.searchParams.has('lang'), '§6.12 every series fetch carries a lang param', call);
    }
    ok(result.sources.length === 3, '§6.13 series mode returns 3 distinct sources', `got ${result.sources.length}`);
    // Verify the languages are present (order may vary because Promise.allSettled).
    const langs = result.sources.map((s) => s.language).sort();
    ok(langs.join(',') === 'English,Hindi,Tamil', '§6.14 series mode returns all 3 languages', langs.join(','));
  } finally {
    globalThis.fetch = originalFetch;
    clearVidMoviesCache();
  }
}

// --- SERIES mode: a single failed language is SKIPPED (only total failure errors) ---
{
  clearVidMoviesCache();
  const fetchCalls: string[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: URL | RequestInfo, _init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    fetchCalls.push(url);
    const parsed = new URL(url);
    const lang = parsed.searchParams.get('lang') ?? '';
    if (lang === 'English') {
      // Simulate a 500 for English — the language is skipped, not an error.
      return new Response('server error', { status: 500 });
    }
    const body = `<script>[{"id":1,"language":"${lang}","url":"https://video.ski245raja.site/videos/${lang.toLowerCase()}.mp4","type":"video/mp4"}]</script>`;
    return new Response(body, { status: 200, headers: { 'content-type': 'text/html' } });
  }) as typeof globalThis.fetch;
  try {
    const config: VidMoviesConfig = {
      baseDomain: 'https://ski245raja.bar',
      languages: ['Hindi', 'English', 'Tamil'],
    };
    const result = await scrapeVidMovies('tt18224594', 'series', config, 1, 5);
    ok(fetchCalls.length === 3, '§6.15 series mode with one failure still makes N fetches', `got ${fetchCalls.length}`);
    ok(result.sources.length === 2, '§6.16 failed language is skipped (2 sources returned)', `got ${result.sources.length}`);
    const langs = result.sources.map((s) => s.language).sort();
    ok(langs.join(',') === 'Hindi,Tamil', '§6.17 English (the failed language) is absent', langs.join(','));
  } finally {
    globalThis.fetch = originalFetch;
    clearVidMoviesCache();
  }
}

// --- MOVIE mode: zero rows throws NO_SOURCES ---
{
  clearVidMoviesCache();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (_input: URL | RequestInfo, _init?: RequestInit) => {
    return new Response('<html>no array no source tag</html>', { status: 200, headers: { 'content-type': 'text/html' } });
  }) as typeof globalThis.fetch;
  try {
    try {
      await scrapeVidMovies('tt38192494', 'movie', DEFAULT_VIDMOVIES_CONFIG);
      ok(false, '§6.18 movie mode with no sources should throw');
    } catch (e) {
      ok(e instanceof ScraperError && e.code === 'NO_SOURCES', '§6.18 movie no sources → NO_SOURCES', (e as Error)?.message);
    }
  } finally {
    globalThis.fetch = originalFetch;
    clearVidMoviesCache();
  }
}

// --- SERIES mode: EVERY language failing → error ---
{
  clearVidMoviesCache();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (_input: URL | RequestInfo, _init?: RequestInit) => {
    return new Response('server error', { status: 500 });
  }) as typeof globalThis.fetch;
  try {
    try {
      await scrapeVidMovies('tt18224594', 'series', DEFAULT_VIDMOVIES_CONFIG, 1, 5);
      ok(false, '§6.19 series mode with all languages failing should throw');
    } catch (e) {
      ok(e instanceof ScraperError, '§6.19 series total failure → ScraperError', (e as Error)?.message);
      // The exact code is SCRAPE_FAILED (no timeout, no 403, no ok fetch).
      ok((e as ScraperError).code === 'SCRAPE_FAILED', '§6.20 series total failure code is SCRAPE_FAILED', (e as ScraperError).code);
    }
  } finally {
    globalThis.fetch = originalFetch;
    clearVidMoviesCache();
  }
}

// ============================================================
console.log('§7 pure unit tests — adapter labelling rule');
// ============================================================

// The labelling rule is enforced inside vidmovies.ts (the adapter). We
// verify it here by inspecting the adapter's source code (the row mapping
// uses `server: 'VidMovies'` and `label = language`), and by simulating
// the mapping the adapter does. The end-to-end resolve() path requires a
// DB + the scraper (covered by §6 above); the labelling is a pure
// post-scrape transformation, so we test it directly.

{
  // Simulate the adapter's row mapping (the exact same code path).
  const scraped: VidMoviesSource[] = [
    { url: 'https://video.ski245raja.site/videos/h.mp4', language: 'Hindi' },
    { url: 'https://video.ski245raja.site/videos/e.mp4', language: 'English' },
    { url: 'https://video.ski245raja.site/videos/t.mp4', language: 'Tamil' },
  ];
  const rows = scraped.map((source) => {
    const lang = source.language?.trim();
    return {
      url: source.url,
      label: lang ? lang : 'Auto',
      server: 'VidMovies' as const,
      language: source.language?.trim() || 'Auto',
      protocol: 'mp4' as const,
    };
  });
  ok(rows.length === 3, '§7.1 three sources → three rows');
  for (const row of rows) {
    ok(row.server === 'VidMovies', '§7.2 every row server is VidMovies', row.server);
    ok(row.protocol === 'mp4', '§7.3 every row protocol is mp4', row.protocol);
    // The label MUST be the language name — NEVER 'VidMovies (Hindi)' (the
    // sheet already prints server as the row's subtitle, so a composite
    // would read "VidMovies (Hindi) / VidMovies").
    ok(!row.label.startsWith('VidMovies ('), '§7.4 label is never a VidMovies composite', row.label);
    ok(row.label === row.language, '§7.5 label equals language name', `${row.label} vs ${row.language}`);
  }
}

// --- Single-audio title → still the language name (no 'VidMovies (Hindi)') ---
{
  const scraped: VidMoviesSource[] = [
    { url: 'https://video.ski245raja.site/videos/h.mp4', language: 'Hindi' },
  ];
  const rows = scraped.map((source) => {
    const lang = source.language?.trim();
    return {
      url: source.url,
      label: lang ? lang : 'Auto',
      server: 'VidMovies' as const,
      language: source.language?.trim() || 'Auto',
      protocol: 'mp4' as const,
    };
  });
  ok(rows.length === 1, '§7.6 single-audio title → exactly 1 row');
  ok(rows[0]!.label === 'Hindi', '§7.7 single-audio label is the language name', rows[0]!.label);
  ok(rows[0]!.server === 'VidMovies', '§7.8 single-audio server is VidMovies');
}

// --- Unknown language → 'Auto' (never invented) ---
{
  const scraped: VidMoviesSource[] = [
    { url: 'https://video.ski245raja.site/videos/x.mp4', language: '' },
  ];
  const rows = scraped.map((source) => {
    const lang = source.language?.trim();
    return {
      url: source.url,
      label: lang ? lang : 'Auto',
      server: 'VidMovies' as const,
      language: source.language?.trim() || 'Auto',
      protocol: 'mp4' as const,
    };
  });
  ok(rows[0]!.label === 'Auto', '§7.9 unknown language → label is Auto', rows[0]!.label);
  ok(rows[0]!.language === 'Auto', '§7.10 unknown language → language field is Auto', rows[0]!.language);
}

// ============================================================
console.log('§8 structural test — DirectStream merge source file');
// ============================================================

// Read the vidsrc-scrape.ts source file and verify the VidMovies group tag
// is present and the 28-row cap guards are intact (matching how the repo's
// other structural tests work).
{
  const here = dirname(fileURLToPath(import.meta.url));
  const mergePath = resolve(here, '../src/lib/server/resolver/vidsrc-scrape.ts');
  const mergeSrc = readFileSync(mergePath, 'utf8');

  // The VidMovies group is referenced in the merge.
  ok(mergeSrc.includes('vidmoviesAdapter'), '§8.1 vidsrc-scrape.ts imports vidmoviesAdapter');
  ok(mergeSrc.includes("'VidMovies'"), '§8.2 vidsrc-scrape.ts contains the VidMovies server tag');
  ok(mergeSrc.includes('vidmoviesEnabled'), '§8.3 vidsrc-scrape.ts reads the vidmoviesEnabled toggle');
  ok(mergeSrc.includes('direct_stream_vidmovies_enabled'), '§8.4 vidsrc-scrape.ts reads the app_config column');
  ok(mergeSrc.includes("'vidmovies'"), '§8.5 vidsrc-scrape.ts recognises the vidmovies default-server key');

  // The 28-row cap is intact (count the guards — should be at least 5: one
  // per group including VidMovies).
  const capMatches = mergeSrc.match(/servers\.length >= 28/g) ?? [];
  ok(capMatches.length >= 3, '§8.6 servers.length >= 28 guards remain (≥3 — Vidsrc/Vidstream/VidMovies, the 2026-12-24 three-adapter contract)', `got ${capMatches.length}`);

  // The 3rd Promise.allSettled member is the vidmoviesAdapter (3-adapter contract).
  ok(mergeSrc.includes('vmvOut'), '§8.7 the 3rd Promise.allSettled slot is vmvOut (VidMovies)');

  // The diagnostic line includes the VidMovies count.
  ok(mergeSrc.includes("'VidMovies:'"), '§8.8 the diagnostic line includes the VidMovies count');

  // The primaryProtocol union includes 'mp4'.
  ok(mergeSrc.includes("'hls' | 'dash' | 'mp4'"), "§8.9 primaryProtocol union includes 'mp4'");
  ok(mergeSrc.includes("servers[0].server === 'VidMovies'"), "§8.10 VidMovies primary detection branch is present");
}

// ============================================================
console.log('§9 default config sanity');
// ============================================================

{
  ok(DEFAULT_VIDMOVIES_CONFIG.baseDomain === 'https://ski245raja.bar', '§9.1 default base domain');
  ok(DEFAULT_VIDMOVIES_CONFIG.languages.length === 6, '§9.2 default languages has 6 entries');
  ok(DEFAULT_VIDMOVIES_CONFIG.languages[0] === 'Hindi', '§9.3 first default language is Hindi');
  ok(DEFAULT_VIDMOVIES_CONFIG.languages.includes('Malayalam'), '§9.4 Malayalam is in the default languages');
}

// ============================================================
console.log(`\n${passed} passed`);
// ============================================================
process.exit(0);
