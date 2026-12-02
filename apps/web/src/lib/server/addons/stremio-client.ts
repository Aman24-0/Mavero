/**
 * Stremio-addon client (2026-12-02) — the VidBox source.
 *
 * Protocol (what Stremio itself does):
 *   GET <base>/manifest.json
 *   GET <base>/stream/<movie|series>/<id>.json      id = tt0133093 | tt0903747:1:1
 *   → { streams: [ { url, name, title, behaviorHints } ] }
 *
 * IMPORTANT — the configuration lives in the PATH and contains LITERAL `|`
 * characters. Percent-encoding them (`%7C`) makes the addon fail to parse its own
 * config and answer `{"streams":[]}`, which is exactly why Mavero saw no sources
 * while Stremio worked. We therefore build the path by hand and never encode it.
 *
 * The streams this addon returns are `notWebReady` (they need a Referer/Origin),
 * so every URL is routed through our own proxy before it reaches the player.
 */

export type AddonStream = {
  url: string;
  name: string;
  title: string;
  language: string;
  quality: string;
  bitrate: string | null;
  size: string | null;
  subLabel: string | null;
  notWebReady: boolean;
};

const QUALITY_RE = /\b(2160p|4K|1440p|1080p|720p|480p|360p|240p)\b/i;

function clean(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

/**
 * Parses the addon's `title` line, e.g.
 *   "1080p HD • Hindi • Sub: Eng\n3.08mbps • 2.94GB • Nuvibox"
 * The first line carries quality/language/subtitle, the second bitrate/size.
 */
export function parseStreamMeta(title: string): {
  quality: string;
  language: string;
  subLabel: string | null;
  bitrate: string | null;
  size: string | null;
} {
  const [first = '', second = ''] = title.split('\n');
  const parts = first.split('•').map((part) => clean(part)).filter(Boolean);

  const quality = parts.find((part) => QUALITY_RE.test(part)) ?? parts[0] ?? 'Auto';
  const subLabel = parts.find((part) => /^sub\b/i.test(part)) ?? null;
  const language =
    parts.find((part) => part !== quality && !/^sub\b/i.test(part) && !QUALITY_RE.test(part)) ?? 'Default';

  const stats = second.split('•').map((part) => clean(part)).filter(Boolean);
  const bitrate = stats.find((part) => /bps/i.test(part)) ?? null;
  const size = stats.find((part) => /\b(GB|MB|TB)\b/i.test(part)) ?? null;

  return { quality, language, subLabel, bitrate, size };
}

/** Builds the stream endpoint without ever encoding the `|` path separators. */
export function buildStreamUrl(base: string, mediaType: 'movie' | 'series', imdbId: string, season?: number, episode?: number): string {
  const root = base.replace(/\/+$/, '');
  const id = mediaType === 'movie' ? imdbId : `${imdbId}:${season ?? 1}:${episode ?? 1}`;
  return `${root}/stream/${mediaType}/${id}.json`;
}

/** Fetches and normalises the addon's stream list. Never throws. */
export async function fetchAddonStreams(input: {
  base: string;
  mediaType: 'movie' | 'series';
  imdbId: string;
  season?: number;
  episode?: number;
  timeoutMs?: number;
}): Promise<AddonStream[]> {
  const url = buildStreamUrl(input.base, input.mediaType, input.imdbId, input.season, input.episode);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), input.timeoutMs ?? 6_000);
  try {
    const response = await fetch(url, {
      headers: { accept: 'application/json', 'user-agent': 'Mozilla/5.0 (compatible; Mavero/1.0)' },
      signal: controller.signal,
    });
    if (!response.ok) return [];
    const payload = (await response.json()) as {
      streams?: Array<{ url?: string; name?: string; title?: string; behaviorHints?: { notWebReady?: boolean } }>;
    };
    const rows: AddonStream[] = [];
    for (const stream of payload.streams ?? []) {
      // Torrent / external / YouTube entries are not playable in a web player.
      if (!stream.url || !/^https?:\/\//i.test(stream.url)) continue;
      const meta = parseStreamMeta(stream.title ?? stream.name ?? '');
      rows.push({
        url: stream.url,
        name: stream.name ?? '',
        title: stream.title ?? '',
        ...meta,
        notWebReady: stream.behaviorHints?.notWebReady === true,
      });
    }
    return rows;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}
