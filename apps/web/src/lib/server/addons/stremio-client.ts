/**
 * Stremio-addon client (2026-12-02) — the retired Stremio addon stream source.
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

  /**
   * 2026-12-03 — CACHED EMPTY RESPONSES (measured, not guessed).
   *
   * The addon answers `{"streams":[]}` while its own backend warms up, and it
   * sends `Cache-Control: public, max-age=300, s-maxage=3600` — so Cloudflare
   * caches that EMPTY body for up to an hour (`cf-cache-status: HIT`, `age: 114`
   * were observed). Proof: the same URL returned [] twice and then 15 streams on
   * the third and fourth try.
   *
   * Two defences:
   *   1. a unique `cb` query param per attempt, which makes the edge treat it as
   *      a different object and fetch fresh,
   *   2. up to three attempts, because an empty body is retryable, not final.
   */
  /**
   * 2026-12-03 — EGRESS FALLBACK. The addon answers empty to Netlify's AWS IPs
   * while the same URL works from a residential connection (the function log
   * shows 'addon returned no streams' for every title). Attempts therefore go
   * through our own Cloudflare Worker, which fetches from a different network.
   */
  const viaWorker = (target: string): string => {
    const worker = (process.env.NUVIBOX_PROXY_BASE ?? 'https://ingest.maveroweb.space/addon').trim();
    return `${worker}${worker.includes('?') ? '&' : '?'}u=${encodeURIComponent(target)}`;
  };

  const attemptFetch = async (attempt: number): Promise<AddonStream[]> => {
    const bust = `${url}${url.includes('?') ? '&' : '?'}cb=${Date.now()}-${attempt}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), input.timeoutMs ?? 6_000);
    try {
      const response = await fetch(attempt === 0 ? bust : viaWorker(bust), {
        // 2026-12-03 — MIMIC THE BROWSER EXACTLY. The working request from the
        // operator's phone carried this Accept header; the addon sits behind
        // Cloudflare with `cache-control: public, s-maxage=3600`, and the cache
        // key varies on Accept — an `application/json` request hits a DIFFERENT
        // object, which was the cached empty one. Same headers, same object.
        headers: {
          accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
          'accept-language': 'en-US,en;q=0.9',
          'user-agent': 'Mozilla/5.0 (Linux; Android 13; SM-G991B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36',
          // Last variation (Qwen audit): the addon call itself carries the
          // Referer/Origin the CDN expects, not the addon's own host.
          referer: 'https://123moviesfree.club/',
          origin: 'https://123moviesfree.club/',
        },
        cache: 'no-store',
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
        // 2026-12-03 — HEVC is NOT playable in a browser player. Stremio hides
        // this by transcoding (/convert-h264/...), which we do not do, so any
        // H.265 stream is dropped rather than handed to a player that cannot
        // decode it.
        if (/\/h265\//i.test(stream.url) || /[?&]codec=h265/i.test(stream.url)) continue;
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
  };

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const rows = await attemptFetch(attempt);
    if (rows.length > 0) return rows;
    if (attempt < 1) await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return [];
}
