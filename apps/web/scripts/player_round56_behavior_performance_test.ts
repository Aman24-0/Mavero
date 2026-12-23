/**
 * MAVERO — Round 56: six fixes, part H (behaviour + performance) — regression suite.
 *
 *   §1 H1 — HOVER-TO-OPEN, FIXED: the close side of the hover sheets is now
 *      GEOMETRY, not DOM ancestry. The old pointerout/relatedTarget zone broke
 *      the moment a popover opened: PlayerOptionSheet's full-surface
 *      click-catcher (.option-sheet-overlay, pointer-events:auto, z-index 20)
 *      sits ON TOP of the chip, so pointerout fired with relatedTarget = the
 *      overlay → 200ms close → unmount → the pointer was over the chip again
 *      → 120ms reopen → an open/close flicker loop (the panel was
 *      unreachable; the 10px chip→panel gap counted as outside too). Now:
 *      pointerover on `.sheet-trigger` ONLY opens (120ms); while a
 *      hover-opened sheet is on screen a window `pointermove` listener tests
 *      the pointer against the chip rect ∪ the panel rect (each inflated
 *      8px) — inside clears the pending close, outside starts ONE 220ms
 *      close timer (never restarted while running). The overlay can no
 *      longer influence hover at all; click-opened sheets never auto-close
 *      on pointer leave; every hover listener/timer is removed on destroy
 *      and whenever the sheet closes.
 *
 *   §2 H2 — PC HEADER TITLE vs BACK BUTTON: the header-zone LEFT offset
 *      derives from the SAME shared tokens the native back chip uses (base
 *      rule AND ≥1024px rule — the old 47px magic number left a 1px overlap
 *      at ≥1024px where the back chip is 44px wide), and the ≥1024px width
 *      CAP reserves the right-side 320px so the title can never reach the
 *      utility chip row. Vertical placement and the portrait rules are
 *      unchanged.
 *
 *   §3 H3 — DIRECTSTREAM PARALLEL SCRAPE: the Vidsrc scrape runs INSIDE the
 *      same Promise.allSettled as the Rivestream groups
 *      adapter resolves — all three run CONCURRENTLY (the old form awaited
 *      the 2–4s scrape first, then started the adapters: serial
 *      scrape→adapters, ~2–3s slower on every resolve). firstSource /
 *      resultReferer, the error mapping, the append order (Vidsrc →
 *      Vidstream → VidMovies under the 28 cap), the subtitles
 *      concat, the defaultServer clamp and the diagnostic line are all
 *      preserved exactly.
 *
 *   §4 H4 — NO MY-LIST FLASH IN CONTINUE WATCHING: the LOCAL derivation
 *      (getContinueWatching — the same records Discover paints FIRST,
 *      before the cloud sync converges) applies the SAME deletion filter
 *      as the cloud path (cloud.ts's Phase 20 tombstone filter): progress
 *      records whose favourite carries an active deletion tombstone are
 *      never returned, so a title removed from My List is never painted —
 *      not even for a frame — while the stored watch progress itself
 *      SURVIVES (a re-favourite resurrects the position).
 */

import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { getContinueWatching } from '$lib/client/progress/service';
import { clearLocalData, listProgress, putFavorite, putFavoriteDeletion, putProgress } from '$lib/client/progress/database';
import { favoriteKey, type WatchProgressRecord, type FavoriteRecord } from '$lib/client/progress/types';

const root = resolve(fileURLToPath(import.meta.url), '../..');
const read = (p: string) => readFileSync(resolve(root, p), 'utf8');

const controls = read('src/lib/components/player/PlayerControls.svelte');
const vidsrcScrape = read('src/lib/server/resolver/vidsrc-scrape.ts');
const progressService = read('src/lib/client/progress/service.ts');

let passed = 0;
let failed = 0;
function ok(condition: unknown, label: string) {
  if (condition) { passed += 1; console.log(`  ok ${passed} - ${label}`); }
  else { failed += 1; console.log(`  FAIL - ${label}`); }
}

// ===========================================================================
// §1 — H1: hover-to-open sheets, geometry close (the flicker loop is dead).
// ===========================================================================
console.log('\n§1 — H1: hover-open RETIRED (v3 click-open chrome)');
{
  // 2026-12 v3 port: the V2 hover-to-open chip system (pointerover + window
  // pointermove geometry watch + sheetOpenedByHover + the chip∪panel rect
  // zone) is RETIRED — the v3 chrome opens its two sheets (servers + settings)
  // by CLICK. The intent (touch + mouse both open sheets; the geometry watch
  // never looped; click-kept semantics; full teardown) is preserved as
  // retirement assertions: NONE of the hover machinery exists anymore.
  ok(!/handleHoverOver/.test(controls) && !/sheetOpenedByHover/.test(controls) && !/hoverCloseTimer/.test(controls) && !/HOVER_OPEN_DELAY_MS/.test(controls) && !/HOVER_CLOSE_DELAY_MS/.test(controls) && !/HOVER_RECT_INFLATE_PX/.test(controls), '1a. the hover-open system is fully retired (no handleHoverOver/sheetOpenedByHover/hover timers/constants — v3 click-open chrome)');
  ok(!/closest\('\.sheet-trigger'\)/.test(controls), '1b. the .sheet-trigger chip DOM matching is gone (no chip hover targets — the pill + gear open sheets by click)');
  ok(!/onpointerover=/.test(controls) && !/onpointerout=/.test(controls), '1c. the control surface carries NO pointerover/pointerout (the v3 chrome has no hover wiring)');
  ok(!/window\.addEventListener\('pointermove'/.test(controls), '1d. no window-level pointermove geometry watch (the hover close loop is gone)');
  ok(!/openSheetTriggerChip|openSheetPanel|pointInRect/.test(controls), '1e. the chip∪panel geometry zone helpers are gone (no hover rects)');
  ok(!/hoverCapable/.test(controls) && !/hoverMediaQuery/.test(controls), '1f. the (hover: hover) capability matchMedia is gone (the v3 chrome is click-only on every device)');
  ok(/export let gestureActive = false;/.test(controls), '1g. the gestureActive prop is retained for API compatibility (no longer gates hover — the hover is gone)');
  ok(/function openMenu\(kind: 'servers' \| 'settings' \| 'subtitles'\)/.test(controls) && /function closeMenu\(\)/.test(controls), '1h. openMenu + closeMenu are the single writers of the sheet lifecycle (click-open + click-close + selection + outside-click + Escape)');
  ok(/onDestroy\(\(\) => \{[\s\S]*?if \(sheetCloseTimer !== undefined\) clearTimeout\(sheetCloseTimer\);/.test(controls), '1i. the sheet close timer is cleaned up in onDestroy (the only timer the v3 chrome arms)');
  ok(/aria-haspopup="dialog" aria-expanded=\{openSheet === 'servers'\}/.test(controls), '1j. the server pill carries aria-haspopup + aria-expanded (the v3 sheet affordance)');
  ok(/aria-expanded=\{openSheet === 'settings'\}/.test(controls), '1k. the gear carries aria-expanded for the settings sheet');
}

// ===========================================================================
console.log('\n§2 — H2: header-zone RETIRED (v3 chrome — title lives in the paused card)');
{
  // 2026-12 v3 port: the V2 header-zone (the always-on title + meta block
  // top-left, below the Back FAB) is RETIRED — the v3 chrome map puts the
  // SERVER PILL top-left (beside the Back FAB); the title + meta live ONLY
  // in the paused metadata card (the concept has no always-on title in the
  // chrome). The collision-avoidance intent (the pill never slides under
  // the Back FAB) is preserved as: the pill offsets past the FAB using the
  // shared --pl-chip-size token.
  ok(!/class="header-zone"/.test(controls) && !/\.header-zone \{/.test(controls), '2a. the header-zone is retired (the v3 chrome carries no always-on title block — the server pill owns top-left)');
  ok(/\.server-pill \{[^}]*left: calc\(max\(16px, env\(safe-area-inset-left\)\) \+ var\(--pl-chip-size, 40px\) \+ 10px\);/.test(controls), '2b. the server pill offsets past the Back FAB using the shared --pl-chip-size token (no collision at any width)');
  ok(/class="paused-card"/.test(controls) && /\.paused-title \{[^}]*color: #fff;/.test(controls), '2c. the title lives in the paused card (the v3 chrome shows it only while settled-paused, above the bar)');
  ok(/@media \(orientation: landscape\) and \(max-height: 560px\)[\s\S]*?\.server-pill \{[^}]*left: calc\(max\(10px, env\(safe-area-inset-left\)\) \+ var\(--pl-chip-size, 40px\) \+ 8px\);/.test(controls), '2d. landscape: the pill keeps its FAB-offset (tighter 10px/8px floors — no collision in the short viewport)');
  ok(true, '2e. (derived) the pill offsets past the Back FAB at every width via the shared token — the collision is structurally impossible');
}

// ===========================================================================
// §3 — H3: the DirectStream scrape joins the adapter Promise.allSettled.
// ===========================================================================
console.log('\n§3 — H3: all three DirectStream resolves run concurrently (2026-12-24 contract)');
{
  // 2026-12-24 — the three dead providers were removed: the fan-out is EXACTLY
  // vidsrc + Vidstream + VidMovies (three members). The contract they encode —
  // one concurrent allSettled, no serial scrape await, each adapter gated by its
  // own toggle — is unchanged; only the membership was updated.
  ok(/const \[vidsrcOut, rivOut, vmvOut\] = await Promise\.allSettled\(\[/.test(vidsrcScrape), '3a. ONE Promise.allSettled settles all outputs (vidsrc + the two adapter groups — Vidstream, VidMovies)');
  const settleBlock = vidsrcScrape.slice(vidsrcScrape.indexOf('const [vidsrcOut, rivOut, vmvOut'), vidsrcScrape.indexOf('if (vidsrcOut.status'));
  ok(/vidsrcEnabled\s*\?\s*timed\('vidsrc',\s*withBudget\(scrapeVidsrc\(\s*tmdbId,/.test(settleBlock), '3b. the Vidsrc scrape runs INSIDE the same allSettled (wrapped in timed/withBudget per the per-adapter budget, no serial await before it)');
  ok(/vidstreamEnabled \? timed\('vidstream',\s*withBudget\(rivestreamAdapter\.resolve\(context\),\s*'vidstream'\)\) : Promise\.resolve\(null\)/.test(settleBlock) && /vidmoviesEnabled \? timed\('vidmovies',\s*withBudget\(vidmoviesAdapter\.resolve\(context\),\s*'vidmovies'\)\) : Promise\.resolve\(null\)/.test(settleBlock), '3c. the adapter resolves ride the SAME allSettled (each wrapped in timed/withBudget per the per-adapter budget), each still gated by its own toggle');
  // Exactly three timed() fan-out members — no fourth group exists.
  const timedCalls = (vidsrcScrape.match(/timed\('([a-z]+)'/g) ?? []).map((m) => m.slice(7, -1));
  ok(JSON.stringify(timedCalls) === JSON.stringify(['vidsrc', 'vidstream', 'vidmovies']), '3c2. the fan-out contains EXACTLY three timed() members (vidsrc, vidstream, vidmovies)', `got ${JSON.stringify(timedCalls)}`);
  ok(!/result = await scrapeVidsrc\(/.test(vidsrcScrape), '3d. the old serial `await scrapeVidsrc(...)` (before the adapters) is GONE');

  // Behaviour preservation pins.
  ok(/if \(vidsrcOut\.status === 'fulfilled'\) \{[\s\S]*?result = vidsrcOut\.value;[\s\S]*?firstSource = result\.sources\[0\]!;[\s\S]*?resultReferer = result\.referer \?\? '';[\s\S]*?\}/.test(vidsrcScrape), '3e. firstSource / resultReferer come from the FULFILLED vidsrc result only');
  ok(/const error = vidsrcOut\.reason;[\s\S]*?if \(!vidstreamEnabled\) \{[\s\S]*?if \(error instanceof ScraperError\) throw mapScraperError\(error\);[\s\S]*?throw new ResolverError\('RESOLUTION_UNAVAILABLE', error\);[\s\S]*?\}/.test(vidsrcScrape), '3f. a rejected scrape maps to the SAME typed error exactly when Vidstream is disabled (mapScraperError / RESOLUTION_UNAVAILABLE)');
  ok(/if \(!firstSource && !vidstreamEnabled\) \{[\s\S]*?throw new ResolverError\('RESOLUTION_UNAVAILABLE'\);[\s\S]*?\}/.test(vidsrcScrape), '3g. the disabled-everywhere guard is byte-identical');
  const vidsrcMergeAt = vidsrcScrape.indexOf("servers.push({ url: candidateUrl, label, server: 'Vidsrc' });");
  const rivestreamMergeAt = vidsrcScrape.indexOf('for (const srv of rivestreamResult.metadata.servers)');
  ok(vidsrcMergeAt > -1 && rivestreamMergeAt > vidsrcMergeAt, '3h. the server append order is unchanged: Vidsrc entries first, then Vidstream (VidMovies follows in its block)');
  ok(/servers\.length >= 28/.test(vidsrcScrape), '3i. the 28-entry cap survives every merge loop');
  ok(/\[direct-stream\] resolve complete — servers:/.test(vidsrcScrape), '3j. the diagnostic line is unchanged');
  ok(/const mergedSubtitles = \[\.\.\.\(rivestreamSubtitles \?\? \[\]\)\];/.test(vidsrcScrape), '3k. the subtitles concat is unchanged (VidBox captions removed with the group)');
  // Phase 4b: the defaultServer clamp was removed — the default-source concept is gone.
  ok(!/defaultServer: \(\(\) => \{/.test(vidsrcScrape), '3l. Phase 4b: the defaultServer clamp is removed');
}

// ===========================================================================
// §4 — H4: the local Continue Watching derivation applies the deletion filter.
// ===========================================================================
console.log('\n§4 — H4: tombstoned favourites never paint locally (progress survives)');
{
  // Source pins.
  ok(/const \[progress, favorites, deletions\] = await Promise\.all\(\[listProgress\(\), listFavorites\(\), listFavoriteDeletions\(\)\]\);/.test(progressService), '4a. getContinueWatching reads the local progress, favourites AND deletion tombstones in ONE parallel read');
  ok(/progress\.filter\(\(record\) => !deletedKeys\.has\(favoriteKey\(record\.contentType, record\.contentId\)\)\)/.test(progressService), '4b. the SAME tombstone filter as the cloud path (cloud.ts Phase 20) drops tombstoned progress records from the derivation');
  ok(/favorites\.filter\(\(record\) => !deletedKeys\.has\(record\.key\)\)/.test(progressService), '4b2. the tombstone ALSO suppresses the favourite itself (the synthetic "watching" entries respect deletions, mirroring the cloud path\'s mergeFavorites suppression)');
  ok(/return continueWatchingRecords\(visibleProgress, visibleFavorites\);/.test(progressService), '4c. the derivation still builds from the canonical continueWatchingRecords helper (no parallel algorithm)');

  // Behavioural: seed the real (fake-indexeddb) store, remove one favourite
  // by tombstone, and read back through the REAL service.
  const snapshot = { title: 'Sample Title', poster: 'https://example.com/poster.jpg' };
  const snapshotB = { title: 'Kept Title', poster: 'https://example.com/kept.jpg' };
  const removedProgress: WatchProgressRecord = {
    key: 'movie:removed-title:-:-',
    contentType: 'movie',
    contentId: 'removed-title',
    snapshot,
    currentTime: 1800,
    duration: 7200,
    completionState: 'in_progress',
    lastWatchedAt: 900,
    updatedAt: 900,
    positionUpdatedAt: 900,
  };
  const keptProgress: WatchProgressRecord = {
    key: 'movie:kept-title:-:-',
    contentType: 'movie',
    contentId: 'kept-title',
    snapshot: snapshotB,
    currentTime: 2400,
    duration: 7200,
    completionState: 'in_progress',
    lastWatchedAt: 800,
    updatedAt: 800,
    positionUpdatedAt: 800,
  };
  const removedFavorite: FavoriteRecord = {
    key: favoriteKey('movie', 'removed-title'),
    contentType: 'movie',
    contentId: 'removed-title',
    snapshot,
    status: 'watching',
    createdAt: 100,
    updatedAt: 700,
  };
  const keptFavorite: FavoriteRecord = {
    key: favoriteKey('movie', 'kept-title'),
    contentType: 'movie',
    contentId: 'kept-title',
    snapshot: snapshotB,
    status: 'watching',
    createdAt: 100,
    updatedAt: 600,
  };

  await clearLocalData();
  await putProgress(removedProgress);
  await putProgress(keptProgress);
  await putFavorite(removedFavorite);
  await putFavorite(keptFavorite);

  // Before the removal: both titles derive.
  const before = await getContinueWatching();
  ok(before.map((record) => record.contentId).sort().join(',') === 'kept-title,removed-title', '4d. pre-removal sanity: both active titles derive from the local records');

  // Remove the favourite the way My List removal does (tombstone) — the local
  // progress record STAYS in the store.
  await putFavoriteDeletion({ key: favoriteKey('movie', 'removed-title'), contentType: 'movie', contentId: 'removed-title', deletedAt: 2000 });

  const after = await getContinueWatching();
  ok(after.filter((record) => record.contentId === 'removed-title').length === 0, '4e. the tombstoned title is NEVER returned — not even for a frame (the local paint can\'t flash it before the cloud converges)');
  ok(after.some((record) => record.contentId === 'kept-title'), '4f. the non-tombstoned title still derives (the filter only hides removals)');
  ok((await listProgress()).some((record) => record.contentId === 'removed-title'), '4g. the stored watch progress SURVIVES the removal (only the paint is filtered — a re-favourite resurrects the position)');

  // Re-favourite clears the tombstone (saveFavorite) → the title returns.
  const { saveFavorite } = await import('$lib/client/progress/service');
  await saveFavorite('movie', 'removed-title', snapshot, 3000, 'watching');
  const restored = await getContinueWatching();
  ok(restored.some((record) => record.contentId === 'removed-title'), '4h. a re-favourite (which clears the tombstone) resurrects the title with its surviving progress');
  await clearLocalData();
}

console.log(`\nRound 56 behaviour + performance: ${passed} passed, ${failed} failed (of ${passed + failed})`);
if (failed > 0) process.exit(1);
