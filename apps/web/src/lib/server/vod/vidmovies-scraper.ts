/**
 * DirectStream — VidMovies (ski245raja) scraper module (server-only, 2026-11).
 *
 * A lightweight pure-HTTP scraper for `https://ski245raja.bar/fast/{imdbId}` that
 * extracts direct MP4 URLs. NO headless browser, NO iframe scraping, NO new
 * dependency — just `fetch` + regex/JSON parsing.
 *
 * THE FLOW (verified upstream contract — do not re-derive):
 *
 *   Movie:  GET https://ski245raja.bar/fast/{imdbId}
 *           NO query string, ONE fetch — the page's embedded JSON array already
 *           contains EVERY audio language (Hindi, Telugu, Tamil, …) in one
 *           response. The `<source>` tag is ALWAYS the first language (Hindi)
 *           regardless of `lang=`, so it is NEVER read in movie mode.
 *
 *   Series: GET https://ski245raja.bar/fast/{imdbId}?season={s}&episode={e}&lang={Language}
 *           ONE PAGE CARRIES ONE LANGUAGE ONLY — one fetch per configured
 *           language (6 parallel fetches for 6 languages). `lang` is
 *           case-sensitive capitalised (Hindi, English, Tamil, Telugu, Kannada,
 *           Malayalam).
 *
 * The MP4 URL lives in the raw HTML (no JS execution) in TWO places:
 *   1. An embedded JSON array (the source of truth):
 *        [{"id":1096,"language":"Hindi","filename":"videos/x.mp4",
 *          "url":"https://video.ski245raja.site/videos/x.mp4",
 *          "type":"video/mp4"}]
 *   2. A <source> tag inside <video id="moviePlayer">:
 *        <source src="https://video.ski245raja.site/videos/x.mp4" type="video/mp4">
 *
 * For MOVIES the JSON array is parsed for EVERY language (the <source> tag is
 * always Hindi and silently drops other languages). For SERIES the JSON array
 * (single object) wins; the <source> tag is a fallback when the array is
 * absent (labelled with the requested language).
 *
 * Format is MP4 / H.264 (never HLS, never DASH). Files can be 1 GB+ so playback
 * MUST go through a proxy that forwards the Range header (the Cloudflare Worker
 * / in-app /api/livetv/stream-proxy). The video host `video.ski245raja.site`
 * has restrictive CORS — the proxy is mandatory.
 *
 * CONFIG-DRIVEN: the base page domain (`baseDomain`) and the language list come
 * from `app_config` (admin-editable) with defaults baked in — domain rotations
 * do not need a redeploy.
 *
 * CACHE: a bounded in-memory `Map` keyed by
 * `${imdbId}:${mediaType}:${season ?? 0}:${episode ?? 0}` with a 5-minute TTL.
 * Stores the resolved rows (never raw HTML).
 *
 * ERROR MAPPING (same rules for one fetch or six):
 *   * fetch failed and at least one timed out → UPSTREAM_TIMEOUT;
 *   * fetch failed with HTTP 403 → CLOUDFLARE_BLOCKED;
 *   * page(s) fetched fine but no MP4 found anywhere → NO_SOURCES;
 *   * otherwise → SCRAPE_FAILED.
 * Zero rows must throw; the merge must never push an empty group. In series
 * mode a single failed language is SKIPPED (its row is simply absent) — it
 * only counts as an error when every language failed.
 *
 * SECURITY:
 *   * `fetch` with a 12s AbortController timeout per request.
 *   * Browser User-Agent + Referer + Accept headers.
 *   * No `eval`, no `vm`, no headless browser — pure fetch + regex.
 *   * The scraper NEVER logs MP4 URLs.
 */

/**
 * The scraper error vocabulary — previously shared with the (now removed)
 * vidsrc scraper module. VidMovies is the only scraper left, so the class
 * lives here. Codes map 1:1 to the resolver's typed error vocabulary
 * (vidmovies.ts `mapScraperError`).
 */
export type ScraperErrorCode =
	| 'INVALID_PARAMS'
	| 'UPSTREAM_TIMEOUT'
	| 'CLOUDFLARE_BLOCKED'
	| 'REGEX_PARSE_FAILED'
	| 'SCRAPE_FAILED'
	| 'NO_SOURCES';

export class ScraperError extends Error {
	readonly code: ScraperErrorCode;
	constructor(code: ScraperErrorCode, message: string) {
		super(message);
		this.name = 'ScraperError';
		this.code = code;
	}
}

/** The scraper's config — sourced from `app_config` (admin-editable). */
export type VidMoviesConfig = {
        /** The ski245raja base page domain, e.g. `https://ski245raja.bar`. No trailing slash. */
        baseDomain: string;
        /** Languages to fetch for SERIES (one fetch per language). Capitalised. */
        languages: string[];
};

/** Default config — used when `app_config` has no values. The admin can
 *  override these at runtime via the DirectStream admin page. */
export const DEFAULT_VIDMOVIES_CONFIG: VidMoviesConfig = {
        baseDomain: 'https://ski245raja.bar',
        languages: ['Hindi', 'English', 'Tamil', 'Telugu', 'Kannada', 'Malayalam'],
};

/** Referer the video host needs; also the page origin. */
export const VIDMOVIES_REFERER = 'https://ski245raja.bar/';

/** One resolved MP4 source (the file URL + its audio language). */
export type VidMoviesSource = { url: string; language: string };

// ---------------------------------------------------------------------------
// In-memory cache (5-minute TTL, bounded to 200 entries)
// ---------------------------------------------------------------------------

const CACHE_TTL_MS = 5 * 60 * 1000;
const CACHE_MAX_ENTRIES = 200;

type CacheEntry = { sources: VidMoviesSource[]; expiresAt: number };
const cache = new Map<string, CacheEntry>();

function cacheKey(imdbId: string, mediaType: string, season?: number, episode?: number): string {
        return `${imdbId}:${mediaType}:${season ?? 0}:${episode ?? 0}`;
}

function getCached(key: string): VidMoviesSource[] | null {
        const entry = cache.get(key);
        if (!entry) return null;
        if (Date.now() > entry.expiresAt) {
                cache.delete(key);
                return null;
        }
        return entry.sources;
}

function setCached(key: string, sources: VidMoviesSource[]): void {
        if (cache.size >= CACHE_MAX_ENTRIES) {
                const firstKey = cache.keys().next().value;
                if (firstKey) cache.delete(firstKey);
        }
        cache.set(key, { sources, expiresAt: Date.now() + CACHE_TTL_MS });
}

/** Clears the in-memory cache (used by tests + admin "clear cache" actions). */
export function clearVidMoviesCache(): void {
        cache.clear();
}

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

/** IMDb id canonical form: `tt` + 7-9 digits. */
const IMDB_ID_PATTERN = /^tt\d{7,9}$/;

function requireImdbId(raw: string): string {
        const value = raw.trim();
        if (!IMDB_ID_PATTERN.test(value)) {
                throw new ScraperError('INVALID_PARAMS', 'A valid IMDb id (tt + 7-9 digits) is required.');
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
 * Normalizes the base page domain from config: trims, strips trailing slash,
 * validates it's an https URL. Returns the origin. On invalid input throws a
 * typed `ScraperError` (the caller falls back to DEFAULT_VIDMOVIES_CONFIG).
 */
export function normalizeVidMoviesBaseDomain(raw: string): string {
        const trimmed = raw.trim().replace(/\/+$/, '');
        if (!trimmed) {
                throw new ScraperError('INVALID_PARAMS', 'The VidMovies base domain is not configured.');
        }
        try {
                const url = new URL(trimmed);
                if (url.protocol !== 'https:') {
                        throw new ScraperError('INVALID_PARAMS', 'The VidMovies base domain must be https.');
                }
                return url.origin;
        } catch {
                throw new ScraperError('INVALID_PARAMS', 'The VidMovies base domain is not a valid URL.');
        }
}

/**
 * Builds the VidMovies page URL.
 *
 *   Movie:  `{baseDomain}/fast/{imdbId}` — NO query string at all (lang,
 *           season, episode are all series-only and must NEVER appear on a
 *           movie URL).
 *   Series: `{baseDomain}/fast/{imdbId}?season={s}&episode={e}&lang={Language}`
 *           with `lang` URL-encoded (case preserved — the upstream contract is
 *           case-sensitive capitalised).
 */
export function buildVidMoviesPageUrl(
        baseDomain: string,
        imdbId: string,
        mediaType: 'movie' | 'series',
        language: string,
        season?: number,
        episode?: number,
): string {
        const safeImdb = requireImdbId(imdbId);
        const base = normalizeVidMoviesBaseDomain(baseDomain);
        const url = new URL(`/fast/${safeImdb}`, base);
        if (mediaType === 'series') {
                const s = requirePositiveInt(season, 'season');
                const e = requirePositiveInt(episode, 'episode');
                url.searchParams.set('season', String(s));
                url.searchParams.set('episode', String(e));
                url.searchParams.set('lang', language);
        }
        return url.toString();
}

// ---------------------------------------------------------------------------
// Extraction — MOVIE (many languages, one page)
// ---------------------------------------------------------------------------

/**
 * Validates that an extracted URL is an https URL whose pathname ends in
 * `.mp4` (query strings allowed). Anything else is dropped, never coerced.
 */
function isValidMp4Url(raw: string): boolean {
        try {
                const url = new URL(raw);
                if (url.protocol !== 'https:') return false;
                // Pathname must end in .mp4 (case-insensitive). A query string is allowed.
                return /\.mp4(?:[?#]|$)/i.test(url.pathname);
        } catch {
                return false;
        }
}

/**
 * MOVIE mode — extract EVERY language row from the page's embedded JSON array.
 * Deduped by URL. Never reads the <source> tag (it is always Hindi on a movie
 * page regardless of any `lang=`). Returns an empty array when nothing found.
 *
 * Two key orders are supported (id → language → url  OR  id → url → language):
 *   /(\{\s*"id"\s*:\s*\d+[^{}]*?"language"\s*:\s*"([^"]+)"[^{}]*?"url"\s*:\s*"(https:\/\/[^"]+?\.mp4[^"]*)")/g
 *   /(\{\s*"id"\s*:\s*\d+[^{}]*?"url"\s*:\s*"(https:\/\/[^"]+?\.mp4[^"]*)"[^{}]*?"language"\s*:\s*"([^"]+)")/g
 */
export function extractVidMoviesMovieSources(html: string): VidMoviesSource[] {
        if (!html) return [];
        const results: VidMoviesSource[] = [];
        const seen = new Set<string>();

        const patternLangFirst =
                /\{\s*"id"\s*:\s*\d+[^{}]*?"language"\s*:\s*"([^"]+)"[^{}]*?"url"\s*:\s*"(https:\/\/[^"]+?\.mp4[^"]*)"/g;
        const patternUrlFirst =
                /\{\s*"id"\s*:\s*\d+[^{}]*?"url"\s*:\s*"(https:\/\/[^"]+?\.mp4[^"]*)"[^{}]*?"language"\s*:\s*"([^"]+)"/g;

        let match: RegExpExecArray | null;
        // Language-first key order.
        while ((match = patternLangFirst.exec(html)) !== null) {
                const language = match[1]!.trim();
                const url = match[2]!.trim();
                if (!language) continue;
                if (!isValidMp4Url(url)) continue;
                if (seen.has(url)) continue;
                seen.add(url);
                results.push({ url, language });
        }
        // URL-first key order. (URL already-seen dedupe carries over.)
        while ((match = patternUrlFirst.exec(html)) !== null) {
                const url = match[1]!.trim();
                const language = match[2]!.trim();
                if (!language) continue;
                if (!isValidMp4Url(url)) continue;
                if (seen.has(url)) continue;
                seen.add(url);
                results.push({ url, language });
        }

        return results;
}

// ---------------------------------------------------------------------------
// Extraction — SERIES (one language per page)
// ---------------------------------------------------------------------------

/**
 * SERIES mode — extract the single MP4 row from one episode page.
 *
 * Order of precedence:
 *   1. The embedded JSON array's first object's `url` + `language` (the array
 *      carries the single requested language only).
 *   2. The `<source>` tag (when the array is absent) — labelled with
 *      `requestedLanguage` (the language the request asked for; the page may
 *      ignore `lang` so the array is authoritative, but the fallback must still
 *      have a sensible label).
 *   3. Returns `null` when neither matches.
 */
export function extractVidMoviesEpisodeSource(
        html: string,
        requestedLanguage: string,
): VidMoviesSource | null {
        if (!html) return null;

        // 1. JSON array (single object expected on a series page; take the first
        //    object with a usable url + language). Try both key orders.
        const langFirst =
                /\{\s*"id"\s*:\s*\d+[^{}]*?"language"\s*:\s*"([^"]+)"[^{}]*?"url"\s*:\s*"(https:\/\/[^"]+?\.mp4[^"]*)"/.exec(
                        html,
                );
        if (langFirst) {
                const language = langFirst[1]!.trim();
                const url = langFirst[2]!.trim();
                if (language && isValidMp4Url(url)) {
                        return { url, language };
                }
        }
        const urlFirst =
                /\{\s*"id"\s*:\s*\d+[^{}]*?"url"\s*:\s*"(https:\/\/[^"]+?\.mp4[^"]*)"[^{}]*?"language"\s*:\s*"([^"]+)"/.exec(
                        html,
                );
        if (urlFirst) {
                const url = urlFirst[1]!.trim();
                const language = urlFirst[2]!.trim();
                if (language && isValidMp4Url(url)) {
                        return { url, language };
                }
        }

        // 2. <source> tag fallback (series only). Label with the requested language.
        const sourceTag = /<source[^>]+src="(https:\/\/[^"]+?\.mp4[^"]*)"/i.exec(html);
        if (sourceTag) {
                const url = sourceTag[1]!.trim();
                if (isValidMp4Url(url) && requestedLanguage.trim()) {
                        return { url, language: requestedLanguage.trim() };
                }
        }

        return null;
}

// ---------------------------------------------------------------------------
// The fetcher
// ---------------------------------------------------------------------------

const FETCH_TIMEOUT_MS = 12_000;
const BROWSER_UA =
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

/** Per-request fetch outcome for diagnostics — never carries the body or URL. */
type FetchOutcome =
        | { kind: 'ok'; html: string }
        | { kind: 'timeout' }
        | { kind: 'http'; status: number }
        | { kind: 'network' };

async function fetchPage(url: string): Promise<FetchOutcome> {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
        try {
                const response = await fetch(url, {
                        signal: controller.signal,
                        headers: {
                                'user-agent': BROWSER_UA,
                                accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                                'accept-language': 'en-US,en;q=0.9',
                                referer: VIDMOVIES_REFERER,
                        },
                        redirect: 'follow',
                });
                if (!response.ok) {
                        return { kind: 'http', status: response.status };
                }
                const html = await response.text();
                return { kind: 'ok', html };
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
 * Maps a list of per-language fetch outcomes to a single `ScraperError` code
 * following the documented rules:
 *   * any timeout in the batch → UPSTREAM_TIMEOUT;
 *   * no timeout, any 403 → CLOUDFLARE_BLOCKED;
 *   * all fetched OK but no MP4 anywhere → NO_SOURCES;
 *   * otherwise → SCRAPE_FAILED.
 */
function classifyBatchError(outcomes: FetchOutcome[]): ScraperError {
        const hasTimeout = outcomes.some((o) => o.kind === 'timeout');
        if (hasTimeout) {
                return new ScraperError('UPSTREAM_TIMEOUT', 'VidMovies upstream timed out.');
        }
        const has403 = outcomes.some((o) => o.kind === 'http' && o.status === 403);
        if (has403) {
                return new ScraperError('CLOUDFLARE_BLOCKED', 'VidMovies upstream returned HTTP 403.');
        }
        const allOk = outcomes.every((o) => o.kind === 'ok');
        if (allOk) {
                return new ScraperError('NO_SOURCES', 'VidMovies page(s) had no MP4 sources.');
        }
        return new ScraperError('SCRAPE_FAILED', 'VidMovies scrape failed.');
}

// ---------------------------------------------------------------------------
// The scraper
// ---------------------------------------------------------------------------

/**
 * The VidMovies page scrape.
 *
 * @param imdbId     The IMDb id (tt + 7-9 digits). NEVER a TMDB id.
 * @param mediaType  'movie' | 'series'.
 * @param config     The VidMovies config (base domain + language list).
 * @param season     Required for series (positive integer).
 * @param episode    Required for series (positive integer).
 *
 * Movie mode → ONE fetch (no query string), every language parsed from the
 * JSON array. Series mode → N parallel fetches (one per configured language).
 * Rows deduped by URL in BOTH modes. Zero rows throws (the merge must never
 * push an empty group); a single failed series language is skipped (only a
 * total failure errors).
 */
export async function scrapeVidMovies(
        imdbId: string,
        mediaType: 'movie' | 'series',
        config: VidMoviesConfig,
        season?: number,
        episode?: number,
): Promise<{ sources: VidMoviesSource[]; referer: string; provider: 'ski245raja' }> {
        const safeImdb = requireImdbId(imdbId);
        if (mediaType === 'series') {
                requirePositiveInt(season, 'season');
                requirePositiveInt(episode, 'episode');
        }

        const base = normalizeVidMoviesBaseDomain(config.baseDomain);

        // Check the cache first.
        const key = cacheKey(safeImdb, mediaType, season, episode);
        const cached = getCached(key);
        if (cached) {
                console.info('[vidmovies] cache hit', cached.length, 'languages');
                return { sources: cached, referer: VIDMOVIES_REFERER, provider: 'ski245raja' };
        }

        if (mediaType === 'movie') {
                // MOVIE — ONE fetch, NO query string, all languages from the JSON array.
                const pageUrl = buildVidMoviesPageUrl(base, safeImdb, 'movie', '');
                const outcome = await fetchPage(pageUrl);
                if (outcome.kind !== 'ok') {
                        throw classifyBatchError([outcome]);
                }
                const sources = extractVidMoviesMovieSources(outcome.html);
                if (sources.length === 0) {
                        throw new ScraperError('NO_SOURCES', 'VidMovies movie page had no MP4 sources.');
                }
                setCached(key, sources);
                console.info('[vidmovies] resolved', sources.length, 'languages');
                return { sources, referer: VIDMOVIES_REFERER, provider: 'ski245raja' };
        }

        // SERIES — one fetch per configured language, all in parallel.
        const languages = config.languages.length > 0 ? config.languages : DEFAULT_VIDMOVIES_CONFIG.languages;
        const settled = await Promise.allSettled(
                languages.map(async (lang): Promise<{ lang: string; outcome: FetchOutcome }> => {
                        const pageUrl = buildVidMoviesPageUrl(base, safeImdb, 'series', lang, season, episode);
                        const outcome = await fetchPage(pageUrl);
                        return { lang, outcome };
                }),
        );

        const sources: VidMoviesSource[] = [];
        const seen = new Set<string>();
        const outcomes: FetchOutcome[] = [];
        let anyOk = false;
        for (const result of settled) {
                if (result.status !== 'fulfilled') {
                        // A thrown fetcher is treated as a network failure for classification.
                        outcomes.push({ kind: 'network' });
                        continue;
                }
                const { lang, outcome } = result.value;
                outcomes.push(outcome);
                if (outcome.kind !== 'ok') continue;
                anyOk = true;
                const source = extractVidMoviesEpisodeSource(outcome.html, lang);
                if (!source) continue;
                if (seen.has(source.url)) continue;
                seen.add(source.url);
                sources.push(source);
        }

        // Zero rows: only an error when EVERY language failed (no ok fetch) OR
        // every ok fetch yielded no MP4. A single failed language is skipped.
        if (sources.length === 0) {
                if (anyOk) {
                        // Some fetches succeeded but no MP4 was found anywhere → NO_SOURCES.
                        throw new ScraperError('NO_SOURCES', 'VidMovies series page(s) had no MP4 sources.');
                }
                throw classifyBatchError(outcomes);
        }

        setCached(key, sources);
        console.info('[vidmovies] resolved', sources.length, 'languages');
        return { sources, referer: VIDMOVIES_REFERER, provider: 'ski245raja' };
}

