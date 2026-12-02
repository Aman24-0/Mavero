/**
 * VidBox — the Stremio-addon source (2026-12-02).
 *
 * Lives in its OWN file: the other adapters each own a file, and the addon
 * protocol is different enough (path-embedded config, notWebReady URLs) that
 * folding it into vidsrc-scrape.ts would make both harder to reason about. The
 * fan-out only gets ONE registration line.
 *
 * MAPPING (product requirement):
 *   server = 'VidBox'                      → the LEFT rail group in the sheet
 *   label  = `${language} · ${quality}`    → the RIGHT-pane row title, so the
 *            language leads and the quality stays visible. One row per addon
 *            stream (the addon returns a separate URL for every
 *            language × quality pair — verified: 15 streams, 15 unique URLs).
 *
 * The addon marks every stream `notWebReady` (the CDN wants a Referer/Origin),
 * so each URL is wrapped through /api/playback/addon-proxy before it reaches the
 * player; the raw CDN URL never goes to the browser.
 *
 * Dark by default: with no NUVIBOX_MANIFEST_URL the adapter returns null before
 * any network call, exactly like a disabled source. Every bail-out logs ONE line
 * with the reason — a silently missing source is impossible to debug otherwise.
 */

import { env } from '$env/dynamic/private';
import { fetchAddonStreams } from '$lib/server/addons/stremio-client';
import type { AdapterResult, ProviderAdapter, ResolverContext } from './types';

const PROXY_PATH = '/api/playback/addon-proxy';

function manifestBase(): string {
  return (env.NUVIBOX_MANIFEST_URL ?? '').trim();
}

/** Only our own proxy is ever handed to the player. */
function proxied(raw: string): string {
  return `${PROXY_PATH}?u=${encodeURIComponent(raw)}`;
}

function imdbIdFrom(context: ResolverContext): string | null {
  const identifiers = context.identifiers as unknown as { imdbId?: string | null; imdb?: string | null };
  const id = identifiers?.imdbId ?? identifiers?.imdb ?? null;
  return typeof id === 'string' && /^tt\d+$/.test(id) ? id : null;
}

export const vidboxAdapter: ProviderAdapter = {
  integrationType: 'direct',
  adapterId: 'vidbox-addon',

  async resolve(context: ResolverContext): Promise<AdapterResult | null> {
    const base = manifestBase();
    if (!base) {
      // A missing env is invisible otherwise — one line names it.
      console.info('[vidbox] skip: NUVIBOX_MANIFEST_URL is not set for this deployment');
      return null;
    }

    const imdbId = imdbIdFrom(context);
    if (!imdbId) {
      console.info('[vidbox] skip: no IMDb id for this title', JSON.stringify({ tmdb: context.identifiers?.tmdbId ?? null }));
      return null;
    }

    const isSeries = context.request.mediaType !== 'movie';
    const rows = await fetchAddonStreams({
      base,
      mediaType: isSeries ? 'series' : 'movie',
      imdbId,
      season: context.request.season,
      episode: context.request.episode,
      timeoutMs: 4_500,
    });

    // An empty list is a normal miss ("No sources found"), never an error.
    if (rows.length === 0) {
      console.info('[vidbox] addon returned no streams for', imdbId, isSeries ? `S${context.request.season}E${context.request.episode}` : 'movie');
      return null;
    }
    console.info('[vidbox] streams:', rows.length, 'for', imdbId);

    const servers = rows.map((row) => ({
      url: proxied(row.url),
      label: `${row.language} · ${row.quality}`,
      server: 'VidBox',
      protocol: 'mp4' as const,
    }));

    return {
      type: 'direct',
      url: servers[0].url,
      protocol: 'mp4',
      metadata: {
        providerName: context.config?.provider?.name ?? 'DirectStream',
        sourceName: context.config?.source?.name ?? 'VidBox',
        protocol: 'mp4',
        servers,
      },
    };
  },
};
