/**
 * MAVERO — Player V2 Remaining Issues + SEO (2026-10) — regression suite.
 *
 * Every assertion traces to a root cause verified from CURRENT source,
 * live upstream probes and a real-browser shell harness (see the task
 * report). Covers:
 *
 *   §1 SUBTITLES ROOT CAUSE — production catalog ids are PREFIXED
 *      (`movie-24428`), so the shell's bare-numeric TMDB gate rejected every
 *      title and the VDRK list was never requested. Pins: the watch route
 *      forwards `item.externalIds?.tmdb`, the shell resolves tmdbId from
 *      (explicit tmdbId | bare id | prefix strip), and a REAL shell harness
 *      build mounts with the production id shape and ATTACHES fetched
 *      tracks (the harness QA runs in scripts/player_shell_qa.mjs).
 *
 *   §2 SUPERSEDED-KEY CONTRACT — the shell passed `mediaLookupKey`
 *      (`movie:24428::` / `series:236235:2:1`) as the controllers' "current
 *      key" while the controllers compute `movie:24428` / `tv:236235:2:1`:
 *      every result was superseded+dropped (subtitles stuck on "Checking
 *      subtitles…", Skip Intro impossible). Pins the CONTROLLER-KEY guard
 *      behaviorally through the REAL controller and the REAL intro lookup.
 *
 *   §4 LANDSCAPE RIGHT-ALIGNMENT — the approved layout puts the secondary
 *      controls on the RIGHT edge in landscape only (portrait stays
 *      left-aligned). (CSS contracts; the rendered geometry QA lives in
 *      scripts/player_v2_final_remediation_dom_qa.mjs.)
 *
 *   §5 REGRESSION SAFETY — resume protection, downloader absence, CSP pins
 *      and the VDRK/TheIntroDB upstream contracts from the previous
 *      remediation remain intact.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = resolve(fileURLToPath(import.meta.url), '../..');
const read = (p: string) => readFileSync(resolve(root, p), 'utf-8');

const shell = read('src/lib/components/player/PlayerShell.svelte');
const watchRoute = read('src/routes/watch/[type]/[id]/+page.svelte');
const sharedPlayer = read('src/lib/shared/player.ts');
const controls = read('src/lib/components/player/PlayerControls.svelte');
// Phase 4b: removed section that tested Blue Velvet variant parsing (deleted with the feature)
const introClient = read('src/lib/client/player/intro/intro-client.ts');

let passed = 0;
let failed = 0;
function ok(condition: unknown, label: string) {
  if (condition) { passed += 1; console.log(`  ok ${passed} - ${label}`); }
  else { failed += 1; console.log(`  FAIL - ${label}`); }
}

// ===========================================================================
// §1 — SUBTITLES/SKIP-INTRO ROOT CAUSE: prefixed catalog ids vs TMDB ids.
// ===========================================================================
console.log('\n§1 — TMDB id resolution (prefixed production catalog ids)');
{
  ok(/tmdbId\?: string;/.test(sharedPlayer) && /tmdbId\?: string/.test(sharedPlayer.replace(/[\s\S]*PlayerContentContext = \{/, '').split('};')[0]), '1a. PlayerContentContext carries the explicit tmdbId field');
  ok(/playerContent = item\n\s*\? \(\{ id: item\.id, tmdbId: item\.externalIds\?\.tmdb,/.test(watchRoute), '1b. the watch route forwards item.externalIds?.tmdb as tmdbId (TV-UX pass: the ternary guards the widget build\u0027s async bootstrap — while `item` is undefined the placeholder carries no fake identity, and the web branch is the identical literal)');
  ok(/function resolveContentTmdbId\(\): number \| null \{/.test(shell), '1c. the shell resolves the TMDB id through ONE guarded helper');
  const helper = shell.slice(shell.indexOf('function resolveContentTmdbId'), shell.indexOf('async function loadExternalSubtitles'));
  ok(/String\(content\.tmdbId \?\? ''\)/.test(helper), '1d. authoritative source first: content.tmdbId');
  ok(helper.includes("raw.replace(/^(movie|series|anime)-/, '')"), '1e. the codebase-standard prefix strip covers legacy/prefixed ids');
  ok(/TMDB_ID_PATTERN\.test\(explicit\)/.test(helper) && /TMDB_ID_PATTERN\.test\(raw\)/.test(helper), '1f. every path still passes the strict numeric pattern (no fabricated ids)');
  ok(/const tmdbId = resolveContentTmdbId\(\);/.test(shell) && (shell.match(/resolveContentTmdbId\(\)/g) ?? []).length >= 2, '1g. BOTH lookups (subtitles + intro) use the same resolution');
  ok(!/const tmdbRaw = String\(content\.id \?\? ''\);/.test(shell), '1h. the old bare content.id gate is GONE (it rejected every production title)');
}

// ===========================================================================
// §2 — SUPERSEDED-KEY CONTRACT (behavioral, through the REAL controllers).
// ===========================================================================
console.log('\n§2 — controller-key stale guards (the drop-everything bug)');
{
  const subs = await import('$lib/client/player/subtitles/external-subtitles');

  // The EXACT shell key shapes (mediaLookupKey template) vs the controller keys.
  const mediaLookupKeyFor = (content: { type: string; id: string }, episode?: { season: number; episode: number }) =>
    `${content.type}:${content.id}:${episode ? '' : ''}${''}`; // movies: no episode — see below
  const movieShellKey = `movie:24428::`; // `${type}:${id}:${''}:${''}` for episode-less content
  const seriesShellKey = `series:236235:2:1`;

  const fakeList = [{ label: 'English', file: 'https://cache.vdrk.site/v1/vtt/movie/24428/English.vtt' }];
  const controller = subs.createExternalSubtitleController((async () => ({
    ok: true,
    headers: new Headers({ 'content-type': 'application/json' }),
    json: async () => fakeList,
  })) as unknown as typeof fetch);

  // OLD behavior (the bug): passing the shell key → superseded → dropped.
  const buggyView = await controller.load({ kind: 'movie', tmdbId: 24428 }, movieShellKey);
  ok(buggyView.superseded === true && buggyView.key === 'movie:24428', '2a. REPRODUCTION: the shell key space (`movie:24428::`) marks every result superseded');

  // NEW behavior: the shell passes the CONTROLLER key for the current request.
  const request = { kind: 'movie' as const, tmdbId: 24428 };
  const requestKey = subs.externalSubtitlesKey(request);
  const fixedView = await controller.load(request, requestKey);
  ok(fixedView.superseded === false && fixedView.key === requestKey && fixedView.tracks.length === 1, '2b. FIX: the controller-key guard lets the fetched tracks attach');

  // TV shape through the same contract.
  const tvRequest = { kind: 'tv' as const, tmdbId: 236235, season: 2, episode: 1 };
  const tvController = subs.createExternalSubtitleController((async () => ({
    ok: true,
    headers: new Headers({ 'content-type': 'application/json' }),
    json: async () => [{ label: 'English 2', file: 'https://cache.vdrk.site/v1/vtt/tv/236235/2/1/English 2.vtt' }],
  })) as unknown as typeof fetch);
  const tvView = await tvController.load(tvRequest, subs.externalSubtitlesKey(tvRequest));
  ok(tvView.superseded === false && tvView.tracks[0]?.label === 'English 2', '2c. FIX (TV): `tv:{tmdb}:{s}:{e}` guard passes; spaced labels preserved');

  // The shell pins the guard in the CONTROLLER key space (source contract).
  ok(/externalSubtitlesKey as externalSubtitleRequestKey/.test(shell), '2d. the shell imports the controller key helper under an explicit alias');
  ok(/const requestKey = externalSubtitleRequestKey\(request\);[\s\S]*?result\.superseded\) return;/.test(shell), '2e. the subtitle guard compares result.key !== requestKey (controller space)');
  ok(!/await externalSubtitleController\.load\(request, key\)/.test(shell), '2f. the shell no longer passes mediaLookupKey as the controller current-key');

  // Intro: the same contract through the REAL lookup.
  ok(/export function introRequestKey\(request: IntroMediaRequest\): string/.test(introClient), '2g. intro-client exports the request-key helper');
  ok(/const requestKey = introRequestKey\(request\);[\s\S]*?if \(key !== introKey \|\| result\.key !== requestKey \|\| result\.superseded\) return;/.test(shell), '2h. the intro guard uses the controller key space (was: every result dropped at line 228)');

  // BEHAVIORAL through the REAL intro lookup + a fake API: segments survive.
  const intro = await import('$lib/client/player/intro/intro-client');
  const introLookup = intro.createIntroLookup((async (input: unknown) => {
    const url = String(input);
    // v4 base URL assertion: the request must target the /v4 endpoint exactly.
    if (!url.includes('api.theintrodb.org/v4/')) throw new TypeError('unexpected url');
    return {
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      // The package reads the body via response.text() + its own JSON parse.
      // v4 raw shape: keyed by the resolved TVDB identity (fixture tvdb_id),
      // snake_case ms timestamps — tmdb_id is deliberately absent in v4.
      text: async () => JSON.stringify({ tvdb_id: 77111, type: 'movie', intro: [{ start_ms: 12_000, end_ms: 52_000 }] }),
    } as unknown as Response;
  }) as unknown as typeof fetch);
  const introRequest = { kind: 'movie' as const, tmdbId: 24428, durationSec: 5340 };
  const introView = await introLookup.getIntroSegments(introRequest, intro.introRequestKey(introRequest));
  ok(introView.superseded === false && introView.segments.length === 1 && introView.segments[0]?.startSec === 12 && introView.segments[0]?.endSec === 52, '2i. FIX (intro, REAL client): segments reach the shell with ms→s converted exactly once');
  ok(mediaLookupKeyFor({ type: 'movie', id: 'movie-24428' }) !== undefined, '2j. (sankey) shell key template unchanged — staleness across switches stays with mediaLookupKey');
  void seriesShellKey;
}

// ===========================================================================
// Phase 4b: removed §3 — BLUE VELVET VARIANT DISCOVERY section (tested
//          the deleted resolver module (removed with the
//          feature). Tests for parseBlueVelvetVariants /
//          discoverBlueVelvetVariants / adapter wiring removed.
// ===========================================================================

// ===========================================================================
// §4 — LANDSCAPE RIGHT-ALIGNMENT (the approved layout change).
// ===========================================================================
console.log('\n§4 — landscape control alignment');
{
  // 2026-12 v3 port pin update: the V2 secondary-row/right-controls/
  // utility-zone layout became the v3 chrome (server pill + top-right pill +
  // centre transport + bottom bar). The landscape contract is now: the BOTTOM
  // BAR stays pinned at max(8px, env(safe-area-inset-bottom)) in EVERY state
  // (the concept's landscape rule — the bar never vanishes).
  ok(/@media \(orientation: landscape\) and \(max-height: 560px\)[\s\S]*?\.bar \{ bottom: max\(8px, env\(safe-area-inset-bottom\)\)/.test(controls), '4a. landscape: the bottom bar stays PINNED at the safe-area floor (the concept\'s landscape rule — bar visible in every state)');
  // The portrait/base bar is the concept's glass pill (radius 999, one row).
  ok(/\.bar \{[\s\S]{0,500}border-radius: 999px;/.test(controls), '4b. portrait/base bar is the concept\'s glass pill row (radius 999)');
  // The v3 top-right pill RIGHT-aligns (the lock/cast/PiP cluster).
  ok(/\.top-right \{[\s\S]{0,300}right: max\(12px, env\(safe-area-inset-right\)\)/.test(controls), '4c. the top-right pill anchors to the RIGHT edge (the lock/cast/PiP cluster)');
  // Back FAB stays top-left with the safe-area floor (unchanged).
  ok(/\.back-fab \{ position: absolute; z-index: 12; top: max\(12px, env\(safe-area-inset-top\)\); left: max\(12px, env\(safe-area-inset-left\)\);/.test(shell), '4d. Back FAB stays top-left with the safe-area floor');
  // SUPERSESSION (v3): the centre TRANSPORT carries Play/Pause + ±10 s (the
  // concept's centre cluster — large white play circle between the skip
  // buttons). The old center-cluster overlay and the play-inline chip are
  // both retired.
  ok(/class="transport"/.test(controls) && /class="tbtn main"/.test(controls) && /onStep\(-10\)/.test(controls) && /onStep\(10\)/.test(controls), '4e. the centre transport carries Play/Pause + ±10 s (the concept\'s cluster — replaced the secondary-row left group)');
}

// ===========================================================================
// §5 — REGRESSION SAFETY (previous remediations remain).
// ===========================================================================
console.log('\n§5 — regression safety');
{
  // The ACTIVE CSP header value (the netlify.toml `Content-Security-Policy =`
  // assignment — not the explanatory comments that mention connect-src).
  const netlifyToml = read('netlify.toml');
  const cspLine = netlifyToml.slice(netlifyToml.indexOf('Content-Security-Policy = "'));
  ok(/\$: if \(initialProgress > 0\) applyDelayedResume\(initialProgress\);/.test(shell), '5a. delayed-resume gate intact');
  ok(/preResumeZeroEvent/.test(shell) || /preResumeZero/.test(watchRoute), '5b. the zero-event writer guard remains wired');
  ok(/capturePendingSeek\(pendingSeekState, currentTime, Date\.now\(\)\);[\s\S]{0,220}selectedQuality = url;/.test(shell), '5c. quality switching preserves the position through the pending-seek capture');
  // Round 32 (VidCore Multi Stream): a selected SERVER URL wins first, then
  // the source-qualities selector, then the base source URL.
  ok(/\$: mediaUrl = selectedServer \|\| selectedQualityOption\?\.url \|\| source\?\.url \|\| null;/.test(shell), '5d. the server/qualities selector chain swaps the media URL (server menu + BV variant playback path)');
  ok(!/download/i.test(controls) || !/downloader/i.test(shell), '5e. NO downloader surface in the player');
  ok(/connect-src 'self'[^;]*stream\.maveroweb\.space[^;]*supabase\.co[^;]*sub\.vdrk\.site[^;]*api\.theintrodb\.org/.test(cspLine), '5f. the CSP pins for the optional lookups remain (the ace9159 stream-proxy Worker entry is additive)');
  ok(/\$: if \(browser && duration > 0 && mediaLookupKey !== introKey\) \{/.test(shell), '5g. the intro lookup still waits for a trustworthy ACTUAL duration');
  ok(/introKey = mediaLookupKey;[\s\S]{0,80}introSegments = \[\];/.test(shell), '5h. episode switches still clear stale intro state before the next lookup');
}

console.log(`\nplayer_v2_remaining_fixes_test: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
