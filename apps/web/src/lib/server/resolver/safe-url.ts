import { ResolverError } from './errors';
import { hasLegitimateHlsSignal } from '$lib/shared/hls-detect';
import { expandIpv6, isBlockedIpv4, isBlockedIpv6, normalizeGuardedHostname, parseIpv4Literal } from '$lib/server/streaming/stremio/ssrf';
import type { Json } from '$lib/server/supabase/database.types';
import type { PlaybackProtocol, ResolverResultType } from './types';

const directProtocols = new Set(['https:']);
const embedProtocols = new Set(['https:']);

function parseUrl(raw: string): URL {
  try {
    return new URL(raw);
  } catch {
    throw new ResolverError('INVALID_SOURCE_URL');
  }
}

/**
 * Phase 1 (audit SEC-002 / MW-2): hardened private-host classification.
 *
 * The previous string-based regexes missed the numeric IPv4 forms
 * (decimal `2130706433`, hex `0x7f000001`, abbreviated `127.1`),
 * IPv4-mapped IPv6 (`::ffff:127.0.0.1`, hex tail `::ffff:7f00:1`), CGNAT
 * `100.64/10` and NAT64 `64:ff9b::/96` — an alternate SSRF path beside the
 * hardened Stremio guard.
 *
 * This classification now REUSES the repository's existing tested
 * parsing/classification primitives (`ssrf.ts`: WHATWG-accurate
 * `parseIpv4Literal`, `expandIpv6`, the blocked-range matrices) so the two
 * security levels cannot drift. Behavior additions only — the previous
 * https-only, credential-rejection and origin-allowlist checks are
 * preserved unchanged, and legitimate DNS hostnames still pass through.
 *
 * NOTE (scope): the resolver itself performs NO server-side network fetches
 * with these URLs — every URL validated here is either returned to the
 * browser (embeds/direct playback, browser-mixed-content governed) or
 * fetched by the media worker, which re-validates with its own canonical
 * guard (see apps/media-worker/src/validate.ts). The preflight upgrade
 * here closes the classification gap; server-side fetching in the Stremio
 * pipeline keeps its connect-time DNS pinning (connect-guard.ts).
 */
function isPrivateHostname(hostname: string): boolean {
  const host = normalizeGuardedHostname(hostname);
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return true;
  if (host.includes(':')) {
    // IPv6 literal (brackets already stripped by normalizeGuardedHostname).
    // Ambiguous/unparseable shapes FAIL CLOSED.
    const hextets = expandIpv6(host);
    return hextets === null ? true : isBlockedIpv6(hextets);
  }
  // IPv4 literal in ANY WHATWG numeric form (dotted, 3/2/1-part, decimal,
  // hex, octal) — validated through the same blocked-range matrix as the
  // hardened guard. Non-numeric hosts are DNS names (checked above).
  const ipv4 = parseIpv4Literal(host);
  if (ipv4 !== null) return isBlockedIpv4(ipv4);
  return false;
}

export function validateProviderEndpoint(raw: string): string {
  const url = parseUrl(raw);
  if (url.protocol !== 'https:' || url.username || url.password || isPrivateHostname(url.hostname)) throw new ResolverError('INVALID_PROVIDER_ENDPOINT');
  return url.toString();
}

export function validatePlaybackUrl(raw: string, type: Exclude<ResolverResultType, 'unavailable' | 'error'>, allowedEmbedOrigins: string[] = [], allowDynamicEmbedOrigins = false): string {
  // Same-origin relative embed URLs (paths starting with "/" and no scheme/host)
  // are inherently same-origin with the Mavero deployment. They are used by
  // server-side redirect bootstrap routes. Such URLs cannot be parsed by
  // `new URL()` without a base, so we validate them structurally here and
  // skip the origin allowlist (the browser will treat them as same-origin
  // automatically).
  if (type === 'embed' && raw.startsWith('/') && !raw.startsWith('//')) {
    if (/[\s\r\n]/.test(raw) || raw.includes('\\')) throw new ResolverError('INVALID_SOURCE_URL');
    if (raw.length > 2048) throw new ResolverError('INVALID_SOURCE_URL');
    return raw;
  }

  const url = parseUrl(raw);
  const protocols = type === 'embed' ? embedProtocols : directProtocols;
  if (!protocols.has(url.protocol) || url.username || url.password || isPrivateHostname(url.hostname)) throw new ResolverError('INVALID_SOURCE_URL');
  if (type === 'embed' && !allowDynamicEmbedOrigins) {
    const origin = url.origin.toLowerCase();
    const allowed = allowedEmbedOrigins.map((value) => parseUrl(value).origin.toLowerCase());
    if (!allowed.includes(origin)) throw new ResolverError('INVALID_SOURCE_URL');
  }
  return url.toString();
}

/**
 * Phase 13 (Pipe fix): the playback boundary for STREMIO ADDON DIRECT
 * streams. Unlike `validatePlaybackUrl('direct')` — which stays HTTPS-only
 * for MAVERO-managed provider sources — an addon stream URL is fetched by
 * the USER'S BROWSER (the Mavero server never connects to it), and real
 * Stremio addons (Pipe included) legitimately serve cleartext `http://`
 * media. Rejecting every non-TLS addon URL silently emptied otherwise-valid
 * addons ("request succeeds, 0 streams").
 *
 * The relaxation is deliberately NARROW:
 *   * `http:` AND `https:` only (every other scheme is still rejected);
 *   * credentials and private/loopback/link-local hosts are still rejected;
 *   * the COMPATIBILITY path stays HTTPS-only (`validatePlaybackUrl` +
 *     the worker's `validateJobUrl`): the worker DOES fetch server-side, so
 *     the SSRF posture there is unchanged;
 *   * the browser's own mixed-content policy governs cleartext playback on
 *     the HTTPS app — if the provider refuses the upgrade, the stream fails
 *     through the normal per-stream failure isolation (never a proxy).
 */
export function validateAddonStreamPlaybackUrl(raw: string): string {
  const url = parseUrl(raw);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new ResolverError('INVALID_SOURCE_URL');
  if (url.username || url.password || isPrivateHostname(url.hostname)) throw new ResolverError('INVALID_SOURCE_URL');
  return url.toString();
}

export function allowedEmbedOriginsFromCapabilities(capabilities: Json): string[] {
  if (!capabilities || typeof capabilities !== 'object' || Array.isArray(capabilities)) return [];
  const value = (capabilities as { [key: string]: Json | undefined }).allowed_embed_origins;
  if (!Array.isArray(value)) return [];
  return value.filter((origin): origin is string => typeof origin === 'string').slice(0, 20);
}

/**
 * Returns true when a source explicitly opts in to dynamic embed origins.
 * This is reserved for sources whose embed URL is returned by a remote API
 * (e.g. SuperEmbed) and therefore cannot be matched against a static
 * `allowed_embed_origins` list. HTTPS and non-private-host validation still
 * apply; only the origin allowlist is relaxed.
 */
export function allowDynamicEmbedOriginsFromCapabilities(capabilities: Json): boolean {
  if (!capabilities || typeof capabilities !== 'object' || Array.isArray(capabilities)) return false;
  const value = (capabilities as { [key: string]: Json | undefined }).allow_dynamic_embed_origins;
  return value === true;
}

/**
 * Phase 11 (GOAL A): robust protocol detection for an (addon-supplied) URL.
 *
 * The Phase 10 implementation detected HLS ONLY from `pathname.endsWith
 * ('.m3u8')` — real signed/extensionless HLS URLs (token queries, `format=
 * m3u8` parameters, playlist references in the query/hash) normalized as
 * `unknown` and then routed to the native `<video>` path, where browsers
 * without native HLS (all Chromium/Android) cannot play them. The detection
 * pipeline now follows the shared, network-free signal priority from
 * `$lib/shared/hls-detect`:
 *
 *   1. explicit addon metadata carrying an HLS signal (addon-supplied text
 *      — never the content title, never the addon display name);
 *   2. pathname `.m3u8`;
 *   3. query/hash `.m3u8`/format reference;
 *   4. (covered by 1) addon name/title/description/filename HLS signal;
 *   5. otherwise `unknown` — unrelated words NEVER become HLS.
 *
 * The optional metadata argument is additive: every existing call site
 * (protocol-only contexts) keeps its exact Phase 10 behavior.
 */
export function protocolForUrl(raw: string, metadata?: { name?: string; title?: string; description?: string; filename?: string }): PlaybackProtocol {
  // 2026-12-24 — DASH WRAPPER PATHS. Some providers serve DASH behind
  // path wrappers like `https://host/dash-proxy?url=<inner>` — the pathname
  // is `/dash-proxy`, so the old `.mpd`-suffix check classified it `unknown`,
  // no engine was selected and the player sat on "PREPARING STREAM" forever.
  // Checked BEFORE the HLS signal because the wrapped inner URL may itself
  // contain `.m3u8` text in its query string.
  let pathname = '';
  try {
    pathname = new URL(raw).pathname.toLowerCase();
  } catch {
    return 'unknown';
  }
  if (pathname.endsWith('.mpd') || /(^|\/)dash(-proxy)?($|\/)/.test(pathname)) return 'dash';
  if (hasLegitimateHlsSignal(raw, metadata)) return 'hls';
  if (/\.(mp4|m4v|webm|mov)$/.test(pathname)) return 'mp4';
  return 'unknown';
}

export function isValidExpiry(expiresAt: string | undefined): boolean {
  if (!expiresAt) return true;
  const timestamp = Date.parse(expiresAt);
  return Number.isFinite(timestamp) && timestamp > Date.now();
}
