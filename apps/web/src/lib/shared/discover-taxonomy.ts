// ============================================================
// MAVERO — Discover redesign P1: filter taxonomy (shared, client-safe).
//
// ONE shared source of truth for the Discover filter sheet:
//   - GENRES: the FULL official TMDB movie + TV genre lists (deduped by
//     id, with a `kind` flag for genres that exist on only one side).
//   - TAGS: curated sub-genre / trope keywords ("slasher", "time loop",
//     "isekai", ...) as REAL TMDB keyword ids — every id below was
//     verified against TMDB's own keyword search (exact slug match) on
//     2026-12-27; keywords with no verifiable id are NOT shipped.
//   - LANGUAGES: the closed original-language chip list.
//   - MOODS / COLLECTIONS / HIDDEN GEMS (P2): curated filter presets —
//     complete, valid payload bundles for the discovery layer on the
//     default view (mood chips ?mood=, collection rails ?collection=,
//     the Hidden gems rail) — same taxonomy ids, one merge + one
//     serialiser code path.
//
// The browser renders chips from these lists and sends ids; the server
// validates the SAME closed genre/language sets (discover-filter.ts)
// so no invented value can reach TMDB. Keyword ids are validated as
// digits server-side (the keyword space is large; the ids themselves
// come from THIS file).
//
// Client-safe: pure data + pure helpers, no server imports.
// ============================================================

export type DiscoverFilterType = 'all' | 'movie' | 'tv' | 'anime';
export type DiscoverFilterSort = 'popularity' | 'rating' | 'newest';
/** Which TMDB taxonomy sides carry this genre. */
export type DiscoverGenreKind = 'movie' | 'tv' | 'both';

export type DiscoverGenreOption = {
  /** Real TMDB genre id. */
  id: number;
  /** Official TMDB genre name. */
  name: string;
  kind: DiscoverGenreKind;
};

export type DiscoverTagOption = {
  /** Real, verified TMDB keyword id. */
  id: number;
  /** TMDB's own keyword name (slug source of truth). */
  name: string;
  /** Chip label (may differ in romanization from `name`, e.g. Shojo). */
  label: string;
};

export type DiscoverLanguageOption = { code: string; label: string };

// ------------------------------------------------------------
// GENRES — the FULL TMDB movie (19) + TV (16) genre lists, deduped by
// id. A genre present in BOTH official lists is `kind: 'both'`; the
// movie-only and tv-only ids are flagged so a `movie` / `tv` filter
// never shows (or sends) a genre the target /discover endpoint does
// not carry. Source: TMDB /genre/movie/list + /genre/tv/list (stable
// public taxonomy; the same 16 tv ids + 19 movie ids the repo already
// cross-references in explorer-taxonomy.ts and the tmdb adapter).
// Alphabetical for predictable chip order.
// ------------------------------------------------------------
export const DISCOVER_GENRES: readonly DiscoverGenreOption[] = [
  { id: 28, name: 'Action', kind: 'movie' },
  { id: 10759, name: 'Action & Adventure', kind: 'tv' },
  { id: 12, name: 'Adventure', kind: 'movie' },
  { id: 16, name: 'Animation', kind: 'both' },
  { id: 35, name: 'Comedy', kind: 'both' },
  { id: 80, name: 'Crime', kind: 'both' },
  { id: 99, name: 'Documentary', kind: 'both' },
  { id: 18, name: 'Drama', kind: 'both' },
  { id: 10751, name: 'Family', kind: 'both' },
  { id: 14, name: 'Fantasy', kind: 'movie' },
  { id: 36, name: 'History', kind: 'movie' },
  { id: 27, name: 'Horror', kind: 'movie' },
  { id: 10762, name: 'Kids', kind: 'tv' },
  { id: 10402, name: 'Music', kind: 'movie' },
  { id: 9648, name: 'Mystery', kind: 'both' },
  { id: 10763, name: 'News', kind: 'tv' },
  { id: 10764, name: 'Reality', kind: 'tv' },
  { id: 10749, name: 'Romance', kind: 'movie' },
  { id: 878, name: 'Science Fiction', kind: 'movie' },
  { id: 10765, name: 'Sci-Fi & Fantasy', kind: 'tv' },
  { id: 10766, name: 'Soap', kind: 'tv' },
  { id: 10767, name: 'Talk', kind: 'tv' },
  { id: 10770, name: 'TV Movie', kind: 'movie' },
  { id: 53, name: 'Thriller', kind: 'movie' },
  { id: 10768, name: 'War & Politics', kind: 'tv' },
  { id: 10752, name: 'War', kind: 'movie' },
  { id: 37, name: 'Western', kind: 'both' }
];

/** Closed genre-id validation set (server + client). */
export const DISCOVER_GENRE_IDS: readonly number[] = DISCOVER_GENRES.map((genre) => genre.id);

export function isDiscoverGenreId(id: number): boolean {
  return DISCOVER_GENRE_IDS.includes(id);
}

/** Genres shown for a filter type — a `movie` / `tv` filter only offers
 *  genres the corresponding TMDB /discover endpoint actually carries. */
export function discoverGenresForType(type: DiscoverFilterType): readonly DiscoverGenreOption[] {
  if (type === 'movie') return DISCOVER_GENRES.filter((genre) => genre.kind !== 'tv');
  if (type === 'tv') return DISCOVER_GENRES.filter((genre) => genre.kind !== 'movie');
  return DISCOVER_GENRES;
}

// ------------------------------------------------------------
// TAGS (sub-genres / tropes) — REAL TMDB keyword ids, each verified
// against TMDB's own keyword search with an EXACT slug match
// (verified 2026-12-27; see the slug in each entry). One requested
// tag was dropped because TMDB has no such keyword:
//   - "villain protagonist" — TMDB's keyword search returns no
//     exact match (only "villain", "female protagonist", …) — never
//     ship a wrong id, so it is absent here.
// "Shojo" ships the TMDB keyword officially named "shoujo" (206437)
// — the alternate romanization of the same word, exact id verified.
// ------------------------------------------------------------
export const DISCOVER_TAGS: readonly DiscoverTagOption[] = [
  { id: 12339, name: 'slasher', label: 'Slasher' },
  { id: 10714, name: 'serial killer', label: 'Serial killer' },
  { id: 163053, name: 'found footage', label: 'Found footage' },
  { id: 12565, name: 'psychological thriller', label: 'Psychological thriller' },
  { id: 6152, name: 'supernatural', label: 'Supernatural' },
  { id: 207268, name: 'neo-noir', label: 'Neo-noir' },
  { id: 10051, name: 'heist', label: 'Heist' },
  { id: 10854, name: 'time loop', label: 'Time loop' },
  { id: 9748, name: 'revenge', label: 'Revenge' },
  { id: 10683, name: 'coming of age', label: 'Coming of age' },
  { id: 10349, name: 'survival', label: 'Survival' },
  { id: 161176, name: 'space opera', label: 'Space opera' },
  { id: 12190, name: 'cyberpunk', label: 'Cyberpunk' },
  { id: 359337, name: 'post-apocalyptic', label: 'Post-apocalyptic' },
  { id: 12377, name: 'zombie', label: 'Zombie' },
  { id: 3133, name: 'vampire', label: 'Vampire' },
  { id: 779, name: 'martial arts', label: 'Martial arts' },
  { id: 33519, name: 'courtroom', label: 'Courtroom' },
  { id: 13116, name: 'one-man army', label: 'One-man army' },
  { id: 378, name: 'prison', label: 'Prison' },
  { id: 7312, name: 'road trip', label: 'Road trip' },
  { id: 240, name: 'underdog', label: 'Underdog' },
  { id: 4379, name: 'time travel', label: 'Time travel' },
  { id: 4565, name: 'dystopia', label: 'Dystopia' },
  { id: 470, name: 'spy', label: 'Spy' },
  { id: 381354, name: 'whodunit', label: 'Whodunit' },
  { id: 158126, name: 'creature feature', label: 'Creature feature' },
  { id: 283085, name: 'body horror', label: 'Body horror' },
  { id: 11800, name: 'mockumentary', label: 'Mockumentary' },
  { id: 9706, name: 'anthology', label: 'Anthology' },
  { id: 237451, name: 'isekai', label: 'Isekai' },
  { id: 388864, name: 'shonen', label: 'Shonen' },
  { id: 206437, name: 'shoujo', label: 'Shojo' },
  { id: 195668, name: 'seinen', label: 'Seinen' },
  { id: 384065, name: 'mecha', label: 'Mecha' },
  { id: 9914, name: 'slice of life', label: 'Slice of life' },
  { id: 6075, name: 'sports', label: 'Sports' },
  { id: 287664, name: 'idol', label: 'Idol' },
  { id: 10873, name: 'school', label: 'School' },
  { id: 292887, name: 'magical girl', label: 'Magical girl' },
  { id: 12380, name: 'tournament', label: 'Tournament' },
  // ------------------------------------------------------------
  // OWNER FEEDBACK EXTENSION — the vibe taxonomy had NO violence/gore
  // vocabulary, so "Bloody gore movies" had nothing to map to. Every
  // id below was verified the same day (2026-12-27) against TMDB's
  // own keyword search with an EXACT slug match AND against the
  // keyword's detail page (the canonical name in the page title):
  //   gore 10292 · splatter 344603 · blood 284439 · violence 312898 ·
  //   murder 9826 · massacre 14546 · torture 13006 · cannibal 14895 ·
  //   psychopath 6259 · monster 1299 · ghost 162846 · haunted house 3358 ·
  //   possession 9712 · exorcism 2626 · demon 15001 · witch 616 ·
  //   occult 156174 · curse 10541 · apocalypse 12332 · pandemic 188973 ·
  //   survival horror 50009 · home invasion 14903 · kidnapping 1930 ·
  //   stalker 6844 · mafia 10391 · drug cartel 10175 · bank robbery 15363 ·
  //   con artist 10453 · hitman 2708 · hacker 2157 · robot 14544 ·
  //   alien 9951 · alien invasion 14909 · dinosaur 12616 · superhero 9715.
  // Deliberately NOT shipped (verified but redundant or ambiguous):
  //   killer 15127 (serial killer + psychopath + slasher cover it),
  //   android 803 (robot covers it), invasion 4278 (alien invasion),
  //   cult 6158 (collides with "cult classic"), gangster 3149 (the
  //   Crime genre synonym covers it), epidemic 17995 (pandemic),
  //   zombie apocalypse 186565 (zombie), organized crime 10291,
  //   assassin 782 (hitman), corruption 417, artificial intelligence —
  //   TMDB's only keyword is "artificial intelligence (a.i.)" (310),
  //   not an exact-name match, so it never passes the verified rule.
  // Long-tail concepts outside this list resolve at RUNTIME through
  // the LLM's free-text keywordNames → resolveKeywordIdByName().
  // ------------------------------------------------------------
  { id: 10292, name: 'gore', label: 'Gore' },
  { id: 344603, name: 'splatter', label: 'Splatter' },
  { id: 284439, name: 'blood', label: 'Blood' },
  { id: 312898, name: 'violence', label: 'Violence' },
  { id: 9826, name: 'murder', label: 'Murder' },
  { id: 14546, name: 'massacre', label: 'Massacre' },
  { id: 13006, name: 'torture', label: 'Torture' },
  { id: 14895, name: 'cannibal', label: 'Cannibal' },
  { id: 6259, name: 'psychopath', label: 'Psychopath' },
  { id: 1299, name: 'monster', label: 'Monster' },
  { id: 162846, name: 'ghost', label: 'Ghost' },
  { id: 3358, name: 'haunted house', label: 'Haunted house' },
  { id: 9712, name: 'possession', label: 'Possession' },
  { id: 2626, name: 'exorcism', label: 'Exorcism' },
  { id: 15001, name: 'demon', label: 'Demon' },
  { id: 616, name: 'witch', label: 'Witch' },
  { id: 156174, name: 'occult', label: 'Occult' },
  { id: 10541, name: 'curse', label: 'Curse' },
  { id: 12332, name: 'apocalypse', label: 'Apocalypse' },
  { id: 188973, name: 'pandemic', label: 'Pandemic' },
  { id: 50009, name: 'survival horror', label: 'Survival horror' },
  { id: 14903, name: 'home invasion', label: 'Home invasion' },
  { id: 1930, name: 'kidnapping', label: 'Kidnapping' },
  { id: 6844, name: 'stalker', label: 'Stalker' },
  { id: 10391, name: 'mafia', label: 'Mafia' },
  { id: 10175, name: 'drug cartel', label: 'Drug cartel' },
  { id: 15363, name: 'bank robbery', label: 'Bank robbery' },
  { id: 10453, name: 'con artist', label: 'Con artist' },
  { id: 2708, name: 'hitman', label: 'Hitman' },
  { id: 2157, name: 'hacker', label: 'Hacker' },
  { id: 14544, name: 'robot', label: 'Robot' },
  { id: 9951, name: 'alien', label: 'Alien' },
  { id: 14909, name: 'alien invasion', label: 'Alien invasion' },
  { id: 12616, name: 'dinosaur', label: 'Dinosaur' },
  { id: 9715, name: 'superhero', label: 'Superhero' }
];

/** Tag id lookup (include/exclude chip state + server keyword sanity). */
export const DISCOVER_TAG_BY_ID: ReadonlyMap<number, DiscoverTagOption> = new Map(DISCOVER_TAGS.map((tag) => [tag.id, tag]));
/** Keyword-name lookup — used by the mood bundles and the server's
 *  name→id keyword resolver for later phases. */
export const DISCOVER_TAG_BY_NAME: ReadonlyMap<string, DiscoverTagOption> = new Map(DISCOVER_TAGS.map((tag) => [tag.name, tag]));

// ------------------------------------------------------------
// RUNTIME KEYWORD LABELS — the AI vibe path can resolve free-text
// keyword names (keywordNames) through TMDB's keyword search into ids
// that are NOT in the static DISCOVER_TAGS list above. This registry
// lets every chip surface (filter bar, vibe "I understood" row)
// label those ids with their real TMDB keyword name instead of a
// bare "Tag 12345". Pure client-safe data: the vibe flow registers
// what it resolved; everything else reads through the lookup.
// ------------------------------------------------------------
const RUNTIME_KEYWORD_LABELS = new Map<number, string>();

/** Register runtime-resolved keyword labels (id → display name). */
export function registerDiscoverKeywordLabels(entries: ReadonlyArray<{ id: number; label: string }>): void {
  for (const entry of entries) {
    if (Number.isInteger(entry.id) && entry.id > 0 && typeof entry.label === 'string' && entry.label.trim()) {
      RUNTIME_KEYWORD_LABELS.set(entry.id, entry.label.trim());
    }
  }
}

/** The honest label for a keyword id — static taxonomy first, then the
 *  runtime registry; null when truly unknown. */
export function discoverKeywordLabel(id: number): string | null {
  return DISCOVER_TAG_BY_ID.get(id)?.label ?? RUNTIME_KEYWORD_LABELS.get(id) ?? null;
}

// ------------------------------------------------------------
// P2 — MOODS + COLLECTIONS + HIDDEN GEMS: curated filter PRESETS
// (the discovery layer on the default view; the AI vibe box is P3 —
// deliberately absent here).
//
// A preset is a COMPLETE, valid filter payload built ONLY from the
// taxonomy above: genre ids from DISCOVER_GENRES and keyword ids
// resolved from the VERIFIED DISCOVER_TAGS at module init — a typo in
// either is a module-init throw (fail fast in dev/tests), never a bad
// URL or a bad TMDB query.
//
// Validity rules (both enforced by bundleFilter()):
//   - a preset must actually NARROW the catalog — at least one genre
//     or keyword, or an explicit rating/vote/year window; never an
//     empty filter, never a "matches half the catalog" filter;
//   - only taxonomy genre ids + verified keyword ids.
//
// The SAME DiscoverBundleFilter shape feeds three surfaces:
//   - DISCOVER_MOODS — the mood chip row (`?mood=<id>`);
//   - DISCOVER_COLLECTIONS — the subgenre collection rails
//     (`?collection=<id>`);
//   - DISCOVER_HIDDEN_GEMS — the Hidden gems rail (a plain filter
//     preset: ★7.5+ · under 5k votes · rating sort).
// mergeDiscoverBundleFilter() is the ONE merge implementation shared
// by the client URL parse and the server API parse, and
// discoverBundleToFilterState() + the P1 serialisers are the ONE code
// path from a bundle to both the shareable URL and the API query.
// ------------------------------------------------------------

/** A curated filter payload (mood, collection, Hidden gems). Every id
 *  is a taxonomy genre id / verified TMDB keyword id. */
export type DiscoverBundleFilter = {
  /** Include genres (OR). */
  genres?: readonly number[];
  /** Excluded genres (without_genres). */
  excludeGenres?: readonly number[];
  /** Include keywords (OR). */
  keywords?: readonly number[];
  /** Excluded keywords (without_keywords). */
  excludeKeywords?: readonly number[];
  yearFrom?: number;
  yearTo?: number;
  minRating?: number;
  minVotes?: number;
  /** Vote CEILING (vote_count.lte) — the Hidden gems window. */
  maxVotes?: number;
  /** Runtime ceiling in minutes (movies only — TMDB tv discover has
   *  no runtime filter). */
  runtimeMax?: number;
  sort?: DiscoverFilterSort;
};

/** Build a bundle filter from genre ids + tag NAMES (resolved to the
 *  verified keyword ids at module init — an unknown name is a hard
 *  throw, never a silent wrong id). */
function bundleFilter(
  genreIds: readonly number[],
  tagNames: readonly DiscoverTagOption['name'][],
  extras: Omit<DiscoverBundleFilter, 'genres' | 'keywords'> = {}
): DiscoverBundleFilter {
  for (const id of genreIds) {
    if (!isDiscoverGenreId(id)) throw new Error(`discover-taxonomy: bundle uses non-taxonomy genre id ${id}`);
  }
  const keywords = tagNames.map((name) => {
    const tag = DISCOVER_TAG_BY_NAME.get(name);
    if (!tag) throw new Error(`discover-taxonomy: bundle uses unverified tag name "${name}"`);
    return tag.id;
  });
  // A preset must narrow the catalog: at least one genre/keyword, or
  // an explicit numeric window. Never ship an empty filter.
  const hasWindow = extras.minRating !== undefined || extras.minVotes !== undefined || extras.maxVotes !== undefined || extras.yearFrom !== undefined || extras.yearTo !== undefined;
  if (genreIds.length === 0 && keywords.length === 0 && !hasWindow) {
    throw new Error('discover-taxonomy: a preset bundle must narrow the catalog (no empty filters)');
  }
  return { ...extras, genres: genreIds, keywords };
}

/** Which preset family a URL key / state carries. */
export type DiscoverPresetKind = 'mood' | 'collection';

/** The active preset reference in the filter state / URL. */
export type DiscoverFilterPreset = { kind: DiscoverPresetKind; id: string };

export type DiscoverMood = {
  /** URL slug (`?mood=<id>`). */
  id: string;
  label: string;
  /** One line for the grid header ("Chilling — slow-burn horror…"). */
  blurb: string;
  filter: DiscoverBundleFilter;
};

const mood = (id: string, label: string, blurb: string, filter: DiscoverBundleFilter): DiscoverMood => ({ id, label, blurb, filter });

// The 7 mood chips (labels fixed). Each narrows by genre AND keywords
// (TMDB with_genres ∪ with_keywords per leg) with a small vote floor
// so the mood never reads as "half the catalog".
export const DISCOVER_MOODS: readonly DiscoverMood[] = [
  mood('edge-of-seat', 'Edge of your seat', 'Taut thrillers that never let go.', bundleFilter([53, 80], ['serial killer', 'revenge', 'survival', 'whodunit', 'one-man army'], { minVotes: 200 })),
  mood('feel-good', 'Feel-good', 'Warm, light, leaves you smiling.', bundleFilter([35, 10751], ['coming of age', 'road trip', 'slice of life'], { minVotes: 200 })),
  mood('mind-bending', 'Mind-bending', 'Plots that fold in on themselves.', bundleFilter([9648, 878], ['time loop', 'time travel', 'neo-noir', 'whodunit'], { minVotes: 200 })),
  mood('chilling', 'Chilling', 'Slow-burn horror and thrillers.', bundleFilter([27, 53], ['slasher', 'serial killer', 'body horror', 'supernatural', 'zombie'], { minVotes: 200 })),
  mood('laugh-out-loud', 'Laugh out loud', 'Comedies that actually land.', bundleFilter([35], ['mockumentary', 'road trip', 'underdog'], { minVotes: 200 })),
  mood('epic', 'Epic', 'Big worlds, bigger stakes.', bundleFilter([28, 14, 10759, 10765], ['space opera', 'martial arts', 'one-man army', 'tournament'], { minVotes: 200 })),
  mood('cozy', 'Cozy', 'Gentle watches for slow nights.', bundleFilter([10751, 18], ['slice of life', 'school', 'coming of age'], { minVotes: 200 }))
];

export const DISCOVER_MOOD_BY_ID: ReadonlyMap<string, DiscoverMood> = new Map(DISCOVER_MOODS.map((entry) => [entry.id, entry]));

export type DiscoverCollection = {
  /** URL slug (`?collection=<id>`). */
  id: string;
  /** Rail / grid header title. */
  title: string;
  /** Optional one-liner (rail eyebrow). */
  blurb: string;
  filter: DiscoverBundleFilter;
};

const collection = (id: string, title: string, blurb: string, filter: DiscoverBundleFilter): DiscoverCollection => ({ id, title, blurb, filter });

// Curated subgenre collections (the default-view rails between the
// existing rails). Each is keyword-narrowed so none duplicates an
// existing genre rail; movie-only genre ids are paired with a both-
// sides genre where the tv leg needs a live match.
export const DISCOVER_COLLECTIONS: readonly DiscoverCollection[] = [
  collection('slasher-nights', 'Slasher nights', 'Knives out, lights off.', bundleFilter([27], ['slasher'])),
  collection('heist-central', 'Heist central', 'Perfect plans, messy getaways.', bundleFilter([80, 53], ['heist'])),
  collection('mind-bending-scifi', 'Mind-bending sci-fi', 'Watch your brain untangle itself.', bundleFilter([878, 9648], ['time loop', 'time travel', 'cyberpunk'])),
  collection('feel-good-comedy', 'Feel-good comedy', 'Warm, funny, no homework.', bundleFilter([35, 10751], ['coming of age', 'road trip', 'underdog'])),
  collection('cozy-anime', 'Cozy anime', 'Low stakes, big feelings.', bundleFilter([16], ['slice of life', 'school', 'coming of age'])),
  collection('courtroom-drama', 'Courtroom drama', 'Objection sustained.', bundleFilter([18, 80], ['courtroom'])),
  collection('one-man-army', 'One-man army', 'One against everyone.', bundleFilter([28, 10759], ['one-man army', 'martial arts'])),
  collection('survival-night', 'Survival night', 'Against the odds, against the clock.', bundleFilter([53, 18], ['survival', 'post-apocalyptic'])),
  collection('zombie-outbreak', 'Zombie outbreak', 'The horde is coming.', bundleFilter([27, 18], ['zombie'])),
  collection('neo-noir-nights', 'Neo-noir nights', 'Smoke, secrets, moral grey.', bundleFilter([80, 9648], ['neo-noir'])),
  collection('space-opera', 'Space opera', 'Galactic scale, operatic stakes.', bundleFilter([878, 10765], ['space opera']))
];

export const DISCOVER_COLLECTION_BY_ID: ReadonlyMap<string, DiscoverCollection> = new Map(DISCOVER_COLLECTIONS.map((entry) => [entry.id, entry]));

// Hidden gems — the ★7.5+ · under-5k-votes rail preset. A PLAIN filter
// (not a URL preset): its "View all" is the explicit query string, so
// the grid renders it with the honest P1 chip summary.
export const DISCOVER_HIDDEN_GEMS: { id: 'hidden-gems'; title: string; blurb: string; filter: DiscoverBundleFilter } = {
  id: 'hidden-gems',
  title: 'Hidden gems',
  blurb: '★7.5+ · under 5k votes',
  filter: bundleFilter([], [], { minRating: 7.5, maxVotes: 5000, sort: 'rating' })
};

/** The filter fields a bundle merge operates on — the common shape of
 *  the client URL state and the server parsed filter (minus type and
 *  page, which presets never touch). */
export type DiscoverMergedFilterFields = {
  genreIds: number[];
  excludeGenreIds: number[];
  keywordIds: number[];
  excludeKeywordIds: number[];
  yearFrom: number | null;
  yearTo: number | null;
  minRating: number | null;
  minVotes: number | null;
  maxVotes: number | null;
  runtimeMax: number | null;
  language: string | null;
  sort: DiscoverFilterSort;
};

/**
 * Expand a preset bundle onto explicitly-provided filter fields — THE
 * one merge implementation, used by BOTH the client URL parse
 * (?mood=<id>&genres=…) and the server API parse (mood=<id>&genres=…):
 *   - list fields (genres / keywords …): UNION — bundle first, then
 *     the explicit extras ("explicit params still win / merge");
 *   - scalar fields: an explicitly-provided value WINS the bundle's;
 *   - sort: an explicit non-default sort wins, else the bundle's,
 *     else popularity.
 */
export function mergeDiscoverBundleFilter(bundle: DiscoverBundleFilter, explicit: DiscoverMergedFilterFields): DiscoverMergedFilterFields {
  const union = (bundleIds: readonly number[] | undefined, explicitIds: readonly number[]): number[] => {
    const merged = [...(bundleIds ?? [])];
    for (const id of explicitIds) {
      if (!merged.includes(id)) merged.push(id);
    }
    return merged;
  };
  const scalar = (bundleValue: number | undefined, explicitValue: number | null): number | null =>
    explicitValue !== null && explicitValue !== undefined ? explicitValue : (bundleValue ?? null);
  return {
    genreIds: union(bundle.genres, explicit.genreIds),
    excludeGenreIds: union(bundle.excludeGenres, explicit.excludeGenreIds),
    keywordIds: union(bundle.keywords, explicit.keywordIds),
    excludeKeywordIds: union(bundle.excludeKeywords, explicit.excludeKeywordIds),
    yearFrom: scalar(bundle.yearFrom, explicit.yearFrom),
    yearTo: scalar(bundle.yearTo, explicit.yearTo),
    minRating: scalar(bundle.minRating, explicit.minRating),
    minVotes: scalar(bundle.minVotes, explicit.minVotes),
    maxVotes: scalar(bundle.maxVotes, explicit.maxVotes),
    runtimeMax: scalar(bundle.runtimeMax, explicit.runtimeMax),
    language: explicit.language,
    sort: explicit.sort !== 'popularity' ? explicit.sort : (bundle.sort ?? 'popularity')
  };
}

// ------------------------------------------------------------
// LANGUAGES — closed original-language chip list (single-select;
// maps to TMDB with_original_language). India-first: the existing
// DiscoverLanguage Indian codes the app already offers, plus the
// mockup's global industries (Korean, Japanese, Spanish, Turkish).
// ------------------------------------------------------------
export const DISCOVER_FILTER_LANGUAGES: readonly DiscoverLanguageOption[] = [
  { code: 'en', label: 'English' },
  { code: 'hi', label: 'Hindi' },
  { code: 'ko', label: 'Korean' },
  { code: 'ja', label: 'Japanese' },
  { code: 'es', label: 'Spanish' },
  { code: 'tr', label: 'Turkish' },
  { code: 'ta', label: 'Tamil' },
  { code: 'te', label: 'Telugu' }
];

export function isDiscoverFilterLanguage(code: string): boolean {
  return DISCOVER_FILTER_LANGUAGES.some((option) => option.code === code);
}

// ------------------------------------------------------------
// SORT — closed sort union (P1): Popularity · Rating · Newest.
// (The mockup's "A–Z" is a later-phase option; the P1 server maps
// exactly these three.)
// ------------------------------------------------------------
export const DISCOVER_FILTER_SORTS: readonly { value: DiscoverFilterSort; label: string }[] = [
  { value: 'popularity', label: 'Popularity' },
  { value: 'rating', label: 'Rating' },
  { value: 'newest', label: 'Newest' }
];

export function isDiscoverFilterSort(value: string): value is DiscoverFilterSort {
  return value === 'popularity' || value === 'rating' || value === 'newest';
}

// ------------------------------------------------------------
// Filter state + URL contract.
//
// URL param names (the shareable Discover filter state):
//   type        all|movie|tv|anime        (default all)
//   genres      comma TMDB genre ids      (include — OR)
//   exclude     comma TMDB genre ids      (without_genres)
//   keywords    comma TMDB keyword ids    (with_keywords — OR)
//   yearFrom    4-digit year
//   yearTo      4-digit year
//   minRating   0-10
//   minVotes    integer
//   maxVotes    integer (vote CEILING — the Hidden gems window)
//   runtime     minutes (movies only)
//   language    2-letter original-language code
//   sort        popularity|rating|newest  (default popularity)
//   mood        preset id (DISCOVER_MOODS) — P2; expands through the
//               SAME shared bundle merge the server uses
//   collection  preset id (DISCOVER_COLLECTIONS) — P2; the mood wins
//               when both keys are present (documented precedence)
//
// A filter is ACTIVE when at least one param is present (including a
// non-`all` type or a valid preset) — the Discover page swaps the
// rails for the results grid exactly then. Invalid values are dropped
// leniently client-side (validate-then-drop, the Explorer contract) —
// the server rejects them with 400s instead. A preset state
// serializes to ONLY its preset key (the bundle fields are implied by
// the id on both sides); manual edits strip the preset and serialize
// the explicit fields instead.
// ------------------------------------------------------------

export type DiscoverFilterState = {
  type: DiscoverFilterType;
  /** Include genres (OR). */
  genreIds: number[];
  /** Excluded genres (without_genres). */
  excludeGenreIds: number[];
  /** Include keywords (OR). */
  keywordIds: number[];
  /** Excluded keywords (without_keywords — the tags row shares the
   *  genre row's 3-state include/exclude contract). */
  excludeKeywordIds: number[];
  yearFrom: number | null;
  yearTo: number | null;
  minRating: number | null;
  minVotes: number | null;
  /** Vote ceiling (vote_count.lte) — the Hidden gems dimension. */
  maxVotes: number | null;
  /** Runtime ceiling in minutes — movies only (movies-only semantics
   *  are enforced server-side; TMDB tv discover has no runtime filter). */
  runtimeMax: number | null;
  /** Original-language code (closed list) or null. */
  language: string | null;
  sort: DiscoverFilterSort;
  /** P2 — the mood/collection preset the state was expanded from
   *  (null on a manual filter). Lives in the URL as mood=/collection=;
   *  manual edits strip it while the expanded fields stay explicit. */
  preset: DiscoverFilterPreset | null;
};

export const DISCOVER_FILTER_DEFAULT: DiscoverFilterState = {
  type: 'all',
  genreIds: [],
  excludeGenreIds: [],
  keywordIds: [],
  excludeKeywordIds: [],
  yearFrom: null,
  yearTo: null,
  minRating: null,
  minVotes: null,
  maxVotes: null,
  runtimeMax: null,
  language: null,
  sort: 'popularity',
  preset: null
};

/** Expand a bundle into a FULL filter state (the state shape above) —
 *  combined with serializeDiscoverFilterParams /
 *  serializeDiscoverFilterApiQuery this is the ONE code path from a
 *  bundle to the shareable URL and the API query (a mood chip, a
 *  collection rail and its "View all" all serialize through here). */
export function discoverBundleToFilterState(bundle: DiscoverBundleFilter, preset: DiscoverFilterPreset | null = null): DiscoverFilterState {
  return {
    ...DISCOVER_FILTER_DEFAULT,
    genreIds: [...(bundle.genres ?? [])],
    excludeGenreIds: [...(bundle.excludeGenres ?? [])],
    keywordIds: [...(bundle.keywords ?? [])],
    excludeKeywordIds: [...(bundle.excludeKeywords ?? [])],
    yearFrom: bundle.yearFrom ?? null,
    yearTo: bundle.yearTo ?? null,
    minRating: bundle.minRating ?? null,
    minVotes: bundle.minVotes ?? null,
    maxVotes: bundle.maxVotes ?? null,
    runtimeMax: bundle.runtimeMax ?? null,
    language: null,
    sort: bundle.sort ?? 'popularity',
    preset
  };
}

const CURRENT_YEAR_CAP = new Date().getFullYear() + 1;
const RUNTIME_CHOICES = [90, 120, 150] as const;

function parseIdList(value: string | null, validate: (id: number) => boolean, cap: number): number[] {
  if (!value) return [];
  const ids: number[] = [];
  for (const raw of value.split(',')) {
    const trimmed = raw.trim();
    if (!/^\d{1,7}$/.test(trimmed)) continue;
    const id = Number(trimmed);
    if (!validate(id) || ids.includes(id)) continue;
    ids.push(id);
    if (ids.length >= cap) break;
  }
  return ids;
}

function parseYear(value: string | null): number | null {
  if (!value || !/^\d{4}$/.test(value)) return null;
  const year = Number(value);
  return year >= 1900 && year <= CURRENT_YEAR_CAP ? year : null;
}

function parseBoundedNumber(value: string | null, min: number, max: number): number | null {
  if (!value) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= min && parsed <= max ? parsed : null;
}

function parseType(value: string | null): DiscoverFilterType {
  return value === 'movie' || value === 'tv' || value === 'anime' ? value : 'all';
}

function parseSort(value: string | null): DiscoverFilterSort {
  return isDiscoverFilterSort(value ?? '') ? (value as DiscoverFilterSort) : 'popularity';
}

/** Resolve the P2 URL preset keys — the mood wins when both are
 *  present (the same precedence the server applies); unknown ids are
 *  dropped leniently (validate-then-drop, the Explorer contract). */
function discoverPresetFromParams(params: URLSearchParams): DiscoverFilterPreset | null {
  const moodId = params.get('mood');
  if (moodId && DISCOVER_MOOD_BY_ID.has(moodId)) return { kind: 'mood', id: moodId };
  const collectionId = params.get('collection');
  if (collectionId && DISCOVER_COLLECTION_BY_ID.has(collectionId)) return { kind: 'collection', id: collectionId };
  return null;
}

/** Lenient client-side parse of the URL filter state. Returns null when
 *  NO filter param is present at all (the default rails view). */
export function parseDiscoverFilterParams(params: URLSearchParams): DiscoverFilterState | null {
  const has = (key: string) => params.get(key) !== null && params.get(key) !== '';
  const state: DiscoverFilterState = {
    type: parseType(params.get('type')),
    genreIds: parseIdList(params.get('genres'), isDiscoverGenreId, 12),
    excludeGenreIds: parseIdList(params.get('exclude'), isDiscoverGenreId, 12),
    keywordIds: parseIdList(params.get('keywords'), (id) => DISCOVER_TAG_BY_ID.has(id), 10),
    excludeKeywordIds: parseIdList(params.get('excludeKeywords'), (id) => DISCOVER_TAG_BY_ID.has(id), 10),
    yearFrom: parseYear(params.get('yearFrom')),
    yearTo: parseYear(params.get('yearTo')),
    minRating: parseBoundedNumber(params.get('minRating'), 0, 10),
    minVotes: parseBoundedNumber(params.get('minVotes'), 0, 500000),
    maxVotes: parseBoundedNumber(params.get('maxVotes'), 0, 500000),
    runtimeMax: parseBoundedNumber(params.get('runtime'), 30, 300),
    language: (() => {
      const code = params.get('language');
      return code && isDiscoverFilterLanguage(code) ? code : null;
    })(),
    sort: parseSort(params.get('sort')),
    preset: null
  };
  // P2 — mood / collection presets expand through the SAME shared
  // bundle merge the server API parse uses (lists union, explicit
  // scalars win). The expanded fields fill the state so the sheet
  // draft / chips / grid summary all read the real filter.
  const preset = discoverPresetFromParams(params);
  if (preset) {
    const bundle = preset.kind === 'mood' ? DISCOVER_MOOD_BY_ID.get(preset.id) : DISCOVER_COLLECTION_BY_ID.get(preset.id);
    if (bundle) Object.assign(state, mergeDiscoverBundleFilter(bundle.filter, state));
    state.preset = preset;
  }
  const anyParam = has('type') || has('genres') || has('exclude') || has('keywords') || has('excludeKeywords') || has('yearFrom') || has('yearTo') || has('minRating') || has('minVotes') || has('maxVotes') || has('runtime') || has('language') || has('sort') || preset !== null;
  if (!anyParam) return null;
  // Normalize cross-field bounds: an inverted year range is dropped.
  if (state.yearFrom !== null && state.yearTo !== null && state.yearFrom > state.yearTo) {
    state.yearFrom = null;
    state.yearTo = null;
  }
  return state;
}

/** Serialize the filter state to a URL query (empty string = default
 *  view). Omits defaults so shareable URLs stay minimal.
 *
 *  P2 preset: a state carrying a preset serializes to ONLY its preset
 *  key (`mood=<id>` / `collection=<id>`) — the bundle fields are
 *  implied by the id on both sides. The only callers that serialize a
 *  preset state are the preset applications themselves (fresh bundle
 *  states); every manual edit strips the preset first, so the explicit
 *  world below always round-trips losslessly. */
export function serializeDiscoverFilterParams(state: DiscoverFilterState): string {
  if (state.preset) {
    const presetParams = new URLSearchParams();
    presetParams.set(state.preset.kind === 'mood' ? 'mood' : 'collection', state.preset.id);
    return presetParams.toString();
  }
  const params = new URLSearchParams();
  if (state.type !== 'all') params.set('type', state.type);
  if (state.genreIds.length) params.set('genres', state.genreIds.join(','));
  if (state.excludeGenreIds.length) params.set('exclude', state.excludeGenreIds.join(','));
  if (state.keywordIds.length) params.set('keywords', state.keywordIds.join(','));
  if (state.excludeKeywordIds.length) params.set('excludeKeywords', state.excludeKeywordIds.join(','));
  if (state.yearFrom !== null) params.set('yearFrom', String(state.yearFrom));
  if (state.yearTo !== null) params.set('yearTo', String(state.yearTo));
  if (state.minRating !== null) params.set('minRating', String(state.minRating));
  if (state.minVotes !== null) params.set('minVotes', String(state.minVotes));
  if (state.maxVotes !== null) params.set('maxVotes', String(state.maxVotes));
  if (state.runtimeMax !== null) params.set('runtime', String(state.runtimeMax));
  if (state.language) params.set('language', state.language);
  if (state.sort !== 'popularity') params.set('sort', state.sort);
  return params.toString();
}

/** Serialize the state to the /api/discover/filter query (page always
 *  included). The page-URL key `exclude` maps to the API's
 *  `excludeGenres` (the server's closed-list param name).
 *
 *  P2 preset: the mood/collection key rides along so the server's
 *  `applied` echo carries the preset id; the expanded fields are sent
 *  too — the server unions them through the SAME merge implementation,
 *  so the result is identical either way (idempotent). */
export function serializeDiscoverFilterApiQuery(state: DiscoverFilterState, page: number): string {
  const params = new URLSearchParams();
  if (state.preset) params.set(state.preset.kind === 'mood' ? 'mood' : 'collection', state.preset.id);
  if (state.type !== 'all') params.set('type', state.type);
  if (state.genreIds.length) params.set('genres', state.genreIds.join(','));
  if (state.excludeGenreIds.length) params.set('excludeGenres', state.excludeGenreIds.join(','));
  if (state.keywordIds.length) params.set('keywords', state.keywordIds.join(','));
  if (state.excludeKeywordIds.length) params.set('excludeKeywords', state.excludeKeywordIds.join(','));
  if (state.yearFrom !== null) params.set('yearFrom', String(state.yearFrom));
  if (state.yearTo !== null) params.set('yearTo', String(state.yearTo));
  if (state.minRating !== null) params.set('minRating', String(state.minRating));
  if (state.minVotes !== null) params.set('minVotes', String(state.minVotes));
  if (state.maxVotes !== null) params.set('maxVotes', String(state.maxVotes));
  if (state.runtimeMax !== null) params.set('runtimeMax', String(state.runtimeMax));
  if (state.language) params.set('language', state.language);
  if (state.sort !== 'popularity') params.set('sort', state.sort);
  params.set('page', String(page));
  return params.toString();
}

/** True when the state differs from the default in at least one
 *  dimension (the grid-vs-rails switch). */
export function isDiscoverFilterActive(state: DiscoverFilterState): boolean {
  return serializeDiscoverFilterParams(state) !== '';
}

/** Number of active dimensions (the Filters badge). */
export function discoverFilterActiveCount(state: DiscoverFilterState): number {
  let count = 0;
  if (state.type !== 'all') count += 1;
  count += state.genreIds.length ? 1 : 0;
  count += state.excludeGenreIds.length ? 1 : 0;
  count += state.keywordIds.length ? 1 : 0;
  count += state.yearFrom !== null || state.yearTo !== null ? 1 : 0;
  count += state.minRating !== null ? 1 : 0;
  count += state.minVotes !== null ? 1 : 0;
  count += state.maxVotes !== null ? 1 : 0;
  count += state.runtimeMax !== null ? 1 : 0;
  count += state.language ? 1 : 0;
  count += state.sort !== 'popularity' ? 1 : 0;
  return count;
}

/** The runtime chip choices (minutes) — "Any" is represented by null. */
export const DISCOVER_RUNTIME_CHOICES: readonly number[] = RUNTIME_CHOICES;

// ------------------------------------------------------------
// ACTIVE FILTER CHIPS — the summary row under the filter bar. Built
// from the state (pure) so the bar stays dumb; each chip names the
// dimension it came from so removing it is a state edit, never a
// string parse.
// ------------------------------------------------------------
export type DiscoverFilterChipDimension =
  | { kind: 'genre'; id: number }
  | { kind: 'excludeGenre'; id: number }
  | { kind: 'keyword'; id: number }
  | { kind: 'excludeKeyword'; id: number }
  | { kind: 'year' }
  | { kind: 'rating' }
  | { kind: 'votes' }
  | { kind: 'votesMax' }
  | { kind: 'runtime' }
  | { kind: 'language' }
  | { kind: 'sort' };

export type DiscoverFilterChip = {
  /** Stable key for the each-block. */
  key: string;
  label: string;
  /** Include chips render amber; exclude chips render red strikethrough. */
  tone: 'include' | 'exclude';
  dimension: DiscoverFilterChipDimension;
};

export function discoverFilterChips(state: DiscoverFilterState): DiscoverFilterChip[] {
  const chips: DiscoverFilterChip[] = [];
  const genreName = (id: number) => DISCOVER_GENRES.find((genre) => genre.id === id)?.name ?? `Genre ${id}`;
  for (const id of state.genreIds) {
    chips.push({ key: `genre-${id}`, label: genreName(id), tone: 'include', dimension: { kind: 'genre', id } });
  }
  for (const id of state.excludeGenreIds) {
    chips.push({ key: `exclude-${id}`, label: `No ${genreName(id)}`, tone: 'exclude', dimension: { kind: 'excludeGenre', id } });
  }
  for (const id of state.keywordIds) {
    chips.push({ key: `keyword-${id}`, label: discoverKeywordLabel(id) ?? `Tag ${id}`, tone: 'include', dimension: { kind: 'keyword', id } });
  }
  for (const id of state.excludeKeywordIds) {
    chips.push({ key: `no-keyword-${id}`, label: `No ${discoverKeywordLabel(id) ?? `Tag ${id}`}`, tone: 'exclude', dimension: { kind: 'excludeKeyword', id } });
  }
  if (state.yearFrom !== null || state.yearTo !== null) {
    const from = state.yearFrom !== null ? String(state.yearFrom) : '…';
    const to = state.yearTo !== null ? String(state.yearTo) : '…';
    chips.push({ key: 'year', label: from === to ? from : `${from}–${to}`, tone: 'include', dimension: { kind: 'year' } });
  }
  if (state.minRating !== null) {
    chips.push({ key: 'rating', label: `★ ${state.minRating}+`, tone: 'include', dimension: { kind: 'rating' } });
  }
  if (state.minVotes !== null) {
    chips.push({ key: 'votes', label: `${state.minVotes}+ votes`, tone: 'include', dimension: { kind: 'votes' } });
  }
  if (state.maxVotes !== null) {
    chips.push({ key: 'votesMax', label: `≤ ${state.maxVotes} votes`, tone: 'include', dimension: { kind: 'votesMax' } });
  }
  if (state.runtimeMax !== null) {
    chips.push({ key: 'runtime', label: `≤ ${state.runtimeMax} min`, tone: 'include', dimension: { kind: 'runtime' } });
  }
  if (state.language) {
    const label = DISCOVER_FILTER_LANGUAGES.find((option) => option.code === state.language)?.label ?? state.language;
    chips.push({ key: 'language', label, tone: 'include', dimension: { kind: 'language' } });
  }
  if (state.sort !== 'popularity') {
    const label = DISCOVER_FILTER_SORTS.find((option) => option.value === state.sort)?.label ?? state.sort;
    chips.push({ key: 'sort', label, tone: 'include', dimension: { kind: 'sort' } });
  }
  return chips;
}

/** Remove ONE chip dimension from the state (the chip ✕ buttons). */
export function removeDiscoverFilterChip(state: DiscoverFilterState, chip: DiscoverFilterChip): DiscoverFilterState {
  const next: DiscoverFilterState = { ...state };
  const dimension = chip.dimension;
  switch (dimension.kind) {
    case 'genre':
      next.genreIds = state.genreIds.filter((id) => id !== dimension.id);
      break;
    case 'excludeGenre':
      next.excludeGenreIds = state.excludeGenreIds.filter((id) => id !== dimension.id);
      break;
    case 'keyword':
      next.keywordIds = state.keywordIds.filter((id) => id !== dimension.id);
      break;
    case 'excludeKeyword':
      next.excludeKeywordIds = state.excludeKeywordIds.filter((id) => id !== dimension.id);
      break;
    case 'year':
      next.yearFrom = null;
      next.yearTo = null;
      break;
    case 'rating':
      next.minRating = null;
      break;
    case 'votes':
      next.minVotes = null;
      break;
    case 'votesMax':
      next.maxVotes = null;
      break;
    case 'runtime':
      next.runtimeMax = null;
      break;
    case 'language':
      next.language = null;
      break;
    case 'sort':
      next.sort = 'popularity';
      break;
  }
  return next;
}

