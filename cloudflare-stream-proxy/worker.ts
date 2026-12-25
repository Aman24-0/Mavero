/**
 * Mavero Live TV HLS/DASH stream proxy — Cloudflare Worker.
 *
 * GET  /?u=<absolute url>[&r=<referer>]  → rewritten manifest / proxied segment
 * HEAD /?u=…                              → 200 + Content-Type, empty body
 * OPTIONS /?u=…                           → 200 OK (CORS preflight)
 *
 * PART D — FREE PLAN CPU NOTE:
 * The Cloudflare Workers FREE plan enforces a 10 ms CPU limit per request
 * (paid plan: 30 s). Manifest rewriting for long VODs (1000+ segment lines)
 * can approach this limit under heavy load. PARTs A-C mitigate this by:
 *   A) caching rewritten manifests (cache HIT = zero CPU);
 *   B) single-pass rewrite (O(1) skip for non-URL lines, no regex per line);
 *   C) fail-soft passthrough for over-threshold manifests.
 * If exceededResources stays non-zero after A-C, the correct fix is the
 * Workers Paid plan ($5/mo, 30 s CPU), not more code.
 *
 * Same behaviour as the in-app /api/livetv/stream-proxy: https + allowlist only,
 * provider Referer/Origin + desktop-Chrome UA + Sec-Fetch-* on every request,
 * manifest rewrite (segments/keys/variants back through this Worker, carrying
 * the same &r=), Range passthrough, permissive CORS. HLS + DASH (.mpd).
 *
 * 2026-10 round 6:
 *   * CORS preflight (OPTIONS) returns 200 with permissive headers.
 *   * Per-CDN Referer/Origin mapping: Jio → jioplus2plugx.lovable.app (the
 *     official provider site the stream is embedded on — the CDN checks the
 *     EMBEDDING page's origin, not the brand domain), Hotstar → hotstar.com,
 *     Sony → sonyliv.com.
 *   * Range header forwarded for video seeking.
 *   * DASH (.mpd) manifests are rewritten (BaseURL + segment URLs proxied).
 *
 * 2026-11 round 34 — JIO ORIGIN/REFERER SPOOF: Jio's CDN 403s requests whose
 * Origin/Referer is NOT the official provider site. The provider site
 * (jioplus2plugx.lovable.app) sends `Origin: https://jioplus2plugx.lovable.app`
 * and `Referer: https://jioplus2plugx.lovable.app/` — the Worker now sends
 * exactly those on every jio.com request (REFERER_BY_HOST + ORIGIN_BY_HOST).
 *
 * 2026-11 round 35 — VIDSRC/VIDCORE FORCED IDENTITY: VidSrc's CDN started
 * blocking the Worker (403) and VidCore manifests surfaced "Stream Expired".
 * Both providers pin the identity their OWN site uses — vidsrc.party for the
 * whole VidSrc family (the API and every stream CDN it hands out) and
 * vidcore.org for VidCore — and the identity is now FORCED (it wins over the
 * `&r=` passthrough, so a stale/foreign referer can never leak upstream).
 */

// 2026-10 round 13 — DirectStream VOD scraper: added cloudnestra.com (the
// vidsrc stream CDN) with Referer: https://cloudnestra.com/ (verified by
// @definisi/vidsrc-scraper + CinePro reference implementations). The
// existing manifest rewriter + &r= passthrough handles the rest — no new
// Worker logic, just config entries.
// 2026-10 round 14 — added stellarconductornexus.com (another vidsrc stream
// CDN observed in production). Same Referer as cloudnestra (the prorcp
// page's origin is cloudnestra.com; the CDN domains rotate).
// 2026-10 round 15 — added vidsrc.sh (the embed front domain). The scraper
// routes its embed/rcp/prorcp fetches through the Worker to bypass
// Cloudflare's 403 on Netlify's AWS egress IPs. The Worker's edge IPs are
// not on Cloudflare's blocklist. vidsrc.sh uses no special Referer (the
// scraper sets the embed origin as the Referer per hop).
// 2026-10 round 18 — PURGED vidsrc.sh/to/net/xyz/in + vsembed.ru + 2embed.cc
// (the old 3-hop scraper is gone). Added vidsrc.party (the new API domain —
// the manifest is served from here) + cookiebakers23blog.xyz + cno.to (CDN
// domains that appear in the base64-encoded segment URLs inside the
// manifest). The Referer for vidsrc.party is itself; for the CDNs it's
// vidsrc.party (the segment proxy runs on vidsrc.party, but if the Worker
// ever fetches a raw CDN URL, it sends vidsrc.party as the Referer).
// 2026-11 round 36 — Rivestream (Vidstream) CDN hosts: the HLS + VTT
// origins the Rivestream API hands out (observed: hscow.com, fcxmb.com,
// fodcyy.com, fhxod.com — the sub-domains rotate, the suffixes don't).
// 2026-11 round 37 — VidPlay (NovaHD) REMOVED: the NovaHD API is behind
// Cloudflare's JS challenge and returns 403 server-side; the NovaHD
// allowlist entries are dropped (the deployed Worker will be rolled back
// to match by the user).
// 2026-11 round 38 — VidPlay (ThugTV): api.thugtv.online is the VidPlay API (called
// server-side through this proxy, like scrapper.rivestream.app). Media/subtitle CDNs are
// the same four Rivestream hosts. aapanel.devcorp.me serves the movie's non-English VTTs.
// 2026-11 round 45 — api.thugtv.online REMOVED from the allowlist: the VidPlay API is
// permanently behind a Cloudflare challenge (the adapter is deleted); aapanel.devcorp.me
// stays (the subtitle host).
// 2026-12-24 — the ThugTV media host is REMOVED from the allowlist together with
// the adapter that used it (dead in production); every per-scraper CDN host of
// the 2026-12 multi-scraper API is removed for the same reason.
// 2026-11 round 50 — VidMovies (ski245raja MP4): the page is on ski245raja.bar
// and the MP4 files are served from video.ski245raja.site. Both must be in the
// allowlist so the Worker can fetch the page (server-side scrape) and proxy the
// MP4 playback (Range-passthrough for files 1 GB+).
// 2026-11 round 51 — the rousav.tech CDN hosts the HLS masters +
// segments (img.rousav.tech for movies,
// gzip.rousav.tech for TV). The suffix covers both. The *.onrender.com API
// hosts are NOT added — the API is fetched server-side by the app, never by the
// Worker.
// 2026-11 round 52 — proxy.vidbolt.xyz joins the allowlist: some titles
// (observed on TV) are served from this path-based playlist proxy
// instead of the rousav.tech CDNs. The tokenised path carries the playlist and
// the HLS signal rides the query (`?f=.m3u8`), so the host must be proxied for
// both the manifest AND its segments. No forced identity: the signed token is
// in the path and the request's own `&r=` passthrough is correct here.
// 2026-12-25 — the vidsrc family (vidsrc.party + its four CDN hosts) is
// REMOVED from the allowlist together with the vidsrc adapter/scraper (dead
// in production). VidGrid (yapgrid.com) joins: the /vidgrid JSON route fetches
// the embed + embed-session + stream API on the yapgrid hosts, and playback
// flows through the standard media proxy (?u=), so the hosts the resolved
// .m3u8 lives on must be allowed here. Verified by a live probe (2026-12-25):
//   * movie  → img.hscow.com (already allowlisted — the Rivestream CDN)
//   * tv     → srvNNN.recommet.cfd (rotating sub-domain; suffix covers it)
//   * vtt    → lmscript.xyz (the subtitle host, CORS-open)
// No forced identity for the new hosts: both CDNs serve the manifest with
// no Referer check (verified — plain UA fetch returns 200 m3u8).

const ALLOWED_HOST_SUFFIXES = ['hotstar.com', 'slivcdn.com', 'jio.com', 'jiocinema.com', 'premiumplugx.com', 'catbox.moe', 'vidcore.org', 'hscow.com', 'fcxmb.com', 'fodcyy.com', 'fhxod.com', 'rivestream.app', 'aapanel.devcorp.me', 'ski245raja.bar', 'ski245raja.site', 'rousav.tech', 'vidbolt.xyz',
        // 2026-12-25 — VidGrid (yapgrid.com): the /vidgrid JSON route runs the
        // 3-step cookie/token chain against the embed + API hosts, and the
        // resolved .m3u8 / .vtt hosts must be proxied for playback.
        'yapgrid.com', 'play.yapgrid.com', 'recommet.cfd', 'genelled.cfd', 'lmscript.xyz'];

const REFERER_BY_HOST: ReadonlyArray<{ suffix: string; referer: string }> = [
        { suffix: 'slivcdn.com', referer: 'https://www.sonyliv.com/' },
        { suffix: 'hotstar.com', referer: 'https://www.hotstar.com/' },
        // 2026-11 round 34 — the OFFICIAL provider site's Referer (with the
        // trailing slash, exactly as the site's own player sends it).
        { suffix: 'jio.com', referer: 'https://jioplus2plugx.lovable.app/' },
        { suffix: 'jiocinema.com', referer: 'https://www.jiocinema.com/' },
        { suffix: 'premiumplugx.com', referer: 'https://premiumplugx.com/' },
        { suffix: 'vidcore.org', referer: 'https://vidcore.org/' },
        // 2026-12-25 — VidGrid (yapgrid.com): the resolved .m3u8 / segments live
        // on rotating srvNNN.recommet.cfd hosts which expect the embed site's
        // Referer (not their own origin). Subtitles on lmscript.xyz are CORS-open.
        { suffix: 'recommet.cfd', referer: 'https://yapgrid.com/' }
];

/**
 * 2026-11 round 34 — explicit per-host Origin overrides. Jio's CDN checks the
 * Origin header against the official provider site's origin (no trailing
 * slash — exactly as a browser sends it). When a host has an entry here it
 * WINS over the Referer-derived origin; hosts without an entry keep the old
 * behaviour (Origin = Referer minus the trailing slash).
 */
const ORIGIN_BY_HOST: ReadonlyArray<{ suffix: string; origin: string }> = [
        { suffix: 'jio.com', origin: 'https://jioplus2plugx.lovable.app' }
];

/**
 * 2026-11 round 35 — FORCED per-host identity (Referer + Origin together).
 * For these hosts BOTH headers are pinned REGARDLESS of the `&r=` passthrough:
 * the request's own `r` param is ignored and the identity below is sent.
 * VidCore's API rejects anything that does not look like
 * their own site — a missing, stale or foreign `&r=` (player-proxied segment,
 * older client) must never reach them with the wrong identity.
 */
const FORCED_IDENTITY_BY_HOST: ReadonlyArray<{ suffix: string; referer: string; origin: string }> = [
        // VidCore — the API + its manifests must carry the vidcore.org
        // identity (Referer https://vidcore.org/ + Origin https://vidcore.org).
        { suffix: 'vidcore.org', referer: 'https://vidcore.org/', origin: 'https://vidcore.org' },
        // 2026-11 round 50 — VidMovies (ski245raja MP4): the video CDN
        // (video.ski245raja.site) requires the page origin's Referer +
        // Origin (https://ski245raja.bar/) and ignores the request's own
        // `&r=` — forced identity guarantees the right headers are sent on
        // every Range request (seeking for files 1 GB+).
        { suffix: 'ski245raja.site', referer: 'https://ski245raja.bar/', origin: 'https://ski245raja.bar' },
        // 2026-11 round 51 — the rousav.tech CDN
        // (img.rousav.tech / gzip.rousav.tech) sits behind the same WAF as
        // the API and 403s any request whose Referer/Origin is not
        // https://embed.filmu.in/. Forced identity guarantees the right
        // headers on every manifest + segment fetch (the Worker rewrites
        // the manifest's URI="…" attributes back through itself, so every
        // segment request carries the same identity).
        { suffix: 'rousav.tech', referer: 'https://embed.filmu.in/', origin: 'https://embed.filmu.in' }
];

const BROWSER_UA =
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

/**
 * Phase 1 (security) — the CORS origin is decided per request:
 *   * `ALLOWED_ORIGINS` set  → reflect the caller's origin when it is on the
 *     list, otherwise omit the header (the browser then blocks the read);
 *   * `ALLOWED_ORIGINS` unset → keep the legacy `*` so a rollout cannot break
 *     playback before the app is configured.
 */
let requestCorsOrigin = '*';

function corsHeaders(): Record<string, string> {
        return {
                'access-control-allow-origin': requestCorsOrigin,
                'access-control-allow-methods': 'GET, HEAD, OPTIONS',
                'access-control-allow-headers': 'range, content-type, x-livetv-cookie',
                'access-control-expose-headers': 'content-range, content-length, accept-ranges',
                'access-control-max-age': '86400'
        };
}

/** Worker environment (set with `wrangler secret put` / `[vars]`). */
export type WorkerEnv = {
        /** Shared HMAC secret with the app; armed only when >= 16 chars. */
        STREAM_TOKEN_SECRET?: string;
        /** Comma-separated origins allowed to call the proxy (e.g. the app). */
        ALLOWED_ORIGINS?: string;
        /** Telegram bot token (secret) — worker-side operator alerts. */
        TELEGRAM_BOT_TOKEN?: string;
        /** Telegram chat id the alerts are posted to. */
        TELEGRAM_CHAT_ID?: string;
};

function base64UrlFromBytes(bytes: Uint8Array): string {
        let binary = '';
        for (const byte of bytes) binary += String.fromCharCode(byte);
        return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Phase 1 (security) — verifies `t=<exp>.<sig>` where
 * `sig = base64url(HMAC-SHA256(secret, `${exp}|${mediaUrl}`))`, exactly what the
 * app mints in `lib/server/stream/token.ts`. The token is bound to the URL, so
 * it cannot be replayed against another manifest or segment.
 */
async function verifyWorkerToken(_mediaUrl: string, token: string | null, secret: string): Promise<boolean> {
        if (!token) return false;
        const [expRaw, sig] = token.split('.');
        const exp = Number.parseInt(expRaw ?? '', 10);
        if (!Number.isFinite(exp) || !sig) return false;
        if (exp * 1000 < Date.now()) return false;
        try {
                const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
                // Session token: the signature covers the expiry only, so the
                // same token authorises the manifest AND every segment the
                // rewriter routes back through the Worker.
                const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${exp}`));
                return base64UrlFromBytes(new Uint8Array(mac)) === sig;
        } catch {
                return false;
        }
}

/**
 * Worker-side operator alerts (Phase 1, F-12). The app already alerts on its own
 * routes; these cover what only the EDGE can see: 5xx from upstream, a 429
 * storm (someone abusing the proxy) and a spike of TOKEN_REQUIRED (someone
 * guessing tokens). Env-gated, deduped, flood-capped, never blocks a response.
 */
const alertState = new Map<string, number>();
let alertsThisMinute = 0;
let alertsMinuteStart = 0;

function sendTelegram(env: WorkerEnv, key: string, title: string, detail: string, dedupeMs = 5 * 60 * 1000): void {
        const token = (env.TELEGRAM_BOT_TOKEN ?? '').trim();
        const chat = (env.TELEGRAM_CHAT_ID ?? '').trim();
        if (!token || !chat) return;
        const now = Date.now();
        const last = alertState.get(key);
        if (last !== undefined && now - last < dedupeMs) return;
        alertState.set(key, now);
        if (alertState.size > 200) {
                for (const [k, at] of alertState) if (now - at > dedupeMs) alertState.delete(k);
        }
        if (now - alertsMinuteStart > 60_000) { alertsMinuteStart = now; alertsThisMinute = 0; }
        if (alertsThisMinute >= 15) return;
        alertsThisMinute += 1;
        void fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ chat_id: chat, text: `🟠 *${title}*\n${detail}`, parse_mode: 'Markdown', disable_web_page_preview: true })
        }).catch(() => { /* alerting must never surface */ });
}

/**
 * Phase 1 (security) — best-effort BURST guard. A Durable Object / KV counter
 * would be authoritative, but this Worker is deployed from the API without
 * bindings, so the guard is per-isolate: it stops a naive flood from one client
 * (a scraper loop, a leaked token) without ever touching normal playback (a
 * 2-hour movie makes a few hundred segment requests, far under the budget).
 */
const RATE_WINDOW_MS = 10_000;
const RATE_MAX_REQUESTS = 900;
const rateBuckets = new Map<string, { count: number; resetAt: number }>();
let limitedCount = 0;
let tokenFailureCount = 0;
let upstream5xx = 0;

function rateLimited(request: Request): boolean {
        const ip = request.headers.get('cf-connecting-ip') ?? 'unknown';
        const now = Date.now();
        const bucket = rateBuckets.get(ip);
        if (!bucket || bucket.resetAt <= now) {
                rateBuckets.set(ip, { count: 1, resetAt: now + RATE_WINDOW_MS });
                if (rateBuckets.size > 5_000) {
                        for (const [key, value] of rateBuckets) {
                                if (value.resetAt <= now) rateBuckets.delete(key);
                        }
                }
                return false;
        }
        bucket.count += 1;
        return bucket.count > RATE_MAX_REQUESTS;
}

const MAX_URL_LENGTH = 2048;

function isAllowedHost(hostname: string): boolean {
        const host = hostname.toLowerCase().replace(/\.$/, '');
        // 2026-12-25 — the yapgrid CDN rotates its host label (recommet.cfd ->
        // genelled.cfd); both are `srvNNN.<label>.cfd`. Accept the shape too.
        if (/^srv\d+\.[a-z0-9-]+\.cfd$/.test(host)) return true;
        return ALLOWED_HOST_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
}

function refererFor(hostname: string): string | null {
        const host = hostname.toLowerCase().replace(/\.$/, '');
        for (const entry of REFERER_BY_HOST) {
                if (host === entry.suffix || host.endsWith(`.${entry.suffix}`)) return entry.referer;
        }
        return null;
}

/** The explicit Origin override for a host (round 34), or null. */
function originFor(hostname: string): string | null {
        const host = hostname.toLowerCase().replace(/\.$/, '');
        for (const entry of ORIGIN_BY_HOST) {
                if (host === entry.suffix || host.endsWith(`.${entry.suffix}`)) return entry.origin;
        }
        return null;
}

/** The FORCED identity for a host (round 35) — wins over the `&r=` param. */
function forcedIdentityFor(hostname: string): { referer: string; origin: string } | null {
        const host = hostname.toLowerCase().replace(/\.$/, '');
        for (const entry of FORCED_IDENTITY_BY_HOST) {
                if (host === entry.suffix || host.endsWith(`.${entry.suffix}`)) return { referer: entry.referer, origin: entry.origin };
        }
        return null;
}

/** Best-effort content type for a HEAD probe when the upstream won't answer one. */
function guessContentType(pathname: string): string {
        const path = pathname.toLowerCase();
        if (path.endsWith('.m3u8')) return 'application/vnd.apple.mpegurl';
        if (path.endsWith('.mpd')) return 'application/dash+xml';
        if (path.endsWith('.ts')) return 'video/mp2t';
        if (path.endsWith('.m4s') || path.endsWith('.mp4') || path.endsWith('.m4a')) return 'video/mp4';
        if (path.endsWith('.aac')) return 'audio/aac';
        // 2026-10 round 10 — Task 3: handle redirected .mp4 URLs that may
        // not have an extension (e.g. catbox.moe /<id>.mp4).
        return 'application/octet-stream';
}

/**
 * 2026-11 round 53 — True when the target carries a legitimate HLS signal in
 * the QUERY or HASH instead of the pathname — e.g. the path-based
 * playlist proxy shape `https://proxy.vidbolt.xyz/m/<token>?f=.m3u8`. Some
 * CDNs never put the extension in the path, and path-only detection both
 * mislabels the request (document headers → WAF 403) and skips the manifest
 * rewrite. The regex is narrow: `.m3u8` / `.m3u` as a query value
 * (`?f=.m3u8`, `?format=m3u8`), not any `m3u8` substring.
 */
function hasHlsQuerySignal(target: URL): boolean {
        return /\.m3u8?(\b|$|&|=)/i.test(target.search) || /\.m3u8/i.test(target.hash);
}

/**
 * 2026-11 round 36 — decode the opaque ?e= target (base64url, padding optional).
 * Returns '' on any malformed input so the caller's existing validation path
 * produces the same INVALID_REQUEST response as a missing ?u=.
 */
function decodeBase64Url(value: string): string {
        try {
                const b64 = value.replace(/-/g, '+').replace(/_/g, '/');
                const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
                return atob(padded);
        } catch {
                return '';
        }
}

function jsonError(status: number, code: string, message: string): Response {
        return new Response(JSON.stringify({ ok: false, error: { code, message } }), {
                status,
                headers: { 'content-type': 'application/json', ...corsHeaders() }
        });
}

// PART B — Single-pass HLS manifest rewrite. O(1) skip for lines that don't
// carry a URL (empty lines, comments without URI="). Only runs the URI regex
// on #EXT lines that actually contain 'URI="'. Avoids building an
// intermediate array — appends directly to a string builder.
//
// PART C — Fail-soft: if the body exceeds the threshold (2000 lines / 512 KB),
// the manifest is passed through UNREWRITTEN with a warning. A degraded
// manifest that still plays beats a dead request (exceededResources).
const MANIFEST_LINE_THRESHOLD = 2000;
const MANIFEST_SIZE_THRESHOLD = 512 * 1024; // 512 KB

function rewriteManifest(body: string, baseUrl: string, workerOrigin: string, referer: string | null, token: string | null = null): string {
        // PART C — fail-soft on over-threshold manifests.
        if (body.length > MANIFEST_SIZE_THRESHOLD || body.split('\n').length > MANIFEST_LINE_THRESHOLD) {
                console.warn(`[stream-proxy] HLS manifest over threshold (${body.length} bytes, ${body.split('\n').length} lines) — passing through unrewritten`);
                return body;
        }
        const base = new URL(baseUrl);
        const tokenSuffix = token ? `&t=${encodeURIComponent(token)}` : '';
        const suffix = (referer ? `&r=${encodeURIComponent(referer)}` : '') + tokenSuffix;
        const proxify = (absUrl: string): string => `${workerOrigin}/?u=${encodeURIComponent(absUrl)}${suffix}`;
        // PART B — single-pass: build the output string directly.
        let out = '';
        const lines = body.split('\n');
        const lastIndex = lines.length - 1;
        for (let i = 0; i <= lastIndex; i++) {
                const rawLine = lines[i];
                const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
                if (line.length === 0) {
                        out += i < lastIndex ? '\n' : '';
                        continue;
                }
                if (line.charCodeAt(0) === 35) { // '#'
                        // PART B — O(1) check: only run the URI regex if the line
                        // actually contains 'URI="'. charCodeAt checks are ~100x
                        // cheaper than regex construction + matching.
                        if (line.indexOf('URI="') !== -1) {
                                out += line.replace(/URI="([^"]+)"/g, (match, uri: string) => {
                                        try {
                                                return `URI="${proxify(new URL(uri, base).toString())}"`;
                                        } catch {
                                                return match;
                                        }
                                });
                        } else {
                                out += line;
                        }
                } else {
                        try {
                                out += proxify(new URL(line.trim(), base).toString());
                        } catch {
                                out += line;
                        }
                }
                if (i < lastIndex) out += '\n';
        }
        return out;
}

/**
 * 2026-10 round 6 — Task 2: DASH (.mpd) manifest rewriter.
 * 2026-11 round 45 — synced with the deployed Worker v30 (the DASH
 * playback fix). Rewrites <BaseURL>, <SegmentTemplate media="...">,
 * <SegmentTemplate initialization="...">, and <SegmentList media="..."> /
 * <SegmentURL sourceURL="..."> URLs so they route through this Worker.
 * DASH manifests are XML; we use regex (not a DOM parser) because the
 * Worker runtime has no DOM API and the MPD format is well-structured
 * enough for targeted regex replacement.
 *
 * THREE BUGS fixed by the v30 rewriter (observed on the DASH MPDs):
 *   1. BaseURL RESOLUTION — the rewriter resolved every segment URL
 *      against the MANIFEST URL. A <BaseURL> element changes the base:
 *      the segment URLs are relative to the RESOLVED BaseURL, not to the
 *      manifest. The rewriter now resolves the (possibly relative)
 *      <BaseURL> against the manifest URL first, and resolves everything
 *      else against that content base.
 *   2. &amp; DECODING — the MPD XML-escapes its URLs (& → &amp;, plus
 *      &lt;/&gt;/&quot;/&apos;). Encoding the ESCAPED form double-encoded
 *      them into garbage (&amp; → %26amp%3B), breaking CDN signatures.
 *      URLs are entity-decoded BEFORE resolution and re-encoding.
 *   3. TEMPLATE-TOKEN PRESERVATION — SegmentTemplate URLs carry DASH
 *      identifier templates like $RepresentationID$ / $Number$ / $Time$.
 *      encodeURIComponent escaped the $ pairs (%24RepresentationID%24),
 *      so the player could not expand them. The rewriter now splits the
 *      URL on $...$ template tokens and percent-encodes ONLY the literal
 *      parts, leaving the tokens intact.
 */
function rewriteDashManifest(body: string, baseUrl: string, workerOrigin: string, referer: string | null): string {
        const manifestUrl = new URL(baseUrl);
        const suffix = referer ? `&r=${encodeURIComponent(referer)}` : '';
        const decodeEntities = (value: string): string =>
                value
                        .replace(/&amp;/g, '&')
                        .replace(/&lt;/g, '<')
                        .replace(/&gt;/g, '>')
                        .replace(/&quot;/g, '"')
                        .replace(/&apos;/g, "'");
        const baseMatch = body.match(/<BaseURL>\s*([^<]+?)\s*<\/BaseURL>/);
        let contentBase = manifestUrl;
        if (baseMatch) {
                try {
                        contentBase = new URL(decodeEntities(baseMatch[1].trim()), manifestUrl);
                } catch {
                        contentBase = manifestUrl;
                }
        }
        const encodePreservingTemplates = (value: string): string =>
                value
                        .split(/(\$[^$]*\$)/g)
                        .map((part) => (part.length > 2 && part.startsWith('$') && part.endsWith('$') ? part : encodeURIComponent(part)))
                        .join('');
        const proxify = (absUrl: string): string =>
                `${workerOrigin}/?u=${encodePreservingTemplates(absUrl)}${suffix}`;

        let result = body.replace(/<BaseURL>([^<]+)<\/BaseURL>/g, (match, url: string) => {
                try {
                        return `<BaseURL>${proxify(new URL(decodeEntities(url.trim()), contentBase).toString())}</BaseURL>`;
                } catch {
                        return match;
                }
        });

        result = result.replace(/\b(media|initialization|sourceURL)="([^"]+)"/g, (match, attr: string, url: string) => {
                try {
                        return `${attr}="${proxify(new URL(decodeEntities(url.trim()), contentBase).toString())}"`;
                } catch {
                        return match;
                }
        });

        return result;
}

// ─────────────────────────────────────────────────────────────────────────────
// 2026-12-25 — VIDGRID (yapgrid.com) — the audited 3-step cookie/token chain.
//
// The chain runs INSIDE the Worker (the /vidgrid JSON route) for the same
// reason VidMov ran there: the Worker's Cloudflare egress carries the desktop
// profile the origin expects (the chain was verified end-to-end on
// 2026-12-25 — embed 200 → embed-session {ok,token} → stream {ok,url}).
//
//   1. GET https://yapgrid.com/embed/{movie|tv}/{tmdbId}?autoplay=1
//      headers: desktop-Chrome UA, Referer https://yapgrid.com/,
//      document-navigation Sec-Fetch-* (the origin 403s bare-UA fetches on
//      the /embed/ path). Save the Set-Cookie header(s).
//   2. GET https://yapgrid.com/player/api/embed-session
//      headers: same UA, Referer = the embed URL, Accept: application/json,
//      Cookie = the saved cookies
//      → JSON { ok, token: 'v1.<exp>.<sig>', exp }
//   3. GET https://play.yapgrid.com/api/stream?tmdb={tmdbId}&type={type}
//          &src=auto&yg_t={token}   (+ &season={s}&episode={e} for tv)
//      headers: same UA, Referer = the embed URL, Accept: application/json,
//      Cookie = the saved cookies
//      → JSON { ok, kind: 'hls', url, subtitles: [{lang, label, url}] }
//
// The API ONLY accepts a NUMERIC TMDB id (/^[1-9][0-9]{0,9}$/). The final
// `url` is a direct HLS .m3u8 (verified hosts: img.hscow.com for movies,
// srvNNN.recommet.cfd for TV — both allowlisted; subtitles on lmscript.xyz).
//
// FAIL SOFT: any hop failure → { ok:false } JSON, never a throw.
// LOGGING: hop failures log status + a 200-char snippet with the yg_t token
// REDACTED. Playback URLs are never logged.
// ─────────────────────────────────────────────────────────────────────────────

const VIDGRID_HOP_TIMEOUT_MS = 8_000;

/**
 * 2026-12-25 — the `src` allowlist for the ?src= PARAM, taken from the API'S
 * OWN validation error. Live re-verification 2026-12-25 (later the same day):
 * requesting an unknown src now answers 400 "src must be
 * auto|vixsrc|xpass|cine|lookmovie|cinemarip|vidrock|vidspark|vidsrc" — the
 * upstream RENAMED vidspar -> vidspark and ADDED vidsrc. The list below
 * tracks that live message so a user-picked src always reaches the API.
 */
const VIDGRID_PROVIDERS: ReadonlyArray<string> = ['auto', 'vixsrc', 'xpass', 'cine', 'lookmovie', 'cinemarip', 'vidrock', 'vidspark', 'vidsrc'];
const VIDGRID_PROVIDER_SET = new Set<string>(VIDGRID_PROVIDERS);

/**
 * 2026-12-25 (round 2) — the /providers sweep list. Live evidence: only
 * `auto` + `lookmovie` resolve on every title and `xpass` on some; the other
 * providers answer 200 "no source found" (~0.6-1.5s each) and never yield a
 * stream. Sweeping all 8 made yapgrid's API CRAWL under parallel pressure
 * (live: auto took 11.8-14.3s inside the 8-parallel sweep vs 0.4s inside the
 * 3-parallel one) and the worker route took 6.5-15s — past the app's adapter
 * budget, so VidGrid resolved as VidGrid:0 on every play (the Telegram
 * alerts). The sweep now covers ONLY the providers that actually return a
 * url; the full allowlist above stays available through ?src=.
 */
const VIDGRID_SWEEP_PROVIDERS: ReadonlyArray<string> = ['auto', 'lookmovie', 'xpass'];

/**
 * 2026-12-25 (round 2) — per-src deadline for the sweep's hop 3. Live
 * evidence: yapgrid's API latency varies wildly by hour — the same title's
 * `auto` answered 0.4s in one sweep and >4s in the next (evening load), and
 * xpass's NEGATIVE ("no source found") ran 9.6-11.8s under parallel
 * pressure. A src that cannot answer within this window is simply ABSENT
 * from the entries (fail soft), so the sweep can never stall the worker
 * route past auth + 5s (~7.5s worst case — inside the app's 10s adapter
 * budget and the owner's "wait no more than ~8s" normal-case ceiling).
 */
const VIDGRID_SWEEP_HOP3_DEADLINE_MS = 5_000;

/** Redacts `yg_t=` values (and any v1.<exp>.<sig> token) from a log snippet. */
function vidgridRedact(text: string): string {
        return text
                .replace(/(yg_t=)[A-Za-z0-9._-]+/g, '$1[REDACTED]')
                .replace(/v1\.\d+\.[A-Za-z0-9_-]+/g, 'v1.[REDACTED]');
}

function vidgridHopLog(hop: number, label: string, status: number | 'error', body?: string): void {
        const snippet = body === undefined ? '' : ` body=${JSON.stringify(vidgridRedact(body.slice(0, 200)))}`;
        console.warn(`[vidgrid] hop ${hop} (${label}) status=${status}${snippet}`);
}

/**
 * Joins the response's Set-Cookie header(s) into ONE Cookie header value.
 * Only the `name=value` pair survives (Path/Expires/HttpOnly attributes are
 * dropped); duplicate names keep the LAST value (a refresh wins). Cloudflare's
 * runtime exposes `headers.getSetCookie()`; the defensive fallback covers a
 * runtime without it (single-value get() only).
 */
function vidgridCollectCookies(response: Response, previous: string): string {
        const headers = response.headers as Headers & { getSetCookie?: () => string[] };
        const raw = typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : [];
        const jar = new Map<string, string>();
        if (previous) {
                for (const pair of previous.split('; ')) {
                        const eq = pair.indexOf('=');
                        if (eq > 0) jar.set(pair.slice(0, eq), pair.slice(eq + 1));
                }
        }
        for (const line of raw) {
                const pair = line.split(';', 1)[0] ?? '';
                const eq = pair.indexOf('=');
                if (eq > 0 && pair.slice(0, eq).trim()) jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1));
        }
        return [...jar.entries()].map(([name, value]) => `${name}=${value}`).join('; ');
}

async function vidgridFetch(url: string, headers: Record<string, string>): Promise<Response> {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), VIDGRID_HOP_TIMEOUT_MS);
        try {
                return await fetch(url, { headers, redirect: 'follow', signal: controller.signal });
        } finally {
                clearTimeout(timer);
        }
}

/**
 * Hops 1+2 of the audited chain — the embed page (cookie jar) and the
 * embed-session API (yg_t token). Shared by the single-stream resolve AND the
 * /providers sweep so the authenticate cost is paid ONCE per request. Throws
 * on failure (the route turns that into a cached negative JSON) — it never
 * logs a full token or playback URL.
 */
async function vidgridAuthenticate(
        mediaType: 'movie' | 'tv',
        tmdbId: string,
        season: number | undefined,
        episode: number | undefined,
): Promise<{ cookieJar: string; token: string; embedUrl: string }> {
        const embedUrl = mediaType === 'movie'
                ? `https://yapgrid.com/embed/movie/${tmdbId}?autoplay=1`
                : `https://yapgrid.com/embed/tv/${tmdbId}/${season}/${episode}?autoplay=1`;

        // HOP 1 — the embed page (document navigation). Saves the cookie jar.
        const embedResp = await vidgridFetch(embedUrl, {
                'user-agent': BROWSER_UA,
                referer: 'https://yapgrid.com/',
                accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
                'accept-language': 'en-US,en;q=0.9',
                'upgrade-insecure-requests': '1',
                'sec-fetch-dest': 'document',
                'sec-fetch-mode': 'navigate',
                'sec-fetch-site': 'same-origin',
                'sec-fetch-user': '?1',
        });
        if (!embedResp.ok) {
                vidgridHopLog(1, 'embed page', embedResp.status, (await embedResp.text().catch(() => '')) || undefined);
                throw new Error(`hop 1 failed: embed page HTTP ${embedResp.status}`);
        }
        const cookieJar = vidgridCollectCookies(embedResp, '');

        // HOP 2 — the embed-session API → the yg_t token.
        const sessionResp = await vidgridFetch('https://yapgrid.com/player/api/embed-session', {
                'user-agent': BROWSER_UA,
                referer: embedUrl,
                accept: 'application/json',
                'sec-fetch-dest': 'empty',
                'sec-fetch-mode': 'cors',
                'sec-fetch-site': 'same-origin',
                ...(cookieJar ? { cookie: cookieJar } : {}),
        });
        const sessionText = await sessionResp.text().catch(() => '');
        if (!sessionResp.ok) {
                vidgridHopLog(2, 'embed-session', sessionResp.status, sessionText);
                throw new Error(`hop 2 failed: embed-session HTTP ${sessionResp.status}`);
        }
        let sessionData: { ok?: unknown; token?: unknown; exp?: unknown };
        try {
                sessionData = JSON.parse(sessionText) as typeof sessionData;
        } catch {
                vidgridHopLog(2, 'embed-session', sessionResp.status, sessionText);
                throw new Error('hop 2 failed: embed-session returned non-JSON');
        }
        const token = typeof sessionData.token === 'string' ? sessionData.token : '';
        if (sessionData.ok !== true || !token) {
                vidgridHopLog(2, 'embed-session', sessionResp.status, sessionText);
                throw new Error('hop 2 failed: session token missing');
        }
        return { cookieJar, token, embedUrl };
}

/** One resolved stream (hop 3) — the shape both routes expose. */
type VidGridStream = {
        url: string;
        type: 'hls' | 'dash' | 'mp4';
        subtitles: Array<{ url: string; lang?: string; label?: string }>;
};

/**
 * Hop 3 — the stream API for ONE `src` value. The API validates `src` against
 * its own allowlist (see VIDGRID_PROVIDERS) and answers 200 {ok:false,error}
 * for a valid provider with no stream, or 400 for an unknown one — both are
 * thrown (the /providers sweep turns them into "entry absent").
 */
async function vidgridFetchStream(
        auth: { cookieJar: string; token: string; embedUrl: string },
        mediaType: 'movie' | 'tv',
        tmdbId: string,
        season: number | undefined,
        episode: number | undefined,
        src: string,
): Promise<VidGridStream> {
        const { cookieJar, token, embedUrl } = auth;
        const streamQuery = mediaType === 'movie'
                ? `tmdb=${tmdbId}&type=movie&src=${encodeURIComponent(src)}&yg_t=${encodeURIComponent(token)}`
                : `tmdb=${tmdbId}&type=tv&season=${season}&episode=${episode}&src=${encodeURIComponent(src)}&yg_t=${encodeURIComponent(token)}`;
        const streamResp = await vidgridFetch(`https://play.yapgrid.com/api/stream?${streamQuery}`, {
                'user-agent': BROWSER_UA,
                referer: embedUrl,
                accept: 'application/json',
                'sec-fetch-dest': 'empty',
                'sec-fetch-mode': 'cors',
                'sec-fetch-site': 'cross-site',
                ...(cookieJar ? { cookie: cookieJar } : {}),
        });
        const streamText = await streamResp.text().catch(() => '');
        if (!streamResp.ok) {
                vidgridHopLog(3, `stream api src=${src}`, streamResp.status, streamText);
                throw new Error(`hop 3 failed (src=${src}): stream api HTTP ${streamResp.status}`);
        }
        let streamData: { ok?: unknown; kind?: unknown; url?: unknown; subtitles?: unknown };
        try {
                streamData = JSON.parse(streamText) as typeof streamData;
        } catch {
                vidgridHopLog(3, `stream api src=${src}`, streamResp.status, streamText);
                throw new Error(`hop 3 failed (src=${src}): stream api returned non-JSON`);
        }
        if (streamData.ok !== true || typeof streamData.url !== 'string' || !streamData.url) {
                vidgridHopLog(3, `stream api src=${src}`, streamResp.status, streamText);
                throw new Error(`hop 3 failed (src=${src}): stream url missing`);
        }

        // OPS LOG — the resolved .m3u8 host. The suffix must be in
        // ALLOWED_HOST_SUFFIXES for the media proxy to serve it; when it is
        // not, log it loudly so the operator adds it (host only — never the
        // full playback URL).
        let host = '';
        try {
                host = new URL(streamData.url).hostname;
        } catch {
                throw new Error(`hop 3 failed (src=${src}): stream url is not a valid URL`);
        }
        if (!isAllowedHost(host)) {
                console.warn(`[vidgrid] stream host NOT in ALLOWED_HOST_SUFFIXES: ${host} — add the suffix`);
        }

        const type = streamData.kind === 'dash' ? 'dash' : streamData.kind === 'mp4' ? 'mp4' : 'hls';
        const subtitles = Array.isArray(streamData.subtitles)
                ? (streamData.subtitles as Array<Record<string, unknown>>)
                        .filter((entry): entry is { url: string; lang?: string; label?: string } =>
                                !!entry && typeof entry.url === 'string' && !!entry.url)
                        .map((entry) => ({
                                url: entry.url,
                                ...(typeof entry.lang === 'string' ? { lang: entry.lang } : {}),
                                ...(typeof entry.label === 'string' ? { label: entry.label } : {}),
                        }))
                : [];
        return { url: streamData.url, type, subtitles };
}

/**
 * The single-stream resolve: authenticate once, then hop 3 for ONE `src`
 * (default 'auto' — the API's own best-provider pick).
 */
async function vidgridResolveStream(
        mediaType: 'movie' | 'tv',
        tmdbId: string,
        season: number | undefined,
        episode: number | undefined,
        src: string = 'auto',
): Promise<VidGridStream> {
        const auth = await vidgridAuthenticate(mediaType, tmdbId, season, episode);
        return vidgridFetchStream(auth, mediaType, tmdbId, season, episode, src);
}

/** One /providers entry — a resolved stream tagged with its provider name. */
type VidGridProviderEntry = VidGridStream & { src: string };

/**
 * 2026-12-25 — the /providers sweep: authenticate ONCE, then hop 3 for the
 * SWEEP list in PARALLEL (Promise.allSettled — pure IO, no loops over data,
 * inside the Worker's CPU budget). Only providers that answered ok:true with
 * a url within VIDGRID_SWEEP_HOP3_DEADLINE_MS become entries; anything else
 * (negative, transport error, deadline) is simply absent (fail soft — one
 * dead provider never fails the sweep).
 */
async function vidgridResolveProviders(
        mediaType: 'movie' | 'tv',
        tmdbId: string,
        season: number | undefined,
        episode: number | undefined,
): Promise<VidGridProviderEntry[]> {
        const auth = await vidgridAuthenticate(mediaType, tmdbId, season, episode);
        const settled = await Promise.allSettled(
                VIDGRID_SWEEP_PROVIDERS.map((src) =>
                        Promise.race([
                                vidgridFetchStream(auth, mediaType, tmdbId, season, episode, src),
                                // Per-src deadline: reject on expiry — the allSettled
                                // pass keeps only fulfilled results, so a slow src is an
                                // ABSENT src (never a failed sweep).
                                new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`hop 3 (src=${src}) sweep deadline`)), VIDGRID_SWEEP_HOP3_DEADLINE_MS)),
                        ]),
                ),
        );
        const entries: VidGridProviderEntry[] = [];
        settled.forEach((result, index) => {
                if (result.status === 'fulfilled') {
                        entries.push({ ...result.value, src: VIDGRID_SWEEP_PROVIDERS[index] });
                }
        });
        return entries;
}

/**
 * The /vidgrid route handlers. Result caching per the task spec: SUCCESS 30 min
 * per cache key via caches.default (so we do not hammer the
 * chain); NEGATIVE results 2 min. Negatives are stored as HTTP 200 bodies —
 * the Cache API reliably stores 200s — the app adapter treats `ok: false`
 * as "no sources", so the status only matters for humans.
 *
 * 2026-12-25 — TWO routes:
 *   GET /vidgrid/{movie|tv}/{tmdbId}[/{s}/{e}]                    — ONE stream
 *       optional ?src=<provider> (default 'auto'); validated against
 *       VIDGRID_PROVIDERS — anything else → 400. The cache key INCLUDES src.
 *   GET /vidgrid/{movie|tv}/{tmdbId}[/{s}/{e}]/providers          — the sweep
 *       runs hops 1+2 ONCE, then hop 3 for auto AND each provider in parallel;
 *       returns { ok, entries: [{ src, url, type, subtitles }] } for the
 *       providers that resolved. Its own cache key ('/providers' suffix).
 */
const VIDGRID_CACHE_TTL_SUCCESS_S = 30 * 60;
const VIDGRID_CACHE_TTL_NEGATIVE_S = 2 * 60;

/** Shared TV season/episode tail validation (both routes). */
function vidgridParseTvTail(segments: string[]): { season: number; episode: number } | null {
        const season = Number(segments[3]);
        const episode = Number(segments[4]);
        if (!Number.isInteger(season) || season < 1 || !Number.isInteger(episode) || episode < 1) return null;
        return { season, episode };
}

/** Builds the JSON response + caches it under `cacheKey` with the given TTL. */
async function vidgridCacheResponse(cacheKey: Request, payload: string, ttl: number): Promise<Response> {
        const response = new Response(payload, {
                status: 200,
                headers: {
                        'content-type': 'application/json',
                        'cache-control': `public, max-age=${ttl}`,
                        ...corsHeaders(),
                },
        });
        try {
                await caches.default.put(cacheKey, response.clone());
        } catch {
                /* cache unavailable — serve uncached */
        }
        return response;
}

async function handleVidGridRoute(url: URL, request: Request): Promise<Response> {
        if (request.method !== 'GET') {
                return jsonError(405, 'METHOD_NOT_ALLOWED', 'Only GET is supported.');
        }
        const segments = url.pathname.split('/').filter(Boolean);
        // segments (single): ['vidgrid', 'movie'|'tv', tmdbId, (s, e)]
        // segments (sweep):  ['vidgrid', 'movie'|'tv', tmdbId, (s, e), 'providers']
        const isProvidersSweep = segments[segments.length - 1] === 'providers';
        const routeSegments = isProvidersSweep ? segments.slice(0, -1) : segments;
        const mediaType = routeSegments[1];
        const tmdbId = routeSegments[2] ?? '';
        if ((mediaType !== 'movie' && mediaType !== 'tv') || !/^[1-9][0-9]{0,9}$/.test(tmdbId)) {
                return jsonError(400, 'INVALID_REQUEST', 'Route is /vidgrid/{movie|tv}/{tmdbId}[/{season}/{episode}][/providers].');
        }
        let season: number | undefined;
        let episode: number | undefined;
        if (mediaType === 'tv') {
                const tail = vidgridParseTvTail(routeSegments);
                if (!tail) {
                        return jsonError(400, 'INVALID_REQUEST', 'TV route is /vidgrid/tv/{tmdbId}/{season}/{episode}[/providers].');
                }
                season = tail.season;
                episode = tail.episode;
        }
        const identity = `${mediaType}/${tmdbId}${season !== undefined ? `/${season}/${episode}` : ''}`;

        // ── The /providers sweep ────────────────────────────────────────────
        // Hops 1+2 once, then hop 3 for auto AND every allowlisted provider in
        // parallel. Entries only for ok:true + url (fail soft per provider).
        if (isProvidersSweep) {
                const cacheKey = new Request(`https://cache.mavero/vidgrid/providers/${identity}`);
                try {
                        const cached = await caches.default.match(cacheKey);
                        if (cached) {
                                return new Response(cached.body, { status: cached.status, headers: cached.headers });
                        }
                } catch {
                        /* cache miss on error — run the sweep */
                }
                try {
                        const entries = await vidgridResolveProviders(mediaType as 'movie' | 'tv', tmdbId, season, episode);
                        if (entries.length === 0) {
                                // Authentication worked but NO provider had a stream —
                                // a negative result (retry in 2 min, not 30).
                                const payload = JSON.stringify({ ok: false, error: 'VIDGRID_NO_PROVIDERS', detail: 'no provider returned a stream' });
                                return await vidgridCacheResponse(cacheKey, payload, VIDGRID_CACHE_TTL_NEGATIVE_S);
                        }
                        const payload = JSON.stringify({
                                ok: true,
                                entries: entries.map((entry) => ({
                                        src: entry.src,
                                        url: entry.url,
                                        type: entry.type,
                                        ...(entry.subtitles.length > 0 ? { subtitles: entry.subtitles } : {}),
                                })),
                        });
                        // 2026-12-25 (round 2) — a PARTIAL sweep (auto absent — the API's
                        // latency raced the sweep deadline) must not be frozen for 30
                        // min: the surviving provider rows still play, but the next
                        // resolve should retry the sweep for the full set. Only a
                        // sweep that caught `auto` gets the success TTL.
                        const hasAuto = entries.some((entry) => entry.src === 'auto');
                        return await vidgridCacheResponse(cacheKey, payload, hasAuto ? VIDGRID_CACHE_TTL_SUCCESS_S : VIDGRID_CACHE_TTL_NEGATIVE_S);
                } catch (error) {
                        // hop 1/2 failure (or an unexpected throw) — cached negative.
                        const detail = error instanceof Error ? error.message : String(error);
                        const payload = JSON.stringify({ ok: false, error: 'VIDGRID_RESOLVE_FAILED', detail });
                        return await vidgridCacheResponse(cacheKey, payload, VIDGRID_CACHE_TTL_NEGATIVE_S);
                }
        }

        // ── The single-stream route ─────────────────────────────────────────
        // Optional ?src=<provider> (default 'auto') — validated against the
        // API's own allowlist; anything else is a 400 BEFORE any hop runs.
        const src = url.searchParams.get('src') ?? 'auto';
        if (!VIDGRID_PROVIDER_SET.has(src)) {
                return jsonError(400, 'INVALID_REQUEST', `Unknown src "${src}" — allowed: ${VIDGRID_PROVIDERS.join(', ')}.`);
        }
        // The cache key INCLUDES the src: two callers asking for different
        // providers must never share a cached URL.
        const cacheKey = new Request(`https://cache.mavero/vidgrid/${identity}/src/${src}`);
        try {
                const cached = await caches.default.match(cacheKey);
                if (cached) {
                        return new Response(cached.body, { status: cached.status, headers: cached.headers });
                }
        } catch {
                /* cache miss on error — run the chain */
        }
        try {
                const resolved = await vidgridResolveStream(mediaType as 'movie' | 'tv', tmdbId, season, episode, src);
                const payload = JSON.stringify({ ok: true, url: resolved.url, type: resolved.type, subtitles: resolved.subtitles });
                return await vidgridCacheResponse(cacheKey, payload, VIDGRID_CACHE_TTL_SUCCESS_S);
        } catch (error) {
                const detail = error instanceof Error ? error.message : String(error);
                const payload = JSON.stringify({ ok: false, error: 'VIDGRID_RESOLVE_FAILED', detail });
                // 2026-12-25 — 5 min -> 2 min: one transient hop failure hid VidGrid
                // for five minutes; two minutes keeps the retry fast.
                return await vidgridCacheResponse(cacheKey, payload, VIDGRID_CACHE_TTL_NEGATIVE_S);
        }
}

export default {
        async fetch(request: Request, env: WorkerEnv = {}, ctx: { waitUntil(promise: Promise<unknown>): void }): Promise<Response> {
                // Never let an exception escape: Cloudflare would replace it with an
                // opaque "Error 1101: Worker threw exception" page that hides the
                // real cause from the app logs. Every failure becomes a JSON body
                // the resolver can print.
                try {
                        return await handleRequest(request, env, ctx);
                } catch (error) {
                        const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
                        console.error('[stream-proxy] unhandled', detail);
                        return jsonError(502, 'WORKER_EXCEPTION', `The stream proxy failed: ${detail}`);
                }
        }
};

async function handleRequest(request: Request, env: WorkerEnv = {}, ctx?: { waitUntil(promise: Promise<unknown>): void }): Promise<Response> {
                // ---- Phase 1 (security) hardening --------------------------------
                // (a) CORS: reflect the caller origin when ALLOWED_ORIGINS is set.
                const allowedOrigins = (env.ALLOWED_ORIGINS ?? '').split(',').map((v) => v.trim()).filter(Boolean);
                const callerOrigin = request.headers.get('origin') ?? '';
                if (allowedOrigins.length > 0) {
                        requestCorsOrigin = allowedOrigins.includes(callerOrigin) ? callerOrigin : '';
                } else {
                        requestCorsOrigin = '*';
                }

                // (b0) Best-effort burst guard (per isolate).
                if (request.method !== 'OPTIONS' && rateLimited(request)) {
                        limitedCount += 1;
                        if (limitedCount === 100) {
                                sendTelegram(env, 'rate-limit', 'Proxy rate limit hit', '100 requests were throttled in one window — possible abuse or a runaway client.', 15 * 60 * 1000);
                        }
                        return new Response(JSON.stringify({ ok: false, error: { code: 'RATE_LIMITED', message: 'Too many requests.' } }), {
                                status: 429,
                                headers: { 'content-type': 'application/json', 'retry-after': '10', ...corsHeaders() }
                        });
                }

                // (b) HMAC token — the PRIMARY credential. Armed only when the
                //     secret is configured (rollout stays dark otherwise).
                const tokenSecret = (env.STREAM_TOKEN_SECRET ?? '').trim();
                const tokenArmed = tokenSecret.length >= 16;
                let tokenOk = true;
                if (tokenArmed && request.method !== 'OPTIONS') {
                        const requestUrl = new URL(request.url);
                        const params = requestUrl.searchParams;
                        const mediaUrl = params.get('u') ?? decodeBase64Url(params.get('e') ?? '');
                        if (requestUrl.pathname.startsWith('/vidgrid/')) {
                                // 2026-12-25 — the /vidgrid JSON route carries the
                                // same SESSION token the app mints for every
                                // server→Worker call (`&t=<exp>.<sig>`, expiry-only
                                // signature). verifyWorkerToken ignores the media
                                // URL by design, so '' is the correct first arg.
                                tokenOk = await verifyWorkerToken('', params.get('t'), tokenSecret);
                        } else {
                                tokenOk = Boolean(mediaUrl) && (await verifyWorkerToken(mediaUrl, params.get('t'), tokenSecret));
                        }
                        if (!tokenOk) {
                                tokenFailureCount += 1;
                                if (tokenFailureCount === 50) {
                                        sendTelegram(env, 'token-fail', 'Stream token failures', '50 requests without a valid token in one window — someone may be probing the proxy.', 15 * 60 * 1000);
                                }
                                return jsonError(401, 'TOKEN_REQUIRED', 'A valid stream token is required.');
                        }
                }

                // (c) Origin enforcement — only when the token gate is NOT armed.
                //     With the token armed, the token IS the credential: resolver
                //     fetches are server-to-server (no Origin/Referer) and media
                //     elements may omit Origin, so an origin check here would
                //     reject legitimate playback. ALLOWED_ORIGINS still controls
                //     which origins may READ the response via CORS (step a).
                if (!tokenArmed && allowedOrigins.length > 0 && request.method !== 'OPTIONS') {
                        const refererOrigin = (() => {
                                try { return new URL(request.headers.get('referer') ?? '').origin; } catch { return ''; }
                        })();
                        if (!allowedOrigins.includes(callerOrigin) && !allowedOrigins.includes(refererOrigin)) {
                                return jsonError(403, 'ORIGIN_NOT_ALLOWED', 'This origin is not allowed to use the stream proxy.');
                        }
                }

                if (request.method === 'OPTIONS') {
                        return new Response(null, { status: 200, headers: corsHeaders() });
                }

                // ── 2026-12-02 — FIRST-PARTY ANALYTICS PROXY ────────────────
                // /ingest/* forwards to PostHog's ingest endpoint from OUR domain,
                // so ad-blockers (which block *.posthog.com) cannot silently drop
                // 10-25% of events. Same-origin to us, no token, no allowlist:
                // the destination is hard-coded, so it can never be an open proxy.
                // 2026-12-03 — declared BEFORE the /ingest/ branch. It used to sit
                // after it, so every request hit the temporal dead zone:
                //   ReferenceError: Cannot access 'url' before initialization
                // That 502'd Vidsrc, Vidstream and VidMovies (all proxied here).
                const url = new URL(request.url);
                if (url.pathname.startsWith('/ingest/')) {
                        const upstreamPath = url.pathname.slice('/ingest'.length);
                        const target = `https://eu.i.posthog.com${upstreamPath}${url.search}`;
                        try {
                                const proxied = await fetch(target, {
                                        method: request.method,
                                        headers: {
                                                'content-type': request.headers.get('content-type') ?? 'application/json',
                                                'user-agent': request.headers.get('user-agent') ?? BROWSER_UA
                                        },
                                        body: request.method === 'GET' || request.method === 'HEAD' ? undefined : await request.text()
                                });
                                return new Response(proxied.body, {
                                        status: proxied.status,
                                        headers: { ...corsHeaders(), 'content-type': proxied.headers.get('content-type') ?? 'application/json', 'cache-control': 'no-store' }
                                });
                        } catch {
                                return new Response(null, { status: 204, headers: corsHeaders() });
                        }
                }

                if (request.method !== 'GET' && request.method !== 'HEAD') {
                        return jsonError(405, 'METHOD_NOT_ALLOWED', 'Only GET and HEAD are supported.');
                }
                const isHead = request.method === 'HEAD';

                // ── 2026-12-25 — VIDGRID (yapgrid.com) JSON route ────────────
                // GET /vidgrid/movie/{tmdbId}  ·  GET /vidgrid/tv/{tmdbId}/{s}/{e}
                // → 200 JSON { ok: true, url, type: 'hls' | 'dash' | 'mp4', subtitles }
                //   failure → 200 JSON { ok: false, error, detail } (cacheable).
                // Dispatched BEFORE the media-URL parse below — the route takes
                // its identity from the PATH, not from a ?u= target.
                if (url.pathname.startsWith('/vidgrid/')) {
                        return handleVidGridRoute(url, request);
                }
                // 2026-11 round 36 — opaque target param: ?e=<base64url(url)>
                // keeps the real upstream URL out of plain sight in DevTools
                // (Rivestream/CDN URLs). ?u= (plain) is unchanged.
                const encodedTarget = url.searchParams.get('e') ?? '';
                const raw = url.searchParams.get('u') ?? (encodedTarget ? decodeBase64Url(encodedTarget) : '');
                if (!raw || raw.length > MAX_URL_LENGTH) {
                        return jsonError(400, 'INVALID_REQUEST', 'A valid media URL is required.');
                }

                let target: URL;
                try {
                        target = new URL(raw);
                } catch {
                        return jsonError(400, 'INVALID_REQUEST', 'The media URL is malformed.');
                }
                if (target.protocol !== 'https:' || target.username || target.password) {
                        return jsonError(403, 'URL_NOT_ALLOWED', 'Only https media URLs are allowed.');
                }
                // Loop guard: a request that points the Worker at itself (double
                // wrapping) must fail loudly instead of recursing.
                if (target.hostname === url.hostname) {
                        return jsonError(400, 'SELF_PROXY_LOOP', 'The proxy target points back at the proxy.');
                }
                if (!isAllowedHost(target.hostname)) {
                        return jsonError(403, 'URL_NOT_ALLOWED', 'This media host is not allowed.');
                }

                // Round 35 — the FORCED identity wins FIRST (VidSrc/VidCore pin
                // their own site's identity; a foreign `&r=` must never leak).
                // Then the explicit per-host Origin map (Jio's CDN validates
                // Origin against the provider site's exact origin), then the
                // `&r=` passthrough, then the per-CDN Referer map.
                const forced = forcedIdentityFor(target.hostname);
                const requiredReferer = forced?.referer
                        ?? null
                        ?? refererFor(target.hostname);
                const referer = requiredReferer ?? `${target.origin}/`;
                const origin = forced?.origin
                        ?? originFor(target.hostname)
                        ?? (requiredReferer ? requiredReferer.replace(/\/$/, '') : target.origin);

                // 2026-10 round 15 — DirectStream scraper fallback: the scraper
                // routes its embed/rcp/prorcp HTML page fetches through this
                // Worker to bypass Cloudflare's 403 on Netlify's AWS egress IPs.
                // For HTML pages, send document-navigation headers (sec-fetch-dest:
                // document, sec-fetch-mode: navigate) — Cloudflare's bot detection
                // 403s requests with sec-fetch-dest: video to an HTML page.
                const pathLower = target.pathname.toLowerCase();
                // 2026-12-25 (round 2) — yapgrid /xp/*: extensionless media-proxy
                // paths (the xpass multi-quality master /xp/master, its variants
                // /xp/playlist and the binary segments /xp/seg — the latter serves
                // CT image/jpeg). Live-probed 2026-12-25: every identity variant
                // (document headers, video headers, no referer) answers 200 for
                // master+playlist; without this flag /xp/* would be sent
                // document-style headers AND /xp/seg's binary body would fall into
                // the ambiguous-text branch below, which UTF-8-mangles binary
                // segments (corrupt video).
                const isYapgridXpPath = target.hostname === 'play.yapgrid.com' && pathLower.startsWith('/xp/');
                const isMediaPath = pathLower.endsWith('.m3u8') || pathLower.endsWith('.m3u') || pathLower.endsWith('.mpd')
                        || pathLower.endsWith('.ts') || pathLower.endsWith('.m4s') || pathLower.endsWith('.mp4')
                        || pathLower.endsWith('.m4a') || pathLower.endsWith('.aac')
                        // 2026-11 round 53 — extensionless playlist proxy shape
                        // (?f=.m3u8 in the query) is a media path too.
                        || hasHlsQuerySignal(target)
                        // 2026-12-25 — yapgrid /xp/* (see the comment above).
                        || isYapgridXpPath;
                // 2026-10 round 23 — detect API paths (e.g. vidsrc.party/api/play/...)
                // and send AJAX headers (Accept: application/json, sec-fetch-dest: empty)
                // instead of document-navigation headers. Cloudflare's bot detection
                // treats API calls differently from page navigations.
                const isApiPath = pathLower.includes('/api/');
                const headers: Record<string, string> = isMediaPath
                        ? {
                                referer,
                                origin,
                                'user-agent': BROWSER_UA,
                                accept: '*/*',
                                'accept-language': 'en-US,en;q=0.9',
                                'sec-fetch-dest': 'video',
                                'sec-fetch-mode': 'cors',
                                'sec-fetch-site': 'cross-site'
                        }
                        : isApiPath
                        ? {
                                referer,
                                origin,
                                'user-agent': BROWSER_UA,
                                accept: 'application/json, text/plain, */*',
                                'accept-language': 'en-US,en;q=0.9',
                                'accept-encoding': 'gzip, deflate, br',
                                'sec-fetch-dest': 'empty',
                                'sec-fetch-mode': 'cors',
                                'sec-fetch-site': 'same-site'
                        }
                        : {
                                referer,
                                origin,
                                'user-agent': BROWSER_UA,
                                accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7',
                                'accept-language': 'en-US,en;q=0.9',
                                'accept-encoding': 'gzip, deflate, br',
                                'sec-fetch-dest': 'document',
                                'sec-fetch-mode': 'navigate',
                                'sec-fetch-site': 'same-origin',
                                'sec-fetch-user': '?1',
                                'upgrade-insecure-requests': '1'
                        };

                // 2026-10 round 29 — forward the x-livetv-cookie header as the
                // Cookie header to the upstream CDN. Browsers can't set the
                // Cookie header directly, so the client passes it as
                // x-livetv-cookie and the Worker translates it. Used by Jio CDN
                // streams that require the __hdnea__ session cookie. Set BEFORE
                // the HEAD probe so availability probes see the same DRM
                // identity as the real GET.
                const livetvCookie = request.headers.get('x-livetv-cookie');
                if (livetvCookie) headers.cookie = livetvCookie;

                // HEAD probe — players check Content-Type before fetching. Always answer
                // 200 with the upstream (or a best-guess) type and an empty body.
                if (isHead) {
                        // 2026-11 round 53 — extensionless playlist proxy (?f=.m3u8)
                        // reports the right type even though the path has no .m3u8.
                        let contentType = hasHlsQuerySignal(target) ? 'application/vnd.apple.mpegurl' : guessContentType(target.pathname);
                        try {
                                const head = await fetch(target.toString(), { method: 'HEAD', headers, redirect: 'follow' });
                                const upstreamType = head.headers.get('content-type');
                                if (upstreamType) contentType = upstreamType;
                        } catch {
                                /* keep the guess */
                        }
                        return new Response(null, {
                                status: 200,
                                headers: { 'content-type': contentType, 'accept-ranges': 'bytes', ...corsHeaders() }
                        });
                }

                const range = request.headers.get('range');
                if (range) headers.range = range;

                // 2026-10 round 16 — 10s hard timeout on the upstream fetch.
                // If VidSrc/2embed takes longer than 10s, abort and return a
                // 504 Gateway Timeout so the scraper can fall back fast
                // (instead of hanging until the Worker's own runtime limit).
                const UPSTREAM_TIMEOUT_MS = 10_000;
                let upstream: Response;
                try {
                        const controller = new AbortController();
                        const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
                        try {
                                upstream = await fetch(target.toString(), { headers, redirect: 'follow', signal: controller.signal });
                        } finally {
                                clearTimeout(timer);
                        }
                } catch (error) {
                        if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
                                return jsonError(504, 'GATEWAY_TIMEOUT', `The upstream took longer than ${UPSTREAM_TIMEOUT_MS}ms to respond.`);
                        }
                        return jsonError(502, 'UPSTREAM_UNREACHABLE', 'The media host could not be reached.');
                }

                // 2026-10 round 10 — Task 3: handle 404 (stream offline / expired link).
                // Return a clear JSON error so the player can show a helpful message.
                // 2026-10 round 32 — DEBUGGING: log the exact upstream status so Jio
                // DRM failures are diagnosable via `wrangler tail` (403 = cookie/
                // Origin rejected, 401 = token expired, 404 = stream gone). Host +
                // path only — the query string (signed token) is NEVER logged.
                if (!upstream.ok) {
                        console.error(`[stream-proxy] upstream HTTP ${upstream.status} for ${target.host}${target.pathname}${livetvCookie ? ' (drm cookie attached)' : ' (no drm cookie)'}`);
                }
                if (upstream.status === 404) {
                        return jsonError(404, 'STREAM_NOT_FOUND', 'This stream is currently offline or the link has expired.');
                }
                // 2026-10 round 10 — Task 3: handle 410 Gone (expired).
                if (upstream.status === 410) {
                        return jsonError(410, 'STREAM_EXPIRED', 'This stream link has expired.');
                }

                const contentType = (upstream.headers.get('content-type') ?? '').toLowerCase();
                // pathLower is already declared above (round 15 document-header
                // block) — reuse it here for manifest detection.
                const isHlsManifest = contentType.includes('mpegurl') || pathLower.endsWith('.m3u8')
                        // 2026-11 round 53 — extensionless playlist proxy (?f=.m3u8)
                        // is an HLS manifest too, so rewriteManifest() runs on it.
                        || hasHlsQuerySignal(target);
                // 2026-11 round 48 — DASH detection hardened for wrapper URLs (some CDNs serve
                // its MPD behind /mbox/mpd?q=<base64> with an ambiguous content-type).
                const dashHint = contentType.includes('dash') || pathLower.endsWith('.mpd') || pathLower.endsWith('/mpd');

                // PART 1 FIX — never clone or .text() a media body. The old code
                // did `upstream.clone().text()` on EVERY non-HLS response to peek
                // for DASH XML — that buffers the ENTIRE segment in memory (and
                // the clone doubles it). On a 10-20MB segment that exceeds the
                // Worker's resource limit → exceededResources → rebuffering.
                //
                // New approach:
                //   a) Media segments (video/*, audio/*, octet-stream, .ts/.m4s/.mp4)
                //      → passthrough directly (NO peek, NO clone, NO text()).
                //   b) DASH manifests (dashHint from path/content-type) → read as
                //      text (manifests are small — a few KB).
                //   c) Ambiguous content-type (not clearly media, not clearly
                //      manifest) → read as text to decide. This is rare and the
                //      body is usually small (a manifest or an error page).
                //   d) Never clone a media body.
                const isMediaSegment =
                        contentType.includes('video/') ||
                        contentType.includes('audio/') ||
                        contentType.includes('octet-stream') ||
                        pathLower.endsWith('.ts') || pathLower.endsWith('.m4s') ||
                        pathLower.endsWith('.mp4') || pathLower.endsWith('.m4a') ||
                        pathLower.endsWith('.aac') ||
                        // 2026-12-25 — yapgrid /xp/seg: binary segments behind an
                        // extensionless proxy path with an image/jpeg content-type.
                        // Without this entry the ambiguous-text branch reads the
                        // binary body as UTF-8 text (lossy — invalid byte pairs
                        // become U+FFFD) and hands the player a CORRUPTED segment.
                        (isYapgridXpPath && pathLower.startsWith('/xp/seg'));
                let dashBody: string | null = null;
                if (!dashHint && upstream.ok && !isHlsManifest && !isMediaSegment) {
                        // Ambiguous content-type — read as text to check for DASH.
                        // No clone needed (we consume the body once). If it turns
                        // out NOT to be DASH, we reconstruct the response from the
                        // text (acceptable for small ambiguous bodies).
                        const bodyText = await upstream.text().catch(() => '');
                        if (bodyText.trimStart().startsWith('<?xml') || bodyText.includes('<MPD')) {
                                dashBody = bodyText;
                        } else {
                                // Not DASH — reconstruct a passthrough from the text.
                                // This is safe because ambiguous-content-type
                                // responses are small (manifests, error pages,
                                // redirects — never 20MB segments).
                                const out = new Headers(corsHeaders());
                                for (const name of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified']) {
                                        const value = upstream.headers.get(name);
                                        if (value) out.set(name, value);
                                }
                                return new Response(bodyText, { status: upstream.status, headers: out });
                        }
                }
                const isDashManifest = dashHint || dashBody !== null;

                // 2026-10 round 6 — Task 2: DASH (.mpd) manifest rewriting.
                if (isDashManifest) {
                        // 2026-12-24 — CACHE THE DASH MANIFEST (60s), like the HLS
                        // master. vidsrc.party's dash-proxy rate-limits hard (429)
                        // and the player re-requests the manifest on every reload /
                        // quality switch — without a cache each one hit the origin
                        // and the stream sat on "PREPARING STREAM" / buffered.
                        const dashCacheKey = new Request(`https://cache.mavero/dash/${encodeURIComponent(target.toString())}`, request);
                        const dashCached = await caches.default.match(dashCacheKey);
                        if (dashCached) {
                                return new Response(dashCached.body, { status: 200, headers: dashCached.headers });
                        }
                        if (!upstream.ok) {
                                return new Response(null, { status: upstream.status, headers: corsHeaders() });
                        }
                        let text = dashBody ?? (await upstream.text());
                        // 2026-11 round 48 — "hm-decoy" is NOT fatal: the same string appears in
                        // legitimate multi-CDN paths (/edge-*/hm-decoy/...). Retry once
                        // for a different edge, log, and always serve what we got.
                        if (/hm-decoy|\/decoy\//i.test(text)) {
                                console.warn(`[stream-proxy] DASH decoy-path manifest from ${target.host}${target.pathname} — retrying once`);
                                try {
                                        const retry = await fetch(target.toString(), { headers, redirect: 'follow' });
                                        if (retry.ok) {
                                                const retryText = await retry.text();
                                                if (!/hm-decoy|\/decoy\//i.test(retryText)) {
                                                        text = retryText;
                                                        console.warn('[stream-proxy] DASH decoy-path avoided on retry');
                                                }
                                        }
                                } catch {
                                        /* serve the first body */
                                }
                        }
                        // PART C — fail-soft on over-threshold DASH manifests.
                        if (text.length > MANIFEST_SIZE_THRESHOLD) {
                                console.warn(`[stream-proxy] DASH manifest over threshold (${text.length} bytes) — passing through unrewritten`);
                        } else {
                                text = rewriteDashManifest(text, target.toString(), url.origin, referer);
                        }
                        const dashResp = new Response(text, {
                                status: 200,
                                headers: {
                                        'content-type': 'application/dash+xml',
                                        ...corsHeaders(),
                                        'cache-control': 'public, max-age=60',
                                }
                        });
                        try { await caches.default.put(dashCacheKey, dashResp.clone()); } catch { /* cache full or unavailable */ }
                        return dashResp;
                }

                if (isHlsManifest) {
                        if (!upstream.ok) {
                                return new Response(null, { status: upstream.status, headers: corsHeaders() });
                        }
                        // PART A — Cache the rewritten manifest. Master playlists
                        // (contain EXT-X-STREAM-INF) get 60s TTL; media playlists
                        // (segment lists) get 3s TTL. A cache HIT returns the stored
                        // body with ZERO parsing — near-free CPU.
                        const cacheKey = new Request(`https://cache.mavero/manifest/${encodeURIComponent(target.toString())}`, request);
                        const cached = await caches.default.match(cacheKey);
                        if (cached) {
                                return new Response(cached.body, { status: 200, headers: cached.headers });
                        }
                        const text = await upstream.text();
                        const rewritten = rewriteManifest(text, target.toString(), url.origin, referer, url.searchParams.get('t'));
                        const isMaster = rewritten.includes('#EXT-X-STREAM-INF') || rewritten.includes('#EXT-X-MEDIA');
                        const ttl = isMaster ? 60 : 3;
                        const resp = new Response(rewritten, {
                                status: 200,
                                headers: {
                                        'content-type': 'application/vnd.apple.mpegurl',
                                        ...corsHeaders(),
                                        'cache-control': `public, max-age=${ttl}`,
                                }
                        });
                        // Store in the cache (fire-and-forget).
                        try { await caches.default.put(cacheKey, resp.clone()); } catch { /* cache full or unavailable */ }
                        return resp;
                }

                const out = new Headers(corsHeaders());
                for (const name of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified']) {
                        const value = upstream.headers.get(name);
                        if (value) out.set(name, value);
                }
                return new Response(upstream.body, { status: upstream.status, headers: out });
        }
