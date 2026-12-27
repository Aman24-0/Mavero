// ============================================================
// MAVERO — Discover redesign P3: the OFFLINE VIBE PARSER (shared,
// client+server safe — pure function, no network, no DOM).
//
// parseDiscoverVibe("dark thriller under 2 hours") turns a natural-
// language phrase into the SAME DiscoverFilterState the filter bar
// uses (so it serialises into the SAME URL state via
// serializeDiscoverFilterParams), plus:
//   - understood: VibeToken[] — one chip per matched dimension
//     ({ label, kind, remove? }) for the vibe box "I understood" row;
//     `remove` is the DiscoverFilterChipDimension the ✕ button feeds
//     into removeDiscoverFilterChip() (mood/collection tokens carry
//     no remove — the UI resets the whole vibe instead);
//   - unmatched: the leftover words nothing in the taxonomy mapped to
//     (honest — the UI can show what was NOT understood).
//
// Matching priority (the P3 spec order, with ONE deliberate swap —
// tag phrases run BEFORE plain genres, longest variant first, so
// "psychological thriller" is not robbed by the Thriller genre):
//   a. TYPE       anime / series|show|tv / movie|film
//   b. MOOD       a DISCOVER_MOODS label word → the mood bundle
//                 (exactly what tapping the mood chip does). A PURE
//                 mood match keeps the preset (URL = ?mood=<id>,
//                 the chip lights up); mood + any extra dimension
//                 serialises the merged fields explicitly instead
//                 (the P2 preset URL contract: a preset state carries
//                 ONLY its key, so extras would be dropped).
//   i. NEGATION   "not comedy" / "no horror" / "without romance" /
//                 "not slasher" → excludeGenres / excludeKeywords —
//                 scanned BEFORE includes so "not comedy" never also
//                 adds +Comedy.
//   v. VIBE GROUPS intent words (owner feedback) — gore/blood words
//                 (gore, gory, bloody, blood, splatter, khoon, khoon
//                 kharaba/kharabe) → Horror 27 + Thriller 53 + the
//                 gore/splatter/blood keywords; violence words
//                 (violent, violence, murder, massacre, torture,
//                 cannibal, maar dhaad) → Thriller 53 + Action 28 +
//                 the violence/massacre/murder/torture/cannibal
//                 keywords. The parser reads the VIBE, not the words.
//   d. TAGS       verified DISCOVER_TAGS keyword ids (+ simple plural
//                 inflections: slashers, heists, zombies).
//   c. GENRES     genre synonyms → taxonomy genre ids (Hinglish
//                 included: darawani → Horror, hasi → Comedy,
//                 pyar/pyaar → Romance).
//   e. RUNTIME    "under 2 hours" / "<2h" / "under 120 min" → 120;
//                 "short"/"quick" → 90.
//   f. YEAR       "90s" → 1990–1999 · a 4-digit year → that year ·
//                 "new"/"recent"/"latest"/"nayi" → yearFrom = current−1 ·
//                 "classic"/"old"/"purani" → yearTo 1999.
//   g. RATING     good → 7 · great → 7.5 · best/highly rated → 8.
//   h. LANGUAGE   korean→ko · japanese→ja · hindi/bollywood→hi ·
//                 english/hollywood→en · spanish→es · turkish→tr ·
//                 tamil→ta · telugu→te.
//
// ANIME note: "anime" sets type='anime' ONLY — no genre 16, no
// language ja. The server's anime legs FORCE the established 16+ja
// definition and intersect the user's genres per row; adding 16 to
// genreIds would make that intersection match every row (16 is on
// every anime row) and silently widen the filter.
//
// Also exported: discoverVibeTokensFromFilter() — rebuilds the
// understood tokens FROM a filter state (used by the server to label
// the VALIDATED LLM output honestly — the model's own `understood`
// array is never trusted verbatim) — and
// discoverVibeHasSemanticDimension(), the honest "NOT UNDERSTOOD"
// guard (a type-only parse is not an understanding; it would render
// a 20,000-title grid of everything).
// ============================================================

import {
  DISCOVER_COLLECTION_BY_ID,
  DISCOVER_FILTER_DEFAULT,
  DISCOVER_FILTER_LANGUAGES,
  DISCOVER_GENRES,
  DISCOVER_MOOD_BY_ID,
  discoverKeywordLabel,
  DISCOVER_TAGS,
  discoverBundleToFilterState,
  mergeDiscoverBundleFilter,
  type DiscoverBundleFilter,
  type DiscoverFilterChipDimension,
  type DiscoverFilterState,
  type DiscoverFilterType
} from './discover-taxonomy';

// ------------------------------------------------------------
// Public types.
// ------------------------------------------------------------

/** One "I understood" chip: a human label + which kind of dimension
 *  it came from. `remove` (when present) is the removable dimension
 *  for the ✕ button — removeDiscoverFilterChip(state, token.remove). */
export type VibeToken = {
  label: string;
  kind: 'type' | 'mood' | 'collection' | 'genre' | 'excludeGenre' | 'tag' | 'excludeTag' | 'runtime' | 'year' | 'rating' | 'votes' | 'votesMax' | 'language' | 'sort';
  remove?: DiscoverFilterChipDimension;
};

export type DiscoverVibeParse = {
  /** The SAME state shape the filter bar uses — serialises into the
   *  SAME URL state (serializeDiscoverFilterParams). */
  filter: DiscoverFilterState;
  understood: VibeToken[];
  /** Leftover words the taxonomy could not map (stop words stripped). */
  unmatched: string;
};

// ------------------------------------------------------------
// Normalisation + match bookkeeping.
// ------------------------------------------------------------

/** Lowercase, punctuation → space (hyphens fold so "sci-fi" → "sci fi",
 *  "feel-good" → "feel good"), collapse whitespace. `<` is KEPT so the
 *  "<2h" runtime form still matches. */
function normalizePhrase(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s<]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Find the first match of `pattern` in `text` and return it together
 *  with the text minus the matched span (the span is consumed). */
function takeMatch(text: string, pattern: RegExp): { match: RegExpMatchArray; rest: string } | null {
  const match = text.match(pattern);
  if (!match || match.index === undefined) return null;
  const rest = `${text.slice(0, match.index)} ${text.slice(match.index + match[0].length)}`;
  return { match, rest };
}

/** The unmatched remainder — stop words and empties stripped so the
 *  leftover reads like the user's own words ("villain"), not noise.
 *  The Hinglish connector words ("type ki", "wali") are stop words too. */
const STOP_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'of', 'for', 'with', 'some', 'any', 'please', 'me', 'my', 'we', 'i', 'us',
  'want', 'wanna', 'need', 'like', 'feeling', 'feel', 'something', 'thing', 'stuff', 'watch', 'watching',
  'but', 'just', 'only', 'really', 'very', 'much', 'lots', 'lot',
  'to', 'on', 'in', 'at', 'that', 'this', 'it', 'its', 'is', 'are', 'be', 'give', 'about', 'from', 'night',
  'tonight', 'now', 'today', 'vibe', 'vibes', 'recommend', 'recommendation', 'recommendations', 'good',
  'type', 'kind', 'sort', 'ki', 'ke', 'ka', 'wala', 'wali', 'wale'
]);

function unmatchedRemainder(text: string): string {
  return text
    .split(' ')
    .map((word) => word.trim())
    .filter((word) => word.length > 0 && !STOP_WORDS.has(word))
    .join(' ');
}

// ------------------------------------------------------------
// The synonym tables.
// ------------------------------------------------------------

/** Genre synonyms → taxonomy genre id (the P3 spec table; plurals and
 *  the obvious industry words included). */
const GENRE_SYNONYMS: readonly { id: number; words: readonly string[] }[] = [
  { id: 27, words: ['scary', 'horror', 'horrors', 'spooky', 'creepy', 'darawani', 'darawna'] },
  { id: 35, words: ['funny', 'comedy', 'comedies', 'hasi'] },
  { id: 10749, words: ['romantic', 'romance', 'love story', 'love stories', 'pyar', 'pyaar', 'date', 'date night'] },
  { id: 28, words: ['action'] },
  { id: 878, words: ['sci fi', 'science fiction', 'scifi'] },
  { id: 53, words: ['thriller', 'thrillers', 'suspense'] },
  { id: 80, words: ['crime', 'gangster', 'gangsters', 'mobster'] },
  { id: 9648, words: ['mystery', 'mysteries'] },
  { id: 18, words: ['drama', 'dramas'] },
  { id: 16, words: ['animation', 'animated', 'cartoon', 'cartoons'] },
  { id: 14, words: ['fantasy'] },
  { id: 12, words: ['adventure'] },
  { id: 99, words: ['documentary', 'documentaries', 'docuseries', 'doc'] },
  { id: 10751, words: ['family'] },
  { id: 10752, words: ['war'] },
  { id: 37, words: ['western', 'westerns'] },
  { id: 36, words: ['history', 'historical', 'historic'] },
  { id: 10402, words: ['music', 'musical', 'musicals'] }
];

/** Mood label words → mood id (the DISCOVER_MOODS labels, normalized
 *  exactly like normalizePhrase folds them, plus spelling variants). */
const MOOD_MATCHERS: readonly { id: string; words: readonly string[] }[] = [
  { id: 'edge-of-seat', words: ['edge of seat', 'edge of your seat', 'edge of my seat', 'edge of the seat', 'on the edge of my seat'] },
  { id: 'feel-good', words: ['feel good', 'feelgood', 'heart warming', 'heartwarming', 'uplifting'] },
  { id: 'mind-bending', words: ['mind bending', 'mindbending', 'trippy'] },
  { id: 'chilling', words: ['chilling', 'spine chilling'] },
  { id: 'laugh-out-loud', words: ['laugh out loud', 'hilarious', 'lol'] },
  { id: 'epic', words: ['epic'] },
  { id: 'cozy', words: ['cozy', 'cosy', 'comfort watch', 'comfort movie', 'comfort show'] }
];

const LANGUAGE_MATCHERS: readonly { code: string; words: readonly string[] }[] = [
  { code: 'ko', words: ['korean', 'k drama', 'kdrama'] },
  { code: 'ja', words: ['japanese'] },
  { code: 'hi', words: ['hindi', 'bollywood'] },
  { code: 'en', words: ['english', 'hollywood'] },
  { code: 'es', words: ['spanish'] },
  { code: 'tr', words: ['turkish'] },
  { code: 'ta', words: ['tamil'] },
  { code: 'te', words: ['telugu'] }
];

/** Tag match variants: the verified keyword name (hyphens already
 *  folded to spaces by normalisation) + simple plural inflection. */
function tagVariants(name: string): string[] {
  const folded = name.replace(/-/g, ' ');
  const variants = [folded];
  if (!folded.endsWith('s')) variants.push(`${folded}s`);
  return variants;
}

// -----------------------------------------------------------
// VIBE WORD GROUPS (owner feedback — the parser must read the VIBE,
// not just copy words). A word that carries an INTENT maps to BOTH
// the matching genres AND the verified gore/violence tag ids, so the
// offline fallback produces the same semantic result the LLM prompt
// rules teach: "bloody gore movies" → Horror 27 + Thriller 53 + the
// gore/splatter/blood keywords. Hinglish reads too: khoon / khoon
// kharaba / khoon kharabe = blood & gore; maar dhaad = violence &
// action. (darawani / hasi / pyar live in GENRE_SYNONYMS above; the
// year words purani / nayi in the year matchers below.)
// -----------------------------------------------------------
const VIBE_GROUPS: readonly { words: readonly string[]; genreIds: readonly number[]; tagIds: readonly number[] }[] = [
  {
    // gore / blood intent
    words: ['gore', 'gory', 'bloody', 'blood', 'splatter', 'khoon', 'khoon kharaba', 'khoon kharabe'],
    genreIds: [27, 53],
    tagIds: [10292, 344603, 284439] // gore · splatter · blood (verified)
  },
  {
    // violence / killing intent
    words: ['violent', 'violence', 'murder', 'murders', 'murderous', 'massacre', 'torture', 'cannibal', 'maar dhaad', 'maar dhad'],
    genreIds: [53, 28],
    tagIds: [312898, 14546, 9826, 13006, 14895] // violence · massacre · murder · torture · cannibal (verified)
  }
];

const TAG_MATCHERS: readonly { id: number; words: readonly string[] }[] = DISCOVER_TAGS.map((tag) => ({
  id: tag.id,
  words: tagVariants(tag.name)
})).sort((a, b) => Math.max(...b.words.map((w) => w.length)) - Math.max(...a.words.map((w) => w.length)));

function alternativesRegex(words: readonly string[]): string {
  // Longest alternatives first so "science fiction" wins over "sci fi"
  // partial overlaps inside the alternation.
  const sorted = [...words].sort((a, b) => b.length - a.length);
  return sorted.map((word) => word.replace(/[<]/g, '')).join('|');
}

function buildPhraseRegex(words: readonly string[]): RegExp {
  return new RegExp(`\\b(?:${alternativesRegex(words)})\\b`);
}

function buildNegatedRegex(words: readonly string[]): RegExp {
  return new RegExp(`\\b(?:not|no|without|excluding|except|exclude)\\s+(?:the\\s+)?(?:${alternativesRegex(words)})\\b`);
}

const GENRE_WORD_BY_ID = new Map<number, string>(DISCOVER_GENRES.map((genre) => [genre.id, genre.name]));

// ------------------------------------------------------------
// Token label helpers (shared with discoverVibeTokensFromFilter).
// ------------------------------------------------------------

function yearLabel(yearFrom: number | null, yearTo: number | null): string {
  if (yearFrom !== null && yearTo !== null) return yearFrom === yearTo ? String(yearFrom) : `${yearFrom}–${yearTo}`;
  if (yearFrom !== null) return `${yearFrom}+`;
  return `–${yearTo}`;
}

function typeLabel(type: DiscoverFilterType): string {
  if (type === 'movie') return 'Movies';
  if (type === 'tv') return 'Shows';
  if (type === 'anime') return 'Anime';
  return 'All';
}

// ------------------------------------------------------------
// The parser.
// ------------------------------------------------------------

/** Rebuild the understood tokens FROM a filter state — the honest
 *  labels of what is ACTUALLY applied. Used by the server for the
 *  validated LLM output (the model's own `understood` array is never
 *  trusted verbatim) and available to any client that holds a state. */
export function discoverVibeTokensFromFilter(state: DiscoverFilterState): VibeToken[] {
  const tokens: VibeToken[] = [];
  if (state.preset) {
    const label =
      state.preset.kind === 'mood'
        ? (DISCOVER_MOOD_BY_ID.get(state.preset.id)?.label ?? state.preset.id)
        : (DISCOVER_COLLECTION_BY_ID.get(state.preset.id)?.title ?? state.preset.id);
    tokens.push({ label, kind: state.preset.kind });
  }
  if (state.type !== 'all') tokens.push({ label: typeLabel(state.type), kind: 'type' });
  for (const id of state.genreIds) {
    tokens.push({ label: GENRE_WORD_BY_ID.get(id) ?? `Genre ${id}`, kind: 'genre', remove: { kind: 'genre', id } });
  }
  for (const id of state.excludeGenreIds) {
    tokens.push({ label: `No ${GENRE_WORD_BY_ID.get(id) ?? `Genre ${id}`}`, kind: 'excludeGenre', remove: { kind: 'excludeGenre', id } });
  }
  for (const id of state.keywordIds) {
    tokens.push({ label: discoverKeywordLabel(id) ?? `Tag ${id}`, kind: 'tag', remove: { kind: 'keyword', id } });
  }
  for (const id of state.excludeKeywordIds) {
    tokens.push({ label: `No ${discoverKeywordLabel(id) ?? `Tag ${id}`}`, kind: 'excludeTag', remove: { kind: 'excludeKeyword', id } });
  }
  if (state.yearFrom !== null || state.yearTo !== null) {
    tokens.push({ label: yearLabel(state.yearFrom, state.yearTo), kind: 'year', remove: { kind: 'year' } });
  }
  if (state.minRating !== null) tokens.push({ label: `★ ${state.minRating}+`, kind: 'rating', remove: { kind: 'rating' } });
  if (state.minVotes !== null) tokens.push({ label: `${state.minVotes}+ votes`, kind: 'votes', remove: { kind: 'votes' } });
  if (state.maxVotes !== null) tokens.push({ label: `≤ ${state.maxVotes} votes`, kind: 'votesMax', remove: { kind: 'votesMax' } });
  if (state.runtimeMax !== null) tokens.push({ label: `≤ ${state.runtimeMax} min`, kind: 'runtime', remove: { kind: 'runtime' } });
  if (state.language) {
    const label = DISCOVER_FILTER_LANGUAGES.find((option) => option.code === state.language)?.label ?? state.language;
    tokens.push({ label, kind: 'language', remove: { kind: 'language' } });
  }
  if (state.sort !== 'popularity') {
    tokens.push({ label: state.sort === 'rating' ? 'Rating' : 'Newest', kind: 'sort', remove: { kind: 'sort' } });
  }
  return tokens;
}

const YEAR_CAP = new Date().getFullYear();

function clampYear(value: number): number | null {
  const year = Math.floor(value);
  // The URL contract caps years at current+1 (parseDiscoverFilterParams).
  return year >= 1900 && year <= YEAR_CAP + 1 ? year : null;
}

/** OWNER FEEDBACK — the honest "NOT UNDERSTOOD" guard: a parse that
 *  carries NO semantic dimension (only `type`, i.e. no genres, no
 *  keywords, no mood/collection, no year/rating/runtime/language)
 *  is NOT an understanding — it would render a 20,000-title grid of
 *  every movie. Used by the vibe box AND the server chain to treat
 *  such parses as not-understood (the empty filter + the "Couldn't
 *  read that" note). Sort alone is NOT semantic either (it only
 *  re-orders the whole catalog). */
export function discoverVibeHasSemanticDimension(state: DiscoverFilterState): boolean {
  return (
    state.preset !== null ||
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
    state.language !== null
  );
}

export function parseDiscoverVibe(text: string): DiscoverVibeParse {
  const normalized = normalizePhrase(text);
  let rest = normalized;

  // The matched dimensions (explicit world — everything except a pure
  // mood match lives here before being merged into the state).
  let type: DiscoverFilterType = 'all';
  let moodId: string | null = null;
  const genreIds: number[] = [];
  const excludeGenreIds: number[] = [];
  const keywordIds: number[] = [];
  const excludeKeywordIds: number[] = [];
  let yearFrom: number | null = null;
  let yearTo: number | null = null;
  let minRating: number | null = null;
  let runtimeMax: number | null = null;
  let language: string | null = null;
  const understood: VibeToken[] = [];

  const addGenre = (id: number, label: string) => {
    // Dedupe BOTH the id list and the chip: a word can be matched by
    // two passes (a vibe group + the plain genre pass) — one chip.
    if (genreIds.includes(id)) return;
    genreIds.push(id);
    understood.push({ label, kind: 'genre', remove: { kind: 'genre', id } });
  };
  const addExcludeGenre = (id: number) => {
    if (excludeGenreIds.includes(id)) return;
    excludeGenreIds.push(id);
    understood.push({ label: `No ${GENRE_WORD_BY_ID.get(id) ?? `Genre ${id}`}`, kind: 'excludeGenre', remove: { kind: 'excludeGenre', id } });
  };
  const addKeyword = (id: number) => {
    if (keywordIds.includes(id)) return;
    keywordIds.push(id);
    understood.push({ label: discoverKeywordLabel(id) ?? `Tag ${id}`, kind: 'tag', remove: { kind: 'keyword', id } });
  };
  const addExcludeKeyword = (id: number) => {
    if (excludeKeywordIds.includes(id)) return;
    excludeKeywordIds.push(id);
    understood.push({ label: `No ${discoverKeywordLabel(id) ?? `Tag ${id}`}`, kind: 'excludeTag', remove: { kind: 'excludeKeyword', id } });
  };
  const hasExtras = () =>
    type !== 'all' ||
    genreIds.length > 0 ||
    excludeGenreIds.length > 0 ||
    keywordIds.length > 0 ||
    excludeKeywordIds.length > 0 ||
    yearFrom !== null ||
    yearTo !== null ||
    minRating !== null ||
    runtimeMax !== null ||
    language !== null;

  // --- a. TYPE ------------------------------------------------
  const animeMatch = takeMatch(rest, /\banime\b/);
  if (animeMatch) {
    rest = animeMatch.rest;
    type = 'anime';
    understood.push({ label: 'Anime', kind: 'type' });
  } else {
    const tvMatch = takeMatch(rest, /\b(?:series|shows?|tv|episodes?)\b/);
    if (tvMatch) {
      rest = tvMatch.rest;
      type = 'tv';
      understood.push({ label: 'Shows', kind: 'type' });
    } else {
      const movieMatch = takeMatch(rest, /\b(?:movies?|films?)\b/);
      if (movieMatch) {
        rest = movieMatch.rest;
        type = 'movie';
        understood.push({ label: 'Movies', kind: 'type' });
      }
    }
  }
  if (type !== 'all') {
    // The other type words are consumed silently — "anime series",
    // "tv movie night" never leave "series" sitting in the unmatched
    // remainder (the type is ONE dimension, the first word won).
    let leftover = takeMatch(rest, /\b(?:anime|series|shows?|tv|episodes?|movies?|films?)\b/);
    while (leftover) {
      rest = leftover.rest;
      leftover = takeMatch(rest, /\b(?:anime|series|shows?|tv|episodes?|movies?|films?)\b/);
    }
  }

  // --- b. MOOD ------------------------------------------------
  for (const mood of MOOD_MATCHERS) {
    const hit = takeMatch(rest, buildPhraseRegex(mood.words));
    if (hit) {
      rest = hit.rest;
      moodId = mood.id;
      const entry = DISCOVER_MOOD_BY_ID.get(mood.id);
      understood.push({ label: entry?.label ?? mood.id, kind: 'mood' });
      break; // one mood per phrase — the first (highest-priority) wins
    }
  }

  // --- i. NEGATION (before includes so "not comedy" never also adds it)
  for (const entry of GENRE_SYNONYMS) {
    const hit = takeMatch(rest, buildNegatedRegex(entry.words));
    if (hit) {
      rest = hit.rest;
      addExcludeGenre(entry.id);
    }
  }
  for (const tag of TAG_MATCHERS) {
    const hit = takeMatch(rest, buildNegatedRegex(tag.words));
    if (hit) {
      rest = hit.rest;
      addExcludeKeyword(tag.id);
    }
  }

  // --- v. VIBE GROUPS (intent words → genres + verified tags, BEFORE
  //        the plain tag/genre passes so "bloody gore movies" reads as
  //        Horror + Thriller + gore/splatter/blood, not bare words)
  for (const group of VIBE_GROUPS) {
    const hit = takeMatch(rest, buildPhraseRegex(group.words));
    if (hit) {
      rest = hit.rest;
      for (const id of group.genreIds) {
        addGenre(id, GENRE_WORD_BY_ID.get(id) ?? `Genre ${id}`);
      }
      for (const id of group.tagIds) {
        addKeyword(id);
      }
    }
  }

  // --- d. TAGS (phrases before plain genres so "psychological
  //        thriller" is not robbed by the Thriller genre)
  for (const tag of TAG_MATCHERS) {
    const hit = takeMatch(rest, buildPhraseRegex(tag.words));
    if (hit) {
      rest = hit.rest;
      addKeyword(tag.id);
    }
  }

  // --- c. GENRES ----------------------------------------------
  for (const entry of GENRE_SYNONYMS) {
    const hit = takeMatch(rest, buildPhraseRegex(entry.words));
    if (hit) {
      rest = hit.rest;
      addGenre(entry.id, GENRE_WORD_BY_ID.get(entry.id) ?? `Genre ${entry.id}`);
    }
  }

  // --- e. RUNTIME ---------------------------------------------
  const runtimeHours = takeMatch(rest, /(?:under|below|less than|max|maximum|at most|<)\s*(\d{1,3})\s*(?:hours?|hrs?|h)\b/);
  if (runtimeHours) {
    rest = runtimeHours.rest;
    runtimeMax = Math.min(300, Math.max(30, Number(runtimeHours.match[1]) * 60));
  } else {
    const runtimeMinutes = takeMatch(rest, /(?:under|below|less than|max|maximum|at most|<)\s*(\d{1,3})\s*(?:minutes?|mins?|m)\b/);
    if (runtimeMinutes) {
      rest = runtimeMinutes.rest;
      runtimeMax = Math.min(300, Math.max(30, Number(runtimeMinutes.match[1])));
    } else {
      // Bare "2h" / "90 min" (e.g. "<2h" keeps its `<` above; a plain
      // "2 hour movie" still reads as a runtime window).
      const bareHours = takeMatch(rest, /\b(\d{1,3})\s*(?:hours?|hrs?|h)\b/);
      if (bareHours) {
        rest = bareHours.rest;
        runtimeMax = Math.min(300, Math.max(30, Number(bareHours.match[1]) * 60));
      } else {
        const bareMinutes = takeMatch(rest, /\b(\d{2,3})\s*(?:minutes?|mins?)\b/);
        if (bareMinutes) {
          rest = bareMinutes.rest;
          runtimeMax = Math.min(300, Math.max(30, Number(bareMinutes.match[1])));
        }
      }
    }
  }
  if (runtimeMax === null) {
    const shortMatch = takeMatch(rest, /\b(?:short|quick(?:ie)?)\b/);
    if (shortMatch) {
      rest = shortMatch.rest;
      runtimeMax = 90;
    }
  }
  if (runtimeMax !== null) {
    understood.push({ label: `≤ ${runtimeMax} min`, kind: 'runtime', remove: { kind: 'runtime' } });
  }

  // --- f. YEAR ------------------------------------------------
  // Decades first ("1990s" and "90s" must not be read as bare years).
  const decade4 = takeMatch(rest, /\b(\d{4})s\b/);
  const decade2 = decade4 ? null : takeMatch(rest, /\b(\d{2})s\b/);
  if (decade4) {
    rest = decade4.rest;
    const start = clampYear(Number(decade4.match[1]));
    if (start !== null) {
      yearFrom = start;
      yearTo = Math.min(YEAR_CAP + 1, start + 9);
    }
  } else if (decade2) {
    rest = decade2.rest;
    const n = Number(decade2.match[1]);
    const start = n >= 30 ? 1900 + n : 2000 + n;
    if (start >= 1900 && start <= YEAR_CAP + 1) {
      yearFrom = start;
      yearTo = Math.min(YEAR_CAP + 1, start + 9);
    }
  } else {
    const bareYear = takeMatch(rest, /\b(19\d{2}|20\d{2})\b/);
    if (bareYear) {
      rest = bareYear.rest;
      const year = clampYear(Number(bareYear.match[1]));
      if (year !== null) {
        yearFrom = year;
        yearTo = year;
      }
    }
  }
  if (yearFrom === null && yearTo === null) {
    const recent = takeMatch(rest, /\b(?:new|recent|latest|nayi)\b/);
    if (recent) {
      rest = recent.rest;
      yearFrom = Math.max(1900, YEAR_CAP - 1);
    } else {
      const classic = takeMatch(rest, /\b(?:classic|classics|old|purani)\b/);
      if (classic) {
        rest = classic.rest;
        yearTo = 1999;
      }
    }
  }
  if (yearFrom !== null || yearTo !== null) {
    understood.push({ label: yearLabel(yearFrom, yearTo), kind: 'year', remove: { kind: 'year' } });
  }

  // --- g. RATING ----------------------------------------------
  const best = takeMatch(rest, /\b(?:best|highly rated|top rated|toprated)\b/);
  if (best) {
    rest = best.rest;
    minRating = 8;
  } else {
    const great = takeMatch(rest, /\bgreat\b/);
    if (great) {
      rest = great.rest;
      minRating = 7.5;
    } else {
      const good = takeMatch(rest, /\bgood\b/);
      if (good) {
        rest = good.rest;
        minRating = 7;
      }
    }
  }
  if (minRating !== null) {
    understood.push({ label: `★ ${minRating}+`, kind: 'rating', remove: { kind: 'rating' } });
  }

  // --- h. LANGUAGE / INDUSTRY ---------------------------------
  for (const entry of LANGUAGE_MATCHERS) {
    const hit = takeMatch(rest, buildPhraseRegex(entry.words));
    if (hit) {
      rest = hit.rest;
      language = entry.code;
      const label = DISCOVER_FILTER_LANGUAGES.find((option) => option.code === entry.code)?.label ?? entry.code;
      understood.push({ label, kind: 'language', remove: { kind: 'language' } });
      break;
    }
  }

  // --- Assemble the filter state ------------------------------
  let filter: DiscoverFilterState;
  if (moodId !== null && !hasExtras()) {
    // PURE mood match — exactly what tapping the mood chip does: the
    // preset state serialises to ONLY ?mood=<id> (the chip lights up,
    // the grid header shows the mood title + blurb).
    const mood = DISCOVER_MOOD_BY_ID.get(moodId);
    filter = discoverBundleToFilterState((mood?.filter ?? {}) as DiscoverBundleFilter, { kind: 'mood', id: moodId });
  } else if (moodId !== null) {
    // Mood + explicit extras — no preset key (a preset URL carries ONLY
    // its id), the merged fields serialize explicitly. The ONE shared
    // merge implementation does the union / scalar-wins work.
    const mood = DISCOVER_MOOD_BY_ID.get(moodId);
    const merged = mergeDiscoverBundleFilter(mood?.filter ?? {}, {
      genreIds,
      excludeGenreIds,
      keywordIds,
      excludeKeywordIds,
      yearFrom,
      yearTo,
      minRating,
      minVotes: null,
      maxVotes: null,
      runtimeMax,
      language,
      sort: 'popularity'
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
      preset: null
    };
    filter.type = type;
  } else {
    filter = {
      ...DISCOVER_FILTER_DEFAULT,
      type,
      genreIds,
      excludeGenreIds,
      keywordIds,
      excludeKeywordIds,
      yearFrom,
      yearTo,
      minRating,
      runtimeMax,
      language
    };
  }

  return { filter, understood, unmatched: unmatchedRemainder(rest) };
}
