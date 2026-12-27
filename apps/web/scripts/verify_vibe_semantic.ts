// Owner-feedback verification: example phrases → parsed filter → URL.
// Run: pnpm exec tsx --tsconfig ./tsconfig.test.json scripts/verify_vibe_semantic.ts
import { parseDiscoverVibe, discoverVibeHasSemanticDimension } from '../src/lib/shared/discover-vibe';
import { serializeDiscoverFilterParams, DISCOVER_GENRES, DISCOVER_TAG_BY_ID } from '../src/lib/shared/discover-taxonomy';

const PHRASES = [
  'Bloody gore movies',
  'Khoon kharabe type ki movie',
  'feel good family movie',
  'scary movie for a date',
  'darawani thriller under 2 hours',
  'tv shows',
  'slow-burn horror'
];

function genreNames(ids: number[]): string[] {
  return ids.map((id) => DISCOVER_GENRES.find((genre) => genre.id === id)?.name ?? `Genre ${id}`);
}
function tagNames(ids: number[]): string[] {
  return ids.map((id) => DISCOVER_TAG_BY_ID.get(id)?.name ?? `Tag ${id}`);
}

let failures = 0;
for (const phrase of PHRASES) {
  const parsed = parseDiscoverVibe(phrase);
  const semantic = discoverVibeHasSemanticDimension(parsed.filter);
  const url = serializeDiscoverFilterParams(parsed.filter);
  const understood = parsed.understood.map((token) => token.label).join(' · ');
  console.log(`\n"${phrase}"`);
  console.log(`  type:        ${parsed.filter.type}`);
  console.log(`  genres:      ${genreNames(parsed.filter.genreIds).join(', ') || '—'}`);
  console.log(`  keywords:    ${tagNames(parsed.filter.keywordIds).join(', ') || '—'}`);
  console.log(`  year/rating/runtime: ${parsed.filter.yearFrom ?? parsed.filter.yearTo ? `${parsed.filter.yearFrom ?? ''}-${parsed.filter.yearTo ?? ''}` : '—'} · ${parsed.filter.minRating ?? '—'} · ${parsed.filter.runtimeMax ?? '—'} min`);
  console.log(`  understood:  ${understood || '—'}`);
  console.log(`  semantic:    ${semantic}`);
  console.log(`  URL:         ${url || '(empty — not-understood)'}`);
  if (phrase === 'Bloody gore movies' || phrase === 'Khoon kharabe type ki movie') {
    const okGenres = parsed.filter.genreIds.includes(27) && parsed.filter.genreIds.includes(53);
    const okTags = parsed.filter.keywordIds.includes(10292) && parsed.filter.keywordIds.includes(344603);
    if (!okGenres || !okTags || !semantic) failures += 1;
  }
  if (phrase === 'tv shows') {
    // The owner's guard: type-only must NOT be understood.
    if (semantic || parsed.understood.length === 0 ? semantic === true : false) failures += 1;
  }
}

// Guard spot checks
const guard = [
  { phrase: 'movies', expectSemantic: false },
  { phrase: 'anime', expectSemantic: false },
  { phrase: 'horror movie', expectSemantic: true }
];
for (const check of guard) {
  const parsed = parseDiscoverVibe(check.phrase);
  const semantic = discoverVibeHasSemanticDimension(parsed.filter);
  if (semantic !== check.expectSemantic) failures += 1;
  console.log(`\nGUARD "${check.phrase}" → semantic=${semantic} (expect ${check.expectSemantic})`);
}

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
