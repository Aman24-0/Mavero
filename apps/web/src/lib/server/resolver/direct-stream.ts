/**
 * DirectStream — the shared resolver adapter.
 *
 * This adapter is the bridge between the resolver pipeline and the DirectStream
 * server group. When the user selects the "DirectStream" source, the resolver's
 * `adapterFor()` dispatches here (the provider's `adapter_id` is
 * `'direct-stream'`).
 *
 * The DirectStream server list is a merge over its member adapters. Today
 * there is EXACTLY ONE member:
 *
 *   1. VidMovies — direct MP4 rows (one per audio language) → `server: 'VidMovies'`
 *
 * Each member wraps its raw URLs through the Worker media proxy
 * (`buildWorkerUrl`) and validates them before they are exposed, so every
 * merged row is an https direct URL the browser can play.
 *
 * TOGGLES: the global `scraper_enabled` gate + the per-member
 * `direct_stream_vidmovies_enabled` app_config column (admin-editable at
 * /admin/directstream).
 *
 * ERROR MAPPING: a member failure never throws into the resolver walk — the
 * member is logged (one warn line) and skipped. When the member fails or is
 * disabled the resolve ends in the typed RESOLUTION_UNAVAILABLE.
 *
 * SECURITY: the adapter NEVER logs playback URLs or tokens.
 */

import { ResolverError } from './errors';
import { validatePlaybackUrl } from './safe-url';
import { sendAlert } from '$lib/server/alerts/telegram';
import type { AdapterResult, ProviderAdapter } from './types';
import { createSupabaseAdminClient } from '$lib/server/supabase/admin';
import { getScraperConfig } from '$lib/server/app-config';
import { vidmoviesAdapter } from './vidmovies';

/**
 * Per-adapter timings of the resolve currently running (and of the last one
 * that finished). A RESOLUTION_TIMEOUT used to name only "DirectStream", which
 * never said WHICH source ate the seconds; the resolve route reads this
 * snapshot and appends the slowest adapters to the alert.
 */
export let lastAdapterTimings: Record<string, number> = {};

export const DIRECT_STREAM_ADAPTER_ID = 'direct-stream' as const;

export const directStreamProviderAdapter: ProviderAdapter = {
  integrationType: 'api',
  adapterId: DIRECT_STREAM_ADAPTER_ID,
  async resolve(context): Promise<AdapterResult> {
    // Item 3 — per-play Telegram summary timing (totalMs at the log point).
    const resolveStartedAt = Date.now();
    // Defensive media-type gate: the resolver pipeline only produces
    // 'movie' | 'series' requests; anything else fails closed through the
    // existing typed error.
    if (context.request.mediaType !== 'movie' && context.request.mediaType !== 'series') {
      throw new ResolverError('UNSUPPORTED_MEDIA_TYPE');
    }

    // Per-member toggle + the global enable gate. Read from app_config in ONE
    // DB round-trip. Defaults are ON (fail-open per member — a config read
    // failure only removes the gate knowledge, the global `enabled` gate
    // below still fails CLOSED).
    let enabled = false;
    let vidmoviesEnabled = true;
    try {
      const client = createSupabaseAdminClient();
      const scraperState = await getScraperConfig(client);
      enabled = scraperState.enabled;
      const { data: cfgRow } = await client.from('app_config').select('*').eq('id', 1).single();
      const cfgAny = cfgRow as Record<string, unknown> | null;
      if (cfgAny) {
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
    // render the Server menu and auto-fall-back when a server dies. Each entry
    // is already Worker-proxied + https-validated by its member adapter.
    const servers: Array<{ url: string; label: string; server?: string; language?: string; qualities?: Array<{ label: string; url: string }>; protocol?: 'hls' | 'dash' | 'mp4' }> = [];

    // ── PER-ADAPTER BUDGET ──
    // The member gets its own budget and resolves as REJECTED when it exceeds
    // it, so a slow source cannot eat the entire resolver budget and turn the
    // whole request into RESOLUTION_TIMEOUT.
    const ADAPTER_BUDGET_MS = 2_500;
    const withBudget = <T,>(work: Promise<T>, label: string): Promise<T> => {
      return Promise.race([
        work,
        new Promise<T>((_resolve, reject) =>
          setTimeout(() => reject(new Error(`${label} exceeded ${ADAPTER_BUDGET_MS}ms`)), ADAPTER_BUDGET_MS),
        ),
      ]);
    };

    // FUEL GAUGE — measure the member so a slow source is identifiable instead
    // of guessed: the numbers land in one structured line ([resolve-timing]).
    const adapterTimings: Record<string, number> = {};
    lastAdapterTimings = adapterTimings;
    const timed = <T,>(label: string, work: Promise<T>): Promise<T> => {
      const startedAt = Date.now();
      return work.finally(() => {
        adapterTimings[label] = Date.now() - startedAt;
      });
    };

    // The DirectStream fan-out is EXACTLY: VidMovies.
    const vmvOut = await Promise.allSettled([
      vidmoviesEnabled ? timed('vidmovies', withBudget(vidmoviesAdapter.resolve(context), 'vidmovies')) : Promise.resolve(null),
    ]).then((results) => results[0]);

    // VidMovies (ski245raja MP4). If VidMovies failed (or was disabled →
    // resolved to null), omit its rows entirely. Each row is a direct MP4 file
    // (protocol 'mp4') for one audio language; playback takes the NATIVE path
    // (no hls.js, no VOD DASH engine). A SOURCE_DISABLED rejection (the toggle
    // is off) is treated as "group absent" — the warn line is intentionally
    // suppressed (not a real error).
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
      if (!(reason instanceof ResolverError && reason.code === 'SOURCE_DISABLED')) {
        console.warn('[direct-stream] vidmovies merge failed —', reason instanceof Error ? reason.message : String(reason));
      }
    }

    // Diagnostic: log the server count + group breakdown.
    const vidmoviesCount = servers.filter((s) => s.server === 'VidMovies').length;
    console.warn('[direct-stream] resolve complete — servers:', servers.length, '(VidMovies:', vidmoviesCount, ')');

    // Item 3 — PER-PLAY TELEGRAM SUMMARY (owner request). One short info
    // alert per successful DirectStream resolve, fired from the SAME place
    // the per-adapter counts are already computed (no new query):
    //   ▶️ Play OK — <Title>
    //   Source: <source name> · <server name>
    //   DirectStream resolved: N server(s) (VidMovies:y)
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
        `DirectStream resolved: ${servers.length} server(s) (VidMovies:${vidmoviesCount})`,
        `Resolve: ${Date.now() - resolveStartedAt} ms`,
      ].join('\n'),
      'info',
      30 * 60 * 1000, // first successful play per title per session — no spam
    );

    // Determine the primary URL: the FIRST merged entry. The primary's
    // PROTOCOL follows its group: 'mp4' when it comes from the VidMovies group
    // — never hardcoded, because a server switch (hls ↔ dash ↔ mp4) honours
    // the selected entry's own protocol. The row's own protocol wins when the
    // member set one.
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

    // Direct result — the native path owns VidMovies MP4 playback; protocol is
    // set explicitly (primaryProtocol) because the Worker URL has no .mp4
    // extension (the engine's extension sniff would return undefined).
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
    };
  },
};
