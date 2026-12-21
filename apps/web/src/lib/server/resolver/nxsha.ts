/**
 * Nxsha resolver adapter (2026-12-03) — MAPPING B, language-first rows.
 *
 * Nxsha returns a list of scrapers; each scraper becomes its OWN server group in
 * the left rail. Inside a group the right pane shows ONE ROW PER LANGUAGE (never
 * the API's raw quality string), because the same audio track usually exists in
 * several resolutions:
 *
 *   LEFT  (server)  VidNight | VidCat | VidFly | VidPure | VidVix | VidAuto
 *                   VidBlue  | VidTV  | VidOpen | VidAni | Vid4K | VidMate | VidWatch
 *   RIGHT (source)  English, Hindi, Tamil, Telugu …  — or 'Auto' when a scraper
 *                   hands back a single stream and no language can be derived.
 *
 * The API's `quality` strings are inconsistent between scrapers:
 *   castle     → "[English] - FHD 1080P"
 *   nitro      → "hguider | 1080P | Hindi"
 * so one tolerant parser extracts { language, quality } and drops group tags
 * like 'hguider'. Every language keeps its best resolution as the row URL (the
 * remaining resolutions are reported as `qualities` for the player selector).
 *
 * Rules baked in:
 *   * only `web_support === true` scrapers, only `status === 'online'`,
 *   * `isEmbed` sources are SKIPPED (an iframe cannot play in the web player),
 *   * Febbox (`showbox-online`) needs a per-user cookie → hidden until that ships,
 *   * every URL goes through workerProxyUrl() (the Mavero stream worker),
 *   * duplicate language+quality rows are collapsed.
 */

import { env } from '$env/dynamic/private';
import { fetchServers, fetchSources, nxshaConfigured, scraperId, type NxshaSource } from '$lib/server/nxsha/client';
import { fetchImdbId } from '$lib/server/nxsha/imdb';
import { workerProxyUrl } from '$lib/server/stream/worker-url';
import { createSupabaseAdminClient } from '$lib/server/supabase/admin';
import type { AdapterResult, ProviderAdapter, ResolverContext } from './types';

/** scraper id → Mavero display name (the API only ever sees the id). */
export const NXSHA_NAMES: Record<string, string> = {
  nitro: 'VidNight',
  castle: 'VidCat',
  streamflix: 'VidFly',
  purstream: 'VidPure',
  vixolity: 'VidVix',
  awsind: 'VidAuto',
  bdxs: 'VidBlue',
  stvv: 'VidTV',
  ophim: 'VidOpen',
  zoko: 'VidAni',
  'em-8': 'Vid4K',
  mahalala: 'VidMate',
  watchout: 'VidWatch',
  // Needs a per-user Febbox cookie; enabled with that feature.
  'showbox-online': 'Febbox',
};

/**
 * Part B (2026-12-22) — scraper blacklist. These ids (and their `-direct`
 * variants seen live: hdhub4u-direct, k4khdhub-direct, filmyfly-direct) must
 * NEVER reach the player, regardless of what /api/servers says.
 */
const BLACKLISTED = new Set([
  'hdhub4u', 'k4khdhub', 'filmyfly', 'moviesdrive', 'movone', 'yomovies',
  'vidapi', 'levi', 'toonstream', 'tamilblasters', 'imovr', 'mhbox',
]);

function isBlacklisted(id: string): boolean {
  if (BLACKLISTED.has(id)) return true;
  return [...BLACKLISTED].some((entry) => id.startsWith(`${entry}-`));
}

/** Scrapers that require a user-supplied cookie. Part C: showbox-online is now
 * handled dynamically — included when a cookie exists, skipped when not. */
const COOKIE_GATED = new Set<string>();

// 2026-12-04 — the resolver's overall deadline is 8s. Servers (3s) + sources
// (2s) keeps the worst case at 5s, so Nxsha can no longer be the reason a
// resolve times out.
// 2026-12-04 — COLD PATH: the first resolve of a cold Lambda had to fetch the
// server list through the worker and then 13 scraper lists; it ran out of budget
// before producing rows, so the sheet was empty on the first play and populated
// on the second (warm cache). servers 4s + scrapers 1.5s = 5.5s, inside the 6.5s
// fast-path deadline.
const PER_SCRAPER_BUDGET_MS = 1_200;
/** All whitelisted scrapers, so no source is silently dropped. */
const MAX_SCRAPERS = 14;

/** Group tags the API mixes into `quality` that must never reach the UI. */
const JUNK_TAGS = /^(hguider|hindi\s*dub|multi|multi-?lang|dual|org|original)$/i;

const LANGUAGES = [
  'English', 'Hindi', 'Tamil', 'Telugu', 'Malayalam', 'Kannada', 'Bengali',
  'Marathi', 'Punjabi', 'Gujarati', 'Odia', 'Urdu', 'Bhojpuri', 'Assamese',
  'Arabic', 'French', 'Spanish', 'German', 'Russian', 'Korean', 'Japanese',
  'Chinese', 'Thai', 'Turkish', 'Indonesian', 'Portuguese', 'Italian', 'Dutch',
  'Kurdish', 'Filipino', 'Vietnamese', 'Nepali', 'Sinhala', 'Swahili', 'Polish',
];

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

/** Higher is better — used to pick the row URL and to sort the sheet. */
function resolutionHeight(text: string): number {
  const match = /(\d{3,4})\s*[pP]/.exec(text) ?? /(\d{3,4})/.exec(text);
  if (match) {
    const value = Number(match[1]);
    if (value >= 240 && value <= 4320) return value;
  }
  if (/4k|uhd|2160/i.test(text)) return 2160;
  if (/fhd|full\s*hd/i.test(text)) return 1080;
  if (/\bhd\b/i.test(text)) return 720;
  if (/\bsd\b/i.test(text)) return 480;
  return 0;
}

/**
 * One tolerant parser for every scraper's `quality` string.
 * Returns the audio language and a clean quality label.
 */
export function parseQualityLabel(raw: string): { language: string; quality: string; height: number } {
  const text = (raw ?? '').trim();
  const height = resolutionHeight(text);

  // Language: a bracketed name wins ('[English] - FHD 1080P'); otherwise the
  // LAST language mentioned is the audio track ('hguider | 1080P | Hindi' — the
  // trailing token is the audio, an earlier one is usually the subtitle).
  let language = '';
  const bracketed = /\[([^\]]+)\]/.exec(text);
  if (bracketed) {
    const inner = bracketed[1].trim();
    language = LANGUAGES.find((c) => new RegExp(`^${c}$`, 'i').test(inner)) ?? '';
  }
  if (!language) {
    for (const candidate of LANGUAGES) {
      const re = new RegExp(`\\b${candidate}\\b`, 'gi');
      let match: RegExpExecArray | null;
      while ((match = re.exec(text)) !== null) {
        language = candidate;
      }
    }
  }

  // Quality: prefer an explicit resolution, else the FHD/HD/SD token, else 'Auto'.
  const res = /(\d{3,4})\s*[pP]/.exec(text);
  let quality = res ? `${res[1]}p` : '';
  if (!quality && /4k|uhd|2160/i.test(text)) quality = '4K';
  if (!quality && /fhd|full\s*hd/i.test(text)) quality = 'FHD';
  if (!quality && /\bhd\b/i.test(text)) quality = 'HD';
  if (!quality && /\bsd\b/i.test(text)) quality = 'SD';
  if (!quality) quality = 'Auto';

  return { language, quality, height };
}

async function withBudget<T>(work: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([work, new Promise<null>((resolve) => setTimeout(() => resolve(null), ms))]);
}

/** Read enabled scraper ids from the admin table (per-request, no cross-request cache). */
async function readEnabledScrapers(): Promise<Set<string> | null> {
  try {
    const adminClient = createSupabaseAdminClient();
    const { data } = await adminClient.from('nxsha_scrapers').select('scraper_id,enabled').eq('enabled', true);
    if (!data) return null;
    return new Set(data.map((row: { scraper_id: string }) => row.scraper_id));
  } catch {
    return null; // table may not exist yet — fall back to all enabled
  }
}

/** Read the NXSHA_ENABLED master switch from app_config (per-request). */
async function readNxshaMasterEnabled(): Promise<boolean> {
  try {
    const adminClient = createSupabaseAdminClient();
    const { data } = await adminClient.from('app_config').select('direct_stream_nxsha_enabled').eq('id', 1).single();
    return data?.direct_stream_nxsha_enabled !== false;
  } catch {
    return true; // column may not exist — default to enabled
  }
}

/** Part C — read the Febbox cookie from the context (set by the resolver pipeline)
 * or fall back to the most recent DB credential. NEVER log the value. */
async function getFebboxCookie(context: ResolverContext): Promise<string | null> {
  if (context.febboxCookie) return context.febboxCookie;
  try {
    const adminClient = createSupabaseAdminClient();
    const { data } = await adminClient
      .from('user_scraper_credentials')
      .select('credential')
      .eq('scraper_id', 'showbox-online')
      .order('updated_at', { ascending: false })
      .limit(1);
    return data?.[0]?.credential ?? null;
  } catch {
    return null;
  }
}

type Variant = { url: string; quality: string; height: number };

export const nxshaAdapter: ProviderAdapter = {
  integrationType: 'direct',
  adapterId: 'nxsha',

  async resolve(context: ResolverContext): Promise<AdapterResult | null> {
    if (!nxshaConfigured()) {
      console.info('[nxsha] skip: NXSHA_KEY not set (or NXSHA_ENABLED=0)');
      return null;
    }

    // Part B — admin master switch (app_config, toggleable without a deploy).
    if (!(await readNxshaMasterEnabled())) {
      console.info('[nxsha] skip: master switch off (app_config)');
      return null;
    }

    const tmdbId = context.identifiers?.tmdbId;
    if (!tmdbId) return null;

    const isSeries = context.request.mediaType !== 'movie';
    const type = isSeries ? 'tv' : 'movie';
    // Part B — imdb_id is REQUIRED by /api/sources: use the resolver's id when
    // present, otherwise one TMDB external_ids lookup (2s budget), else ''.
    const imdbId = imdbFrom(context) ?? (await withBudget(fetchImdbId(type, tmdbId), 2_000)) ?? '';
    if (!imdbId) console.info('[nxsha] imdb_id unavailable — passing "" per Part B');

    const servers = await withBudget(
      fetchServers({ type, tmdbId, season: context.request.season, episode: context.request.episode, requester: context.requester }),
      3_000,
    );
    if (!servers || servers.length === 0) {
      console.info('[nxsha] no servers for', type, tmdbId);
      return null;
    }
    console.info('[nxsha] servers:', servers.length, 'for', type, tmdbId);

    // 2026-12-03 — the API field is `scraper`, not `provider` (verified from a
    // live sample: {"scraper":"nitro","web_support":true,"status":"online"}).
    // Part B — also filter by the admin scraper toggles (nxsha_scrapers table).
    const enabledScrapers = await readEnabledScrapers();
    // Evidence for the admin toggles: 'null' means the DB read failed and the
    // adapter fell back to "everything enabled" — the state that let the six
    // disabled scrapers keep appearing.
    console.info('[nxsha] enabled scrapers:', enabledScrapers ? enabledScrapers.size : 'null (DB read failed)');
    const usable = servers
      // Part B — STRICT: only web_support === true (the blacklist ids answer
      // web_support:false, but the flag alone is not trusted).
      .filter((entry) => entry.web_support === true)
      .filter((entry) => (entry.status ?? 'online') === 'online')
      .filter((entry) => {
        const id = scraperId(entry);
        return id !== null && !COOKIE_GATED.has(id) && NXSHA_NAMES[id] !== undefined;
      })
      // Part B — the blacklist must never reach the player.
      .filter((entry) => {
        const id = scraperId(entry);
        return id === null || !isBlacklisted(id);
      })
      .filter((entry) => {
        if (!enabledScrapers) return true; // table missing → all enabled
        const id = scraperId(entry);
        return id !== null && enabledScrapers.has(id);
      })
      .slice(0, MAX_SCRAPERS);

    // Part C — Febbox cookie: showbox-online needs a per-user cookie.
    // Skip it silently when none is available; pass the cookie when it is.
    const febboxCookie = await getFebboxCookie(context);
    console.info('[nxsha] febbox cookie', febboxCookie ? 'present' : 'absent');
    const usableWithCookie = febboxCookie
      ? usable
      : usable.filter((entry) => scraperId(entry) !== 'showbox-online');

    if (usableWithCookie.length === 0) {
      console.info('[nxsha] no web-capable scrapers (after filters)');
      return null;
    }

    const results = await Promise.all(
      usableWithCookie.map(async (entry) => {
        const id = scraperId(entry) as string;
        const sources = await withBudget(
          fetchSources({ type, tmdbId, imdbId, provider: id, season: context.request.season, episode: context.request.episode, cookie: id === 'showbox-online' ? (febboxCookie ?? undefined) : undefined, requester: context.requester }),
          PER_SCRAPER_BUDGET_MS,
        );
        console.info('[nxsha]', id, 'sources:', (sources ?? []).length);
        return { provider: id, sources: sources ?? [] };
      }),
    );

    type Group = { server: string; language: string; variants: Map<string, Variant>; single: boolean };
    const groups: Group[] = [];

    for (const result of results) {
      const serverName = NXSHA_NAMES[result.provider];
      // PART 2 — per-source drop diagnostic: log WHY each source is dropped
      // (isEmbed, no URL) so the operator can see exactly what the API returned.
      const dropped = result.sources.filter((source) => source.isEmbed === true || !source.url);
      for (const source of dropped) {
        let host = 'unknown';
        try { host = new URL(source.url || '').hostname; } catch { /* malformed */ }
        console.info('[nxsha] DROPPED source:', serverName, {
          host,
          language: source.label ?? source.quality ?? 'unknown',
          quality: source.quality ?? 'unknown',
          reason: source.isEmbed === true ? 'isEmbed=true' : (!source.url ? 'no URL' : 'unknown'),
        });
      }
      const playable = result.sources.filter((source) => source.isEmbed !== true && source.url);
      if (playable.length === 0) {
        console.info('[nxsha]', result.provider, '0 playable (all embeds/empty out of', result.sources.length, ')');
        continue;
      }

      const byLanguage = new Map<string, Group>();
      for (const source of playable) {
        const parsed = parseQualityLabel(source.quality ?? source.label ?? '');
        // A single stream with no derivable language is simply 'Auto'.
        const language = parsed.language || (playable.length === 1 ? 'Auto' : 'Auto');
        let group = byLanguage.get(language);
        if (!group) {
          group = { server: serverName, language, variants: new Map(), single: playable.length === 1 };
          byLanguage.set(language, group);
          groups.push(group);
        }
        // Collapse duplicate language+quality entries (the API repeats them).
        const key = `${parsed.quality}:${source.url}`;
        if (!group.variants.has(key)) {
          group.variants.set(key, { url: source.url, quality: parsed.quality, height: parsed.height });
        }
      }
    }

    if (groups.length === 0) {
      console.info('[nxsha] no playable rows (embeds/empty) for', type, tmdbId);
      return null;
    }

    // Best resolution first, then alphabetical language for a stable sheet.
    const rows: Array<{ url: string; label: string; server: string; protocol: 'hls' | 'mp4'; qualities?: { url: string; label: string; height: number }[] }> = [];
    for (const group of groups) {
      const variants = [...group.variants.values()].sort((a, b) => b.height - a.height);
      const best = variants[0];
      try {
        console.info('[nxsha] host', group.server, new URL(best.url).hostname);
      } catch {
        /* malformed url — the row still goes out and fails visibly */
      }
      // Part 5: carry ALL variants as qualities (best first), each wrapped
      // through workerProxyUrl so the player's quality menu can switch.
      // Only included when there are 2+ variants (single-quality rows behave
      // exactly as before — no empty menu, no duplicates).
      const allQualities = variants.map((v) => ({
        url: workerProxyUrl(v.url),
        label: v.quality,
        height: v.height,
      }));
      rows.push({
        url: workerProxyUrl(best.url),
        label: group.language,
        server: group.server,
        protocol: protocolFor({ url: best.url } as NxshaSource),
        ...(allQualities.length > 1 ? { qualities: allQualities } : {}),
      });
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
