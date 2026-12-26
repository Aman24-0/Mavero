import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { requireAdmin } from '$lib/server/streaming/admin-auth';
import { getDetail } from '$lib/server/content/service';
import { normalizeContentIdentifiers } from '$lib/server/resolver/identifiers';
import { asResolverError } from '$lib/server/resolver/errors';
import { rivestreamAdapter } from '$lib/server/resolver/rivestream';
import { vidmoviesAdapter } from '$lib/server/resolver/vidmovies';
import { vidboxAdapter } from '$lib/server/resolver/vidbox';
import type { AdapterResult, ProviderAdapter, ResolverContext, ResolverRequest, TrustedResolutionConfig } from '$lib/server/resolver/types';

/**
 * Admin-only DirectStream TEST + HEALTH panel backend (2026-12-26).
 *
 * POST { mediaType, tmdbId, season?, episode?, adapter?, movieboxSubjectId? }
 * — runs the REAL DirectStream resolution for ONE title, PER ADAPTER, and
 * reports each adapter's health without polluting ANY production state:
 *
 *   * the individual member adapters are called DIRECTLY (the same resolve
 *     the player's fan-out runs) — the vidsrc-scrape MERGE is deliberately
 *     NOT invoked, so the per-play Telegram alert never fires;
 *   * no resolveSource() → no negative-cache write, no provider-health or
 *     cooldown write;
 *   * no GA event (GA is client-side anyway);
 *   * the only caches touched are the app-level read caches the adapters
 *     own (MovieBox token, preflight) — performance caches, not state.
 *
 * `movieboxSubjectId` (optional, digits only) is the MovieBox subject id the
 * PANEL found with the CLIENT-SIDE search (the admin's browser = residential
 * IP; the server cannot search the mobile BFF). It is threaded into the
 * resolver request EXACTLY like the real resolve — without it the VidBox
 * adapter bails with MISSING_IDENTIFIER, which is the honest result.
 *
 * Per adapter the response reports: status ok/fail, the typed errorCode,
 * durationMs, server count, subtitle count, the FIRST server's HOST ONLY
 * (never a URL — it carries tokens), and a PLAYABILITY probe of that first
 * server URL through the same path the player takes (the Worker-proxied URL
 * is fetched with a 1KB ranged GET): HTTP status, content-type, the
 * #EXTM3U / #EXTINF manifest check and a sanitized ≤120-char body snippet.
 *
 * No DB table: the result is ephemeral in the page.
 */

type TestAdapterKey = 'vidstream' | 'vidmovies' | 'vidbox';

const TEST_ADAPTERS: Record<TestAdapterKey, ProviderAdapter> = {
  vidstream: rivestreamAdapter,
  vidmovies: vidmoviesAdapter,
  vidbox: vidboxAdapter,
};

const TEST_ADAPTER_LABELS: Record<TestAdapterKey, string> = {
  vidstream: 'Vidstream',
  vidmovies: 'VidMovies',
  vidbox: 'VidBox',
};

/** The fabricated DirectStream config the test context carries (the real
 * resolve uses the streaming_sources row; the adapters only read names). */
const TEST_CONFIG = {
  provider: {
    id: '00000000-0000-4000-8000-000000000d51',
    name: 'DirectStream (admin test)',
    status: 'active',
    enabled: true,
    integration_type: 'api',
    adapter_id: 'vidsrc-scrape',
    capabilities: null,
  },
  source: {
    id: '00000000-0000-4000-8000-000000000d52',
    provider_id: '00000000-0000-4000-8000-000000000d51',
    name: 'DirectStream',
    slug: 'direct-stream',
    status: 'active',
    enabled: true,
    visibility: 'public',
    integration_type: 'api',
    capabilities: null,
    movie_template: null,
    series_template: null,
    anime_template: null,
    identifier_mode: 'tmdb_id',
    audio_languages: [],
    subtitle_capability: false,
    quality_capability: [],
  },
} as unknown as TrustedResolutionConfig;

const PROBE_TIMEOUT_MS = 6_000;
const PROBE_MAX_BYTES = 1024;
const SNIPPET_MAX_CHARS = 120;

export type TestProbe = {
  ok: boolean;
  httpStatus: number | null;
  contentType: string | null;
  isHlsManifest: boolean;
  hasExtInf: boolean;
  snippet: string;
  error: string | null;
};

export type TestAdapterReport = {
  adapter: TestAdapterKey;
  label: string;
  status: 'ok' | 'fail';
  errorCode: string | null;
  durationMs: number;
  servers: number;
  subtitles: number;
  protocol: string | null;
  firstServerHost: string | null;
  probe: TestProbe | null;
};

/** Host only — never a full playback URL (it can carry tokens). */
function safeHost(url: string): string | null {
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

/** Sanitizes a raw body slice into a short printable snippet. */
function sanitizeSnippet(bytes: Uint8Array): string {
  const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes.slice(0, PROBE_MAX_BYTES));
  const printable = text.replace(/[^\x20-\x7e]+/g, ' ').trim();
  return printable.slice(0, SNIPPET_MAX_CHARS);
}

/**
 * The playability probe — the same path the player takes: a ranged GET of
 * the FIRST bytes of the resolved (Worker-proxied) URL. Reports the HTTP
 * status, content-type, the HLS manifest signals and a short snippet.
 * Never throws.
 */
async function probeServerUrl(url: string): Promise<TestProbe> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: { Range: `bytes=0-${PROBE_MAX_BYTES - 1}` },
      signal: controller.signal,
    });
    const contentType = response.headers.get('content-type');
    // Bounded read: take at most PROBE_MAX_BYTES from the stream, then
    // cancel (never pulling a whole segment/manifest into memory).
    let bytes = new Uint8Array(0);
    if (response.body) {
      const reader = response.body.getReader();
      try {
        const { value } = await reader.read();
        if (value) bytes = value.slice(0, PROBE_MAX_BYTES);
      } finally {
        try {
          await reader.cancel();
        } catch {
          /* stream already closed */
        }
      }
    }
    const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    return {
      ok: response.ok || response.status === 206,
      httpStatus: response.status,
      contentType,
      isHlsManifest: text.includes('#EXTM3U'),
      hasExtInf: text.includes('#EXTINF'),
      snippet: sanitizeSnippet(bytes),
      error: null,
    };
  } catch (error) {
    return {
      ok: false,
      httpStatus: null,
      contentType: null,
      isHlsManifest: false,
      hasExtInf: false,
      snippet: '',
      error: error instanceof Error && error.name === 'AbortError' ? 'probe timed out' : error instanceof Error ? error.message : 'probe failed',
    };
  } finally {
    clearTimeout(timer);
  }
}

function isPositiveInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

export const POST: RequestHandler = async ({ request, locals }) => {
  await requireAdmin(locals, { redirectTo: '/admin/directstream' });

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return json({ ok: false, error: 'Invalid JSON body.' }, { status: 400 });
  }

  const mediaType = body.mediaType === 'series' ? 'series' : body.mediaType === 'movie' ? 'movie' : null;
  if (!mediaType) return json({ ok: false, error: 'mediaType must be "movie" or "series".' }, { status: 400 });

  const tmdbRaw = typeof body.tmdbId === 'number' ? body.tmdbId : typeof body.tmdbId === 'string' && body.tmdbId.trim() ? Number(body.tmdbId) : NaN;
  if (!Number.isSafeInteger(tmdbRaw) || tmdbRaw <= 0 || tmdbRaw > 99_999_999) {
    return json({ ok: false, error: 'tmdbId must be a positive TMDB id.' }, { status: 400 });
  }

  let season: number | undefined;
  let episode: number | undefined;
  if (mediaType === 'series') {
    const toInt = (value: unknown): number =>
      typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
    const s = toInt(body.season);
    const e = toInt(body.episode);
    if (!isPositiveInt(s) || !isPositiveInt(e)) {
      return json({ ok: false, error: 'A series test needs a season and an episode.' }, { status: 400 });
    }
    season = s;
    episode = e;
  }

  const wanted = typeof body.adapter === 'string' && body.adapter in TEST_ADAPTERS ? (body.adapter as TestAdapterKey) : null;
  const selected: TestAdapterKey[] = wanted ? [wanted] : (Object.keys(TEST_ADAPTERS) as TestAdapterKey[]);

  // VidBox (2026-12-27): the panel's CLIENT-SIDE search result (digits only,
  // the same validation the resolver request parser applies). Absent/malformed
  // → the resolver request carries no subjectId → VidBox reports
  // MISSING_IDENTIFIER (the honest outcome — the server cannot search).
  const movieboxSubjectId = typeof body.movieboxSubjectId === 'string' && /^\d{6,25}$/.test(body.movieboxSubjectId) ? body.movieboxSubjectId : undefined;

  // Load the content ONCE (the same TMDB detail the player's resolve loads).
  const contentId = `${mediaType}-${tmdbRaw}`;
  let content;
  try {
    content = await getDetail(mediaType, contentId);
  } catch {
    return json({ ok: false, error: 'Could not load that TMDB id. Check the id and the media type.' }, { status: 400 });
  }

  const resolverRequest: ResolverRequest = {
    sourceId: TEST_CONFIG.source.id,
    contentId,
    mediaType,
    ...(season !== undefined ? { season, episode } : {}),
    ...(movieboxSubjectId ? { movieboxSubjectId } : {}),
  };
  const context: ResolverContext = {
    request: resolverRequest,
    content,
    identifiers: normalizeContentIdentifiers(content, resolverRequest),
    config: TEST_CONFIG,
  };

  const ranAt = new Date().toISOString();
  const reports: TestAdapterReport[] = [];
  for (const key of selected) {
    const adapter = TEST_ADAPTERS[key];
    const startedAt = Date.now();
    let status: 'ok' | 'fail' = 'fail';
    let errorCode: string | null = null;
    let result: AdapterResult | null = null;
    try {
      result = await adapter.resolve(context);
      if (!result || (result.type !== 'direct' && result.type !== 'embed') || typeof result.url !== 'string') {
        errorCode = 'RESOLUTION_UNAVAILABLE';
      } else {
        status = 'ok';
      }
    } catch (error) {
      errorCode = asResolverError(error).code;
    }
    const durationMs = Date.now() - startedAt;

    const serverRows = result?.metadata?.servers ?? [];
    const firstServerUrl = serverRows[0]?.url ?? (status === 'ok' && typeof result?.url === 'string' ? result.url : null);
    const probe = firstServerUrl ? await probeServerUrl(firstServerUrl) : null;

    reports.push({
      adapter: key,
      label: TEST_ADAPTER_LABELS[key],
      status,
      errorCode,
      durationMs,
      servers: serverRows.length,
      subtitles: result?.subtitles?.length ?? 0,
      protocol: result?.protocol ?? null,
      firstServerHost: firstServerUrl ? safeHost(firstServerUrl) : null,
      probe,
    });
  }

  return json({ ok: true, ranAt, contentId, results: reports });
};
