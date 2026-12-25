/**
 * Watch route — FORCED-SOURCE movie shape: /watch/[type]/[id]/[source]
 *
 * The owner's source-code URL contract (2026-12-25): the optional trailing
 * segment forces the player's INITIAL source —
 *
 *   /watch/movie/278/ds        → DirectStream
 *   /watch/anime-movie/123/mt  → Methane
 *   /watch/tv-show/1396/ts     → Tungsten (episodic type, no season/episode
 *                                path segments — resume semantics, code applies)
 *
 * The segment IS the source code (ts/pt/ds/mt/vb/ne/cp/cb). It is resolved
 * by the shared loader: a KNOWN code becomes `preferredSource` (the player
 * starts from exactly that source, falling through to the normal default
 * behaviour when it yields nothing); an UNKNOWN code is silently IGNORED
 * (treated as no code) — never a 404.
 *
 * All logic lives in ../watch-loader.ts (query-form semantics — the movie
 * canonical shape has no season/episode path segments).
 */
import type { PageServerLoad } from './$types';
import { loadWatchPage } from '../watch-loader';

export const load: PageServerLoad = async (event) =>
  loadWatchPage(event, 'query', { sourceCode: event.params.source });
