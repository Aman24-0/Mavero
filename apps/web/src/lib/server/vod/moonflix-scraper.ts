/**
 * DirectStream — VidFlix (Moonflix API) scraper module (server-only, 2026-11 round 51).
 *
 * A lightweight pure-HTTP scraper for the Moonflix JSON API that returns ONE
 * HLS master playlist per title. NO headless browser, NO iframe scraping, NO
 * new dependency — just `fetch` + `JSON.parse`.
 *
 * THE FLOW (verified upstream contract — do not re-derive):
 *
 *   Main:    GET https://vidb-02at.onrender.com/api/stream?tmdb={tmdbId}&type={movie|tv}
 *   Backup:  GET https://vidzy-0aej.onrender.com/api/stream?tmdb={tmdbId}&type={movie|tv}
 *   TV only: append &s={season}&e={episode}
 *
 * * `tmdbId` is a TMDB NUMERIC id (this source never uses an IMDb id).
 * * `Referer: https://embed.filmu.in/` is MANDATORY — the API sits behind a WAF
 *   that 403s requests without it. A browser User-Agent is sent too.
 * * Movie responses are served from `img.rousav.tech`; TV responses from
 *   `gzip.rousav.tech`. Both are covered by the `rousav.tech` host suffix.
 *
 * Verified raw response shape:
 *   {
 *     "available": true,
 *     "type": "movie",
 *     "server": "orion",
 *     "thumbnails": "https://vidb-02at.onrender.com/api/thumb?u=…",
 *     "resolvedAt": 1795439837349,
 *     "sources": [
 *       { "url": "https://img.rousav.tech/media/…/index.m3u8?api_key=…", "quality": "1080p" }
 *     ]
 *   }
 *
 * `sources` always contains EXACTLY ONE entry. The API never returns per-quality
 * or per-language URLs — those live INSIDE the HLS master as EXT-X-STREAM-INF
 * variants, EXT-X-MEDIA:TYPE=AUDIO renditions and EXT-X-MEDIA:TYPE=SUBTITLES
 * renditions. Therefore the adapter exposes exactly ONE server row; audio and
 * quality come from the manifest via the player's existing Audio and Quality
 * selectors (the repo's standing rule — hls.js levels are authoritative).
 *
 * `available: false` (or a missing/empty `sources` array) means "this title is
 * not on the source" → typed NO_SOURCES, not a crash.
 *
 * The movie URL carries a query-string `api_key` — the URL is kept
 * byte-for-byte (never rebuilt or re-encoded) and never logged.
 *
 * CACHE: a bounded in-memory `Map` keyed by
 * `${tmdbId}:${mediaType}:${season ?? 0}:${episode ?? 0}` with a 3-minute TTL
 * (short on purpose: the `api_key` in the movie URL can expire). Stores
 * `{ source, referer }`, never the raw body.
 *
 * ERROR MAPPING (both attempts):
 *   * both timed out → UPSTREAM_TIMEOUT;
 *   * both 403 → CLOUDFLARE_BLOCKED;
 *   * both answered but no usable source → NO_SOURCES;
 *   * otherwise → SCRAPE_FAILED.
 *
 * SECURITY:
 *   * `fetch` with a 12s AbortController timeout per request.
 *   * Browser User-Agent + the mandatory Referer + Accept: application/json.
 *   * No `eval`, no `vm`, no headless browser — pure fetch + JSON.parse.
 *   * The scraper NEVER logs playback URLs or the api_key.
 */

import { ScraperError } from './vidsrc-scraper';
import { isInAppProxyOnlyUrl } from '$lib/shared/livetv-proxy';

/** The scraper's config — sourced from `app_config` (admin-editable). */
export type MoonflixConfig = {
        /** The main API domain, e.g. `https://vidb-02at.onrender.com`. No trailing slash. */
        apiDomain: string;
        /** The backup API domain, e.g. `https://vidzy-0aej.onrender.com`. No trailing slash. */
        backupApiDomain: string;
};

/** Default config — used when `app_config` has no values. The admin can
 *  override these at runtime via the DirectStream admin page. */
export const DEFAULT_MOONFLIX_CONFIG: MoonflixConfig = {
        apiDomain: 'https://vidb-02at.onrender.com',
        backupApiDomain: 'https://vidzy-0aej.onrender.com',
};

/** The WAF requires this exact Referer; also the value the Worker pins for the CDN. */
export const MOONFLIX_REFERER = 'https://embed.filmu.in/';

/** One resolved HLS source (the master playlist URL + its quality label). */
export type MoonflixSource = { url: string; quality?: string };

/** Round 56 (D) — the manifest kind, discovered by probing. 'master' carries
 *  EXT-X-STREAM-INF variants + EXT-X-MEDIA:TYPE=AUDIO renditions; 'media' is a
 *  plain media playlist with audio muxed in. */
export type MoonflixSourceKind = 'master' | 'media';

/** Round 56 (D) — a source + its probed kind + whether it has audio renditions + probe status. */
export type MoonflixProbedSource = MoonflixSource & { kind: MoonflixSourceKind; audioRenditions: number; status: 'ok' | 'stale' };

// ---------------------------------------------------------------------------
// In-memory cache (3-minute TTL, bounded to 200 entries)
// ---------------------------------------------------------------------------

const CACHE_TTL_MS = 3 * 60 * 1000;
const CACHE_MAX_ENTRIES = 200;

type CacheEntry = { source: MoonflixSource; referer: string; expiresAt: number };
const cache = new Map<string, CacheEntry>();

function cacheKey(tmdbId: string, mediaType: string, season?: number, episode?: number): string {
        return `${tmdbId}:${mediaType}:${season ?? 0}:${episode ?? 0}`;
}

function getCached(key: string): CacheEntry | null {
        const entry = cache.get(key);
        if (!entry) return null;
        if (Date.now() > entry.expiresAt) {
                cache.delete(key);
                return null;
        }
        return entry;
}

function setCached(key: string, source: MoonflixSource, referer: string): void {
        if (cache.size >= CACHE_MAX_ENTRIES) {
                const firstKey = cache.keys().next().value;
                if (firstKey) cache.delete(firstKey);
        }
        cache.set(key, { source, referer, expiresAt: Date.now() + CACHE_TTL_MS });
}

/** Clears the in-memory cache (used by tests + admin "clear cache" actions). */
export function clearMoonflixCache(): void {
        cache.clear();
}

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

/** TMDB ids are positive decimal integers, no leading zeros (TMDB canonical form). */
const TMDB_ID_PATTERN = /^[1-9][0-9]{0,15}$/;

function requireTmdbId(raw: string): string {
        const value = raw.trim();
        if (!TMDB_ID_PATTERN.test(value)) {
                throw new ScraperError('INVALID_PARAMS', 'A valid TMDB id (positive integer) is required.');
        }
        return value;
}

function requirePositiveInt(raw: number | undefined, label: string): number {
        if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1) {
                throw new ScraperError('INVALID_PARAMS', `${label} must be a positive integer.`);
        }
        return raw;
}

/**
 * Normalizes an API domain from config: trims, strips trailing slash, validates
 * it's an https URL. Returns the origin. On invalid input throws a typed
 * `ScraperError` (the caller falls back to DEFAULT_MOONFLIX_CONFIG).
 */
export function normalizeMoonflixApiDomain(raw: string): string {
        const trimmed = raw.trim().replace(/\/+$/, '');
        if (!trimmed) {
                throw new ScraperError('INVALID_PARAMS', 'The Moonflix API domain is not configured.');
        }
        try {
                const url = new URL(trimmed);
                if (url.protocol !== 'https:') {
                        throw new ScraperError('INVALID_PARAMS', 'The Moonflix API domain must be https.');
                }
                return url.origin;
        } catch {
                throw new ScraperError('INVALID_PARAMS', 'The Moonflix API domain is not a valid URL.');
        }
}

/**
 * Builds the Moonflix API URL.
 *
 *   Movie:  `{apiDomain}/api/stream?tmdb={tmdbId}&type=movie`
 *   TV:     `{apiDomain}/api/stream?tmdb={tmdbId}&type=tv&s={season}&e={episode}`
 *
 * Never appends anything else (no headers-as-params, no tokens).
 */
export function buildMoonflixApiUrl(
        apiDomain: string,
        tmdbId: string,
        mediaType: 'movie' | 'series',
        season?: number,
        episode?: number,
): string {
        const safeTmdb = requireTmdbId(tmdbId);
        const base = normalizeMoonflixApiDomain(apiDomain);
        const url = new URL('/api/stream', base);
        url.searchParams.set('tmdb', safeTmdb);
        url.searchParams.set('type', mediaType === 'movie' ? 'movie' : 'tv');
        if (mediaType === 'series') {
                const s = requirePositiveInt(season, 'season');
                const e = requirePositiveInt(episode, 'episode');
                url.searchParams.set('s', String(s));
                url.searchParams.set('e', String(e));
        }
        return url.toString();
}

// ---------------------------------------------------------------------------
// Response parsing
// ---------------------------------------------------------------------------

/**
 * Validates that an extracted URL is an https URL that carries a legitimate
 * HLS signal. TWO shapes are accepted (both observed in production):
 *   1. PATH form — the pathname ends in `.m3u8` (query string allowed — the
 *      `api_key` must survive untouched), e.g.
 *      `https://img.rousav.tech/media/<id>/index.m3u8?api_key=…`.
 *   2. QUERY form — an extensionless, tokenised path whose playlist signal
 *      lives in the QUERY string, e.g.
 *      `https://proxy.vidbolt.xyz/m/<token>?f=.m3u8`.
 * 2026-11 round 52: the QUERY form was added after the API started serving TV
 * titles through a path-based proxy — the old pathname-only rule rejected a
 * perfectly valid playlist, so the TV resolve fell through to the backup API
 * and surfaced as SCRAPE_FAILED.
 */
function isValidHlsUrl(raw: string): boolean {
        try {
                const url = new URL(raw);
                if (url.protocol !== 'https:') return false;
                // 1. Path form: .../index.m3u8 (query string allowed).
                if (/\.m3u8(?:[?#]|$)/i.test(url.pathname)) return true;
                // 2. Query form: ...?f=.m3u8 (extensionless, tokenised path).
                return /\.m3u8/i.test(url.search) || /\.m3u8/i.test(url.hash);
        } catch {
                return false;
        }
}

type MoonflixApiResponse = {
        available?: unknown;
        type?: unknown;
        server?: unknown;
        thumbnails?: unknown;
        resolvedAt?: unknown;
        sources?: Array<{ url?: unknown; quality?: unknown } | null> | null;
};

/**
 * Parses the Moonflix API JSON response. Requires `available !== false`, then
 * takes `sources[0].url`; accepts only https URLs whose pathname ends in
 * `.m3u8` (query string allowed — the `api_key` must survive untouched).
 * Returns `{ url, quality }`, or `null` when the response is a miss or the URL
 * is unusable.
 */
export function parseMoonflixResponse(json: unknown): MoonflixSource | null {
        if (!json || typeof json !== 'object') return null;
        const payload = json as MoonflixApiResponse;
        if (payload.available === false) return null;
        const sources = Array.isArray(payload.sources) ? payload.sources : [];
        const first = sources.find((s): s is { url?: unknown; quality?: unknown } => s != null && typeof s === 'object');
        if (!first) return null;
        const url = typeof first.url === 'string' ? first.url.trim() : '';
        if (!url || !isValidHlsUrl(url)) return null;
        const quality = typeof first.quality === 'string' && first.quality.trim() ? first.quality.trim() : undefined;
        return { url, quality };
}

/**
 * Round 56 (D) — parses ALL valid sources from the API response (not just
 * `sources[0]`). Each entry is validated the same way as
 * `parseMoonflixResponse`. Returns an empty array when the response is a miss
 * or no URL is usable.
 */
export function parseAllMoonflixSources(json: unknown): MoonflixSource[] {
        if (!json || typeof json !== 'object') return [];
        const payload = json as MoonflixApiResponse;
        if (payload.available === false) {
                // PART 2 — diagnostic: the API says this title is not available.
                console.info('[moonflix] API returned available=false — title not on this source');
                return [];
        }
        const sources = Array.isArray(payload.sources) ? payload.sources : [];
        const results: MoonflixSource[] = [];
        for (const entry of sources) {
                if (!entry || typeof entry !== 'object') continue;
                const url = typeof entry.url === 'string' ? entry.url.trim() : '';
                if (!url || !isValidHlsUrl(url)) {
                        // PART 2 — diagnostic: log WHY each source URL is dropped.
                        console.info('[moonflix] DROPPED source:', {
                                host: (() => { try { return new URL(url || '').hostname; } catch { return 'malformed'; } })(),
                                quality: typeof entry.quality === 'string' ? entry.quality : 'unknown',
                                reason: !url ? 'no URL' : 'isValidHlsUrl failed (not https or no .m3u8)',
                        });
                        continue;
                }
                const quality = typeof entry.quality === 'string' && entry.quality.trim() ? entry.quality.trim() : undefined;
                results.push({ url, quality });
        }
        return results;
}

// ---------------------------------------------------------------------------
// The fetcher
// ---------------------------------------------------------------------------

const FETCH_TIMEOUT_MS = 12_000;
const BROWSER_UA =
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

/** Per-request fetch outcome for diagnostics — never carries the body or URL. */
type FetchOutcome =
        | { kind: 'ok'; json: unknown }
        | { kind: 'timeout' }
        | { kind: 'http'; status: number }
        | { kind: 'network' }
        | { kind: 'parse' };

async function fetchJson(url: string): Promise<FetchOutcome> {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
        try {
                const response = await fetch(url, {
                        signal: controller.signal,
                        headers: {
                                'user-agent': BROWSER_UA,
                                accept: 'application/json',
                                referer: MOONFLIX_REFERER,
                        },
                        redirect: 'follow',
                });
                if (!response.ok) {
                        return { kind: 'http', status: response.status };
                }
                const text = await response.text();
                try {
                        return { kind: 'ok', json: JSON.parse(text) };
                } catch {
                        return { kind: 'parse' };
                }
        } catch (error) {
                if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
                        return { kind: 'timeout' };
                }
                return { kind: 'network' };
        } finally {
                clearTimeout(timer);
        }
}

/**
 * Maps a pair of fetch outcomes (main + backup) to a single `ScraperError` code
 * following the documented rules:
 *   * both timed out → UPSTREAM_TIMEOUT;
 *   * no timeout, both 403 → CLOUDFLARE_BLOCKED;
 *   * both answered (ok/parse) but no usable source → NO_SOURCES;
 *   * otherwise → SCRAPE_FAILED.
 */
function classifyError(outcomes: FetchOutcome[]): ScraperError {
        const hasTimeout = outcomes.some((o) => o.kind === 'timeout');
        if (hasTimeout) {
                return new ScraperError('UPSTREAM_TIMEOUT', 'Moonflix upstream timed out.');
        }
        const has403 = outcomes.some((o) => o.kind === 'http' && o.status === 403);
        if (has403) {
                return new ScraperError('CLOUDFLARE_BLOCKED', 'Moonflix upstream returned HTTP 403.');
        }
        const allAnswered = outcomes.every((o) => o.kind === 'ok' || o.kind === 'parse');
        if (allAnswered) {
                return new ScraperError('NO_SOURCES', 'Moonflix API returned no usable source.');
        }
        return new ScraperError('SCRAPE_FAILED', 'Moonflix scrape failed.');
}

// ---------------------------------------------------------------------------
// Round 56 (C+D) — playlist probe + source selection
// ---------------------------------------------------------------------------

const PROBE_TIMEOUT_MS = 8_000;

/**
 * Round 56 (C) — probes a playlist URL server-side. The Moonflix API caches a
 * resolved URL for up to 24 h, but the CDN's signed token expires much sooner;
 * a cached stale URL 403s in the player (the user had to retry 3-4 times before
 * the API refreshed).
 *
 * Returns `'ok'` for 200/206 (the token is fresh), `'stale'` for 401/403/404/410
 * (the token is dead), and `'ok'` for anything else (never block playback on a
 * probe we cannot interpret). Never throws.
 */
async function probePlaylist(url: string): Promise<'ok' | 'stale'> {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
        try {
                const response = await fetch(url, {
                        signal: controller.signal,
                        method: 'GET',
                        headers: {
                                'user-agent': BROWSER_UA,
                                referer: MOONFLIX_REFERER,
                                accept: '*/*',
                                range: 'bytes=0-0',
                        },
                        redirect: 'follow',
                });
                if (response.ok || response.status === 206) return 'ok';
                if (response.status === 401 || response.status === 403 || response.status === 404 || response.status === 410) return 'stale';
                return 'ok';
        } catch {
                return 'ok';
        } finally {
                clearTimeout(timer);
        }
}

/**
 * Round 56 (D) — probes a playlist URL and classifies it as a master (has
 * EXT-X-STREAM-INF or EXT-X-MEDIA:TYPE=AUDIO) or a plain media playlist.
 * Reads at most 4 KB of the body. Returns `{ kind, audioRenditions, status }`.
 * Never throws.
 */
async function probePlaylistKind(url: string): Promise<{ kind: MoonflixSourceKind; audioRenditions: number; status: 'ok' | 'stale' }> {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
        try {
                const response = await fetch(url, {
                        signal: controller.signal,
                        method: 'GET',
                        headers: {
                                'user-agent': BROWSER_UA,
                                referer: MOONFLIX_REFERER,
                                accept: '*/*',
                                range: 'bytes=0-4095',
                        },
                        redirect: 'follow',
                });
                const status: 'ok' | 'stale' = (response.ok || response.status === 206)
                        ? 'ok'
                        : (response.status === 401 || response.status === 403 || response.status === 404 || response.status === 410)
                                ? 'stale'
                                : 'ok';
                if (status === 'stale') return { kind: 'media', audioRenditions: 0, status };
                const text = await response.text();
                const audioRenditions = (text.match(/#EXT-X-MEDIA:TYPE=AUDIO/gi) ?? []).length;
                const variants = (text.match(/#EXT-X-STREAM-INF/gi) ?? []).length;
                const kind: MoonflixSourceKind = (variants > 0 || audioRenditions > 0) ? 'master' : 'media';
                return { kind, audioRenditions, status };
        } catch {
                return { kind: 'media', audioRenditions: 0, status: 'ok' };
        } finally {
                clearTimeout(timer);
        }
}

/**
 * Round 56 (D) — selects the best source from a list of probed sources.
 * Preference order:
 *   1. the highest-quality entry whose manifest is a MASTER with ≥1 audio rendition;
 *   2. the highest-quality entry that probed OK;
 *   3. `sources[0]` (today's behaviour).
 *
 * Deterministic: quality desc (by the quality string's numeric prefix), then
 * API order. Never invents a URL, never drops an entry that probed OK.
 */
function selectBestSource(sources: MoonflixSource[], probed: MoonflixProbedSource[]): MoonflixSource {
        // 1. Master with audio renditions — highest quality first.
        const mastersWithAudio = probed.filter((s) => s.kind === 'master' && s.audioRenditions > 0);
        if (mastersWithAudio.length > 0) {
                mastersWithAudio.sort((a, b) => qualityRank(b.quality) - qualityRank(a.quality));
                return mastersWithAudio[0]!;
        }
        // 2. Any source that probed OK (not stale) — highest quality first.
        const okSources = probed.filter((s) => s.status !== 'stale');
        if (okSources.length > 0) {
                okSources.sort((a, b) => qualityRank(b.quality) - qualityRank(a.quality));
                return okSources[0]!;
        }
        // 3. sources[0] (today's behaviour).
        return sources[0]!;
}

/** Extracts a numeric rank from a quality label like "1080p" → 1080, "720p" → 720. */
function qualityRank(quality?: string): number {
        if (!quality) return 0;
        const match = quality.match(/(\d{3,4})/);
        return match ? parseInt(match[1]!, 10) : 0;
}

// ---------------------------------------------------------------------------
// The scraper
// ---------------------------------------------------------------------------

/**
 * The Moonflix API scrape. Tries the main API first, then the backup API on any
 * failure (throw, timeout, non-2xx, or `parseMoonflixResponse` returning null).
 * Only when both fail does the scraper throw.
 *
 * Round 56 (C) — for in-app-proxy-only hosts (proxy.vidbolt.xyz), the resolved
 * URL is probed server-side; if the CDN's signed token is stale (401/403/404/410),
 * the API is re-asked once with a cache-buster (`&_cb=<timestamp>`) so the
 * resolver never hands the player a dead URL.
 *
 * Round 56 (D) — when the API returns more than one `sources` entry, each is
 * probed (kind + audio renditions) and the best is selected: prefer a master
 * with audio renditions, else the highest-quality OK source, else `sources[0]`.
 *
 * @param tmdbId     The TMDB id (positive integer string). NEVER an IMDb id.
 * @param mediaType  'movie' | 'series'.
 * @param config     The Moonflix config (main + backup API domains).
 * @param season     Required for series (positive integer).
 * @param episode    Required for series (positive integer).
 */
export async function scrapeMoonflix(
        tmdbId: string,
        mediaType: 'movie' | 'series',
        config: MoonflixConfig,
        season?: number,
        episode?: number,
): Promise<{ source: MoonflixSource; referer: string; provider: 'moonflix' }> {
        const safeTmdb = requireTmdbId(tmdbId);
        if (mediaType === 'series') {
                requirePositiveInt(season, 'season');
                requirePositiveInt(episode, 'episode');
        }

        const mainDomain = normalizeMoonflixApiDomain(config.apiDomain);
        const backupDomain = normalizeMoonflixApiDomain(config.backupApiDomain);

        // Check the cache first.
        const key = cacheKey(safeTmdb, mediaType, season, episode);
        const cached = getCached(key);
        if (cached) {
                console.info('[moonflix] cache hit', cached.source.quality ?? 'auto');
                return { source: cached.source, referer: cached.referer, provider: 'moonflix' };
        }

        const outcomes: FetchOutcome[] = [];
        // Attempt 1 — main API.
        const mainUrl = buildMoonflixApiUrl(mainDomain, safeTmdb, mediaType, season, episode);
        const mainOutcome = await fetchJson(mainUrl);
        outcomes.push(mainOutcome);
        if (mainOutcome.kind === 'ok') {
                const source = await resolveWithProbe(mainOutcome.json, mainUrl);
                if (source) {
                        setCached(key, source, MOONFLIX_REFERER);
                        console.info('[moonflix] resolved', source.quality ?? 'auto');
                        return { source, referer: MOONFLIX_REFERER, provider: 'moonflix' };
                }
        }
        // Attempt 2 — backup API (same query, same headers). Only when both fail
        // does the scraper throw.
        const backupUrl = buildMoonflixApiUrl(backupDomain, safeTmdb, mediaType, season, episode);
        const backupOutcome = await fetchJson(backupUrl);
        outcomes.push(backupOutcome);
        if (backupOutcome.kind === 'ok') {
                const source = await resolveWithProbe(backupOutcome.json, backupUrl);
                if (source) {
                        setCached(key, source, MOONFLIX_REFERER);
                        console.info('[moonflix] resolved (backup)', source.quality ?? 'auto');
                        return { source, referer: MOONFLIX_REFERER, provider: 'moonflix' };
                }
        }

        // URL-free diagnostic: which attempt failed and HOW. Without this the
        // only signal was the mapped ScraperError code, which cannot distinguish
        // "the API answered but the payload shape changed" from "the API is down".
        console.warn('[moonflix] both attempts failed', describeOutcomes(outcomes));
        throw classifyError(outcomes);
}

/**
 * Round 56 (C+D) — resolves a source from an API response, applying:
 *   1. the stale-token probe + cache-buster refresh (for in-app-proxy-only hosts);
 *   2. multi-source selection (probe each source's kind + audio renditions, pick
 *      the best).
 *
 * Returns the selected source, or `null` when the response is a miss or no URL
 * is usable. Never throws (falls back to the URL already have).
 */
async function resolveWithProbe(
        json: unknown,
        apiUrl: string,
): Promise<MoonflixSource | null> {
        const allSources = parseAllMoonflixSources(json);
        if (allSources.length === 0) return null;

        // Round 56 (C) — for in-app-proxy-only hosts, probe the first source; if
        // stale, re-ask the API with a cache-buster.
        if (isInAppProxyOnlyUrl(allSources[0]!.url)) {
                const probeStatus = await probePlaylist(allSources[0]!.url);
                if (probeStatus === 'stale') {
                        console.info('[moonflix] stale token — refreshed');
                        const cacheBustUrl = apiUrl + (apiUrl.includes('?') ? '&' : '?') + `_cb=${Date.now()}`;
                        const refreshOutcome = await fetchJson(cacheBustUrl);
                        if (refreshOutcome.kind === 'ok') {
                                const refreshed = parseAllMoonflixSources(refreshOutcome.json);
                                if (refreshed.length > 0) {
                                        return await selectProbedSource(refreshed);
                                }
                        }
                        // Fall back to the original URL (never block playback on a probe).
                }
        }

        // Round 56 (D) — multi-source selection.
        return await selectProbedSource(allSources);
}

/**
 * Round 56 (D) — probes each source (kind + audio renditions) and selects the
 * best one. For a single source, returns it directly without probing (the
 * common case — the API usually returns exactly one entry).
 */
async function selectProbedSource(sources: MoonflixSource[]): Promise<MoonflixSource> {
        if (sources.length === 1) return sources[0]!;
        const probed: MoonflixProbedSource[] = [];
        for (const source of sources) {
                try {
                        const probe = await probePlaylistKind(source.url);
                        probed.push({ ...source, kind: probe.kind, audioRenditions: probe.audioRenditions, status: probe.status });
                } catch {
                        probed.push({ ...source, kind: 'media', audioRenditions: 0, status: 'ok' });
                }
        }
        return selectBestSource(sources, probed);
}

/** Compact, URL-free description of the fetch outcomes for the logs. */
function describeOutcomes(outcomes: FetchOutcome[]): string {
        return outcomes
                .map((outcome, index) => {
                        const attempt = index === 0 ? 'main' : 'backup';
                        return `${attempt}=${outcome.kind === 'http' ? `http${outcome.status}` : outcome.kind}`;
                })
                .join(' ');
}
