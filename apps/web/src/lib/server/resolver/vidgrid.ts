/**
 * VidGrid resolver adapter — the THIRD DirectStream fan-out member (2026-12-25).
 *
 * Sources yapgrid.com. The 3-step cookie/token chain MUST run inside the
 * Cloudflare Worker (`/vidgrid/*` JSON route in cloudflare-stream-proxy/worker.ts)
 * because the embed origin requires a full browser profile (the embed path
 * 403s bare-UA fetches) and the chain was audited/verified from the Worker
 * profile on 2026-12-25.
 *
 * Chain (implemented worker-side):
 *   1. GET https://yapgrid.com/embed/{movie|tv}/{tmdbId}?autoplay=1 → cookies
 *   2. GET https://yapgrid.com/player/api/embed-session             → { token }
 *   3. GET https://play.yapgrid.com/api/stream?tmdb={tmdbId}&type={type}
 *        &src=auto&yg_t={token} [+ &season/&episode for tv]         → { url }
 *
 * The Worker exposes TWO routes:
 *   GET /vidgrid/{movie|tv}/{tmdbId}[/{s}/{e}]                    — ONE stream
 *   GET /vidgrid/{movie|tv}/{tmdbId}[/{s}/{e}]/providers          — the sweep
 * The sweep authenticates once and calls hop 3 for `auto` AND every allowlisted
 * provider in parallel, returning `{ ok, entries: [{ src, url, type, subtitles }] }`.
 * 2026-12-25 — the adapter prefers the /providers sweep and returns ONE row
 * PER WORKING PROVIDER so the player's fallback walk has real alternatives:
 *   * row 0: label 'Auto' (the auto url — the API's best-provider pick);
 *   * one row per provider that returned a url, label = the provider name
 *     ('xpass', 'lookmovie', …);
 *   * every row keeps `server: 'VidGrid'` — the ServerSheet groups rows by
 *     `server` (left rail) and shows `label` in the SOURCE column, so the
 *     provider names appear as switchable rows under ONE VidGrid group;
 *   * dedupe: a provider whose url EQUALS the auto url is dropped (the Auto
 *     row already plays it).
 * When the sweep fails or returns no entries the adapter falls back to the
 * single-stream route (the pre-sweep behaviour — one 'Auto' row).
 *
 * The API's real `src` allowlist (2026-12-25, from the API's own 400 error):
 * auto|vixsrc|xpass|cine|lookmovie|cinemarip|vidrock|vidspar — validated
 * Worker-side; the adapter trusts the sweep's returned entries only.
 *
 * The API ONLY accepts a NUMERIC TMDB id (/^[1-9][0-9]{0,9}$/) — the resolver
 * context always carries tmdbId, so no IMDb conversion is needed.
 *
 * The Worker route returns JSON `{ ok, url, type: 'hls'|'dash'|'mp4', subtitles }`
 * (single) / `{ ok, entries: [...] }` (sweep) and caches the result itself
 * (30 min success / 2 min negative) — this adapter is a thin caller: it
 * validates the returned URLs and exposes the rows. The URL is NOT wrapped
 * through the Worker media proxy: the yapgrid CDN 403s Cloudflare-Worker
 * (datacenter) egress, so the browser fetches it directly (owner-approved
 * exception).
 *   * `server` is ALWAYS the literal 'VidGrid' → the LEFT-RAIL group button in
 *     the Server sheet (same pattern as Vidstream / VidMovies).
 *   * `label` is the row's provider tag — 'Auto' for row 0, then the provider
 *     names; the sheet prints `server` as the row's subtitle.
 *   * `protocol` carries the Worker-derived type so the right engine (hls.js /
 *     shaka DASH / native MP4) owns playback — never extension-sniffed (the
 *     Worker URL has no media extension).
 *
 * SUBTITLES: when the stream API returns a subtitles list, the entries ride
 * the result's `subtitles` field (the same normalized shape the Vidstream
 * adapter exposes — { url, language, label, origin }).
 *
 * NO app_config toggle read HERE: the group is gated by
 * `direct_stream_vidgrid_enabled` in the fan-out (vidsrc-scrape.ts), exactly
 * like the other members. The Worker route rate-limits + caches upstream, so
 * an always-on member is safe; the shared per-adapter budget (2.5s, in
 * vidsrc-scrape.ts) bounds this adapter like every other member.
 *
 * FAIL SOFT: any failure — Worker unreachable, non-200, ok:false, validation
 * drop — returns `null` (group absent, one warn line). It NEVER throws into
 * the resolver. Only the pre-hop input validation throws (the same
 * UNSUPPORTED_MEDIA_TYPE / MISSING_IDENTIFIER contract the other adapters
 * keep).
 *
 * SECURITY: the adapter NEVER logs playback URLs or tokens.
 */

import { ResolverError } from './errors';
import { validatePlaybackUrl } from './safe-url';
import type { AdapterResult, ProviderAdapter, ResolverContext } from './types';
import { env as publicEnv } from '$env/dynamic/public';
import { mintWorkerToken } from '$lib/server/stream/token';

export const VIDGRID_ADAPTER_ID = 'vidgrid' as const;

/** TMDB ids are positive decimal integers, no leading zeros (TMDB canonical form). */
const TMDB_ID_PATTERN = /^[1-9][0-9]{0,15}$/;

function requireTmdbId(raw: string | undefined): string {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!TMDB_ID_PATTERN.test(value)) throw new ResolverError('MISSING_IDENTIFIER');
  return value;
}

/** Upper bound mirrors the resolver request's own season/episode validation. */
function requirePositiveInt(raw: number | undefined): number {
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1 || raw > 10000) {
    throw new ResolverError('MISSING_IDENTIFIER');
  }
  return raw;
}

/** Server-to-server fetch timeout (the fan-out budget race bounds the wall clock). */
const VIDGRID_FETCH_TIMEOUT_MS = 10_000;

/**
 * 2026-12-25 (round 2) — UNPLAYABLE row shape, dropped before it ever reaches
 * the player. Live pipeline evidence (measured 2026-12-25 from this sandbox
 * AND through the production Netlify in-app proxy):
 *
 *   * `play.yapgrid.com/xp/*` (the xpass multi-quality master shape):
 *       - browser-direct is CORS-BLOCKED — the /xp endpoints answer
 *         `Access-Control-Allow-Origin: https://yapgrid.com` for our origin
 *         (https://maveroweb.space), so hls.js can never fetch them;
 *       - every server-side egress gets DECOYED or BLOCKED at the SEGMENT hop:
 *         this sandbox (datacenter) receives 200 + `image/jpeg` + real JPEG
 *         magic bytes for EVERY /xp/seg (first/middle/last) — not video —
 *         while the production Netlify function receives 403 `{ok:false}`
 *         JSON for the same segments; the inner CDN (tok.1x2.space) 403s
 *         outright. So NEITHER the Worker media proxy NOR the Netlify
 *         in-app proxy can deliver real /xp segments (the task's
 *         "whichever works, wire it" rule: NEITHER works → wire NOTHING);
 *       - exposing such a row would hand the user a source that 100% fails
 *         at click time (garbage appended to the SourceBuffer → fatal
 *         mediaError → fallback walk) and fire Telegram playback-failed
 *         alerts for a row we KNEW was dead.
 *
 *   * EVERY OTHER host shape stays exposed as before:
 *       - `srvNNN.recommet.cfd` (auto + lookmovie) — CORS-open (`ACAO: *`),
 *         clear-HLS TS segments, browser-direct (the CSP now carries the
 *         host — netlify.toml connect-src + media-src);
 *       - `img.hscow.com`-class hosts keep flowing through the Worker media
 *         proxy exactly like the Vidstream CDN (allowlisted).
 *
 * If yapgrid ever serves real /xp segments to server-side egress (or a
 * residential-egress proxy joins the stack), delete this gate's single
 * `true` arm — the sweep, rows, and fallback wiring all stay in place.
 */
function isUnplayableVidGridRowUrl(rawUrl: string): boolean {
        try {
                const host = new URL(rawUrl).hostname.toLowerCase().replace(/\.$/, '');
                return host === 'play.yapgrid.com' || host.endsWith('.play.yapgrid.com');
        } catch {
                return false;
        }
}

type VidGridPayload = {
  ok?: boolean;
  url?: unknown;
  type?: unknown;
  subtitles?: unknown;
  /** /providers sweep payload — the Worker returns entries: [{ src, url, ... }]. */
  entries?: unknown;
  error?: unknown;
  detail?: unknown;
};

/** One /providers sweep entry — the Worker's `{ src, url, type, subtitles? }`. */
type VidGridProviderEntryPayload = {
  src?: unknown;
  url?: unknown;
  type?: unknown;
  subtitles?: unknown;
};

/** Normalizes the Worker route's subtitles list into the shared SubtitleSource shape. */
function normalizeSubtitles(raw: unknown): Array<{ url: string; language?: string; label?: string }> {
  if (!Array.isArray(raw)) return [];
  const tracks: Array<{ url: string; language?: string; label?: string }> = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as Record<string, unknown>;
    const url = typeof record.url === 'string' ? record.url : '';
    if (!url) continue;
    tracks.push({
      url,
      ...(typeof record.lang === 'string' && record.lang ? { language: record.lang } : {}),
      ...(typeof record.label === 'string' && record.label ? { label: record.label } : {}),
    });
  }
  return tracks;
}

export const vidgridAdapter: ProviderAdapter = {
  integrationType: 'api',
  adapterId: VIDGRID_ADAPTER_ID,
  async resolve(context): Promise<AdapterResult | null> {
    // 1. Defensive media-type gate (mirrors vidstream / vidmovies).
    if (context.request.mediaType !== 'movie' && context.request.mediaType !== 'series') {
      throw new ResolverError('UNSUPPORTED_MEDIA_TYPE');
    }

    // 2. Identity: TMDB id — the yapgrid chain keys on TMDB (NOT IMDb).
    const tmdbId = requireTmdbId(context.identifiers.tmdbId);

    // 3. Series require season + episode (positive integers).
    let season: number | undefined;
    let episode: number | undefined;
    if (context.request.mediaType === 'series') {
      season = requirePositiveInt(context.request.season);
      episode = requirePositiveInt(context.request.episode);
    }

    // 4. The Worker base — the /vidgrid routes live on the same Worker the
    //    media proxy uses. Without it there is no route to call: fail soft.
    const workerBase = (publicEnv.PUBLIC_STREAM_PROXY_URL ?? '').replace(/\/+$/, '');
    if (!workerBase) {
      console.warn('[vidgrid] PUBLIC_STREAM_PROXY_URL missing — Worker route unreachable');
      return null;
    }

    // 5. The route paths — the sweep (preferred) and the single-stream
    //    fallback. The session token (`&t=`) is the same server→Worker
    //    credential every other call carries (mintWorkerToken returns null
    //    when the feature is dark — the param is then omitted and the
    //    Worker's token gate stays closed exactly as for the rest).
    //    TASK C — `fresh: 1` rides BOTH routes when the resolver request
    //    carries it (the player's one-shot VidGrid recovery retry): the
    //    Worker bypasses caches.default (success AND negative) for that
    //    call, re-runs the chain and writes the new result back, so a
    //    rotated srvNNN.<label>.cfd host is re-resolved instead of being
    //    served from a 5-minute-old success entry that no longer resolves.
    const freshQuery = context.request.fresh === true ? 'fresh=1' : '';
    const singleRoute =
      context.request.mediaType === 'movie'
        ? `/vidgrid/movie/${tmdbId}`
        : `/vidgrid/tv/${tmdbId}/${season}/${episode}`;
    const providersRoute = `${singleRoute}/providers`;

    // 6. ONE fetch helper for both routes — 200 → parsed JSON; anything else
    //    (401 token / 400 route / 429 burst / transport failure) → null. The
    //    Worker caches 200 bodies for its own negatives, so a non-200 here is
    //    transport-level. Fail soft, never throw into the resolver.
    const callWorkerRoute = async (route: string): Promise<VidGridPayload | null> => {
      const token = mintWorkerToken(route);
      // The token (+ fresh) is a QUERY on the route path — the Worker's
      // token gate signs the path only, so extra params are safe.
      const extraQuery = [token ? `t=${encodeURIComponent(token)}` : '', freshQuery].filter(Boolean).join('&');
      const requestUrl = `${workerBase}${route}${extraQuery ? `?${extraQuery}` : ''}`;
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), VIDGRID_FETCH_TIMEOUT_MS);
        try {
          const response = await fetch(requestUrl, {
            signal: controller.signal,
            headers: { accept: 'application/json' },
          });
          if (!response.ok) {
            console.warn('[vidgrid] Worker route failed — HTTP', response.status);
            return null;
          }
          return (await response.json()) as VidGridPayload;
        } finally {
          clearTimeout(timer);
        }
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        console.warn('[vidgrid] Worker route call failed —', msg);
        return null;
      }
    };

    // 7. THE PROVIDERS SWEEP (preferred). One AdapterResult, one row PER
    //    WORKING PROVIDER (plus the Auto row) so the player's fallback walk
    //    has real alternatives under the VidGrid group.
    const providerEntries = await callWorkerRoute(providersRoute);
    if (providerEntries?.ok === true && Array.isArray(providerEntries.entries)) {
      const built = buildProviderRows(providerEntries.entries);
      if (built.rows.length > 0) {
        console.warn('[vidgrid] providers sweep — rows:', built.rows.map((r) => r.label).join(','));
        return finishResult(context, built.rows, built.subtitles);
      }
      console.warn('[vidgrid] providers sweep returned no usable rows — falling back to the single route');
    } else {
      console.warn(
        '[vidgrid] providers sweep unavailable —',
        typeof providerEntries?.detail === 'string'
          ? providerEntries.detail
          : typeof providerEntries?.error === 'string'
            ? providerEntries.error
            : 'no payload',
      );
    }

    // 8. FALLBACK — the single-stream route (the pre-sweep behaviour): ONE
    //    'Auto' row. The Worker caches its negatives for 2 min, so a dead
    //    upstream does not re-hit the chain on every resolve.
    const payload = await callWorkerRoute(singleRoute);
    if (payload?.ok !== true || typeof payload.url !== 'string' || !payload.url) {
      console.warn(
        '[vidgrid] negative result —',
        typeof payload?.detail === 'string' ? payload.detail : typeof payload?.error === 'string' ? payload.error : 'no url',
      );
      return null;
    }

    // 9. 2026-12-25 — NO WORKER MEDIA PROXY FOR VIDGRID (owner-approved
    //    exception to the "every source goes through the Worker" rule).
    //    The yapgrid CDN (srvNNN.recommet.cfd) 403s every Cloudflare-Worker
    //    fetch (datacenter egress) — verified with 15 header/cookie variants,
    //    while the same URL returns 200 from a residential IP. yapgrid's own
    //    player fetches the CDN directly from the browser for the same
    //    reason, so the RAW URL goes to hls.js. Validate and drop on failure.
    const protocol: 'hls' | 'dash' | 'mp4' =
      payload.type === 'dash' ? 'dash' : payload.type === 'mp4' ? 'mp4' : 'hls';
    const candidateUrl = payload.url;
    try {
      validatePlaybackUrl(candidateUrl, 'direct');
    } catch {
      console.warn('[vidgrid] playback URL failed validation — dropped');
      return null;
    }
    // 9b. Unplayable-shape gate (see isUnplayableVidGridRowUrl): the single
    //     route's url may be the /xp master shape — never expose a row that
    //     cannot play from our stack.
    if (isUnplayableVidGridRowUrl(candidateUrl)) {
      console.warn('[vidgrid] single-route url is the unplayable /xp shape — dropped (see adapter docs)');
      return null;
    }

    // 10. Subtitles — pass the group's VTT list through in the same shape the
    //     other adapters expose (AdapterResult.subtitles). Empty list → omit.
    const subtitles = normalizeSubtitles(payload.subtitles);

    // 11. One server row — the same normalized shape vidsrc-scrape.ts merges
    //     (metadata.servers). `url` is rows[0].url (the player's Server menu
    //     uses it as the highlighted default row).
    return finishResult(context, [
      {
        url: candidateUrl,
        label: 'Auto',
        server: 'VidGrid',
        protocol,
      },
    ], subtitles);
  },
};

// ── Sweep helpers (module scope — pure, unit-testable) ──────────────────────

type VidGridRow = { url: string; label: string; server: 'VidGrid'; protocol: 'hls' | 'dash' | 'mp4' };

/**
 * Builds the server rows from a /providers sweep payload. Row 0 is the AUTO
 * entry (the API's best-provider pick); every other provider that returned a
 * url becomes one row labelled with its name. A provider whose url EQUALS the
 * auto url is DROPPED (the Auto row already plays it); rows whose url fails
 * playback validation are dropped too (fail soft per row). Subtitles are
 * de-duplicated by track url across entries (auto first) and ride the
 * result-level `subtitles` field.
 */
function buildProviderRows(entries: unknown): { rows: VidGridRow[]; subtitles: Array<{ url: string; language?: string; label?: string }> } {
  if (!Array.isArray(entries)) return { rows: [], subtitles: [] };

  // Split auto vs provider entries; keep the allowlist-independent ORDER the
  // Worker returned (auto first, then providers in allowlist order).
  let autoUrl: string | null = null;
  let autoProtocol: 'hls' | 'dash' | 'mp4' = 'hls';
  const rows: VidGridRow[] = [];
  const seenUrls = new Set<string>();
  const subtitleMap = new Map<string, { url: string; language?: string; label?: string }>();

  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as VidGridProviderEntryPayload;
    const url = typeof record.url === 'string' ? record.url : '';
    if (!url) continue;
    const src = typeof record.src === 'string' ? record.src : '';
    if (!src) continue;
    const protocol: 'hls' | 'dash' | 'mp4' =
      record.type === 'dash' ? 'dash' : record.type === 'mp4' ? 'mp4' : 'hls';

    // Playback validation per row (the raw URL goes straight to the browser).
    try {
      validatePlaybackUrl(url, 'direct');
    } catch {
      console.warn(`[vidgrid] ${src} playback URL failed validation — dropped`);
      continue;
    }

    // 2026-12-25 (round 2) — unplayable-shape gate (see isUnplayableVidGridRowUrl
    // for the live evidence): the xpass /xp master shape cannot play from our
    // stack (CORS-blocked browser-direct; decoyed/403 segments server-side),
    // so it must never become a clickable row. Applies to the AUTO entry too —
    // if the API's auto pick ever lands on /xp, the first PLAYABLE provider row
    // becomes the primary instead.
    if (isUnplayableVidGridRowUrl(url)) {
      console.warn(`[vidgrid] ${src} returned the unplayable /xp master shape — row dropped (see adapter docs)`);
      continue;
    }

    // Subtitles de-dupe across entries (auto first wins).
    for (const track of normalizeSubtitles(record.subtitles)) {
      if (!subtitleMap.has(track.url)) subtitleMap.set(track.url, track);
    }

    if (src === 'auto') {
      autoUrl = url;
      autoProtocol = protocol;
      continue;
    }
    // Provider row — skipped when it duplicates a url already exposed (the
    // auto url, or an earlier provider's identical url).
    if (seenUrls.has(url)) continue;
    seenUrls.add(url);
    rows.push({ url, label: src, server: 'VidGrid', protocol });
  }

  // The auto row is ALWAYS row 0 when the sweep produced one, and any
  // provider whose url equals the auto url is dropped — the Auto row already
  // plays it (dedupe handles the auto entry arriving in ANY order).
  if (autoUrl) {
    for (let i = rows.length - 1; i >= 0; i -= 1) {
      if (rows[i].url === autoUrl) rows.splice(i, 1);
    }
    rows.unshift({ url: autoUrl, label: 'Auto', server: 'VidGrid', protocol: autoProtocol });
  }
  return { rows, subtitles: [...subtitleMap.values()] };
}

/** Wraps the built rows into the normalized AdapterResult (same shape as before). */
function finishResult(
  context: ResolverContext,
  rows: VidGridRow[],
  subtitles: Array<{ url: string; language?: string; label?: string }>,
): AdapterResult {
  const primary = rows[0];
  return {
    type: 'direct',
    url: primary.url,
    protocol: primary.protocol,
    metadata: {
      adapterId: VIDGRID_ADAPTER_ID,
      providerName: context.config.provider.name,
      sourceName: context.config.source.name,
      protocol: primary.protocol,
      servers: rows,
    },
    ...(subtitles.length > 0 ? { subtitles } : {}),
  };
}
