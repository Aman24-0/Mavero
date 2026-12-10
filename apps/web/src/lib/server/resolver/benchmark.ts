/**
 * DirectStream benchmark — measures the REAL production resolve path.
 *
 * Why this exists: the adapter budgets in vidsrc-scrape.ts (2.5s default,
 * 4.5s nxsha) and the player's hung-stream watchdog were tuned by hand. This
 * module runs the actual resolver against a fixed set of titles and reports,
 * per run:
 *
 *   - totalMs          — wall clock for the whole resolve
 *   - adapterTimings   — per-adapter elapsed ms (the resolver's own fuel gauge)
 *   - servers          — every URL the resolver surfaced, with a cheap
 *                        playability check (dead URLs are the silent killer:
 *                        they resolve fine and then hang the player)
 *   - outcome          — ok | empty | timeout | error
 *
 * It deliberately calls the SAME resolveSource() the public endpoint uses, so
 * the numbers include budgets, caching and the fan-out exactly as a real user
 * would experience them. Nothing here is simulated.
 */

import { resolveSource } from './service';
import { lastAdapterTimings } from './vidsrc-scrape';
import { preflightUrl } from './preflight';

export type BenchmarkTitle = {
  key: string;
  label: string;
  contentId: string;
  mediaType: 'movie' | 'series';
  season?: number;
  episode?: number;
};

/**
 * A fixed, comparable set: popular + older for each media class, so an adapter
 * that only works for new/popular content is visible.
 * Anime is TMDB TV (the resolver normalises anime → series).
 */
export const BENCHMARK_TITLES: BenchmarkTitle[] = [
  { key: 'movie-popular', label: 'Movie · popular — Dune: Part Two', contentId: 'movie-693134', mediaType: 'movie' },
  { key: 'movie-classic', label: 'Movie · older — The Shawshank Redemption', contentId: 'movie-278', mediaType: 'movie' },
  { key: 'series-popular', label: 'Series · S1E1 — Breaking Bad', contentId: 'series-1396', mediaType: 'series', season: 1, episode: 1 },
  { key: 'series-drama', label: 'Series · S1E1 — Game of Thrones', contentId: 'series-1399', mediaType: 'series', season: 1, episode: 1 },
  { key: 'anime-popular', label: 'Anime · S1E1 — Attack on Titan', contentId: 'series-1429', mediaType: 'series', season: 1, episode: 1 },
  { key: 'anime-classic', label: 'Anime · S1E1 — Death Note', contentId: 'series-13916', mediaType: 'series', season: 1, episode: 1 },
];

export type BenchmarkServer = {
  type: string;
  host: string;
  playable: boolean;
  checkMs: number;
};

export type BenchmarkMeasurement = {
  titleKey: string;
  titleLabel: string;
  outcome: 'ok' | 'empty' | 'timeout' | 'error';
  totalMs: number;
  adapterTimings: Record<string, number>;
  servers: BenchmarkServer[];
  errorCode: string | null;
  ranAt: string;
};

/** Host only — never log or store a full playback URL (it can carry tokens). */
function safeHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return 'invalid-url';
  }
}

type ResolverClientLike = Parameters<typeof resolveSource>[0];

/**
 * Runs ONE title. Kept to a single title per call so each HTTP request stays
 * inside the serverless time budget (the resolver deadline is capped here at
 * 8s, below Netlify's ~10s kill).
 */
export async function runBenchmarkTitle(
  client: ResolverClientLike,
  directStreamSourceId: string,
  title: BenchmarkTitle,
  deadlineMs = 8_000,
): Promise<BenchmarkMeasurement> {
  const startedAt = Date.now();
  let outcome: BenchmarkMeasurement['outcome'] = 'ok';
  let errorCode: string | null = null;
  let servers: BenchmarkServer[] = [];
  let adapterTimings: Record<string, number> = {};

  try {
    const result = await resolveSource(
      client,
      {
        sourceId: directStreamSourceId,
        contentId: title.contentId,
        mediaType: title.mediaType,
        ...(title.season !== undefined ? { season: title.season, episode: title.episode } : {}),
      },
      { deadlineMs },
    );

    // The resolver publishes per-adapter timings on every fan-out.
    adapterTimings = { ...lastAdapterTimings };

    const urls = [result.url, ...(result.qualities ?? []).map((quality) => quality.url)]
      .filter((value): value is string => typeof value === 'string' && value.length > 0);

    if (urls.length === 0) {
      outcome = 'empty';
    } else {
      // Cheap playability check per surfaced URL (bounded: at most 6).
      servers = await Promise.all(
        urls.slice(0, 6).map(async (url) => {
          const checkStarted = Date.now();
          let playable = false;
          try {
            playable = await preflightUrl(url);
          } catch {
            playable = false;
          }
          return {
            type: result.type,
            host: safeHost(url),
            playable,
            checkMs: Date.now() - checkStarted,
          };
        }),
      );
      if (servers.every((server) => !server.playable)) outcome = 'empty';
    }
  } catch (error) {
    adapterTimings = { ...lastAdapterTimings };
    const code = (error as { code?: unknown })?.code;
    errorCode = typeof code === 'string' ? code : null;
    outcome = errorCode === 'RESOLUTION_TIMEOUT' ? 'timeout' : 'error';
  }

  return {
    titleKey: title.key,
    titleLabel: title.label,
    outcome,
    totalMs: Date.now() - startedAt,
    adapterTimings,
    servers,
    errorCode,
    ranAt: new Date().toISOString(),
  };
}
