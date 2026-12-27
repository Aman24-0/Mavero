// ============================================================
// MAVERO — Discover redesign P3: the LLM VIBE PATH (server-only).
//
// resolveDiscoverVibe(phrase) answers POST /api/discover/vibe. The
// fallback chain NEVER 500s:
//
//   1. CACHE FIRST — Upstash Redis key
//      mavero:discover:vibe:v1:<sha256(normalised phrase)> (TTL 30d;
//      a totally-empty parse is cached for 24h so taxonomy growth can
//      still rescue it) with a small in-memory TTL in front. A hit
//      returns immediately with source: 'cache'.
//   2. LLM — OpenRouter chat completion (OPENROUTER_API_KEY +
//      OPENROUTER_MODEL from $env/dynamic/private; the key NEVER
//      reaches the client). temperature 0, ~8s AbortSignal timeout,
//      strict JSON schema, taxonomy embedded in the SYSTEM prompt.
//      HTTP errors / 429 / invalid JSON are handled SILENTLY.
//   3. OFFLINE PARSER — parseDiscoverVibe() (the shared pure parser)
//      when the LLM is unconfigured, fails, or returns an EMPTY
//      filter while the parser found something.
//   4. Nothing matched → { filter: default, understood: [], unmatched }.
//
// The model output is VALIDATED against our taxonomy before it is
// returned: unknown genre/keyword/mood/collection ids are DROPPED,
// numbers are clamped to the URL contract's bounds, enums are coerced.
// The response's `understood` chips are REBUILT from the validated
// filter (discoverVibeTokensFromFilter) — the model's own understood
// array is never trusted verbatim, so every ✕ chip maps to a real
// filter dimension.
//
// Both the LLM and parser results are cached (source 'llm'/'parser');
// cache hits are re-served with source 'cache'.
// ============================================================

import { env } from '$env/dynamic/private';
import { getJson, setJson } from '$lib/server/redis';
import {
  DISCOVER_COLLECTIONS,
  DISCOVER_FILTER_LANGUAGES,
  DISCOVER_FILTER_SORTS,
  DISCOVER_GENRES,
  DISCOVER_MOODS,
  DISCOVER_MOOD_BY_ID,
  DISCOVER_COLLECTION_BY_ID,
  DISCOVER_TAG_BY_ID,
  discoverBundleToFilterState,
  isDiscoverFilterLanguage,
  isDiscoverFilterSort,
  isDiscoverGenreId,
  mergeDiscoverBundleFilter,
  DISCOVER_FILTER_DEFAULT,
  type DiscoverFilterState,
  type DiscoverFilterType
} from '$lib/shared/discover-taxonomy';
import { discoverVibeTokensFromFilter, parseDiscoverVibe, type VibeToken } from '$lib/shared/discover-vibe';

export type DiscoverVibeSource = 'llm' | 'parser' | 'cache';

export type DiscoverVibeResponse = {
  filter: DiscoverFilterState;
  understood: VibeToken[];
  unmatched: string;
  source: DiscoverVibeSource;
};

const CACHE_KEY_PREFIX = 'mavero:discover:vibe:v1:';
const CACHE_TTL_FULL_SECONDS = 60 * 60 * 24 * 30; // ~30 days
const CACHE_TTL_EMPTY_SECONDS = 60 * 60 * 24; // a day — taxonomy growth can rescue an empty parse
const LLM_TIMEOUT_MS = 8_000;
const LLM_MAX_TOKENS = 400;
const MEMORY_CACHE_TTL_MS = 5 * 60 * 1000;
const MEMORY_CACHE_MAX_ENTRIES = 64;

// ------------------------------------------------------------
// In-memory TTL cache in front of Upstash (best-effort: Netlify
// functions are short-lived, the shared store carries the real hits).
// ------------------------------------------------------------
const memoryCache = new Map<string, { expires: number; value: DiscoverVibeResponse }>();

function memoryCacheGet(key: string): DiscoverVibeResponse | null {
  const hit = memoryCache.get(key);
  if (!hit) return null;
  if (hit.expires <= Date.now()) {
    memoryCache.delete(key);
    return null;
  }
  return hit.value;
}

function memoryCacheSet(key: string, value: DiscoverVibeResponse): void {
  if (memoryCache.size >= MEMORY_CACHE_MAX_ENTRIES) {
    const oldest = memoryCache.keys().next().value;
    if (oldest !== undefined) memoryCache.delete(oldest);
  }
  memoryCache.set(key, { expires: Date.now() + MEMORY_CACHE_TTL_MS, value });
}

/** The cache key material: the normalised phrase (lowercase, collapsed
 *  whitespace) hashed — the same phrase always maps to one entry. */
async function vibeCacheKey(phrase: string): Promise<string> {
  const normalized = phrase.trim().toLowerCase().replace(/\s+/g, ' ');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(normalized));
  const hex = Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
  return `${CACHE_KEY_PREFIX}${hex}`;
}

function emptyResponse(unmatched: string): DiscoverVibeResponse {
  return { filter: { ...DISCOVER_FILTER_DEFAULT }, understood: [], unmatched, source: 'parser' };
}

function responseIsActive(response: DiscoverVibeResponse): boolean {
  const state = response.filter;
  return (
    state.preset !== null ||
    state.type !== 'all' ||
    state.genreIds.length > 0 ||
    state.excludeGenreIds.length > 0 ||
    state.keywordIds.length > 0 ||
    state.excludeKeywordIds.length > 0 ||
    state.yearFrom !== null ||
    state.yearTo !== null ||
    state.minRating !== null ||
    state.minVotes !== null ||
    state.maxVotes !== null ||
    state.runtimeMax !== null ||
    state.language !== null ||
    state.sort !== 'popularity'
  );
}

async function cacheResponse(key: string, response: DiscoverVibeResponse): Promise<void> {
  memoryCacheSet(key, response);
  const ttl = responseIsActive(response) ? CACHE_TTL_FULL_SECONDS : CACHE_TTL_EMPTY_SECONDS;
  // Fire-and-forget: a failed cache write must never fail the request.
  void setJson(key, response, ttl).catch(() => {});
}

// ------------------------------------------------------------
// The SYSTEM prompt — the taxonomy is embedded FROM the shared module
// so the lists can never drift from what the validator accepts.
// ------------------------------------------------------------
const SYSTEM_PROMPT = (() => {
  const genres = DISCOVER_GENRES.map((genre) => `${genre.id} ${genre.name}`).join(', ');
  const tags = [...DISCOVER_TAG_BY_ID.values()].map((tag) => `${tag.id} ${tag.name}`).join(', ');
  const moods = DISCOVER_MOODS.map((mood) => `${mood.id} (${mood.label})`).join(', ');
  const collections = DISCOVER_COLLECTIONS.map((collection) => `${collection.id} (${collection.title})`).join(', ');
  const languages = DISCOVER_FILTER_LANGUAGES.map((option) => `${option.code} ${option.label}`).join(', ');
  const sorts = DISCOVER_FILTER_SORTS.map((option) => option.value).join(', ');
  return [
    'You translate a viewer\'s movie/TV request into ONE JSON filter object for the Mavero Discover catalog (TMDB-backed).',
    'Return ONLY the JSON object described by the schema — no prose, no markdown.',
    'Rules:',
    '- Use ONLY the ids that appear in these lists. Never invent an id. Words that match nothing → empty arrays / null.',
    '- Negative phrases ("not comedy", "no horror", "without romance") go to excludeGenres; "not slasher" goes to excludeKeywords.',
    '- "anime" → type "anime" (do NOT add genre 16; the catalog adds the anime definition itself).',
    '- Moods are preset ids: for a pure mood request ("chilling", "feel good") set ONLY mood and leave every other field empty/null.',
    '- Collections are preset ids for subgenre requests that match one exactly ("heist" → heist-central) — set ONLY collection in that case.',
    '- runtimeMax is minutes ("under 2 hours" → 120). yearFrom/yearTo are integers ("90s" → 1990/1999; "new" → the current year minus 1 for yearFrom).',
    '- minRating is 0-10 ("good" → 7, "great" → 7.5, "best"/"highly rated" → 8). sort is one of: ' + sorts + ' (use "rating" for best/highly rated).',
    '- language is the original-language code: ' + languages + '.',
    '- understood: short human-readable labels of what you matched (e.g. "Thriller", "Slasher", "≤ 120 min").',
    '',
    'Genre ids: ' + genres + '.',
    'Tag (keyword) ids: ' + tags + '.',
    'Mood preset ids: ' + moods + '.',
    'Collection preset ids: ' + collections + '.',
    'type values: all, movie, tv, anime.'
  ].join('\n');
})();

/** The strict JSON schema — no extra props, every key required (the
 *  strict json_schema contract; nulls express "absent"). */
const VIBE_JSON_SCHEMA = {
  name: 'discover_filter',
  strict: true,
  schema: {
    type: 'object',
    properties: {
      type: { type: 'string', enum: ['all', 'movie', 'tv', 'anime'] },
      genres: { type: 'array', items: { type: 'integer' } },
      excludeGenres: { type: 'array', items: { type: 'integer' } },
      keywords: { type: 'array', items: { type: 'integer' } },
      excludeKeywords: { type: 'array', items: { type: 'integer' } },
      yearFrom: { type: ['integer', 'null'] },
      yearTo: { type: ['integer', 'null'] },
      minRating: { type: ['number', 'null'] },
      minVotes: { type: ['integer', 'null'] },
      runtimeMax: { type: ['integer', 'null'] },
      language: { type: ['string', 'null'] },
      mood: { type: ['string', 'null'] },
      collection: { type: ['string', 'null'] },
      sort: { type: 'string', enum: ['popularity', 'rating', 'newest'] },
      understood: {
        type: 'array',
        items: {
          type: 'object',
          properties: { label: { type: 'string' }, kind: { type: 'string' } },
          required: ['label', 'kind'],
          additionalProperties: false
        }
      }
    },
    required: [
      'type', 'genres', 'excludeGenres', 'keywords', 'excludeKeywords', 'yearFrom', 'yearTo',
      'minRating', 'minVotes', 'runtimeMax', 'language', 'mood', 'collection', 'sort', 'understood'
    ],
    additionalProperties: false
  }
} as const;

// ------------------------------------------------------------
// The LLM call + validation.
// ------------------------------------------------------------

type LlmFilterOutput = {
  type?: unknown;
  genres?: unknown;
  excludeGenres?: unknown;
  keywords?: unknown;
  excludeKeywords?: unknown;
  yearFrom?: unknown;
  yearTo?: unknown;
  minRating?: unknown;
  minVotes?: unknown;
  runtimeMax?: unknown;
  language?: unknown;
  mood?: unknown;
  collection?: unknown;
  sort?: unknown;
};

function idList(value: unknown, validate: (id: number) => boolean, cap: number): number[] {
  if (!Array.isArray(value)) return [];
  const ids: number[] = [];
  for (const raw of value) {
    const id = typeof raw === 'number' ? Math.floor(raw) : Number.NaN;
    if (!Number.isFinite(id) || id <= 0 || !validate(id) || ids.includes(id)) continue;
    ids.push(id);
    if (ids.length >= cap) break;
  }
  return ids;
}

function clampNumber(value: unknown, min: number, max: number): number | null {
  const parsed = typeof value === 'number' ? value : Number.NaN;
  if (!Number.isFinite(parsed)) return null;
  const clamped = Math.min(max, Math.max(min, parsed));
  return Math.round(clamped * 10) / 10;
}

function clampInt(value: unknown, min: number, max: number): number | null {
  const clamped = clampNumber(value, min, max);
  return clamped !== null ? Math.floor(clamped) : null;
}

/** Validate the model output against the taxonomy and build the final
 *  filter state. Returns null when the model produced NOTHING usable
 *  (the caller falls back to the offline parser). */
function validateLlmOutput(output: LlmFilterOutput, phraseExtras: { unmatched: string }): DiscoverVibeResponse | null {
  const type: DiscoverFilterType =
    output.type === 'movie' || output.type === 'tv' || output.type === 'anime' ? output.type : 'all';
  const genreIds = idList(output.genres, isDiscoverGenreId, 12);
  const excludeGenreIds = idList(output.excludeGenres, isDiscoverGenreId, 12);
  const keywordIds = idList(output.keywords, (id) => DISCOVER_TAG_BY_ID.has(id), 10);
  const excludeKeywordIds = idList(output.excludeKeywords, (id) => DISCOVER_TAG_BY_ID.has(id), 10);
  const yearFrom = clampNumber(output.yearFrom, 1900, new Date().getFullYear() + 1);
  const yearTo = clampNumber(output.yearTo, 1900, new Date().getFullYear() + 1);
  const boundedYears = yearFrom !== null && yearTo !== null && yearFrom > yearTo ? { from: null, to: null } : { from: yearFrom, to: yearTo };
  const minRating = clampNumber(output.minRating, 0, 10);
  const minVotes = clampInt(output.minVotes, 0, 500000);
  const runtimeMax = clampInt(output.runtimeMax, 30, 300);
  const language = typeof output.language === 'string' && isDiscoverFilterLanguage(output.language) ? output.language : null;
  const sort = isDiscoverFilterSort(typeof output.sort === 'string' ? output.sort : '') ? (output.sort as DiscoverFilterState['sort']) : 'popularity';
  // Preset ids — validated against the SAME maps the endpoint uses;
  // the mood wins when the model returned both (the P2 precedence).
  const moodId = typeof output.mood === 'string' && DISCOVER_MOOD_BY_ID.has(output.mood) ? output.mood : null;
  const collectionId =
    typeof output.collection === 'string' && !moodId && DISCOVER_COLLECTION_BY_ID.has(output.collection) ? output.collection : null;
  const presetId = moodId ?? collectionId;
  const presetKind = moodId !== null ? 'mood' : 'collection';

  const hasExplicit =
    type !== 'all' ||
    genreIds.length > 0 ||
    excludeGenreIds.length > 0 ||
    keywordIds.length > 0 ||
    excludeKeywordIds.length > 0 ||
    boundedYears.from !== null ||
    boundedYears.to !== null ||
    minRating !== null ||
    minVotes !== null ||
    runtimeMax !== null ||
    language !== null ||
    sort !== 'popularity';

  let filter: DiscoverFilterState;
  if (presetId !== null && !hasExplicit) {
    // Pure preset — the same state a mood chip tap produces (the URL
    // serialises to ONLY the preset key).
    const bundle =
      presetKind === 'mood'
        ? (DISCOVER_MOOD_BY_ID.get(presetId)?.filter ?? {})
        : (DISCOVER_COLLECTION_BY_ID.get(presetId)?.filter ?? {});
    filter = discoverBundleToFilterState(bundle, { kind: presetKind, id: presetId });
  } else if (presetId !== null) {
    // Preset + explicit extras — merged through the ONE shared merge
    // implementation, serialized explicitly (a preset URL carries only
    // its key, so the extras would be lost).
    const bundle =
      presetKind === 'mood'
        ? (DISCOVER_MOOD_BY_ID.get(presetId)?.filter ?? {})
        : (DISCOVER_COLLECTION_BY_ID.get(presetId)?.filter ?? {});
    const merged = mergeDiscoverBundleFilter(bundle, {
      genreIds,
      excludeGenreIds,
      keywordIds,
      excludeKeywordIds,
      yearFrom: boundedYears.from,
      yearTo: boundedYears.to,
      minRating,
      minVotes,
      maxVotes: null,
      runtimeMax,
      language,
      sort
    });
    filter = {
      ...DISCOVER_FILTER_DEFAULT,
      genreIds: merged.genreIds,
      excludeGenreIds: merged.excludeGenreIds,
      keywordIds: merged.keywordIds,
      excludeKeywordIds: merged.excludeKeywordIds,
      yearFrom: merged.yearFrom,
      yearTo: merged.yearTo,
      minRating: merged.minRating,
      minVotes: merged.minVotes,
      maxVotes: merged.maxVotes,
      runtimeMax: merged.runtimeMax,
      language: merged.language,
      sort: merged.sort,
      type,
      preset: null
    };
  } else {
    filter = {
      ...DISCOVER_FILTER_DEFAULT,
      type,
      genreIds,
      excludeGenreIds,
      keywordIds,
      excludeKeywordIds,
      yearFrom: boundedYears.from,
      yearTo: boundedYears.to,
      minRating,
      minVotes,
      runtimeMax,
      language,
      sort,
      preset: null
    };
  }

  // The understood chips are REBUILT from the validated filter — honest
  // labels, every ✕ maps to a real removable dimension.
  const understood = discoverVibeTokensFromFilter(filter);
  if (understood.length === 0) return null;
  return { filter, understood, unmatched: phraseExtras.unmatched, source: 'llm' };
}

/** The OpenRouter chat completion. Returns null on ANY failure (HTTP
 *  error, 429, timeout, invalid JSON, unusable filter) — silently, so
 *  the chain falls back to the offline parser. */
async function callOpenRouter(phrase: string, unmatched: string): Promise<DiscoverVibeResponse | null> {
  const apiKey = (env.OPENROUTER_API_KEY ?? '').trim();
  const model = (env.OPENROUTER_MODEL ?? '').trim();
  if (!apiKey || !model) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LLM_TIMEOUT_MS);
  try {
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${apiKey}`,
        'content-type': 'application/json',
        'HTTP-Referer': 'https://maveroweb.space',
        'X-Title': 'Mavero'
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        max_tokens: LLM_MAX_TOKENS,
        response_format: { type: 'json_schema', json_schema: VIBE_JSON_SCHEMA },
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: `Viewer request: "${phrase}"` }
        ]
      }),
      signal: controller.signal
    });
    if (!response.ok) return null; // 429 / 5xx / auth — silently fall back
    const payload = (await response.json().catch(() => null)) as { choices?: Array<{ message?: { content?: string } }> } | null;
    const content = payload?.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || !content.trim()) return null;
    // Defensive fence-strip: some models wrap JSON in ```json blocks
    // even under a json_schema response_format.
    const stripped = content.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
    const parsed = JSON.parse(stripped) as LlmFilterOutput;
    return validateLlmOutput(parsed, { unmatched });
  } catch {
    return null; // timeout / abort / parse error — silently fall back
  } finally {
    clearTimeout(timer);
  }
}

// ------------------------------------------------------------
// The resolved chain.
// ------------------------------------------------------------

export async function resolveDiscoverVibe(phrase: string): Promise<DiscoverVibeResponse> {
  const key = await vibeCacheKey(phrase);

  // 1. CACHE FIRST (memory → Upstash).
  const memoryHit = memoryCacheGet(key);
  if (memoryHit) return { ...memoryHit, source: 'cache' };
  try {
    const stored = await getJson<DiscoverVibeResponse>(key);
    if (stored && stored.filter && Array.isArray(stored.understood)) {
      memoryCacheSet(key, stored);
      return { ...stored, source: 'cache' };
    }
  } catch {
    // Cache unavailable → keep resolving.
  }

  // The offline parser always runs (it supplies `unmatched` for every
  // path and is the fallback when the LLM path yields nothing).
  const offline = parseDiscoverVibe(phrase);
  const offlineResponse: DiscoverVibeResponse = {
    filter: offline.filter,
    understood: offline.understood,
    unmatched: offline.unmatched,
    source: 'parser'
  };

  // 2. LLM (server-only; the key never reaches the client).
  let response: DiscoverVibeResponse | null = null;
  try {
    response = await callOpenRouter(phrase, offline.unmatched);
  } catch {
    response = null;
  }

  // 3. FALLBACK — the LLM failed or returned nothing usable while the
  //    parser found something.
  if (response && responseIsActive(response)) {
    await cacheResponse(key, response);
    return response;
  }
  if (responseIsActive(offlineResponse)) {
    await cacheResponse(key, offlineResponse);
    return offlineResponse;
  }

  // 4. Nothing understood — an honest empty result (cached briefly).
  const empty = emptyResponse(offline.unmatched);
  await cacheResponse(key, empty);
  return empty;
}
