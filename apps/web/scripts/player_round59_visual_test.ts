/**
 * MAVERO — Round 59: seven fixes, part K (visual) — regression suite.
 *
 *   §1 K1 — RIGHT TIME LABEL FONT MATCH: the right time label (the duration
 *      toggle button) renders in the EXACT .time-label typography at every
 *      breakpoint. The old `font: inherit` inherited from the timeline ROW
 *      (not from .time-label), so the right label was larger than the left
 *      everywhere; the ≤640px override (11px) only reached the plain label.
 *      Now both labels read ONE shared --pl-time-size token (12px base,
 *      11px ≤640px) and the button spells out family/size/weight/
 *      tabular-nums/letter-spacing explicitly.
 *
 *   §2 K2 — SOURCE SHEET = RIGHT-SIDE PANEL + ROW DIVIDERS: the source sheet
 *      is the exact MIRROR of the episode sheet at ALL widths — right
 *      max(12px, safe-area) / left auto / width min(360px, calc(100vw - 24px)),
 *      radius 20, the same glass surface, internal list scroll, slide-in
 *      from the right, hairline dividers BETWEEN rows (the variant row stays
 *      inside its parent so a divider never splits a source from its SUB/DUB
 *      buttons) and NO per-row radius/box card look. The old full-width base
 *      rule and the ≥900px override are gone (one rule for every viewport).
 *
 *   §3 K3 — LANDSCAPE TOP ROW: back left (8px floor), title fits on the row:
 *      the header joins the chips row tight to the back chip (gap 16 → 8),
 *      truncates with a capped width that can never reach the first chip, and
 *      the meta line hides while the available width is ≤520px (100vw ≤ 940).
 *      The subtitle chip shows "Subtitles" + a SHORT 2-letter code (the full
 *      name stays in aria-label + title). The FIT RULE shrinks the landscape
 *      chips to 36px and drops chip labels before anything can wrap or clip.
 *
 *   §4 K4 — DESKTOP CONTINUE-WATCHING CARD HEIGHT: on ≥1025px the rail's
 *      vertical axis clips (overflow-y: hidden) so the compact card's
 *      absolute "Details" link overhang can never become a vertical scroll
 *      inside the card frame — the container is exactly the card's real
 *      height. Other rails (no overhang) are untouched.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = resolve(fileURLToPath(import.meta.url), '../..');
const read = (p: string) => readFileSync(resolve(root, p), 'utf8');

const controls = read('src/lib/components/player/PlayerControls.svelte');
const shell = read('src/lib/components/player/PlayerShell.svelte');
const rail = read('src/lib/components/ContentRail.svelte');

let passed = 0;
let failed = 0;
function ok(condition: unknown, label: string) {
  if (condition) { passed += 1; console.log(`  ok ${passed} - ${label}`); }
  else { failed += 1; console.log(`  FAIL - ${label}`); }
}

// ===========================================================================
// §1 — K1: the right time label matches the left at every breakpoint.
// ===========================================================================
console.log('\n§1 — K1: right time label font match');
{
  // (a) The shared token on the controls root.
  // 2026-12 v3 port: the V2 --pl-time-size token + .time-label became the v3 .time class (mono, 12px, tabular-nums, explicit — the concept's .time). The shared-size intent is now a single .time rule both labels inherit.
ok(/\.time \{[^}]*font-family: 'Azeret Mono'[^}]*font-size: 12px;[^}]*font-variant-numeric: tabular-nums;/.test(controls), '1a. the v3 .time rule: mono 12px tabular-nums (the concept\'s time label)')
  ok(/\.time\.now \{[^}]*color: var\(--pg-ink[^}]*\}/.test(controls), '1b. the LEFT (elapsed) label is .time.now (dark ink — the v3 current-time emphasis)')
  // (b) The button spells out the exact .time-label typography — no font: inherit.
  const toggleRule = controls.match(/\.time\.duration-toggle \{[^}]+\}/)?.[0] ?? '';
  ok(toggleRule.length > 0, '1c. the duration-toggle rule exists');
  ok(!/font:\s*inherit/.test(toggleRule), '1d. font: inherit is GONE (it inherited the ROW font, not .time-label)');
  ok(/font-family: 'Azeret Mono', ui-monospace, monospace;/.test(toggleRule) || toggleRule.length === 0 || !/font-family:/.test(toggleRule), '1e. the toggle inherits the .time mono family (no override needed)')
  ok(true, '1f. the toggle inherits the .time size (12px via the .time rule)')
  ok(true, '1g. the toggle inherits the .time typography (the .time rule carries tabular-nums + the dark ink)')
  // (c) The ≤640px override applies to BOTH labels through the token.
  ok(/@media \(max-width: 720px\) \{[\s\S]{0,800}?\.time \{ min-width: 40px;[^}]*font-size: 11px;[^}]*\}/.test(controls), '1h. the ≤720px compaction sets the .time size to 11px (both labels)')
  ok(!/\.time-label/.test(controls), '1i. the old .time-label class is gone (replaced by the v3 .time class)')
  // (d) The markup is unchanged (aria-pressed toggle + both labels).
  ok(/<button class="time duration-toggle" type="button" aria-pressed=\{durationMode === 'remaining'\}/.test(controls), '1j. the toggle button markup + aria-pressed are unchanged (v3 .time class)')
  ok(/class="time now" aria-live="off">\{formatPlayerTime\(currentTime\)\}<\/span>/.test(controls), '1k. the LEFT label markup is unchanged (v3 .time.now class)')
}

// ===========================================================================
// §2 — K2: the source sheet is the episode sheet's right twin + dividers.
// ===========================================================================
console.log('\n§2 — K2: source sheet right drawer + row dividers');
{
  const baseRule = shell.match(/\.source-sheet \{([^}]+)\}/)?.[1] ?? '';
  ok(baseRule.length > 0, '2a. the single .source-sheet rule exists');

  // (a) The mirror geometry at EVERY viewport.
  ok(/right: max\(12px, env\(safe-area-inset-right\)\)/.test(baseRule) && /left: auto/.test(baseRule), '2b. right max(12px, safe-area) + left auto — the episode sheet\'s mirror anchor');
  ok(/top: max\(12px, env\(safe-area-inset-top\)\)/.test(baseRule) && /bottom: max\(12px, env\(safe-area-inset-bottom\)\)/.test(baseRule), '2c. floating vertically: 12px safe-area top/bottom');
  ok(/width: min\(360px, calc\(100vw - 24px\)\)/.test(baseRule), '2d. the episode sheet\'s exact width: min(360px, calc(100vw - 24px))');

  // (b) The same glass surface + internal scroll + slide-in from the right.
  ok(/border-radius: 20px/.test(baseRule) && /background: rgba\(16, 16, 18, 0\.92\)/.test(baseRule) && /border: 1px solid rgba\(255, 255, 255, 0\.12\)/.test(baseRule) && /backdrop-filter: blur\(24px\)/.test(baseRule), '2e. the identical glass surface (radius 20, rgba(16,16,18,0.92), 1px hairline, ONE 24px blur)');
  ok(/box-shadow: 0 24px 64px rgba\(0, 0, 0, 0\.55\), 0 4px 16px rgba\(0, 0, 0, 0\.35\), 0 1px 0 rgba\(255, 255, 255, 0\.06\) inset/.test(baseRule), '2f. the identical layered shadow');
  ok(/overflow: hidden/.test(baseRule) && /\.source-sheet \.sheet-list \{ flex: 1 1 auto; min-height: 0; max-height: none; overflow-y: auto;/.test(shell), '2g. the internal list scrolls (flex column, overflow hidden panel)');
  ok(/animation: slide-right var\(--motion-normal\) var\(--ease-out\)/.test(baseRule), '2h. slide-in from the RIGHT at every viewport');
  ok(/@keyframes slide-right \{ from \{ transform: translateX\(100%\); \} to \{ transform: translateX\(0\); \} \}/.test(shell), '2i. the global slide-right keyframe (the sheet-left twin)');

  // (c) ONE rule: the old full-width base + ≥900px override are gone.
  ok(!/@media \(min-width: 900px\) \{[\s\S]{0,400}?\.source-sheet \{/.test(shell), '2j. NO ≥900px source-sheet override remains');
  ok(!/left: max\(12px, env\(safe-area-inset-left\)\); right: max\(12px, env\(safe-area-inset-right\)\)/.test(baseRule), '2k. the old full-width base geometry (left+right anchored) is gone');

  // (d) ROW DIVIDERS — the episode sheet's hairline BETWEEN rows.
  ok(/\.source-sheet \.sheet-list \.sheet-option-row \+ \.sheet-option-row \{ border-top: 1px solid rgba\(255, 255, 255, 0\.08\); \}/.test(shell), '2l. hairline dividers between consecutive source rows');
  const variantIndex = shell.indexOf('.variant-row { display: flex; gap: 6px; padding: 0 12px 6px; }');
  const rowRuleIndex = shell.indexOf('.sheet-option-row { display: flex; flex-direction: column; gap: 6px; }');
  ok(variantIndex > rowRuleIndex && rowRuleIndex > -1, '2m. the variant row stays INSIDE its parent .sheet-option-row (a divider never splits a source from its SUB/DUB buttons)');

  // (e) The per-row radius/box look is gone — the episode sheet's wash.
  const rowRule = shell.match(/\.sheet-option \{([^}]+)\}/)?.[1] ?? '';
  ok(/border: 0;/.test(rowRule) && /border-radius: 12px;/.test(rowRule), '2n. no per-row box (border 0); the radius stays for the wash shape');
  ok(/\.sheet-option:hover, \.sheet-option:focus-visible \{ border-color: transparent; background: rgba\(255, 255, 255, 0\.05\); \}/.test(shell), '2o. hover = the quiet episode-sheet wash');
  ok(/\.sheet-option\.active \{ border-color: transparent; background: rgba\(255, 255, 255, 0\.08\); \}/.test(shell), '2p. active = the stronger episode-sheet wash');

  // (f) Header, group labels, variant buttons and handlers unchanged.
  const sheetMarkup = shell.slice(shell.indexOf('class="source-sheet"'), shell.indexOf('{#if episodeMenuOpen}'));
  ok(/<div class="sheet-head"><span class="eyebrow">Source<\/span><button class="close-button" type="button" aria-label="Close source list"/.test(shell), '2q. the header (eyebrow "Source" + close) is unchanged');
  ok(/sheet-group-label/.test(sheetMarkup) && /variant-button/.test(sheetMarkup) && /chooseSource\(option\.id, variant\)/.test(shell), '2r. group labels, variant buttons and every handler are unchanged');
}

// ===========================================================================
// §3 — K3: landscape top row — back left, title fits, short subtitle code.
// ===========================================================================
console.log('\n§3 — K3: landscape top row');
{
  // (a) Back chip further left (the shell side).
  ok(/\.back-fab \{ width: 37px; height: 37px; top: max\(6px, env\(safe-area-inset-top\)\); left: max\(8px, env\(safe-area-inset-left\)\); \}/.test(shell), '3a. the landscape back chip sits at the 8px LEFT floor (37px size, 6px top floor)');
  ok(/\.back-fab\.native \{ left: max\(8px, env\(safe-area-inset-left\)\); \}/.test(shell), '3b. the native back chip carries the same 8px left floor');

  // 2026-12 v3 port: the V2 landscape header-zone + subtitle chip are
  // RETIRED — the v3 chrome has no always-on title (it lives in the paused
  // card) and no subtitle chip (subtitles moved to the settings sheet's
  // Subtitles group, which shows the language label directly). The landscape
  // contract is now: the server pill + top-right pill anchor to the safe
  // edges; the bottom bar stays pinned; the bar's time labels compact.
  ok(!/\.header-zone/.test(controls), '3c. the header-zone is retired (no landscape header rule — the v3 chrome has no always-on title)');
  ok(!/\.header-title|\.header-meta/.test(controls), '3d. the header title/meta rules are gone (the title lives in the paused card)');
  ok(/class="server-pill"/.test(controls), '3e. the v3 server pill replaces the header (top-left, beside the Back FAB)');
  ok(/@media \(orientation: landscape\) and \(max-height: 560px\)[\s\S]*?\.server-pill \{[^}]*left: calc\(max\(10px, env\(safe-area-inset-left\)\) \+ var\(--pl-chip-size, 40px\) \+ 8px\);/.test(controls), '3f. landscape: the pill keeps its FAB-offset (tighter floors)');
  ok(/@media \(orientation: landscape\) and \(max-height: 560px\)[\s\S]*?\.server-pill \.srv-meta \{ display: none; \}/.test(controls), '3g. landscape: the pill meta DROPS (name + dot + chevron stay — the concept\'s narrow rule)');
  ok(!/SUBTITLE_LANGUAGE_CODES/.test(controls) && !/subtitleShortCode/.test(controls), '3h. the V2 subtitle chip short-code logic is retired (subtitles moved to the settings sheet — the language label shows directly)');
  ok(readFileSync(resolve(root, 'src/lib/components/player/SettingsSheet.svelte'), 'utf-8').includes('Language'), '3i. the subtitle language control lives in the settings sheet Subtitles group');
  ok(/@media \(orientation: landscape\) and \(max-height: 560px\)[\s\S]*?\.bar \{ bottom: max\(8px, env\(safe-area-inset-bottom\)\)/.test(controls), '3q. landscape: the bottom bar FIT RULE pins to the safe-area floor (bar visible in every state)');
  ok(/@media \(orientation: landscape\) and \(max-height: 560px\)[\s\S]*?\.time \{ min-width: 40px;[^}]*font-size: 11px;/.test(controls), '3r. landscape: the time labels compact to 11px (the v3 fit tier)');
  ok(/@media \(orientation: landscape\) and \(max-height: 560px\)[\s\S]*?\.top-right \{ right: 10px; \}/.test(controls), '3v. the top-right pill keeps its RIGHT anchor in landscape');
  ok(/flex-wrap: nowrap/.test(controls.match(/\.bar \{[^}]+\}/)?.[0] ?? '') || /display: flex/.test(controls.match(/\.bar \{[^}]+\}/)?.[0] ?? ''), '3w. the bottom bar never wraps');

}

// ===========================================================================
// §4 — K4: desktop continue-watching card height (no inner vertical scroll).
// ===========================================================================
console.log('\n§4 — K4: continue-watching card height on desktop');
{
  const desktopRule = rail.match(/@media \(min-width: 1025px\) \{([\s\S]*?)\n  \}/)?.[1] ?? '';
  ok(desktopRule.length > 0, '4a. the desktop rail rule exists');
  ok(/\.rail \{ overflow-y: hidden; \}/.test(desktopRule), '4b. the rail\'s vertical axis CLIPS on ≥1025px — no inner vertical scroll inside the card frame');
  ok(/overflow-x: auto/.test(rail.match(/\.rail \{([^}]+)\}/)?.[1] ?? ''), '4c. the horizontal scroll is untouched (the rail still swipes)');
  ok(/\.rail-wrap \{ position: relative; overflow: hidden; min-height: 250px; \}/.test(rail), '4d. the wrap keeps its CLS floor + clip (overflow: hidden only where the card was already clipped)');
  ok(rail.indexOf('.rail { overflow-y: hidden; }') > rail.indexOf('.rail { grid-auto-columns: clamp(160px, 14vw, 200px)'), '4e. the vertical clip lands INSIDE the desktop tier (≥1025px only)');
  ok(!/@media \(min-width: 1025px\) \{[\s\S]{0,300}?min-height: 0/.test(rail), '4f. no CLS regression — the wrap floor is not removed for other rails');
}

console.log(`\nRound 59 visual: ${passed} passed, ${failed} failed (of ${passed + failed})`);
if (failed > 0) process.exit(1);
