import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '$lib/server/supabase/database.types';
import { DEFAULT_SCRAPER_CONFIG, type ScraperConfig } from '$lib/server/vod/vidsrc-scraper';
import {
        DEFAULT_VIDMOVIES_CONFIG,
        normalizeVidMoviesBaseDomain,
        type VidMoviesConfig,
} from '$lib/server/vod/vidmovies-scraper';
import {
        DEFAULT_MOONFLIX_CONFIG,
        normalizeMoonflixApiDomain,
        type MoonflixConfig,
} from '$lib/server/vod/moonflix-scraper';
// Production-hardening round (2026-11): STALL protection. supabase-js has
// no socket-level timeout — a wedged connection kept the awaited read
// pending forever, and the layout load (which awaits this helper on EVERY
// request) never returned → the SvelteKit router waited indefinitely and
// the user saw an infinite spinner. The read is now raced against a 6s
// deadline; a stall degrades to the same all-null config as an error
// (the documented fail-safe contract below).
import { LOAD_READ_DEADLINE_MS, withDeadline } from '$lib/server/http/with-deadline';

/**
 * App-wide config read (the single-row `app_config` table). Currently only the
 * Telegram + Discord community links, shown in the footer and the Account menu.
 *
 * TOTAL + FAIL-SAFE: any read error or malformed value degrades to `null`, so
 * the footer/account sheet simply hide the missing icon(s) — a config read can
 * never break a page render.
 */
export type AppConfig = {
        telegramUrl: string | null;
        discordUrl: string | null;
        /**
         * 2026-11 round 36 — the LIVE TV INDIAN PROXY override
         * (app_config.livetv_indian_proxy_url, the Admin → Feature Control
         * field). When set it wins over the PUBLIC_INDIAN_PROXY_URL env var:
         * every Jio Live TV stream routes through this Indian-egress proxy
         * (indian-proxy/ in the repo root) instead of failing with the
         * geo-block's 451. Empty/invalid → null (the env fallback applies).
         */
        livetvIndianProxyUrl: string | null;
};

function cleanUrl(value: unknown): string | null {
        if (typeof value !== 'string') return null;
        const trimmed = value.trim();
        if (!trimmed) return null;
        try {
                const url = new URL(trimmed);
                if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
                return url.toString();
        } catch {
                return null;
        }
}

export async function getAppConfig(client: SupabaseClient<Database>): Promise<AppConfig> {
        const nullConfig = (): AppConfig => ({ telegramUrl: null, discordUrl: null, livetvIndianProxyUrl: null });
        try {
                // The read is mapped to the AppConfig shape FIRST, then raced
                // against the stall deadline with a typed AppConfig fallback —
                // a stall degrades to the exact same fail-safe value as an
                // error. The abandoned query still settles in the background;
                // its result is deliberately ignored.
                return await withDeadline(
                        (async () => {
                                const { data, error } = await client
                                        .from('app_config')
                                        .select('telegram_url, discord_url, livetv_indian_proxy_url')
                                        .eq('id', 1)
                                        .maybeSingle();
                                if (error || !data) return nullConfig();
                                return {
                                        telegramUrl: cleanUrl(data.telegram_url),
                                        discordUrl: cleanUrl(data.discord_url),
                                        livetvIndianProxyUrl: cleanUrl(data.livetv_indian_proxy_url)
                                };
                        })(),
                        LOAD_READ_DEADLINE_MS,
                        nullConfig
                );
        } catch {
                return nullConfig();
        }
}

/**
 * 2026-11 round 36 — the effective LIVE TV INDIAN PROXY base (admin-set
 * override from `app_config.livetv_indian_proxy_url`), or null when the
 * admin has not configured one (the caller then falls back to the
 * PUBLIC_INDIAN_PROXY_URL env var and, when both are unset, the Live TV
 * router fails Jio candidates fast with the honest setup message).
 */
export async function getLivetvIndianProxyUrl(client: SupabaseClient<Database>): Promise<string | null> {
        return (await getAppConfig(client)).livetvIndianProxyUrl;
}

/**
 * Reads the DirectStream scraper config from `app_config`. Falls back to
 * DEFAULT_SCRAPER_CONFIG on any read error or missing values — the scraper
 * is always usable (the admin can override the defaults at runtime).
 *
 * @returns `{ config: ScraperConfig, enabled: boolean }` — `enabled` is the
 *          global on/off toggle (app_config.scraper_enabled).
 */
export async function getScraperConfig(client: SupabaseClient<Database>): Promise<{ config: ScraperConfig; enabled: boolean }> {
        try {
                const { data, error } = await client
                        .from('app_config')
                        .select('scraper_vidsrc_embed_domain, scraper_vidsrc_cdn_domains, scraper_enabled')
                        .eq('id', 1)
                        .maybeSingle();
                if (error || !data) return { config: DEFAULT_SCRAPER_CONFIG, enabled: false };
                const embedDomain = typeof data.scraper_vidsrc_embed_domain === 'string' && data.scraper_vidsrc_embed_domain.trim()
                        ? data.scraper_vidsrc_embed_domain.trim()
                        : DEFAULT_SCRAPER_CONFIG.embedDomain;
                const cdnDomains = typeof data.scraper_vidsrc_cdn_domains === 'string' && data.scraper_vidsrc_cdn_domains.trim()
                        ? data.scraper_vidsrc_cdn_domains.split(',').map((d) => d.trim()).filter((d) => d.length > 0)
                        : DEFAULT_SCRAPER_CONFIG.cdnDomains;
                const enabled = data.scraper_enabled === true;
                return { config: { embedDomain, cdnDomains }, enabled };
        } catch {
                return { config: DEFAULT_SCRAPER_CONFIG, enabled: false };
        }
}

/**
 * 2026-11 round 50 — VidMovies (ski245raja MP4) config + enable toggle.
 * Reads `direct_stream_vidmovies_enabled`, `direct_stream_vidmovies_base_domain`
 * and `direct_stream_vidmovies_languages` (comma-separated) from `app_config`
 * id=1. Any read error, missing value or malformed domain → fall back to
 * `DEFAULT_VIDMOVIES_CONFIG` and `enabled = false` (the merge treats disabled
 * as "group absent", never an error).
 *
 * @returns `{ config: VidMoviesConfig, enabled: boolean }` so the adapter makes
 *          ONE DB call (the toggle gate + the config read share the same row).
 */
export async function getVidMoviesConfig(
        client: SupabaseClient<Database>,
): Promise<{ config: VidMoviesConfig; enabled: boolean }> {
        const fallback = { config: DEFAULT_VIDMOVIES_CONFIG, enabled: false };
        try {
                const { data, error } = await client
                        .from('app_config')
                        .select(
                                'direct_stream_vidmovies_enabled, direct_stream_vidmovies_base_domain, direct_stream_vidmovies_languages',
                        )
                        .eq('id', 1)
                        .maybeSingle();
                if (error || !data) return fallback;
                // The direct_stream_vidmovies_* columns are added by migration
                // 20261128000000_direct_stream_vidmovies.sql but are NOT in the
                // generated database.types.ts until supabase gen-types-typescript is
                // re-run. Cast to Record<string, unknown> (same pattern as the admin
                // page's app_config read) so the read never crashes when the types lag
                // behind the schema.
                const cfgAny = data as unknown as Record<string, unknown>;
                const enabled = cfgAny.direct_stream_vidmovies_enabled === true;
                // Normalise the base domain the way normalizeEmbedDomain() does
                // (strip trailing slash, require https://).
                let baseDomain = DEFAULT_VIDMOVIES_CONFIG.baseDomain;
                const rawDomain = typeof cfgAny.direct_stream_vidmovies_base_domain === 'string'
                        ? (cfgAny.direct_stream_vidmovies_base_domain as string).trim()
                        : '';
                if (rawDomain) {
                        try {
                                baseDomain = normalizeVidMoviesBaseDomain(rawDomain);
                        } catch {
                                baseDomain = DEFAULT_VIDMOVIES_CONFIG.baseDomain;
                        }
                }
                // Sanitise the language list: trim, drop empties, cap at 10, dedupe
                // case-insensitively (preserve the first-seen case).
                let languages = DEFAULT_VIDMOVIES_CONFIG.languages;
                const rawLangs = typeof cfgAny.direct_stream_vidmovies_languages === 'string'
                        ? (cfgAny.direct_stream_vidmovies_languages as string)
                        : '';
                if (rawLangs.trim()) {
                        const seen = new Set<string>();
                        const cleaned: string[] = [];
                        for (const part of rawLangs.split(',')) {
                                const trimmed = part.trim();
                                if (!trimmed) continue;
                                const key = trimmed.toLowerCase();
                                if (seen.has(key)) continue;
                                seen.add(key);
                                cleaned.push(trimmed);
                                if (cleaned.length >= 10) break;
                        }
                        if (cleaned.length > 0) languages = cleaned;
                }
                return { config: { baseDomain, languages }, enabled };
        } catch {
                return fallback;
        }
}

/**
 * 2026-11 round 51 — VidFlix (Moonflix API, direct HLS) config + enable toggle.
 * Reads `direct_stream_moonflix_enabled`, `direct_stream_moonflix_api_domain`
 * and `direct_stream_moonflix_backup_api_domain` from `app_config` id=1 in ONE
 * query (`.maybeSingle()`). Any read error, missing value or invalid domain →
 * fall back to `DEFAULT_MOONFLIX_CONFIG` with `enabled = false` (fail closed —
 * the merge treats disabled as "group absent", never an error).
 *
 * NOTE: the internal key is `moonflix`; the display name is `VidFlix`. The
 * `vidbox` key belongs to the VidBox group (renamed from `vidflix` in round 53) and is
 * NOT touched here.
 *
 * @returns `{ config: MoonflixConfig, enabled: boolean }` so the adapter makes
 *          ONE DB call (the toggle gate + the config read share the same row).
 */
export async function getMoonflixConfig(
        client: SupabaseClient<Database>,
): Promise<{ config: MoonflixConfig; enabled: boolean }> {
        const fallback = { config: DEFAULT_MOONFLIX_CONFIG, enabled: false };
        try {
                const { data, error } = await client
                        .from('app_config')
                        .select(
                                'direct_stream_moonflix_enabled, direct_stream_moonflix_api_domain, direct_stream_moonflix_backup_api_domain',
                        )
                        .eq('id', 1)
                        .maybeSingle();
                if (error || !data) return fallback;
                // The direct_stream_moonflix_* columns are added by migration
                // 20261129000000_direct_stream_moonflix.sql but are NOT in the
                // generated database.types.ts until supabase gen-types-typescript
                // is re-run. Cast to Record<string, unknown> (same pattern as the
                // VidMovies getter) so the read never crashes when the types lag
                // behind the schema.
                const cfgAny = data as unknown as Record<string, unknown>;
                const enabled = cfgAny.direct_stream_moonflix_enabled === true;
                // Normalise each API domain to an https origin (strip trailing
                // slash, require https://). On any invalid value fall back to the
                // default for that slot.
                let apiDomain = DEFAULT_MOONFLIX_CONFIG.apiDomain;
                const rawMain = typeof cfgAny.direct_stream_moonflix_api_domain === 'string'
                        ? (cfgAny.direct_stream_moonflix_api_domain as string).trim()
                        : '';
                if (rawMain) {
                        try {
                                apiDomain = normalizeMoonflixApiDomain(rawMain);
                        } catch {
                                apiDomain = DEFAULT_MOONFLIX_CONFIG.apiDomain;
                        }
                }
                let backupApiDomain = DEFAULT_MOONFLIX_CONFIG.backupApiDomain;
                const rawBackup = typeof cfgAny.direct_stream_moonflix_backup_api_domain === 'string'
                        ? (cfgAny.direct_stream_moonflix_backup_api_domain as string).trim()
                        : '';
                if (rawBackup) {
                        try {
                                backupApiDomain = normalizeMoonflixApiDomain(rawBackup);
                        } catch {
                                backupApiDomain = DEFAULT_MOONFLIX_CONFIG.backupApiDomain;
                        }
                }
                return { config: { apiDomain, backupApiDomain }, enabled };
        } catch {
                return fallback;
        }
}
