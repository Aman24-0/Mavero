/**
 * Watch route — FORCED-SOURCE canonical PATH form:
 *   /watch/[type]/[id]/[season]/[episode]/[source]
 *
 * The owner's source-code URL contract (2026-12-25) for TV / anime episodes:
 *
 *   /watch/tv-show/224377/1/2/ts   → S1E2 starting from Tungsten
 *   /watch/anime-series/30984/2/1/mt → S2E1 starting from Methane
 *
 * The first two tail segments are SEASON and EPISODE (strictly validated by
 * the shared loader — invalid segments are a 404, unchanged); the FINAL
 * segment is the SOURCE CODE. A known code (ts/pt/ds/mt/vb/ne/cp/cb) is
 * resolved to `preferredSource` and the player STARTS from exactly that
 * source; an unknown code is silently IGNORED (treated as no code) — never
 * a 404.
 *
 * All logic lives in ../../../watch-loader.ts — the same loader serves the
 * other watch shapes, so behaviour (adult gate, parallel fetches, season
 * resolution, redirects, return shape) is identical across all of them.
 */
import type { PageServerLoad } from './$types';
import { loadWatchPage } from '../../../watch-loader';

export const load: PageServerLoad = async (event) =>
  loadWatchPage(event, 'path', { sourceCode: event.params.source });
