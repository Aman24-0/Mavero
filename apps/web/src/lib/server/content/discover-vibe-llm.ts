// ============================================================
// MAVERO — Discover redesign P3: the LLM VIBE PATH (server-only).
//
// resolveDiscoverVibe(phrase) answers POST /api/discover/vibe. The
// fallback chain NEVER 500s:
//
//   1. CACHE FIRST — Upstash Redis key
//      mavero:discover:vibe:v2:<sha256(normalised phrase)> (TTL 30d;
//      a totally-empty parse is cached for 24h so taxonomy growth can
//      still rescue it) with a small in-memory TTL in front. A hit
//      returns immediately with source: 'cache'. v2 (owner feedback):
//      the semantic rewrite — new vocabulary, new schema, new prompt —
//      so stale v1 answers (type-only parses) are never re-served.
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
  registerDiscoverKeywordLabels,
  DISCOVER_FILTER_DEFAULT,
  type DiscoverFilterState,
  type DiscoverFilterType
} from '$lib/shared/discover-taxonomy';
import {
  discoverVibeHasSemanticDimension,
  discoverVibeTokensFromFilter,
  parseDiscoverVibe,
  type VibeToken
} from '$lib/shared/discover-vibe';
import { resolveKeywordIdByName } from './discover-filter';

export type DiscoverVibeSource = 'llm' | 'parser' | 'cache';

export type DiscoverVibeResponse = {
  filter: DiscoverFilterState;
  understood: VibeToken[];
  unmatched: string;
  source: DiscoverVibeSource;
};

// v3 (2027-01-01, owner audit): the prompt gained the TV genre-id rule (a
// type:"tv" parse may only carry TV-side genre ids; movie-only concepts go
// into keywordNames). The bump keeps the fixed prompt from being defeated by
// cached v2 answers (Upstash serves them for up to 30 days).
const CACHE_KEY_PREFIX = 'mavero:discover:vibe:v3:';
const CACHE_TTL_FULL_SECONDS = 60 * 60 * 24 * 30; // ~30 days
const CACHE_TTL_EMPTY_SECONDS = 60 * 60 * 24; // a day — taxonomy growth can rescue an empty parse
const LLM_TIMEOUT_MS = 8_000;
const LLM_MAX_TOKENS = 500;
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
  return discoverVibeHasSemanticDimension(response.filter) || response.filter.sort !== 'popularity';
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
//
// OWNER FEEDBACK — the prompt must translate the VIBE, not copy the
// words: the root cause of the 20,001-title "Bloody gore movies"
// screenshot was a word→filter lookup with no violence/gore
// vocabulary. The rules below teach semantic translation + the
// common Hinglish/Hindi words, and keywordNames lets the model name
// concepts the tag list does not carry (the server resolves them
// through TMDB's cached keyword search).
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
    '- Translate the FEELING into genres + keywords. Do NOT just copy the user\'s words: "bloody gore movies" is a HORROR/THRILLER ask (genres 27 + 53) with the gore/splatter/blood keywords, not a literal word match.',
    '- Use ONLY the ids that appear in these lists for genres/keywords/exclude* — never invent an id. For a concept the tag list does NOT carry (e.g. "splatter", "backwoods", "home invasion", "slasher movie rules"), put the plain lowercase TMDB-style keyword NAME (1-3 words, the name a TMDB keyword search would match exactly) into keywordNames — at most 6, only concepts that genuinely narrow the request; leave it empty when the tag list already covers everything.',
    '- If the request matches NOTHING except the type word (just "movies" / "tv shows" / "anime" with no genre, mood, keyword, year, rating, runtime or language intent), leave every dimension empty — the app shows an honest "couldn\'t read that" note instead of listing 20,000 titles.',
    '- Understand common Hinglish/Hindi words: khoon / khoon kharaba / khoon kharabe = blood & gore; darawani / darawna = scary (Horror 27); maar dhaad = violence & action; hasi = comedy (35); pyar / pyaar = romance (10749); purani = old/classic (yearTo 1999); nayi = new (yearFrom = current year minus 1).',
    '- "bloody gore movies" → type "movie", genres [27, 53], keywords [10292, 344603, 284439] (the gore/splatter/blood tag ids), understood ["Horror", "Thriller", "Gore", "Splatter"].',
    '- "history brutal bloody series" (TV example) → type "tv", genres [] (History 36 is MOVIE-ONLY — never send it for TV), keywordNames ["history", "brutal", "massacre"], understood ["Shows", "History", "Brutal"].',
    '- "cozy anime nights" → type "anime", mood "cozy-anime" is NOT a mood id — use the slice-of-life keyword 9914 + understood ["Anime", "Slice of life"].',
    '- "funny hindi comedy" → type "movie", genres [35], language "hi", understood ["Comedy", "Hindi"].',
    '- "khoon kharabe type ki movie" (Hinglish: blood/gore) → the SAME mapping: genres [27, 53] + the gore/splatter/blood keyword ids.',
    '- "feel good family movie" → genres [35, 10751]. "scary movie for a date" → genres [27, 10749]. "feel good" alone → ONLY the matching mood preset.',
    '- If the request is a genre/mood only ("horror movie") use the genre ids; if it is a specific subgenre ("slasher", "found footage", "body horror") use the tag ids; a subgenre matching a collection exactly ("heist") → ONLY that collection id.',
    '- Negative phrases ("not comedy", "no horror", "without romance") go to excludeGenres; "not slasher" goes to excludeKeywords.',
    '- "anime" → type "anime" (do NOT add genre 16; the catalog adds the anime definition itself).',
    '- TV GENRE IDS (owner audit, CRITICAL): when type is "tv" (or the phrase is a series/shows request), ONLY TV-side genre ids may go into genres: 16 Animation, 35 Comedy, 80 Crime, 99 Documentary, 18 Drama, 10751 Family, 9648 Mystery, 10759 Action & Adventure, 10762 Kids, 10763 News, 10764 Reality, 10765 Sci-Fi & Fantasy, 10766 Soap, 10767 Talk, 10768 War & Politics, 37 Western. The MOVIE-ONLY ids (27 Horror, 53 Thriller, 36 History, 14 Fantasy, 12 Adventure, 28 Action, 878 Sci-Fi, 10749 Romance, 10752 War, 10402 Music) DO NOT EXIST on the TV discover endpoint — the server silently DROPS unknown ids, so "history brutal bloody series" with genres [36] loses everything and the viewer sees "couldn\'t read that". For a TV concept with no TV genre id (horror, thriller, slasher, gore, history, …) put the concept into keywordNames instead (e.g. "history", "brutal", "gore", "serial killer", "war").',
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
 *  strict json_schema contract; nulls express "absent").
 *  keywordNames (owner feedback 2b): free-text TMDB-style keyword
 *  NAMES for concepts NOT in the taxonomy — the server resolves each
 *  name through the cached TMDB /search/keyword resolver and merges
 *  the ids into keywords. */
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
      keywordNames: { type: 'array', items: { type: 'string' } },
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
      'type', 'genres', 'excludeGenres', 'keywords', 'excludeKeywords', 'keywordNames', 'yearFrom', 'yearTo',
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
  keywordNames?: unknown;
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

/** Max free-text keyword names the model may return (the schema rule
 *  is taught in the prompt; this is the hard server-side cap). */
const KEYWORD_NAMES_CAP = 6;
/** The TOTAL keyword id cap after merging taxonomy ids + resolved
 *  names (the URL + TMDB query stay bounded). */
const KEYWORD_TOTAL_CAP = 10;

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

/** OWNER FEEDBACK 2b — resolve the model's free-text keywordNames
 *  through the EXISTING cached TMDB /search/keyword exact-name
 *  resolver (the helper the mood bundles use). Unresolvable names
 *  are DROPPED; resolved ids are merged into the keyword list (capped)
 *  and registered so every chip surface can label them honestly. */
async function resolveKeywordNames(names: unknown, keywordIds: number[]): Promise<void> {
  if (!Array.isArray(names)) return;
  const candidates = names
    .filter((name): name is string => typeof name === 'string')
    .map((name) => name.trim().toLowerCase())
    .filter(Boolean)
    .slice(0, KEYWORD_NAMES_CAP);
  if (candidates.length === 0) return;
  const resolved = await Promise.all(
    candidates.map(async (name) => {
      let id: number | null = null;
      try {
        id = await resolveKeywordIdByName(name);
      } catch {
        id = null;
      }
      return { name, id };
    })
  );
  const labels: { id: number; label: string }[] = [];
  for (const { name, id } of resolved) {
    if (id === null || keywordIds.includes(id)) continue;
    if (keywordIds.length >= KEYWORD_TOTAL_CAP) break;
    keywordIds.push(id);
    labels.push({ id, label: name });
  }
  if (labels.length > 0) registerDiscoverKeywordLabels(labels);
}

/** Validate the model output against the taxonomy and build the final
 *  filter state. Returns null when the model produced NOTHING usable
 *  (the caller falls back to the offline parser). */
async function validateLlmOutput(output: LlmFilterOutput, phraseExtras: { unmatched: string }): Promise<DiscoverVibeResponse | null> {
  const type: DiscoverFilterType =
    output.type === 'movie' || output.type === 'tv' || output.type === 'anime' ? output.type : 'all';
  const genreIds = idList(output.genres, isDiscoverGenreId, 12);
  const excludeGenreIds = idList(output.excludeGenres, isDiscoverGenreId, 12);
  const keywordIds = idList(output.keywords, (id) => DISCOVER_TAG_BY_ID.has(id), KEYWORD_TOTAL_CAP);
  const excludeKeywordIds = idList(output.excludeKeywords, (id) => DISCOVER_TAG_BY_ID.has(id), 10);
  // OWNER FEEDBACK 2b — the free-text keywordNames resolve here, AFTER
  // the taxonomy ids, so a name the tag list does not carry ("splatter"
  // before it shipped, "backwoods", …) still lands as a real TMDB
  // keyword id (total capped) instead of being lost.
  await resolveKeywordNames(output.keywordNames, keywordIds);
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
  //    parser found something. OWNER FEEDBACK 2e — the honest
  //    NOT-UNDERSTOOD guard: a result whose ONLY dimension is the type
  //    (or just a sort) is NOT an understanding — it would render the
  //    20,000-title "just movies" grid from the screenshot. Such
  //    results fall through to the parser and, if that is type-only
  //    too, to the empty result (the UI shows the "Couldn't read
  //    that" note instead of a catalog dump).
  if (response && discoverVibeHasSemanticDimension(response.filter)) {
    await cacheResponse(key, response);
    return response;
  }
  if (discoverVibeHasSemanticDimension(offlineResponse.filter)) {
    await cacheResponse(key, offlineResponse);
    return offlineResponse;
  }

  // 4. Nothing understood — an honest empty result (cached briefly).
  const empty = emptyResponse(offline.unmatched);
  await cacheResponse(key, empty);
  return empty;
}
