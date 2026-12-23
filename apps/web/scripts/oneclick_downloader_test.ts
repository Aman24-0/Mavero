import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  buildOneClickPageUrl,
  clearOneClickCache,
  clearOneClickResolveCache,
  lookupOneClickCache,
  oneclickCacheKey,
  parseOneClickHtml,
  qualityHeight,
  refreshOneClickInBackground,
  resolveOneClickHref,
  scrapeOneClick,
  storeOneClickCache,
  ONECLICK_ORIGIN,
  ONECLICK_MAX_ROWS,
  type OneClickRequest,
} from '$lib/server/downloader/oneclick';
import { parseDownloadProviderForm, DownloaderValidationError } from '$lib/server/downloader/validation';
import { checkRateLimit, resetRateLimitsForTests, RATE_LIMIT_RULES } from '$lib/server/http/rate-limit';
import type { DownloadProviderType } from '$lib/shared/downloader';

/**
 * ONE CLICK — native downloader regression suite.
 *
 * Covers the task contract for the type='native' streamrip scraper:
 *   §1  live-markup parsing (cards, dedupe, cap, derived qualities,
 *       "Size unknown", optional languages, h1-img-alt title)
 *   §2  scrape fetch contract (Chrome UA + Accept: text/html, trusted
 *       origin, manual redirects re-validated, timeout/blocked typed
 *       reasons — never throws)
 *   §3  /get?t= resolver (href validation = no open redirect, manual
 *       redirect + Location + filename, 200 direct serve, 5-min cache)
 *   §4  parsed-result cache (30-min fresh, 2-h stale, negative TTL,
 *       background-refresh guard)
 *   §5  rate limit (20 per 10 MINUTES; 21st denied; window-aware
 *       eviction keeps 10-min buckets alive)
 *   §6  shared type 'native' + admin form validation (native templates
 *       optional; embed/json unchanged)
 *
 * Pure/deterministic: no network, no Supabase. Fetch is injected. The HTML
 * fixtures are distilled from the REAL live pages fetched 2026-12-22
 * (movie 693134 + tv 1396 s1e1) — same element structure, class hooks, and
 * field values the upstream serves.
 */

let passed = 0;
function ok(condition: unknown, label: string) {
  assert.ok(condition, label);
  passed += 1;
  console.log(`  ok ${passed} - ${label}`);
}

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative: string) => readFileSync(path.join(REPO_ROOT, relative), 'utf8');

// ============================================================
// Fixtures — distilled from the REAL live markup (verified 2026-12-22)
// ============================================================

/** The card anchor streamrip serves (verbatim structure + class hooks). */
function card(opts: {
  href: string;
  quality: string;
  source: string;
  languages?: string;
  size: string;
}): string {
  const languagesSpan = opts.languages === undefined
    ? ''
    : `<span class="mt-0.5 block break-words text-xs leading-snug text-white/55 line-clamp-2">${opts.languages}</span>`;
  return `<a href="${opts.href}" rel="nofollow noopener" class="group flex min-w-0 items-center gap-3 rounded-2xl border border-white/[0.07] bg-white/[0.04] p-3 transition-colors hover:border-white/20 hover:bg-white/[0.08]"><span class="flex h-11 min-w-[3.25rem] shrink-0 items-center justify-center rounded-xl border px-2 font-display text-sm font-extrabold bg-amber-300/15 text-amber-200 border-amber-300/30">${opts.quality}</span><span class="min-w-0 flex-1"><span class="block truncate text-sm font-semibold">${opts.source}</span>${languagesSpan}<span class="mt-0.5 block text-xs text-white/40">${opts.size}</span></span><span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/[0.08] text-white/60 transition-colors group-hover:bg-white/[0.16] group-hover:text-white"><svg class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M5 20h14" stroke-linecap="round" stroke-linejoin="round"></path></svg></span></a>`;
}

const MOVIE_FIXTURE = `<!DOCTYPE html><html><head><title>Streamrip — Movie, TV &amp; anime download pages</title></head><body><div><header><div class="min-w-0"><h1><img src="https://image.tmdb.org/t/p/w500/gOWf4IYBP2m1Q7dhbQJkwxH714x.png" alt="Dune: Part Two" fetchPriority="high" class="block h-auto max-h-14 w-auto max-w-in(100%,16rem)] object-contain object-left"/></h1></div></header><main><section id="downloads"><div hidden id="S:0"><div class="space-y-7"><div><div class="mb-3 flex items-center gap-2.5"><span class="rounded-md bg-white/10 px-2 py-0.5 font-display text-xs font-bold tracking-wide">Other</span><span class="text-sm text-white/50">Mirrors and other formats</span><span class="ml-auto text-xs text-white/35">5</span></div><div class="grid grid-cols-1 gap-2 sm:grid-cols-2">${card({ href: '/get?t=AAA', quality: '4K', source: 'Vault', languages: 'Hindi + English', size: '64.89 GB' })}${card({ href: '/get?t=BBB', quality: '4K', source: 'Harbor', languages: 'Hindi + English', size: '18.9 GB' })}${card({ href: '/get?t=CCC', quality: '1080p', source: 'Vault', languages: 'Hindi + English', size: '8.12 GB' })}${card({ href: '/get?t=DDD', quality: '720p', source: 'Summit', languages: 'English', size: 'Size unknown' })}${card({ href: '/get?t=EEE', quality: '480p', source: 'Beacon', languages: 'Hindi + English', size: 'Size unknown' })}${card({ href: '/get?t=AAA', quality: '4K', source: 'Vault', languages: 'Hindi + English', size: '64.89 GB' })}</div></div></div></div></section></main></div></body></html>`;

const TV_FIXTURE = `<!DOCTYPE html><html><head><title>Streamrip — Movie, TV &amp; anime download pages</title></head><body><div><header><div class="min-w-0"><h1><img src="https://image.tmdb.org/t/p/w500/ggFHVNu6YYI5OnGV0x13624OAa8.png" alt="Breaking Bad" fetchPriority="high" class="block h-auto max-h-14 w-auto"/></h1><p class="mt-2 text-sm text-white/60 sm:text-base">Season 1 · Episode 1 · Pilot</p></div></header><main><section id="downloads"><div hidden id="S:0"><div class="grid grid-cols-1 gap-2 sm:grid-cols-2">${card({ href: '/get?t=TV1', quality: '4K', source: 'Vault', size: 'Size unknown' })}${card({ href: '/get?t=TV2', quality: '1080p', source: 'Vault', size: 'Size unknown' })}${card({ href: '/get?t=TV3', quality: '480p', source: 'Beacon', languages: 'English', size: 'Size unknown' })}</div></div></section></main></div></body></html>`;

const HTML_HEADERS = { 'content-type': 'text/html; charset=utf-8' };

// ============================================================
// §1 Live-markup parsing
// ============================================================

{
  const parsed = parseOneClickHtml(MOVIE_FIXTURE);
  assert.equal(parsed.title, 'Dune: Part Two', 'title from the h1 poster alt');
  assert.equal(parsed.sources.length, 5, 'six anchors, one DUPLICATE href deduped to 5 rows');
  assert.equal(parsed.sources[0].href, '/get?t=AAA');
  assert.equal(parsed.sources[0].source, 'Vault');
  assert.equal(parsed.sources[0].quality, '4K');
  assert.equal(parsed.sources[0].languages, 'Hindi + English');
  assert.equal(parsed.sources[0].size, '64.89 GB');
  assert.equal(parsed.sources[0].getUrl, `${ONECLICK_ORIGIN}/get?t=AAA`, 'getUrl is the absolute streamrip URL');
  assert.deepEqual(parsed.qualities, ['4K', '1080p', '720p', '480p'], 'qualities derived from the rows, sorted 4K → 1080p → 720p → 480p');
  ok(true, '§1 movie fixture parses: 5 rows (dedupe), title, derived qualities');
}

{
  const parsed = parseOneClickHtml(TV_FIXTURE);
  assert.equal(parsed.title, 'Breaking Bad');
  assert.equal(parsed.sources.length, 3);
  // TV cards with NO languages span parse to '' (optional line).
  assert.equal(parsed.sources[0].languages, '', 'missing languages span → empty string');
  // Upstream writes the literal "Size unknown" INSIDE the text-white/40 span
  // (verified live 2026-12-23 on tv/1396/1/1: every card). The parser
  // normalizes it to '' so the API never emits the literal string; the UI's
  // sizeText() renders empty as "—".
  assert.equal(parsed.sources[0].size, '', 'literal "Size unknown" → normalized to empty (never emitted)');
  assert.deepEqual(parsed.qualities, ['4K', '1080p', '480p']);
  ok(true, '§1 tv fixture parses: optional languages, no 720p → 3 quality buttons, grid derives from real data');
}

{
  // A real size string passes through VERBATIM (no normalization side effects).
  const sizedParsed = parseOneClickHtml(
    `<h1><img alt="S" /></h1>${card({ href: '/get?t=S1', quality: '4K', source: 'Vault', size: '64.89 GB' })}`
  );
  assert.equal(sizedParsed.sources[0].size, '64.89 GB', 'real size strings stay verbatim');
  ok(true, '§1 size normalization leaves real sizes untouched');
}

{
  // 50 distinct cards → capped at 40 (task contract).
  const many = Array.from({ length: 50 }, (_, i) =>
    card({ href: `/get?t=N${i}`, quality: '1080p', source: 'Vault', size: '1 GB' })
  ).join('');
  const parsed = parseOneClickHtml(`<h1><img alt="X" /></h1><div>${many}</div>`);
  assert.equal(parsed.sources.length, ONECLICK_MAX_ROWS, 'row cap enforced at 40');
  ok(true, '§1 row cap: 50 cards → 40 rows');
}

{
  assert.equal(qualityHeight('4K'), 2160);
  assert.equal(qualityHeight('1080p'), 1080);
  assert.equal(qualityHeight('480p'), 480);
  assert.equal(qualityHeight('Other'), -1, 'unknown labels sort last');
  ok(true, '§1 quality ordering map');
}

// ============================================================
// §2 Scrape fetch contract
// ============================================================

{
  const calls: Array<{ url: string; headers: Record<string, string> }> = [];
  const result = await scrapeOneClick({ mediaType: 'movie', tmdbId: '693134' } satisfies OneClickRequest, {
    fetcher: (async (url: string | URL, init?: RequestInit) => {
      calls.push({ url: String(url), headers: init?.headers as Record<string, string> });
      return new Response(MOVIE_FIXTURE, { status: 200, headers: HTML_HEADERS });
    }) as unknown as typeof fetch,
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `${ONECLICK_ORIGIN}/movie/693134`, 'movie page URL');
  assert.match(calls[0].headers['user-agent'], /Chrome/, 'desktop Chrome UA sent');
  assert.match(calls[0].headers['accept'], /text\/html/, 'Accept: text/html sent');
  assert.equal(result.sources.length, 5);
  assert.equal(result.title, 'Dune: Part Two');
  assert.equal(result.reason, undefined, 'success has no reason');
  ok(true, '§2 movie scrape: Chrome UA + Accept text/html + parse');
}

{
  const result = await scrapeOneClick({ mediaType: 'tv', tmdbId: '1396', season: 1, episode: 1 } satisfies OneClickRequest, {
    fetcher: (async () => new Response(TV_FIXTURE, { status: 200, headers: HTML_HEADERS })) as unknown as typeof fetch,
  });
  assert.equal(result.sources.length, 3);
  ok(true, '§2 tv scrape: /tv/1396/1/1 page parses');
}

{
  // Timeout → typed reason 'timeout', never throws.
  const result = await scrapeOneClick({ mediaType: 'movie', tmdbId: '693134' }, {
    fetcher: (async () => new Promise<never>((_, reject) => {
      const error = new Error('aborted');
      error.name = 'AbortError';
      reject(error);
    })) as unknown as typeof fetch,
  });
  assert.equal(result.reason, 'timeout');
  assert.equal(result.sources.length, 0);
  ok(true, '§2 abort → typed reason timeout, empty list, no throw');
}

{
  const result = await scrapeOneClick({ mediaType: 'movie', tmdbId: '693134' }, {
    fetcher: (async () => new Response('blocked', { status: 403 })) as unknown as typeof fetch,
  });
  assert.equal(result.reason, 'blocked');
  ok(true, '§2 HTTP 403 → typed reason blocked');
}

{
  const result = await scrapeOneClick({ mediaType: 'movie', tmdbId: '693134' }, {
    fetcher: (async () => new Response('no cards', { status: 200, headers: HTML_HEADERS })) as unknown as typeof fetch,
  });
  assert.equal(result.reason, 'no-cards');
  assert.equal(result.sources.length, 0);
  ok(true, '§2 page without /get cards → empty list + typed reason');
}

{
  // Redirect leaving the trusted origin is REFUSED without following.
  const followed: string[] = [];
  const result = await scrapeOneClick({ mediaType: 'movie', tmdbId: '693134' }, {
    fetcher: (async (url: string | URL) => {
      followed.push(String(url));
      if (String(url) === `${ONECLICK_ORIGIN}/movie/693134`) {
        return new Response('', { status: 302, headers: { location: 'https://evil.example.net/x' } });
      }
      return new Response(MOVIE_FIXTURE, { status: 200, headers: HTML_HEADERS });
    }) as unknown as typeof fetch,
  });
  assert.equal(result.reason, 'blocked', 'off-origin redirect refused');
  assert.equal(followed.length, 1, 'the off-origin hop is never followed');
  ok(true, '§2 off-origin redirect refused (SSRF guard)');
}

{
  assert.equal(buildOneClickPageUrl({ mediaType: 'tv', tmdbId: '1396', season: 1, episode: 1 }), `${ONECLICK_ORIGIN}/tv/1396/1/1`);
  ok(true, '§2 page URL construction');
}

// ============================================================
// §3 /get?t= resolver
// ============================================================

{
  const requests: Array<{ url: string; headers: Record<string, string>; redirect: string }> = [];
  const result = await resolveOneClickHref('/get?t=ABC123', {
    fetcher: (async (url: string | URL, init?: RequestInit) => {
      requests.push({ url: String(url), headers: init?.headers as Record<string, string>, redirect: String(init?.redirect) });
      return new Response('', {
        status: 302,
        headers: {
          location: 'https://cdn.example.workers.dev/1/Breaking.Bad.S01E01.Pilot.2160p.mkv',
        },
      });
    }) as unknown as typeof fetch,
  });
  assert.ok(result.ok, '302 resolves');
  if (result.ok) {
    assert.equal(result.url, 'https://cdn.example.workers.dev/1/Breaking.Bad.S01E01.Pilot.2160p.mkv');
    assert.equal(result.filename, 'Breaking.Bad.S01E01.Pilot.2160p.mkv', 'filename from last path segment');
  }
  assert.equal(requests[0].url, `${ONECLICK_ORIGIN}/get?t=ABC123`);
  assert.equal(requests[0].redirect, 'manual');
  assert.equal(requests[0].headers['range'], 'bytes=0-0', 'one-byte Range probe');
  ok(true, '§3 resolve: manual redirect + Range probe + filename');
}

{
  // R2-style signed URL: filename from response-content-disposition param.
  const signed = 'https://556.r2.cloudflarestorage.com/hub2/Dune.mkv?X-Amz-Expires=10800&response-content-disposition=Dune.Part.Two.2024.1080p.mkv&X-Amz-Signature=abc';
  clearOneClickResolveCache();
  let calls = 0;
  const first = await resolveOneClickHref('/get?t=R2SIG', {
    fetcher: (async () => {
      calls += 1;
      return new Response('', { status: 302, headers: { location: signed } });
    }) as unknown as typeof fetch,
  });
  assert.ok(first.ok);
  if (first.ok) {
    assert.equal(first.filename, 'Dune.Part.Two.2024.1080p.mkv', 'filename from response-content-disposition');
    assert.equal(first.cache, 'miss');
  }
  // 5-minute cache: the second resolve does NOT refetch.
  const second = await resolveOneClickHref('/get?t=R2SIG', {
    fetcher: (async () => {
      calls += 1;
      return new Response('', { status: 302, headers: { location: signed } });
    }) as unknown as typeof fetch,
  });
  assert.equal(calls, 1, 'cached resolve never refetches within 5 minutes');
  assert.ok(second.ok && second.cache === 'hit');
  ok(true, '§3 resolve: R2 filename + 5-min cache hit with no upstream fetch');
}

{
  // 200 → direct serve: url is the streamrip URL itself.
  clearOneClickResolveCache();
  const result = await resolveOneClickHref('/get?t=DIRECT', {
    fetcher: (async () => new Response('x', {
      status: 200,
      headers: { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="movie.mkv"' },
    })) as unknown as typeof fetch,
  });
  assert.ok(result.ok, '200 is a valid direct serve');
  if (result.ok) {
    assert.equal(result.url, `${ONECLICK_ORIGIN}/get?t=DIRECT`);
    assert.equal(result.filename, 'movie.mkv');
  }
  ok(true, '§3 resolve: 200 → direct serve with Content-Disposition filename');
}

{
  // Task 6 — hotlink-guarded third-party hosts: the resolver hands back the
  // PAGE a normal visitor would open instead of the rejected API URL.
  // pixeldrain answers {"value":"hotlink_detected"} on /api/file/<id>; its
  // public page is /u/<id>.
  const pixeldrainCases: Array<{ location: string; expectedUrl: string; note: string }> = [
    { location: 'https://pixeldrain.dev/api/file/AbCdE123', expectedUrl: 'https://pixeldrain.com/u/AbCdE123', note: 'pixeldrain.dev API → pixeldrain.com page' },
    { location: 'https://pixeldrain.com/api/file/xyz789?download', expectedUrl: 'https://pixeldrain.com/u/xyz789', note: 'pixeldrain.com API → page' },
    { location: 'https://media.pixeldrain.dev/api/file/q9r', expectedUrl: 'https://pixeldrain.com/u/q9r', note: 'subdomain matches the suffix map' },
    { location: 'https://pixeldrain.dev/u/AbCdE123', expectedUrl: 'https://pixeldrain.dev/u/AbCdE123', note: 'already-page URLs pass through unchanged' },
    { location: 'https://cdn.example.workers.dev/file.mkv', expectedUrl: 'https://cdn.example.workers.dev/file.mkv', note: "unknown hosts keep today's behaviour" },
  ];
  for (const [index, testCase] of pixeldrainCases.entries()) {
    const result = await resolveOneClickHref(`/get?t=PD${index}`, {
      fetcher: (async (_url: string | URL, _init?: RequestInit) =>
        new Response('', { status: 302, headers: { location: testCase.location } })) as unknown as typeof fetch,
    });
    assert.ok(result.ok, `case ${index} resolves`);
    if (result.ok) assert.equal(result.url, testCase.expectedUrl, testCase.note);
  }
  ok(true, '§3 resolve: mapped hotlink-guarded hosts open the visitor PAGE, unknown hosts unchanged');
}

{
  // Open-redirect guard: anything not starting with /get?t= is rejected
  // BEFORE any fetch.
  let fetched = false;
  for (const bad of [
    'https://evil.example.net/get?t=x',
    '/other?t=x',
    '/get',
    '//evil.example.net/get?t=x',
    '/get?x=1',
    '',
  ]) {
    const result = await resolveOneClickHref(bad, {
      fetcher: (async () => {
        fetched = true;
        return new Response('', { status: 302, headers: { location: 'https://x/' } });
      }) as unknown as typeof fetch,
    });
    assert.ok(!result.ok, `href "${bad}" rejected`);
    if (!result.ok) assert.equal(result.reason, 'invalid-href');
  }
  assert.equal(fetched, false, 'no fetch ever fired for invalid hrefs');
  ok(true, '§3 resolve: non-/get hrefs rejected with zero upstream fetches (no open redirect)');
}

// ============================================================
// §4 Parsed-result cache (fresh / stale / expiry / negative)
// ============================================================

{
  clearOneClickCache();
  const key = oneclickCacheKey({ mediaType: 'movie', tmdbId: '693134' });
  assert.equal(key, 'oneclick:movie:693134', 'cache key format');
  const tvKey = oneclickCacheKey({ mediaType: 'tv', tmdbId: '1396', season: 1, episode: 1 });
  assert.equal(tvKey, 'oneclick:tv:1396:s1e1', 'tv cache key format (task example)');

  const positive = { title: 'Dune: Part Two', sources: [{ source: 'Vault', quality: '4K', languages: '', size: '64.89 GB', href: '/get?t=A', getUrl: 'https://x' }], qualities: ['4K'] };
  const t0 = 1_000_000;
  storeOneClickCache(key, positive, t0);
  assert.equal(lookupOneClickCache(key, t0).state, 'fresh', 'fresh within 30 min');
  assert.equal(lookupOneClickCache(key, t0 + 29 * 60_000).state, 'fresh');
  assert.equal(lookupOneClickCache(key, t0 + 31 * 60_000).state, 'stale', 'stale at 30–120 min');
  const stale = lookupOneClickCache(key, t0 + 31 * 60_000);
  if (stale.state === 'stale') assert.equal(stale.result.sources.length, 1);
  assert.equal(lookupOneClickCache(key, t0 + 2 * 60 * 60_000 + 1).state, 'miss', 'fully expired after 2 h');

  // Negative (empty) entries expire fresh after 5 minutes.
  const negKey = oneclickCacheKey({ mediaType: 'tv', tmdbId: '999', season: 1, episode: 1 });
  storeOneClickCache(negKey, { title: '', sources: [], qualities: [], reason: 'no-cards' }, t0);
  assert.equal(lookupOneClickCache(negKey, t0 + 4 * 60_000).state, 'fresh', 'negative fresh at 4 min');
  assert.equal(lookupOneClickCache(negKey, t0 + 6 * 60_000).state, 'stale', 'negative stale at 6 min (5-min TTL)');
  ok(true, '§4 cache: 30-min fresh, 2-h stale ceiling, 5-min negative TTL');
}

{
  // Background refresh guard: at most one refresh per minute per key.
  clearOneClickCache();
  const key = oneclickCacheKey({ mediaType: 'movie', tmdbId: '693134' });
  let scrapes = 0;
  const entry = { title: 'T', sources: [{ source: 'S', quality: '1080p', languages: '', size: '1 GB', href: '/get?t=h', getUrl: 'https://x' }], qualities: ['1080p'] };
  storeOneClickCache(key, entry, 1_000_000);
  lookupOneClickCache(key, 1_000_000 + 31 * 60_000); // now stale
  const fired = refreshOneClickInBackground(key, { mediaType: 'movie', tmdbId: '693134' }, 1_000_000 + 31 * 60_000, {
    fetcher: (async () => {
      scrapes += 1;
      return new Response(MOVIE_FIXTURE, { status: 200, headers: HTML_HEADERS });
    }) as unknown as typeof fetch,
  });
  const suppressed = refreshOneClickInBackground(key, { mediaType: 'movie', tmdbId: '693134' }, 1_000_000 + 31 * 60_000 + 5_000, {
    fetcher: (async () => {
      scrapes += 1;
      return new Response(MOVIE_FIXTURE, { status: 200, headers: HTML_HEADERS });
    }) as unknown as typeof fetch,
  });
  assert.equal(fired, true, 'first stale serve fires the refresh');
  assert.equal(suppressed, false, 'a second stale serve 5 s later is suppressed');
  ok(true, '§4 background refresh guarded to 1/min per key');
}

// ============================================================
// §5 Rate limit — 20 per 10 MINUTES
// ============================================================

{
  resetRateLimitsForTests();
  assert.equal(RATE_LIMIT_RULES.downloaderOneClick.limit, 20);
  assert.equal(RATE_LIMIT_RULES.downloaderOneClick.windowMs, 600_000, '10-minute window');

  const now = Date.now();
  for (let i = 1; i <= 20; i += 1) {
    const verdict = checkRateLimit('downloaderOneClick', 'u:rate-test', now);
    assert.ok(verdict.allowed, `call ${i} allowed`);
  }
  const twentyFirst = checkRateLimit('downloaderOneClick', 'u:rate-test', now);
  assert.equal(twentyFirst.allowed, false, 'the 21st scrape call in the window is denied');
  assert.ok(twentyFirst.retryAfterSeconds > 60, 'retry-after reflects the 10-minute window');
  // 61 s later the bucket is NOT reset (the old 60-second sweep semantics
  // must not evict a 10-minute bucket): still denied.
  assert.equal(checkRateLimit('downloaderOneClick', 'u:rate-test', now + 61_000).allowed, false, '61 s in — the 10-min window has not reset');
  // Past the full window the counter resets.
  assert.equal(checkRateLimit('downloaderOneClick', 'u:rate-test', now + 601_000).allowed, true, 'after 10 min the window resets');
  // Cache-hit exemption is endpoint ordering (cache consulted BEFORE the
  // limiter — asserted statically below).
  resetRateLimitsForTests();
  ok(true, '§5 rate limit: 20 allowed, 21st denied, 10-min window semantics');
}

{
  // Endpoint wiring (static): the scrape endpoint consults the cache BEFORE
  // the rate limiter (cache hits exempt), gates on the provider, and sends
  // Cache-Control private.
  const endpoint = read('src/routes/api/downloader/oneclick/+server.ts');
  const cacheIdx = endpoint.indexOf('lookupOneClickCache');
  const rateIdx = endpoint.indexOf("checkRateLimit('downloaderOneClick'");
  const providerIdx = endpoint.indexOf('isOneClickProviderEnabled(locals.supabase)');
  assert.ok(cacheIdx >= 0 && rateIdx > cacheIdx, 'cache lookup precedes the rate limit (hits are exempt)');
  assert.ok(providerIdx > rateIdx, 'provider gate after the rate limit, before the scrape');
  assert.ok(endpoint.includes("'private, max-age=1800'"), 'Cache-Control: private, max-age=1800');
  assert.ok(endpoint.includes('scrapeOneClick(scrapeRequest)'), 'the scrape runs after every gate');
  const resolveEndpoint = read('src/routes/api/downloader/oneclick/resolve/+server.ts');
  assert.ok(resolveEndpoint.includes("startsWith('/get?t=')"), 'resolve validates the /get?t= prefix');
  assert.ok(resolveEndpoint.includes('resolveOneClickHref(href)'), 'resolve delegates to the service resolver');
  ok(true, '§5 endpoint wiring: cache→rate-limit→provider→scrape ordering');
}

// ============================================================
// §6 Shared type + admin form validation
// ============================================================

{
  const nativeType: DownloadProviderType = 'native';
  assert.equal(nativeType, 'native');
  ok(true, '§6 DownloadProviderType accepts native');
}

{
  const form = new FormData();
  form.set('name', 'One Click');
  form.set('slug', 'oneclick');
  form.set('type', 'native');
  form.set('ordering', '6');
  form.set('supports_movie', 'true');
  form.set('supports_tv', 'true');
  form.set('enabled', 'true');
  // NO movie_url_template / tv_url_template — optional for native.
  const parsed = parseDownloadProviderForm(form);
  assert.equal(parsed.type, 'native');
  assert.equal(parsed.movie_url_template, null, 'native without templates is valid');
  ok(true, '§6 native provider form parses without URL templates');
}

{
  // embed still REQUIRES templates when supports are on (unchanged).
  const form = new FormData();
  form.set('name', 'Embed Provider');
  form.set('slug', 'embed-provider');
  form.set('type', 'embed');
  form.set('supports_movie', 'true');
  form.set('supports_tv', 'true');
  let threw = false;
  try {
    parseDownloadProviderForm(form);
  } catch (error) {
    threw = error instanceof DownloaderValidationError;
  }
  assert.ok(threw, 'embed without templates still rejected');
  ok(true, '§6 embed/json template requirement unchanged');
}

{
  // Unknown type rejected.
  const form = new FormData();
  form.set('name', 'Weird');
  form.set('slug', 'weird');
  form.set('type', 'weird');
  form.set('supports_movie', 'true');
  form.set('supports_tv', 'true');
  let threw = false;
  try {
    parseDownloadProviderForm(form);
  } catch (error) {
    threw = error instanceof DownloaderValidationError;
  }
  assert.ok(threw, 'unknown type rejected');
  ok(true, '§6 unknown type rejected with a friendly error');
}

{
  // Migration: CHECK relaxed to native + the One Click row seeded at 6.
  const migration = read('supabase/migrations/20261222000000_oneclick_native_downloader.sql');
  assert.ok(migration.includes("check (type in ('embed', 'json', 'native'))"), 'CHECK includes native');
  assert.ok(migration.includes("'One Click'"), 'One Click row seeded');
  assert.ok(migration.includes("'oneclick'"), 'slug oneclick');
  assert.ok(migration.includes("'native'"), 'type native');
  assert.ok(migration.includes('true, false, 6,'), 'enabled, not default, ordering 6');
  assert.ok(!migration.includes("update public.download_providers"), 'Streamrip row untouched by the migration');
  // The sheet dispatches on type='native' and every other branch is intact.
  const sheet = read('src/lib/components/DownloadSheet.svelte');
  assert.ok(sheet.includes("isNativeDownloader = activeProvider?.type === 'native'"), 'native dispatch');
  assert.ok(sheet.includes('OneClickDownload'), 'panel mounted');
  assert.ok(sheet.includes("activeProvider.type === 'json'"), 'json dispatch preserved');
  assert.ok(sheet.includes('iframeUrl = urlCandidates.length > 0 ? urlCandidates[0].url : null'), 'embed iframe path preserved');
  ok(true, '§6 migration + DownloadSheet dispatch (native added, old types byte-identical)');
}

console.log(`\nOne Click downloader test: ${passed} assertions passed.`);
