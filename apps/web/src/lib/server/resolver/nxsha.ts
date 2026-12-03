/**
 * Nxsha resolver adapter (2026-12-03) — MAPPING B.
 *
 * Nxsha returns a LIST of scrapers per title, and each scraper returns its own
 * sources. Mapping B (product decision): every scraper becomes its own SERVER
 * group in the left rail, with the Mavero naming layer applied, e.g.
 *
 *   VidNitro | VidCast | VidFX | VidPure | VidVix | VidAws | VidBlue
 *   VidStv   | VidOph  | VidZoko | VidHindi | VidMaha | VidBill
 *
 * Rules baked in here:
 *   * only `web_support === true` scrapers are used (the rest 403/return HTML),
 *   * `isEmbed` sources are SKIPPED — the web player cannot play an iframe,
 *   * Febbox (`showbox-online`) needs a per-user cookie, so it stays hidden until
 *     the cookie feature ships,
 *   * the scraper id is what the API needs; the display name is only a label,
 *   * EVERY URL is wrapped through the Mavero stream proxy worker, exactly like
 *     Vidsrc / VidMovies / VidFlix — the client never sees a raw third-party host
 *     (the CSP only allows our worker in media-src).
 *
 * A scraper that returns nothing simply contributes no rows.
 */

import { env } from '$env/dynamic/private';
import { fetchServers, fetchSources, nxshaConfigured, scraperId, type NxshaSource } from '$lib/server/nxsha/client';
import { workerProxyUrl } from '$lib/server/stream/worker-url';
import type { AdapterResult, ProviderAdapter, ResolverContext } from './types';

/** scraper id → Mavero display name (the API only ever sees the id). */
export const NXSHA_NAMES: Record<string, string> = {
  nitro: 'VidNitro',
  castle: 'VidCast',
  streamflix: 'VidFX',
  purstream: 'VidPure',
  vixolity: 'VidVix',
  awsind: 'VidAws',
  bdxs: 'VidBlue',
  stvv: 'VidStv',
  ophim: 'VidOph',
  zoko: 'VidZoko',
  'em-8': 'VidHindi',
  mahalala: 'VidMaha',
  watchout: 'VidBill',
  // Needs a per-user Febbox cookie; enabled with that feature.
  'showbox-online': 'Febbox',
};

/** Scrapers that require a user-supplied cookie — hidden until it exists. */
const COOKIE_GATED = new Set(['showbox-online']);

const PER_SCRAPER_BUDGET_MS = 3_000;
const MAX_SCRAPERS = 6;

function imdbFrom(context: ResolverContext): string | null {
  const ids = context.identifiers as unknown as { imdbId?: string | null };
  const id = ids?.imdbId ?? null;
  return typeof id === 'string' && /^tt\d+$/.test(id) ? id : null;
}

function protocolFor(source: NxshaSource): 'hls' | 'mp4' {
  const type = (source.type ?? '').toLowerCase();
  if (type.includes('m3u8') || /\.m3u8(\?|$)/i.test(source.url)) return 'hls';
  return 'mp4';
}

function qualityOf(source: NxshaSource): string {
  return (source.quality ?? source.label ?? 'Auto').slice(0, 24);
}

async function withBudget<T>(work: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([work, new Promise<null>((resolve) => setTimeout(() => resolve(null), ms))]);
}

export const nxshaAdapter: ProviderAdapter = {
  integrationType: 'direct',
  adapterId: 'nxsha',

  async resolve(context: ResolverContext): Promise<AdapterResult | null> {
    if (!nxshaConfigured()) {
      console.info('[nxsha] skip: NXSHA_KEY not set (or NXSHA_ENABLED=0)');
      return null;
    }

    const tmdbId = context.identifiers?.tmdbId;
    if (!tmdbId) return null;

    const isSeries = context.request.mediaType !== 'movie';
    const type = isSeries ? 'tv' : 'movie';
    const imdbId = imdbFrom(context);

    const servers = await withBudget(
      fetchServers({ type, tmdbId, season: context.request.season, episode: context.request.episode }),
      4_000,
    );
    if (!servers || servers.length === 0) {
      console.info('[nxsha] no servers for', type, tmdbId);
      return null;
    }
    console.info('[nxsha] servers:', servers.length, 'for', type, tmdbId);

    // Only web-capable scrapers, never cookie-gated ones (no cookie feature yet).
    // 2026-12-03 — the API field is `scraper`, not `provider` (verified from a
    // live sample: {"scraper":"nitro","web_support":true,"status":"online"}).
    const usable = servers
      .filter((entry) => entry.web_support !== false)
      .filter((entry) => (entry.status ?? 'online') === 'online')
      .filter((entry) => {
        const id = scraperId(entry);
        return id !== null && !COOKIE_GATED.has(id) && NXSHA_NAMES[id] !== undefined;
      })
      .slice(0, MAX_SCRAPERS);

    if (usable.length === 0) {
      console.info('[nxsha] no web-capable scrapers (after filters)');
      return null;
    }

    const results = await Promise.all(
      usable.map(async (entry) => {
        const id = scraperId(entry) as string;
        const sources = await withBudget(
          fetchSources({ type, tmdbId, imdbId, provider: id, season: context.request.season, episode: context.request.episode }),
          PER_SCRAPER_BUDGET_MS,
        );
        console.info('[nxsha]', id, 'sources:', (sources ?? []).length);
        return { provider: id, sources: sources ?? [] };
      }),
    );

    const rows: Array<{ url: string; label: string; server: string; protocol: 'hls' | 'mp4' }> = [];
    for (const result of results) {
      const serverName = NXSHA_NAMES[result.provider];
      for (const source of result.sources) {
        // Embed sources are iframes — the web player cannot play them.
        if (source.isEmbed === true) continue;
        // 2026-12-03 — log the HOST only (never the full URL): the worker needs a
        // per-host referer, and some scrapers' CDNs 403 without their own origin.
        try {
          console.info('[nxsha] host', serverName, new URL(source.url).hostname);
        } catch {
          /* malformed url — the row is still pushed and will fail visibly */
        }
        rows.push({
          url: workerProxyUrl(source.url),
          label: qualityOf(source),
          server: serverName,
          protocol: protocolFor(source),
        });
      }
    }

    if (rows.length === 0) {
      console.info('[nxsha] no playable rows (embeds/empty) for', type, tmdbId);
      return null;
    }
    console.info('[nxsha] rows:', rows.length, 'groups:', new Set(rows.map((row) => row.server)).size);

    return {
      type: 'direct',
      url: rows[0].url,
      protocol: rows[0].protocol,
      metadata: {
        providerName: context.config?.provider?.name ?? 'DirectStream',
        sourceName: context.config?.source?.name ?? 'Nxsha',
        protocol: rows[0].protocol,
        servers: rows,
      },
    };
  },
};

/** Kept for the settings UI that will ship with the Febbox cookie feature. */
export function nxshaNeedsCookie(provider: string): boolean {
  return COOKIE_GATED.has(provider);
}

export function nxshaEnvReady(): boolean {
  return Boolean((env.NXSHA_KEY ?? '').trim());
}
