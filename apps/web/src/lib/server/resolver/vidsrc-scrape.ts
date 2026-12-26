/**
 * DirectStream — the shared resolver adapter (round 13 → 2026-12-25).
 *
 * This adapter is the bridge between the existing resolver pipeline and the
 * concurrent per-source fan-out. When the user selects the "DirectStream"
 * source (seeded by migration 20261029000000), the resolver's `adapterFor()`
 * dispatches here (the provider's `adapter_id` is `'vidsrc-scrape'` — the
 * historical id is kept so the DB source row keeps working).
 *
 * HISTORY: the adapter originally ran the vidsrc.party scraper itself. The
 * vidsrc scraper was REMOVED (2026-12-25 — dead in production); today the
 * adapter is a pure FAN-OUT MERGE over two server groups + one subtitle group:
 *
 *   1. Vidstream  (rivestream)  — HLS, per-language URLs  → `server: 'Vidstream'`
 *   2. VidMovies  (ski245raja)  — direct MP4 rows         → `server: 'VidMovies'`
 *   3. VidGrid    (yapgrid)     — SUBTITLES ONLY (2026-12-26 FIX 2a) — the
 *     worker-route adapter resolves the yapgrid chain and returns ONLY the
 *     VTT track list (origin 'vidgrid'), merged into the result's
 *     `subtitles`. It never adds a server and is never counted in the
 *     "DirectStream resolved N server(s)" log/alert.
 *
 * Every member runs CONCURRENTLY inside one Promise.allSettled, each with its
 * own 2.5s budget (see the per-adapter budget note below), and each merge is
 * non-blocking: a rejected or disabled member is simply absent from the
 * server list. The first merged entry becomes the primary playback URL.
 *
 * Each member adapter wraps its raw URLs through the Worker media proxy
 * (`buildWorkerUrl`) and validates them before they are exposed, so every
 * merged row is an https direct URL the browser can play.
 *
 * TOGGLES: the global `scraper_enabled` gate + the per-member
 * `direct_stream_{vidstream,vidmovies}_enabled` app_config columns
 * (admin-editable at /admin/directstream). The VidGrid toggle was retired
 * with its streaming rows (2026-12-26) — the subtitle chain is part of
 * DirectStream proper.
 *
 * ERROR MAPPING: a member failure never throws into the resolver walk — the
 * member is logged (one warn line) and skipped. When EVERY member fails or
 * is disabled the resolve ends in the typed RESOLUTION_UNAVAILABLE.
 *
 * SECURITY: the adapter NEVER logs playback URLs or tokens.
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
import { sendAlert } from '$lib/server/alerts/telegram';
import type { AdapterResult, ProviderAdapter, ResolverContext } from './types';
import { createSupabaseAdminClient } from '$lib/server/supabase/admin';
import { getScraperConfig } from '$lib/server/app-config';
// Round 36 — the rivestream adapter is called in-adapter to merge both
// sources into one grouped server list.
// Round 50 — VidMovies (ski245raja MP4) joins the SAME concurrent merge.
// Each row is a direct MP4 file (protocol 'mp4') for one audio language;
// playback takes the NATIVE path (no hls.js, no VOD DASH engine).
// Gated by direct_stream_vidmovies_enabled in app_config (default true).
// 2026-12-24 — the vidsrc scrape REMOVED (dead in production: the vidsrc.party
// API 403s every server-side egress). The fan-out became
// [vidstream, vidmovies] until a replacement joined.
// 2026-12-25 — VidGrid (yapgrid.com) joins as the THIRD member: the
// worker-route adapter (resolver/vidgrid.ts) resolves the yapgrid
// cookie/token chain and returns HLS (+ subtitles). Gated by
// direct_stream_vidgrid_enabled (default true). The concurrent fan-out is
// EXACTLY vidstream + vidmovies + vidgrid.
// 2026-12-26 (FIX 2a) — VidGrid became SUBTITLES ONLY: its stream no longer
// plays reliably, so the adapter returns ONLY the VTT track list (origin
// 'vidgrid') and NEVER a server row. The fan-out still calls it (to get
// subtitles); the merge below never touches metadata.servers for it and the
// server counts never include it.
import { rivestreamAdapter } from './rivestream';
import { vidmoviesAdapter } from './vidmovies';
import { resolveVidGridSubtitles } from './vidgrid';

export const VIDSRC_SCRAPE_ADAPTER_ID = 'vidsrc-scrape' as const;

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

    // Per-member toggles + the global enable gate. Read from app_config in
    // ONE DB round-trip. Round 36 introduced the toggles; round 50 added
    // VidMovies; 2026-12-26 retired the VidGrid toggle with its streaming
    // rows (the subtitle chain is ungated). Defaults are ON (fail-open per
    // member — a config read failure only removes the gate knowledge, the
    // global `enabled` gate below still fails CLOSED).
    let enabled = false;
    let vidstreamEnabled = true;
    let vidmoviesEnabled = true;
    try {
      const client = createSupabaseAdminClient();
      const scraperState = await getScraperConfig(client);
      enabled = scraperState.enabled;
      const { data: cfgRow } = await client.from('app_config').select('*').eq('id', 1).single();
      const cfgAny = cfgRow as Record<string, unknown> | null;
      if (cfgAny) {
        if (typeof cfgAny.direct_stream_vidstream_enabled === 'boolean') vidstreamEnabled = cfgAny.direct_stream_vidstream_enabled;
        if (typeof cfgAny.direct_stream_vidmovies_enabled === 'boolean') vidmoviesEnabled = cfgAny.direct_stream_vidmovies_enabled;
      }
    } catch {
      // Config read failed — stay disabled (fail closed).
    }

    // The global enable gate. The admin can disable DirectStream from the
    // DirectStream admin page without touching the streaming_sources row.
    if (!enabled) {
      throw new ResolverError('SOURCE_DISABLED');
    }

    // The FULL ordered server list rides `metadata.servers` so the player can
    // render the Server menu and auto-fall-back when a server dies. Each
    // entry is already Worker-proxied + https-validated by its own member
    // adapter; anything a member exposes is appended in fan-out order under
    // the 28 cap.
    const servers: Array<{ url: string; label: string; server?: string; language?: string; qualities?: Array<{ label: string; url: string }>; protocol?: 'hls' | 'dash' | 'mp4' }> = [];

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
    // 2026-12-25 — VidGrid (yapgrid) runs a 3-hop chain inside the Worker
    // (embed → embed-session → stream API). A cold chain takes longer than
    // 2.5s, and the old shared budget dropped the adapter (seen live:
    // "[vidgrid] Worker route call failed — This operation was aborted" →
    // VidGrid subtitles missing, present only after the Worker cache warmed).
    // It keeps its own budget for the SUBTITLE chain (2026-12-26 FIX 2a —
    // the adapter no longer resolves streaming rows, only the chain's VTT
    // list). 7s -> 10s per the owner's "VidGrid resolved < 10s" target,
    // matching the 12s overall deadline (RESOLVER_OVERALL_DEADLINE_MS, same
    // file family) with headroom for boot + DB + serialization. A
    // slower-than-budget chain simply loses this resolve's tracks (the
    // Worker cache warms regardless of the race outcome).
    const ADAPTER_BUDGET_OVERRIDES_MS: Record<string, number> = { vidgrid: 10_000 };
    const withBudget = <T,>(work: Promise<T>, label: string): Promise<T> => {
      const budget = ADAPTER_BUDGET_OVERRIDES_MS[label] ?? ADAPTER_BUDGET_MS;
      return Promise.race([
        work,
        new Promise<T>((_resolve, reject) =>
          setTimeout(() => reject(new Error(`${label} exceeded ${budget}ms`)), budget),
        ),
      ]);
    };

    // 2026-12-02 — FUEL GAUGE. Measure every adapter so the slow one is
    // identifiable instead of guessed: the numbers land in one structured line
    // (the [resolve-timing] log).
    const adapterTimings: Record<string, number> = {};
    lastAdapterTimings = adapterTimings;
    const timed = <T,>(label: string, work: Promise<T>): Promise<T> => {
      const startedAt = Date.now();
      return work.finally(() => {
        adapterTimings[label] = Date.now() - startedAt;
      });
    };

    // 2026-12-26 — the fan-out is EXACTLY: vidstream, vidmovies, vidgrid
    // (vidgrid = SUBTITLES ONLY — never a server row).
    const [rivOut, vmvOut, vgdOut] = await Promise.allSettled([
      vidstreamEnabled ? timed('vidstream', withBudget(rivestreamAdapter.resolve(context), 'vidstream')) : Promise.resolve(null),
      vidmoviesEnabled ? timed('vidmovies', withBudget(vidmoviesAdapter.resolve(context), 'vidmovies')) : Promise.resolve(null),
      timed('vidgrid', withBudget(resolveVidGridSubtitles(context), 'vidgrid')),
    ]);

    // Vidstream (Rivestream) first — same merge as round 36. If
    // Rivestream failed, omit its entries entirely (never block the others).
    let rivestreamSubtitles: Array<{ url: string; language?: string; label?: string }> | undefined;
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

    // VidGrid (SUBTITLES ONLY, 2026-12-26 FIX 2a) — the adapter returns ONLY
    // the VTT track list (origin 'vidgrid'); it NEVER adds a server and is
    // NEVER counted in the server log/alert below. An empty or rejected list
    // is non-blocking (the other groups play regardless).
    const vidgridSubtitles: Array<{ url: string; language?: string; label?: string; origin?: string }> =
      vgdOut.status === 'fulfilled' ? vgdOut.value : [];
    if (vgdOut.status === 'rejected') {
      const reason = vgdOut.reason;
      console.warn('[direct-stream] vidgrid subtitles failed —', reason instanceof Error ? reason.message : String(reason));
    }

    // Round 36 A4 / 50 / 2026-12-26 — diagnostic: log the server count +
    // group breakdown (two server groups — Vidstream, VidMovies; VidGrid is
    // subtitles-only and is deliberately NOT counted here).
    const vidstreamCount = servers.filter((s) => s.server === 'Vidstream').length;
    const vidmoviesCount = servers.filter((s) => s.server === 'VidMovies').length;
    console.warn('[direct-stream] resolve complete — servers:', servers.length, '(Vidstream:', vidstreamCount, 'VidMovies:', vidmoviesCount, ') subtitles:', rivestreamSubtitles?.length ?? 0, '+', vidgridSubtitles.length);

    // Item 3 — PER-PLAY TELEGRAM SUMMARY (owner request). One short info
    // alert per successful DirectStream resolve, fired from the SAME place
    // the per-adapter counts are already computed (no new query):
    //   ▶️ Play OK — <Title>
    //   Source: <source name> · <server name>
    //   DirectStream resolved: N server(s) (Vidstream:x VidMovies:y VidGrid:z)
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
        `DirectStream resolved: ${servers.length} server(s) (Vidstream:${vidstreamCount} VidMovies:${vidmoviesCount})`,
        `Resolve: ${Date.now() - resolveStartedAt} ms`,
      ].join('\n'),
      'info',
      30 * 60 * 1000, // first successful play per title per session — no spam
    );

    // Round 36 — determine the primary URL: the FIRST merged entry (fan-out
    // order = Vidstream → VidMovies).
    // Round 42 — the primary's PROTOCOL follows its group: 'mp4' when it
    // comes from the VidMovies group, 'hls' as before — never hardcoded,
    // because a server switch (hls ↔ dash ↔ mp4) honours the selected
    // entry's own protocol. 2026-12-25 — the row's own protocol wins when
    // the member set one.
    let primaryUrl: string;
    let primaryProtocol: 'hls' | 'dash' | 'mp4' = 'hls';
    if (servers.length > 0) {
      primaryUrl = servers[0].url;
      if (servers[0].protocol) {
        primaryProtocol = servers[0].protocol;
      } else if (servers[0].server === 'VidMovies') {
        primaryProtocol = 'mp4';
      }
    } else {
      throw new ResolverError('RESOLUTION_UNAVAILABLE');
    }
    const safeUrl = validatePlaybackUrl(primaryUrl, 'direct');

    // Rivestream + VidGrid captions (VTT); included only when at least one
    // group produced tracks. Tracks are concatenated in the SAME group order.
    const mergedSubtitles = [...(rivestreamSubtitles ?? []), ...vidgridSubtitles];

    // Direct result — the HLS engine owns playback for hls sources and
    // the VOD DASH engine for any dash source; quality levels and
    // audio-track discovery always come from the manifest. Round 42 —
    // protocol is set explicitly (primaryProtocol) because the Worker URL
    // has no .m3u8/.mp4 extension (the engine's extension sniff would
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
        // servers[0].url is the same proxied URL as `url` — the player's
        // Server menu uses it as the highlighted default row.
        ...(servers.length > 0 ? { servers } : {}),
      },
      // Captions (VTT) merged into subtitles.
      ...(mergedSubtitles.length > 0 ? { subtitles: mergedSubtitles } : {}),
    };
  },
};
