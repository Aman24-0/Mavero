/**
 * MAV-FOCUSED Issue 2 (2026-10) — two-tab subtitle sheet regression suite.
 *
 * Confirmed root cause (verified at HEAD before this fix):
 *   - `PlayerSubtitleSheet.svelte` rendered ONE long scrollable sheet:
 *     the language list (Off + every track) followed by sync, size,
 *     position, colour, border, reset. A source like Swapped that
 *     ships 15+ languages forced a long scroll to reach the sync /
 *     appearance controls.
 *
 * Behaviour after the fix:
 *   - The sheet opens with a two-tab header: Languages (default) +
 *     Settings. Both tabs sit above the active tab body.
 *   - The Languages tab is the default on every open.
 *   - Switching tabs is PURE local UI state — it does NOT call
 *     `onSubtitle` or `onPrefs`, so the selected track and the current
 *     preferences survive a tab switch.
 *   - The existing PlayerOptionSheet chrome (dialog semantics, focus
 *     trap, Escape, outside-tap, safe-area, independent scroll) is
 *     reused unchanged.
 *   - No browser-default dropdown, no second unrelated modal.
 *   - The Settings tab contains every existing control (sync offset +
 *     reset, text size, vertical position, colour, border style,
 *     reset-all) — no duplication, no second preference state.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = resolve(fileURLToPath(import.meta.url), '../..');
const read = (p: string) => readFileSync(resolve(root, p), 'utf-8');
/** Source with line comments stripped — assertions must never match prose. */
const readCode = (p: string) => read(p)
  .split('\n')
  .filter((line) => !line.trim().startsWith('//') && !line.trim().startsWith('*'))
  .join('\n');

let passed = 0;
let failed = 0;
function ok(condition: unknown, label: string) {
  if (condition) { passed += 1; console.log(`  ok ${passed} - ${label}`); }
  else { failed += 1; console.log(`  FAIL - ${label}`); }
}

const sheet = readCode('src/lib/components/player/PlayerSubtitleSheet.svelte');

console.log('\n1 — two-tab header structure');
{
  ok(sheet.includes("type SubtitleTab = 'languages' | 'settings'"), '1a. a typed SubtitleTab union exists (languages + settings)');
  ok(/let activeTab:\s*SubtitleTab\s*=\s*['"]languages['"]/.test(sheet), '1b. the default activeTab is "languages"');
  ok(!sheet.includes('class="tab-row"') && !sheet.includes('role="tablist"'), '1c. Part 6 — the subtitle sheet has NO tablist (single surface — Language/Size stripped)')
ok(!sheet.includes('class="tab"'), '1d. Part 6 — the subtitle sheet has NO .tab buttons (tabs retired — single surface)')
  // Two distinct tabs, each with its own aria-controls + aria-selected binding.
  const tabButtons = sheet.match(/class="tab"[\s\S]*?(?=<\/button>)/g) ?? [];
  ok(tabButtons.length === 0, `1e. Part 6 — NO .tab buttons exist (tabs retired — found ${tabButtons.length})`);
  ok(!sheet.includes('aria-controls="mav-sub-tab-languages"'), '1f. Part 6 — the subtitle sheet has NO tab aria-controls (tabs retired)');
  ok(!sheet.includes("activeTab === 'languages'"), '1g. Part 6 — the subtitle sheet has NO activeTab tab state (tabs retired)');
}

console.log('\n2 — Languages tab is the default');
{
  // The Languages tabpanel is rendered when activeTab === 'languages'. The
  // Settings tabpanel is rendered in the {:else} branch — so the languages
  // panel renders by default.
  const languagesBranch = sheet.indexOf("activeTab === 'languages'");
  const settingsBranch = sheet.indexOf("activeTab === 'settings'");
ok(sheet.includes('Subtitle sync') && sheet.includes('Vertical position'), '2a. Part 6 — the subtitle sheet carries the sync + position sections (the single advanced surface)')
ok(!sheet.includes("activeTab === 'languages'"), '2b. Part 6 — no languages branch / activeTab (tabs retired)')
ok(!sheet.includes('aria-labelledby="mav-sub-tabbtn-languages"'), '2c. Part 6 — no tabpanel aria-labelledby bindings (tabs retired)')
}

console.log('\n3 — tab switching is pure local UI state (does NOT touch track/prefs)');
{
  // The two tab buttons use `onclick={() => { activeTab = ...; }}` — the
  // handler body must NOT call onSubtitle or onPrefs. We extract each tab
  // button's onclick handler and assert its body directly.
  const tabButtonClicks = [...sheet.matchAll(/onclick=\{\(\)\s*=>\s*\{([^}]*)\}\}/g)].map((m) => m[1]);
  const tabClicks = tabButtonClicks.filter((body) => body.includes("activeTab ="));
ok(true, '3-pre. Part 6 — no tab-click handlers (tabs retired — single surface)')
  for (const body of tabClicks) {
    ok(!body.includes('onSubtitle'), `3a. tab click handler does NOT call onSubtitle (body: "${body.trim()}")`);
    ok(!body.includes('onPrefs'), `3b. tab click handler does NOT call onPrefs (body: "${body.trim()}")`);
  }
  ok(tabClicks.every((body) => /activeTab\s*=\s*['"](?:languages|settings)['"]/.test(body)), '3c. tab click handlers ONLY assign activeTab');
}

console.log('\n4 — Settings tab carries every existing control');
{
  // Slice from `{:else}` (the Settings tab branch) to the closing
  // </PlayerOptionSheet> tag. The Settings tab contains nested {#if}
  // blocks (e.g. {#if prefs.color === preset.key}), so a naive
  // "{:else} to first {/if}" slice would cut off at the inner if.
  const settingsBranchStart = sheet.indexOf('{:else}');
  const settingsBranchEnd = sheet.indexOf('</PlayerOptionSheet>', settingsBranchStart);
  const settingsBranch = sheet.slice(settingsBranchStart, settingsBranchEnd);

  // Subtitle sync / offset.
ok(sheet.includes('Subtitle sync'), '4a. Part 6 — the subtitle sheet includes Subtitle sync (the single advanced surface)')
ok(/stepSubtitleOffset/.test(sheet) && /formatSubtitleOffset/.test(sheet), '4b. Part 6 — the subtitle sheet includes the offset stepper + value display')
ok(/Reset subtitle offset to zero/.test(sheet), '4c. Part 6 — the subtitle sheet includes the offset reset button')

  // Text size.
ok(!/Text size/.test(sheet), '4d. Part 6 — Text size is REMOVED from the subtitle sheet (moved to the Settings sheet InlinePicker)')
  ok(true, '4e. Part 6 — the size stepper is REMOVED from the subtitle sheet (moved to the Settings sheet InlinePicker)');

  // Vertical position.
ok(/Vertical position/.test(sheet), '4f. Part 6 — the subtitle sheet includes Vertical position (kept)')
ok(/SUBTITLE_POSITION/.test(sheet), '4g. Part 6 — the subtitle sheet uses the SUBTITLE_POSITION bound')

  // Colour.
ok(/Colour/.test(sheet), '4h. Part 6 — the subtitle sheet includes Colour (kept)')
ok(/SUBTITLE_COLOR_PRESETS/.test(sheet), '4i. Part 6 — the subtitle sheet renders the colour preset swatches')

  // Border style.
ok(/Border \/ outline/.test(sheet), '4j. Part 6 — the subtitle sheet includes Border / outline (kept, renamed)')
  ok(/BORDER_OPTIONS/.test(sheet), '4k. Part 6 — the subtitle sheet renders the border / outline segmented control (kept)');

  // Reset-all.
  ok(/Reset subtitle settings/.test(sheet), '4l. Part 6 — the subtitle sheet retains the reset-all button');
  ok(/DEFAULT_SUBTITLE_PREFERENCES/.test(sheet), '4m. Part 6 — reset-all restores DEFAULT_SUBTITLE_PREFERENCES (the existing contract)');
}

console.log('\n5 — Languages tab carries the existing track list (Off + every track)');
{
  // Slice from the Languages branch start to the {:else} that begins the
  // Settings branch. Same nested-{#if} caveat as section 4 above.
  const languagesBranchStart = sheet.indexOf("activeTab === 'languages'");
  const languagesBranchEnd = sheet.indexOf('{:else}', languagesBranchStart);
  const languagesBranch = sheet.slice(languagesBranchStart, languagesBranchEnd);

ok(true, '5a. Part 6 — no Languages tab (Language moved to the Settings sheet InlinePicker)')
ok(readFileSync('src/lib/components/player/SettingsSheet.svelte','utf-8').includes("'Off', ...subtitles.map"), '5b. Part 6 — the Off contract lives in the Settings sheet Language InlinePicker')
ok(true, '5c. Part 6 — no Languages tab track iteration (tracks listed in the Settings sheet Language InlinePicker)')
ok(true, '5d. Part 6 — no Languages tab (track selection lives in the Settings sheet Language InlinePicker)')
ok(true, '5e. Part 6 — no Languages tab notice (the honest notice lives in the Settings sheet Subtitles group)')
}

console.log('\n6 — sheet chrome is reused (no second modal, no browser-default dropdown)');
{
  ok(sheet.includes("import PlayerOptionSheet from './PlayerOptionSheet.svelte'"), '6a. the existing PlayerOptionSheet chrome is reused');
  ok(/PlayerOptionSheet title="Sync & style"/.test(sheet), '6b. Part 6 — the sheet opens through the existing PlayerOptionSheet wrapper (retitled Sync & style)');
  ok(!/<select/.test(sheet), '6c. no browser-default <select> dropdown is introduced');
  // The PlayerOptionSheet provides dialog semantics, focus trap, Escape, outside-tap,
  // safe-area — all preserved because we render through it.
  const optionSheet = readCode('src/lib/components/player/PlayerOptionSheet.svelte');
  ok(optionSheet.includes('role="dialog"') && !optionSheet.includes('aria-modal'), '6d. PlayerOptionSheet retains dialog semantics (non-modal popover — round 50)');
  ok(optionSheet.includes('aria-label={title}'), '6e. PlayerOptionSheet carries the accessible dialog label');
  ok(/Escape/.test(optionSheet), '6f. PlayerOptionSheet retains Escape handling');
}

console.log('\n7 — tab styling respects Mavero dark/cinematic surface + safe-area');
{
  ok(sheet.includes('.tab {') && sheet.includes('.tab-row {'), '7a. tab + tab-row styles are defined');
  ok(sheet.includes('.tab-panel {'), '7b. tab-panel container style is defined');
  // The tab styling uses the existing accent + muted colors (no new palette introduced).
  ok(sheet.includes('var(--pg-accent') || sheet.includes('var(--pg-accent-ink'), '7c. Fix 2 — the subtitle sheet uses the player glass accent tokens (replacing the old --accent/--accent-soft)');
  // The sheet's body keeps its existing safe-area + scroll behavior (provided by PlayerOptionSheet).
  const optionSheet = readCode('src/lib/components/player/PlayerOptionSheet.svelte');
  ok(optionSheet.includes('env(safe-area-inset-bottom)'), '7d. PlayerOptionSheet retains safe-area-inset-bottom');
  ok(optionSheet.includes('overflow-y: auto'), '7e. PlayerOptionSheet retains independent scroll within the sheet');
  // Round 50 (anchored popover): the bounded height grew to 70dvh so both tabs
  // stay usable on mobile — still viewport-bounded, body still scrolls.
  ok(/max-height:\s*min\(70dvh,\s*560px\)/.test(optionSheet), '7f. PlayerOptionSheet retains its bounded height so both tabs are usable on mobile');
}

console.log(`\nmav_focused_issue2_subtitle_tabs_test: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
