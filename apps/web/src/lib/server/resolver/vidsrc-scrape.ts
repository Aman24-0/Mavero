/**
 * DirectStream — vidsrc scraper resolver adapter (2026-10 round 13).
 *
 * This adapter is the bridge between the existing resolver pipeline and the
 * new vidsrc scraper module. When the user selects the "DirectStream" source
 * (seeded by migration 20261029000000), the resolver's `adapterFor()` dispatches
 * here (the provider's `adapter_id` is `'vidsrc-scrape'`).
 *
 * The adapter:
 *   1. Reads the scraper config from `app_config` (admin-editable at
 *      /admin/system/api-sources — the embed domain + CDN domains are
 *      config-driven so domain rotations don't need a code change).
 *   2. Calls `scrapeVidsrc()` to extract the real `.m3u8` URL from vidsrc's
 *      3-hop embed chain.
 *   3. Wraps the raw m3u8 in a Worker-proxied URL (with the required Referer
 *      baked in as `&r=`). The browser cannot set `Referer` (it's a forbidden
 *      header), so the Cloudflare Worker adds it server-side — this is the
 *      ONLY way to play vidsrc streams in the browser.
 *   4. Returns a `direct` HLS source — the existing HLS engine (hls.js via
 *      Video.js) handles playback, quality levels and audio tracks. No
 *      PlayerShell or engine changes are needed.
 *
 * WHY A SEPARATE ADAPTER (not the template adapter): the scraper does real
 * upstream work (3 HTTP hops) that the template adapter cannot express. The
 * result URL is a Worker URL (not the provider's templated URL), and the
 * `protocol: 'hls'` metadata must be set explicitly (the Worker URL has no
 * `.m3u8` extension, so `protocolForUrl()` would return `undefined`).
 *
 * ERROR MAPPING: the scraper's `ScraperError` codes map to the resolver's
 * existing typed error vocabulary so the bounded fallback walk, negative
 * cache and provider cooldown behave exactly as for every other provider:
 *   * INVALID_PARAMS          → MISSING_IDENTIFIER (the resolver request was
 *                               malformed — the resolver should never produce
 *                               this, but fail closed just in case)
 *   * UPSTREAM_TIMEOUT        → RESOLUTION_TIMEOUT
 *   * SCRAPE_FAILED           → RESOLUTION_UNAVAILABLE (retryable — the
 *                               bounded fallback walk continues to the next
 *                               source)
 *   * NO_SOURCES              → RESOLUTION_UNAVAILABLE (the title may exist
 *                               on another source)
 *
 * SECURITY: the adapter NEVER logs playback URLs or tokens. The scrape runs
 * server-side (no CORS); the returned URL is a Worker URL (permissive CORS).
 */

import { ResolverError } from './errors';

/**
 * 2026-12-04 — per-adapter timings of the resolve currently running (and of the
 * last one that finished). A RESOLUTION_TIMEOUT used to name only
 * "DirectStream", which never said WHICH source ate the seconds; the resolve
 * route reads this snapshot and appends the three slowest adapters to the alert.
 */
export let lastAdapterTimings: Record<string, number> = {};
import { validatePlaybackUrl } from './safe-url';
import { preflightUrl } from './preflight';
import { sendAlert } from '$lib/server/alerts/telegram';
import type { AdapterResult, ProviderAdapter, ResolverContext } from './types';
import { env as publicEnv } from '$env/dynamic/public';
import { mintWorkerToken } from '$lib/server/stream/token';
import { createSupabaseAdminClient } from '$lib/server/supabase/admin';
import { getScraperConfig } from '$lib/server/app-config';
import { scrapeVidsrc, ScraperError, DEFAULT_SCRAPER_CONFIG } from '$lib/server/vod/vidsrc-scraper';
// VidCore/multi-stream REMOVED (round 36) — the multi-stream-vidcore source row
// was deleted from Supabase; the scraper and all references are purged.
// Round 36 — the rivestream adapter is called in-adapter to merge both
// sources into one grouped server list.
// Round 37 — VidPlay (NovaHD) REMOVED: the NovaHD API is behind Cloudflare's
// JS challenge and returns 403 server-side; the adapter + merge are purged.
// Round 45 — VidPlay (ThugTV, api.thugtv.online) REMOVED again, this time
// PERMANENTLY: the API is behind a Cloudflare challenge it never clears.
// Round 40 — the Rivestream resolve runs CONCURRENTLY with the Vidsrc scrape
// (Promise.allSettled): a slow or failing retry no longer adds its
// full backoff+attempt time to every resolve (observed 8.2s end-to-end).
// Round 50 — VidMovies (ski245raja MP4) joins the SAME concurrent merge as the
// THIRD member, appended LAST. Each row is a direct MP4 file (protocol 'mp4')
// for one audio language; playback takes the NATIVE path (no hls.js, no VOD DASH engine).
// Gated by direct_stream_vidmovies_enabled in app_config (default true).
// 2026-12-24 — the three dead providers REMOVED (confirmed dead in production:
// Netlify logs): their adapters, toggles, budgets and merge blocks are purged.
// 2026-12-24 — VidMov (vidsrc.sh / vidsrc.mov via the Worker's /vidmov JSON
// route) joins the SAME concurrent merge as the FOURTH member, appended LAST.
// The chain runs inside the Cloudflare Worker (upstream challenges plain Node
// TLS fingerprints); the route caches 30 min / 5 min negative, so the adapter
// is always-on — no app_config toggle (no DB column; DB is owner-managed).
// The concurrent fan-out is EXACTLY vidsrc + vidstream (rivestream) + vidmovies
// + vidmov.
import { rivestreamAdapter } from './rivestream';
import { vidmoviesAdapter } from './vidmovies';
import { vidmovAdapter } from './vidmov';

export const VIDSRC_SCRAPE_ADAPTER_ID = 'vidsrc-scrape' as const;

/** TMDB ids are positive decimal integers, no leading zeros (TMDB canonical form). */
const TMDB_ID_PATTERN = /^[1-9][0-9]{0,15}$/;

function requireTmdbId(raw: string | undefined): string {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!TMDB_ID_PATTERN.test(value)) throw new ResolverError('MISSING_IDENTIFIER');
  return value;
}

function requirePositiveInt(raw: number | undefined): number {
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1) {
    throw new ResolverError('MISSING_IDENTIFIER');
  }
  return raw;
}

/**
 * Maps a `ScraperError` to the resolver's typed error vocabulary. The
 * resolver's bounded fallback walk, negative cache and provider cooldown
 * behave exactly as for every other provider.
 *
 * 2026-10 round 19 — each error code now has a SPECIFIC user-facing message
 * so the user knows exactly WHY the stream failed (not just the code).
 */
function mapScraperError(error: ScraperError): ResolverError {
  switch (error.code) {
    case 'INVALID_PARAMS':
      return new ResolverError('MISSING_IDENTIFIER');
    case 'UPSTREAM_TIMEOUT':
      console.error('[vidsrc-scrape] scraper timed out.', error.message);
      return overrideMessage(new ResolverError('RESOLUTION_TIMEOUT'), 'DirectStream timed out. The video provider took too long to respond. Please try again or select another source.');
    case 'CLOUDFLARE_BLOCKED':
      console.error('[vidsrc-scrape] Cloudflare blocked the scraper. The scraper IP may be flagged.', error.message);
      return overrideMessage(new ResolverError('RESOLUTION_UNAVAILABLE'), 'CDN blocked: the video provider is blocking requests. Please try another source.');
    case 'REGEX_PARSE_FAILED':
      console.error('[vidsrc-scrape] API response parsing failed (vidsrc.party contract may have changed).', error.message);
      return overrideMessage(new ResolverError('RESOLUTION_UNAVAILABLE'), 'DirectStream unavailable: the video provider changed its API. Please try another source.');
    case 'NO_SOURCES':
      console.error('[vidsrc-scrape] no sources found.', error.message);
      return overrideMessage(new ResolverError('RESOLUTION_UNAVAILABLE'), 'Stream expired or unavailable. Please try again or select another source.');
    case 'SCRAPE_FAILED':
    default:
      console.error('[vidsrc-scrape] scrape failed.', error.code, error.message);
      return overrideMessage(new ResolverError('RESOLUTION_UNAVAILABLE'), 'DirectStream unavailable. Please try another source.');
  }
}

/**
 * Overrides the `message` on a `ResolverError` so the player UI shows a
 * DirectStream-specific message instead of the generic shared one. The
 * `code` and `status` are preserved (so the bounded fallback walk, negative
 * cache and provider cooldown behave correctly).
 */
function overrideMessage(error: ResolverError, message: string): ResolverError {
  Object.defineProperty(error, 'message', { value: message, configurable: true, writable: true });
  return error;
}

/**
 * Builds the playback URL for the resolver result.
 *
 * 2026-10 round 19 — the resolver returns the RAW vidsrc.party manifest URL
 * (https://vidsrc.party/v/{token}/stream) and lets the CLIENT-SIDE player
 * route it through the proxy. This mirrors how Live TV works: the resolver
 * returns the raw CDN URL, and the client's `wireHlsEngine` checks
 * `isLivetvProxyUrl()` and wraps it in the proxy URL (Worker or in-app).
 *
 * WHY NOT wrap it server-side? The resolver core's `validatePlaybackUrl`
 * rejects relative URLs (like `/api/livetv/stream-proxy?u=...`) for `direct`
 * type sources — it only accepts absolute https URLs. Wrapping it server-side
 * with the Worker URL works, but only when `PUBLIC_STREAM_PROXY_URL` is set.
 * When it's NOT set, the in-app proxy fallback is a relative URL that the
 * resolver core rejects with INVALID_SOURCE_URL. Returning the raw URL +
 * routing client-side works in ALL cases.
 *
 * The Worker URL is still used when `PUBLIC_STREAM_PROXY_URL` is set (the
 * resolver wraps it server-side so the client doesn't need to know about
 * the proxy). When it's NOT set, the raw URL is returned and the client's
 * `wireHlsEngine` routes it through the in-app proxy.
 */
function buildPlaybackUrl(rawManifestUrl: string, _referer: string): string {
  const workerBase = (publicEnv.PUBLIC_STREAM_PROXY_URL ?? '').replace(/\/+$/, '');
  if (workerBase) {
    // Phase 1 (security) — the Worker derives the CDN-facing Referer/Origin from
    // its own FORCED_IDENTITY_BY_HOST map; the client no longer supplies `&r=`.
    // The short-lived HMAC token is minted here and verified by the Worker.
    const token = mintWorkerToken(rawManifestUrl);
    const suffix = token ? `&t=${encodeURIComponent(token)}` : '';
    return `${workerBase}/?u=${encodeURIComponent(rawManifestUrl)}${suffix}`;
  }
  // No Worker — return the raw URL. The client-side wireHlsEngine will route
  // it through the in-app proxy (/api/livetv/stream-proxy) via the
  // isLivetvProxyUrl() check (same as Live TV does).
  return rawManifestUrl;
}

export const vidsrcScrapeProviderAdapter: ProviderAdapter = {
  integrationType: 'api',
  adapterId: VIDSRC_SCRAPE_ADAPTER_ID,
  async resolve(context): Promise<AdapterResult> {
    // Item 3 — per-play Telegram summary timing (totalMs at the log point).
    const resolveStartedAt = Date.now();
    // Defensive media-type gate: the resolver
    // pipeline only produces 'movie' | 'series' requests; anything else
    // fails closed through the existing typed error.
    if (context.request.mediaType !== 'movie' && context.request.mediaType !== 'series') {
      throw new ResolverError('UNSUPPORTED_MEDIA_TYPE');
    }

    // Identity: TMDB id from the resolver context (never internal DB ids).
    const tmdbId = requireTmdbId(context.identifiers.tmdbId);

    // Season/episode for TV.
    let season: number | undefined;
    let episode: number | undefined;
    if (context.request.mediaType === 'series') {
      season = requirePositiveInt(context.request.season);
      episode = requirePositiveInt(context.request.episode);
    }

    // Read the scraper config from app_config. Falls back to defaults on
    // any read error — the scraper is always usable.
    let config = DEFAULT_SCRAPER_CONFIG;
    let enabled = false;
    // Round 36 — per-source toggles + default server. Read from app_config.
    let vidsrcEnabled = true;
    let vidstreamEnabled = true;
    // Round 50 — VidMovies (ski245raja MP4) toggle + 'vidmovies' default server.
    // Each row is a direct MP4 file (protocol 'mp4'); playback takes the native
    // path. Gated by direct_stream_vidmovies_enabled (default true).
    let vidmoviesEnabled = true;
    // Phase 4b: the default-server preference was removed — the default-source concept is gone.
    // The resolver fires all adapters in parallel; the player plays the first that
    // resolves. No server preference is read from app_config.
    try {
      const client = createSupabaseAdminClient();
      const scraperState = await getScraperConfig(client);
      config = scraperState.config;
      enabled = scraperState.enabled;
      // Read per-source toggles from the same client.
      const { data: cfgRow } = await client.from('app_config').select('*').eq('id', 1).single();
      const cfgAny = cfgRow as Record<string, unknown> | null;
      if (cfgAny) {
        if (typeof cfgAny.direct_stream_vidsrc_enabled === 'boolean') vidsrcEnabled = cfgAny.direct_stream_vidsrc_enabled;
        if (typeof cfgAny.direct_stream_vidstream_enabled === 'boolean') vidstreamEnabled = cfgAny.direct_stream_vidstream_enabled;
        if (typeof cfgAny.direct_stream_vidmovies_enabled === 'boolean') vidmoviesEnabled = cfgAny.direct_stream_vidmovies_enabled;
        // Phase 4b: the default-server column was dropped — not read.
      }
    } catch {
      // Config read failed — stay disabled (fail closed).
    }

    // The global enable gate. The admin can disable the scraper from the
    // DirectStream admin page without touching the streaming_sources row.
    if (!enabled) {
      throw new ResolverError('SOURCE_DISABLED');
    }

    // Scrape.
    // Round 36 — per-source toggles gate the scrape + merge.
    const sourceSlug = context.config.source.slug ?? '';
    let result: Awaited<ReturnType<typeof scrapeVidsrc>> | null = null;
    let firstSource: { url: string; quality?: string; server?: string; language?: string } | null = null;
    let resultReferer = '';

    // 2026-10 round 32/33 — MULTI-SERVER WIRE: every scraped source becomes a
    // playback candidate. `url` stays the FIRST source (validated below —
    // the primary stream, unchanged from the pre-round behaviour), and the
    // FULL ordered list rides `metadata.servers` so the player can render
    // the Server menu and auto-fall-back when a server dies. Each entry is
    // wrapped through the SAME buildPlaybackUrl path as the primary (Worker
    // proxy + Referer) and https-validated before it is exposed; anything
    // that fails validation is dropped, never coerced. The label composes
    // the server name with its audio language ("Tethys (English)",
    // "Enceladus (Hindi)") — the celestial roster's per-server language.
    const servers: Array<{ url: string; label: string; server?: string; language?: string; qualities?: Array<{ label: string; url: string }>; protocol?: 'hls' | 'dash' | 'mp4' }> = [];

    // Round 56 (H3) — the Vidsrc scrape runs INSIDE the same Promise.allSettled
    // as the adapter groups, so ALL THREE resolves run CONCURRENTLY. The old
    // form awaited the 2–4s scrape first and only then started the adapters
    // (scrape + adapters serially — every DirectStream resolve paid both
    // waits end to end); a title where Vidsrc is fast now starts ~2–3s
    // sooner. BEHAVIOUR IS PRESERVED EXACTLY:
    //   * firstSource / resultReferer come from the FULFILLED vidsrc result
    //     only (null when the scrape was disabled or rejected);
    //   * a rejected scrape maps to the SAME typed error exactly when it did
    //     before (Vidstream disabled → mapScraperError; otherwise the
    //     failure stays non-blocking);
    //   * the server append order stays Vidsrc → Vidstream → VidMovies
    //     under the 28 cap;
    //   * the subtitles concat and the diagnostic line
    //     are unchanged. The adapters themselves are untouched.
    let rivestreamSubtitles: Array<{ url: string; language?: string; label?: string }> | undefined;
    // Round 50 — VidMovies (ski245raja MP4) joins the SAME concurrent merge as
    // the THIRD member, appended LAST. Each row is a direct MP4 file (protocol
    // 'mp4'); the merge is non-blocking (a failure logs one warn line).
    // ── 2026-12-02 — PER-ADAPTER BUDGET (root cause of the slow resolves) ──
    // The fan-out is concurrent, but Promise.allSettled waits for the SLOWEST
    // member. One sluggish source therefore ate the entire 7s resolver budget
    // and the whole request ended in RESOLUTION_TIMEOUT (seen live: "took 7425
    // ms", code RESOLUTION_TIMEOUT, on titles where four sources were ready in
    // under a second).
    //
    // Each member now gets its own budget and resolves as REJECTED when it
    // exceeds it, so the fast sources win and the response lands in ~4.5s with
    // partial results instead of failing entirely.
    // 2026-12-04 — Part 5: 3.2s -> 2.5s. With the shared Redis cache (Part 1),
    // the negative scraper cache (Part 3), and the two-phase response (Part 4),
    // the per-adapter budget can be tighter without losing sources — a slow
    // source is simply absent from phase 1 and appears in phase 2.
    const ADAPTER_BUDGET_MS = 2_500;
    // 2026-12-04 — Part 5: 3.5s -> 2.5s. Same rationale: the shared cache +
    // negative cache remove the wasted calls that needed the extra budget.
    const withBudget = <T,>(work: Promise<T>, label: string): Promise<T> => {
      const budget = ADAPTER_BUDGET_MS;
      return Promise.race([
        work,
        new Promise<T>((_resolve, reject) =>
          setTimeout(() => reject(new Error(`${label} exceeded ${budget}ms`)), budget),
        ),
      ]);
    };

    // 2026-12-02 — FUEL GAUGE. Measure every adapter so the slow one is
    // identifiable instead of guessed: the numbers land in one structured line
    // (and in PostHog as `resolve_timing`).
    const adapterTimings: Record<string, number> = {};
    lastAdapterTimings = adapterTimings;
    const timed = <T,>(label: string, work: Promise<T>): Promise<T> => {
      const startedAt = Date.now();
      return work.finally(() => {
        adapterTimings[label] = Date.now() - startedAt;
      });
    };

    // 2026-12-24 — the fan-out is EXACTLY: vidsrc, vidstream, vidmovies, vidmov.
    // VidMov runs with the SAME per-adapter budget as every other member and
    // is always-on (no app_config toggle — its Worker route caches + the
    // adapter fails soft; see vidmov.ts).
    const [vidsrcOut, rivOut, vmvOut, vidmovOut] = await Promise.allSettled([
      vidsrcEnabled
        ? timed('vidsrc', withBudget(scrapeVidsrc(
            tmdbId,
            context.request.mediaType === 'movie' ? 'movie' : 'tv',
            season,
            episode,
            config
          ), 'vidsrc'))
        : Promise.resolve(null),
      vidstreamEnabled ? timed('vidstream', withBudget(rivestreamAdapter.resolve(context), 'vidstream')) : Promise.resolve(null),
      vidmoviesEnabled ? timed('vidmovies', withBudget(vidmoviesAdapter.resolve(context), 'vidmovies')) : Promise.resolve(null),
      timed('vidmov', withBudget(vidmovAdapter.resolve(context), 'vidmov')),
    ]);

    // Vidsrc outcome — the primary source/referer come from the FULFILLED
    // result only (null when the scrape was disabled or rejected). A
    // rejected scrape propagates exactly as before: with Vidstream disabled
    // it maps to the same typed error (mapScraperError); with Vidstream
    // enabled the failure stays non-blocking (the remaining groups still
    // deliver entries).
    if (vidsrcOut.status === 'fulfilled') {
      result = vidsrcOut.value;
      if (result && result.sources.length > 0) {
        firstSource = result.sources[0]!;
        resultReferer = result.referer ?? '';
      }
    } else {
      const error = vidsrcOut.reason;
      if (!vidstreamEnabled) {
        // Vidsrc failed and Vidstream is disabled — propagate the error.
        if (error instanceof ScraperError) throw mapScraperError(error);
        throw new ResolverError('RESOLUTION_UNAVAILABLE', error);
      }
      // Vidsrc failed but Vidstream is enabled — continue to Vidstream.
    }

    if (!firstSource && !vidstreamEnabled) {
      throw new ResolverError('RESOLUTION_UNAVAILABLE');
    }

    if (result && result.sources) {
      for (const scraped of result.sources) {
        if (servers.length >= 28) break;
        const candidateUrl = buildPlaybackUrl(scraped.url, resultReferer);
        try {
          validatePlaybackUrl(candidateUrl, 'direct');
        } catch {
          continue;
        }
        // Phase 3: pre-flight URL validation — cheap 800ms check that the
        // Worker-proxied URL is actually reachable. A dead URL would
        // otherwise sit in the player for DIRECT_LOAD_TIMEOUT_MS before
        // falling back. Fail-OPEN for raw upstream URLs (no Worker).
        if (!(await preflightUrl(candidateUrl))) {
          console.info('[direct-stream] vidsrc pre-flight: dead URL dropped —', scraped.server ?? scraped.quality ?? 'unknown');
          continue;
        }
        const serverName = typeof scraped.server === 'string' && scraped.server.trim() ? scraped.server.trim() : '';
        const language = typeof scraped.language === 'string' ? scraped.language.trim() : '';
        const label = serverName
          ? (language && !serverName.toLowerCase().includes(language.toLowerCase()) ? `${serverName} (${language})` : serverName)
          : scraped.quality || 'Server';
        servers.push({ url: candidateUrl, label, server: 'Vidsrc' });
      }
    }

    // Round 40/42/56 — PARALLEL FETCH: the Rivestream resolve runs
    // CONCURRENTLY with the Vidsrc scrape (round 56 H3 — one shared
    // Promise.allSettled, the three-settle above). A rejected promise logs
    // the same warn line as before and never blocks the other groups.

    // Vidstream (Rivestream) first — same merge as round 36. If
    // Rivestream failed, omit its entries entirely (never block Vidsrc).
    const rivestreamResult = rivOut.status === 'fulfilled' ? rivOut.value : null;
    if (rivestreamResult?.metadata?.servers) {
      // TEMPORARY DIAGNOSTIC (one deploy) — log the incoming Vidstream
      // server count so we can compare it with the [rivestream] sources
      // line. If this is 1 but [rivestream] sources says N>1, the merge
      // loop is dropping entries; if this is 0 but [rivestream] sources
      // says N>0, the adapter returned no servers.
      console.info('[direct-stream] rivestream entries', rivestreamResult.metadata.servers.length);
      for (const srv of rivestreamResult.metadata.servers) {
        if (servers.length >= 28) break;
        servers.push({
          url: srv.url,
          label: srv.label,
          server: srv.server,
          language: srv.language,
          qualities: srv.qualities,
        });
      }
      rivestreamSubtitles = rivestreamResult.subtitles;
    }
    if (rivOut.status === 'rejected') {
      // Rivestream failure is non-blocking, but log it so any pre-fetch
      // throw (bad context field, missing env, etc.) is visible in the
      // Netlify log instead of being silently swallowed.
      console.warn('[direct-stream] rivestream merge failed —', rivOut.reason instanceof Error ? rivOut.reason.message : String(rivOut.reason));
    }

    // VidPlay (api.thugtv.online) removed in round 45 — permanently behind
    // a Cloudflare challenge. (Its merge block used to sit here.)

    // VidMovies (ski245raja MP4) — round 50. If VidMovies failed (or was
    // disabled → resolved to null), omit its rows entirely (never block the
    // other groups). Each row is a direct MP4 file (protocol 'mp4') for one
    // audio language; playback takes the NATIVE path (no hls.js, no VOD DASH engine).
    // A SOURCE_DISABLED rejection (the toggle is off) is treated as "group
    // absent" — the warn line is intentionally suppressed (not a real error).
    const vidmoviesResult = vmvOut.status === 'fulfilled' ? vmvOut.value : null;
    if (vidmoviesResult?.metadata?.servers) {
      for (const srv of vidmoviesResult.metadata.servers) {
        if (servers.length >= 28) break;
        servers.push({
          url: srv.url,
          label: srv.label,
          server: srv.server,
          language: srv.language,
          protocol: srv.protocol,
        });
      }
    }
    if (vmvOut.status === 'rejected') {
      const reason = vmvOut.reason;
      // SOURCE_DISABLED is the toggle-off path — not a real failure, do not
      // warn. Every other rejection is a real failure and logs one warn line.
      if (!(reason instanceof ResolverError && reason.code === 'SOURCE_DISABLED')) {
        console.warn('[direct-stream] vidmovies merge failed —', reason instanceof Error ? reason.message : String(reason));
      }
    }

    // VidMov (vidsrc.sh / vidsrc.mov via the Worker's /vidmov route) — the
    // FOURTH fan-out member (2026-12-24), appended LAST. One server row
    // ('VidMov') with the Worker-derived protocol ('hls' | 'dash' | 'mp4').
    // The adapter fails soft (returns null on any hop failure); a rejected
    // promise (budget exceeded) logs one warn line and never blocks the
    // other groups. No app_config toggle — see vidmov.ts.
    const vidmovResult = vidmovOut.status === 'fulfilled' ? vidmovOut.value : null;
    if (vidmovResult?.metadata?.servers) {
      for (const srv of vidmovResult.metadata.servers) {
        if (servers.length >= 28) break;
        servers.push({
          url: srv.url,
          label: srv.label,
          server: srv.server,
          protocol: srv.protocol,
        });
      }
    }
    if (vidmovOut.status === 'rejected') {
      const reason = vidmovOut.reason;
      console.warn('[direct-stream] vidmov merge failed —', reason instanceof Error ? reason.message : String(reason));
    }


    // Round 36 A4 / Round 41/42/45/50/51 — temporary diagnostic: log the server
    // count + group breakdown (FOUR groups — Vidsrc, Vidstream, VidMovies,
    // VidMov — after the 2026-12-24 VidMov addition; the filter matches the
    // RENAMED server tags).
    const vidsrcCount = servers.filter((s) => (s.server || 'Vidsrc') === 'Vidsrc').length;
    const vidstreamCount = servers.filter((s) => s.server === 'Vidstream').length;
    const vidmoviesCount = servers.filter((s) => s.server === 'VidMovies').length;
    const vidmovCount = servers.filter((s) => s.server === 'VidMov').length;
    console.warn('[direct-stream] resolve complete — servers:', servers.length, '(Vidsrc:', vidsrcCount, 'Vidstream:', vidstreamCount, 'VidMovies:', vidmoviesCount, 'VidMov:', vidmovCount, ')');

    // Item 3 — PER-PLAY TELEGRAM SUMMARY (owner request). One short info
    // alert per successful DirectStream resolve, fired from the SAME place
    // the per-adapter counts are already computed (no new query):
    //   ▶️ Play OK — <Title>
    //   Source: <source name> · <server name>
    //   DirectStream resolved: N server(s) (Vidsrc:x Vidstream:y …)
    //   Resolve: <totalMs> ms
    // Rules: FIRST successful play of a title per session only (the sendAlert
    // dedupe key carries the contentId; 30 min window), the MAX_PER_MINUTE
    // flood guard applies as always, and NO URLs or tokens — counts and
    // names only. Fire-and-forget: alerting can never break the resolve.
    void sendAlert(
      `play-ok:${context.request.contentId}`,
      `Play OK — ${context.content.title}`,
      [
        `Source: ${context.config.source.name} · ${servers[0]?.server ?? 'primary'}`,
        `DirectStream resolved: ${servers.length} server(s) (Vidsrc:${vidsrcCount} Vidstream:${vidstreamCount} VidMovies:${vidmoviesCount} VidMov:${vidmovCount})`,
        `Resolve: ${Date.now() - resolveStartedAt} ms`,
      ].join('\n'),
      'info',
      30 * 60 * 1000, // first successful play per title per session — no spam
    );

    // Round 36 — determine the primary URL. If Vidsrc is available, use its
    // first source. If only Vidstream is available, use the first Vidstream
    // server's URL.
    // Round 42 — the primary's PROTOCOL follows its group: 'dash' when the
    // primary URL comes from the VidMovies group (servers[0] is a VidMovies
    // row), 'mp4' when it comes from the VidMovies group, else 'hls' as
    // before — never hardcoded, because a server switch (hls ↔ dash ↔ mp4)
    // honours the selected entry's own protocol.
    let primaryUrl: string;
    let primaryProtocol: 'hls' | 'dash' | 'mp4' = 'hls';
    if (firstSource) {
      primaryUrl = buildPlaybackUrl(firstSource.url, resultReferer);
    } else if (servers.length > 0) {
      primaryUrl = servers[0].url;
      // The primary's PROTOCOL follows its group (never hardcoded): VidMovies
      // rows are 'mp4' (round 42/50 contract — pinned by
      // vidmovies_scraper_test §8.10), VidMov rows carry the Worker-derived
      // 'hls' | 'dash' | 'mp4'. Vidstream rows carry no protocol (→ default
      // 'hls', as before) — every pre-existing branch is byte-identical.
      if (servers[0].server === 'VidMovies') primaryProtocol = 'mp4';
      if (servers[0].server === 'VidMov') primaryProtocol = servers[0].protocol ?? 'hls';
    } else {
      throw new ResolverError('RESOLUTION_UNAVAILABLE');
    }
    const safeUrl = validatePlaybackUrl(primaryUrl, 'direct');

    // Round 36 — Rivestream captions (VTT); included only when at least one
    // group produced tracks.
    // tracks are concatenated in the SAME group order.
    const mergedSubtitles = [...(rivestreamSubtitles ?? [])];

    // Direct result — the HLS engine owns playback for hls sources and
    // the VOD DASH engine for any dash source; quality levels and
    // audio-track discovery always come from the manifest. Round 42 —
    // protocol is set explicitly (primaryProtocol — 'dash' exactly when
    // the primary URL comes from a proxied group) because the Worker URL
    // has no .m3u8/.mpd extension (the engine's extension sniff would
    // return undefined).
    return {
      type: 'direct',
      url: safeUrl,
      protocol: primaryProtocol,
      metadata: {
        providerName: context.config.provider.name,
        sourceName: context.config.source.name,
        protocol: primaryProtocol,
        // The resolver exposes ALL enabled servers so the player sheet can list them.
        // Round 32/33 — ALL VidCore celestial servers (Earth / Tethys /
        // Enceladus / … with their per-server audio language on the label).
        // servers[0].url is the same proxied URL as `url` — the player's
        // Server menu uses it as the highlighted default row.
        // Round 36 — Vidstream (Rivestream) entries are appended with
        // server: 'Vidstream', label = language name, qualities = per-lang.
        ...(servers.length > 0 ? { servers } : {}),
      },
      // Round 36 — Rivestream captions (VTT) merged into subtitles.
      ...(mergedSubtitles.length > 0 ? { subtitles: mergedSubtitles } : {}),
    };
  },
};
