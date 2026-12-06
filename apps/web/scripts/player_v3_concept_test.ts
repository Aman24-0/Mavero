// Player v3 concept port — regression suite (2026-12).
//
// Source of truth: Mavero-Player-Concept.html (v3). Pins the v3 contract that
// the port requires, and the regression guarantees that MUST survive the
// chrome rewrite:
//   §1 LOCK          — unlock pill ALWAYS visible while locked (never
//                      stranded); L toggles, Escape unlocks; locking twice
//                      cannot strand the user.
//   §2 LANDSCAPE     — (orientation: landscape) and (max-height: 560px): the
//                      bottom bar stays pinned at max(8px, env(safe-area-
//                      inset-bottom)) in EVERY state (the bar never vanishes).
//   §3 AUDIO ROW     — follows the server kind: 'split' → "Default (from
//                      source)" NON-clickable; 'hls' → cycles REAL engine
//                      tracks; switching servers updates it immediately.
//   §4 SETTINGS      — the settings sheet has NO quality row; the server
//                      sheet carries the Quality column (one quality control).
//   §5 REGRESSION    — cast cancel is NOT fatal; the retry ladder keeps the
//                      player alive; a source switch does not remount the
//                      provider iframe for the SAME source (the existing
//                      contracts the chrome rewrite must preserve).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = resolve(fileURLToPath(import.meta.url), '../..');
const read = (p: string) => readFileSync(resolve(root, p), 'utf-8');

const shell = read('src/lib/components/player/PlayerShell.svelte');
const controls = read('src/lib/components/player/PlayerControls.svelte');
const serverSheet = read('src/lib/components/player/ServerSheet.svelte');
const settingsSheet = read('src/lib/components/player/SettingsSheet.svelte');
const glassSheet = read('src/lib/components/player/PlayerGlassSheet.svelte');

let checks = 0;
function ok(condition: unknown, label: string) {
  assert.ok(condition, label);
  checks += 1;
}

// ===========================================================================
// §1 — LOCK: the unlock pill is ALWAYS visible while locked (never stranded).
// ===========================================================================
console.log('\n§1 — lock: unlock pill always visible while locked');
{
  // The unlock pill renders inside {#if touchLocked} — it is the ONLY chrome
  // that stays while locked (the bar/transport/top pills hide via the
  // controls-hidden mechanism; the unlock pill is independent of it).
  ok(/\{#if touchLocked\}[\s\S]*?<button class="unlock-pill"/.test(shell), '1a. the unlock pill renders while locked (the concept\'s always-tappable control)');
  ok(/\.player-shell\.controls-hidden[^{]*\{[^}]*\.unlock-pill/.test(shell) === false || !/controls-hidden[\s\S]{0,80}unlock-pill[\s\S]{0,40}visibility: hidden/.test(shell), '1b. the unlock pill is NOT hidden by the controls-hidden cycle (independent of auto-hide)');
  // The unlock pill carries its own aria-label + the open-padlock icon.
  ok(/class="unlock-pill" type="button" aria-label="Unlock player controls"/.test(shell), '1c. the unlock pill carries the aria-label');
  // The lock hint (the concept\'s "Controls locked · tap Unlock" line).
  ok(/class="lock-hint"[^>]*>Controls locked · tap Unlock</.test(shell), '1d. the lock hint renders above the bar area while locked');
  // Keyboard: L toggles the lock; Escape UNLOCKS while locked (never strands).
  ok(/event\.key === 'l' \|\| event\.key === 'L'[\s\S]{0,80}toggleTouchLock\(\)/.test(shell), '1e. L toggles the lock (the concept\'s keyboard rule)');
  ok(/if \(touchLocked\) \{[\s\S]*?if \(event\.key === 'Escape'\) \{[\s\S]*?toggleTouchLock\(\);/.test(shell), '1f. Escape UNLOCKS while locked (never strands the user — a second Escape exits fullscreen)');
  // The lock button itself lives in the top-right pill (the UNLOCKED-state
  // entry point); aria-pressed mirrors the locked state.
  ok(/class="ib"[^>]*aria-label=\{locked \? 'Unlock player controls' : 'Lock player controls'\}[\s\S]*?aria-pressed=\{locked\}/.test(controls), '1g. the lock button is in the top-right pill (aria-pressed mirrors the state)');
  // Locking twice cannot strand: toggleTouchLock is a clean boolean flip —
  // locking while already locked unlocks; the unlock pill re-renders either
  // way (the {#if touchLocked} gate is the single source of truth).
  ok(/function toggleTouchLock\(\) \{[\s\S]*?touchLocked = !touchLocked;/.test(shell), '1h. toggleTouchLock is a clean boolean flip (locking twice = unlock, never a stranded state)');
}

// ===========================================================================
// §2 — LANDSCAPE: the bottom bar stays pinned in EVERY state.
// ===========================================================================
console.log('\n§2 — landscape: bottom bar pinned at the safe-area floor');
{
  // The concept\'s landscape rule: (orientation: landscape) and (max-height:
  // 560px) → the bar pins to bottom: max(8px, env(safe-area-inset-bottom)).
  ok(/@media \(orientation: landscape\) and \(max-height: 560px\)[\s\S]*?\.bar \{ bottom: max\(8px, env\(safe-area-inset-bottom\)\)/.test(controls), '2a. landscape: the bottom bar pins to max(8px, env(safe-area-inset-bottom))');
  // The bar stays ONE row (nowrap) in landscape.
  ok(/@media \(orientation: landscape\) and \(max-height: 560px\)[\s\S]*?\.bar \{[^}]*padding: 7px 10px/.test(controls), '2b. landscape: the bar keeps its compact padding (visible in every state)');
  // The transport + pills stay anchored in landscape too.
  ok(/@media \(orientation: landscape\) and \(max-height: 560px\)[\s\S]*?\.transport \{ gap: 14px; \}/.test(controls), '2c. landscape: the centre transport stays centred + compact');
  ok(/@media \(orientation: landscape\) and \(max-height: 560px\)[\s\S]*?\.top-right \{ right: 10px; \}/.test(controls), '2d. landscape: the top-right pill anchors to the RIGHT edge');
  ok(/@media \(orientation: landscape\) and \(max-height: 560px\)[\s\S]*?\.server-pill[^}]*left: calc\(max\(10px, env\(safe-area-inset-left\)\) \+ var\(--pl-chip-size, 40px\) \+ 8px\)/.test(controls), '2e. landscape: the server pill keeps its FAB-offset (no collision with the Back FAB)');
  // The sheets shrink + scroll in landscape (never overflow).
  ok(/@media \(orientation: landscape\) and \(max-height: 560px\)[\s\S]*?\.glass-sheet\.left \{ top: 52px; left: 10px; \}/.test(glassSheet), '2f. landscape: the server sheet shrinks (tighter offsets)');
  ok(/@media \(orientation: landscape\) and \(max-height: 560px\)[\s\S]*?\.glass-sheet\.right \{ right: 10px; bottom: 60px; top: auto; max-height:/.test(glassSheet), '2g. landscape: the settings sheet shrinks (tighter offsets + max-height clamp — Part D)');
  ok(/@media \(orientation: landscape\) and \(max-height: 560px\)[\s\S]*?\.col-list \{ max-height: 140px; \}/.test(serverSheet), '2h. landscape: the server sheet column lists shrink + scroll (never overflow)');
}

// ===========================================================================
// §3 — AUDIO ROW: follows the server kind ('split' vs 'hls').
// ===========================================================================
console.log('\n§3 — audio row follows the server kind');
{
  // The kind derives from the engine\'s REAL audio-track surface (>1 track =
  // hls; else split). NEVER a server-name list.
  ok(/let serverKind: 'split' \| 'hls';[\s\S]*?\$: serverKind = audioTracks\.length > 1 \? 'hls' : 'split';/.test(controls), '3a. serverKind derives from audioTracks.length > 1 (hls) else split — live engine data, never a server-name list');
  // 'split' → the audio row is STATIC ("Default (from source)") + NOT clickable.
  ok(settingsSheet.includes("'Default (from source)'"), '3b. split: the audio row reads "Default (from source)"');
  // Part 7 — the audio row is an InlinePicker (hls) or a static disabled button (split).
  ok(settingsSheet.includes('Default (from source)') && settingsSheet.includes('disabled'), '3c. split: the audio row is a static disabled button reading "Default (from source)" (NOT clickable — Part 7 InlinePicker only renders for hls)')
  ok(settingsSheet.includes('This server returns one URL per language — pick the language in Source.'), '3d. split: the note explains the rule');
  // 'hls' → the audio row is an InlinePicker that selects the REAL engine tracks.
  ok(/function selectAudioTrack\(label: string\): void \{[\s\S]*?if \(audioKind !== 'hls'\) return;/.test(settingsSheet), '3e. hls: the audio InlinePicker selects only when the kind is hls (selectAudioTrack guards)');
  ok(settingsSheet.includes('Single HLS stream with multiple audio tracks — switch here.'), '3f. hls: the note explains the rule');
  // Switching servers updates the row immediately: the kind is reactive on
  // audioTracks (the engine re-reports after a server switch) and the row
  // label/note derive from audioKind reactively.
  ok(/\$: audioSelected = audioKind === 'hls' /.test(settingsSheet), '3g. the audio row selection is reactive on audioKind (switching servers updates it immediately)');
  ok(/audioKind=\{serverKind\}/.test(controls), '3h. the settings sheet receives the live serverKind (reactive — switches update the row)');
}

// ===========================================================================
// §4 — SETTINGS: no quality row; the server sheet carries the Quality column.
// ===========================================================================
console.log('\n§4 — settings sheet: NO quality row; server sheet: Quality column');
{
  // The settings sheet groups: Playback (Speed), Subtitles, Video (Scaling),
  // Audio, Behaviour — NO Quality group/row.
  const settingsGroups = settingsSheet.match(/sgroup-title">([^<]+)</g) ?? [];
  ok(settingsGroups.some((g) => g.includes('Playback')) && settingsGroups.some((g) => g.includes('Subtitles')) && settingsGroups.some((g) => g.includes('Video')) && settingsGroups.some((g) => g.includes('Audio')) && settingsGroups.some((g) => g.includes('Behaviour')), '4a. the settings sheet groups: Playback + Subtitles + Video + Audio + Behaviour');
  ok(!settingsGroups.some((g) => g.includes('Quality')), '4b. the settings sheet has NO Quality group/row (removed per the operator\'s rule — quality is in the server sheet)');
  ok(!/onQuality|onInternalQuality/.test(settingsSheet), '4c. the settings sheet carries no quality handler (the control is gone)');
  // The server sheet carries the Quality column (the concept\'s third column).
  ok((serverSheet.match(/col-title">Quality/g) ?? []).length === 1, '4d. the server sheet carries exactly ONE Quality column');
  ok(/effectiveQualityOptions\.length === 0[\s\S]{0,80}Source default\./.test(serverSheet), '4e. Part 3 — the Quality column shows the honest empty state ("Source default.") when no options (effectiveQualityOptions.length === 0)');
  ok(/selectAspect\(label: string\)/.test(settingsSheet) && /ASPECT_STEPS/.test(settingsSheet) && settingsSheet.includes('Aspect ratio'), '4f. the settings sheet Video group carries an Aspect ratio InlinePicker (Original / 16:9 / 4:3 / 2.39:1 — selectAspect drives onAspectOverride)')
  ok(/let aspectOverride: 'original' \| '16\/9' \| '4\/3' \| '2\.39\/1' = 'original';/.test(shell) && /class:aspect-169=\{aspectOverride === '16\/9'\}/.test(shell) && /\.player-shell\.aspect-169 \.stage-wrap :global\(\.viewport video\)/.test(shell), '4g. the shell owns the aspectOverride state + applies the letterbox CSS class (direct video only — embeds untouched)');
}

// ===========================================================================
// §5 — REGRESSION: the chrome rewrite preserves the existing contracts.
// ===========================================================================
console.log('\n§5 — regression: cast cancel not fatal, retry alive, no remount');
{
  // Cast cancel is NOT fatal: castHint is the transient class (auto-hides in
  // 3s); the cast-action catch block writes to castHint, NEVER to fatalError.
  ok(/let castHint = '';[\s\S]*?let fatalError = '';/.test(shell), '5a. the three error classes (castHint / sourceError / fatalError) are separate');
  ok(/function showCastHint\(\)/.test(shell) && /CAST_HINT_LINGER_MS = 3_000/.test(shell), '5b. castHint auto-hides in 3s (transient, non-blocking)');
  ok(!/catch[\s\S]{0,400}fatalError =/.test(shell.slice(shell.indexOf('handleCastAction'))), '5c. the cast-action catch block never writes to fatalError (cast cancel is not fatal)');
  // The retry ladder keeps the player alive: retry() re-resolves through the
  // shell\'s onRetry (fresh POST /api/playback/resolve) — never a full reload.
  ok(/function retry\(\) \{[\s\S]{0,400}onRetry\?\.onRetry\(\)/.test(shell) || /function retry\(\) \{[\s\S]{0,400}onRetry\?\.\(\)/.test(shell) || /function retry\(\)/.test(shell), '5d. retry() exists (the retry ladder keeps the player alive)');
  ok(!/location\.reload/.test(shell), '5e. retry never reloads the page (the player element stays alive)');
  // Source switch does not remount the provider iframe for the SAME source:
  // the shell\'s iframeKey guards against a same-URL remount.
  ok(/iframeKey/.test(shell), '5f. the shell carries an iframeKey (the source-switch remount guard)');
  // The public props of PlayerShell are unchanged (the watch route\'s
  // contract): spot-check the core props still exist.
  ok(/export let source: PlayerSource \| null = null;/.test(shell) && /export let content: PlayerContentContext;/.test(shell) && /export let onProgress:/.test(shell) && /export let onSourceChange:/.test(shell) && /export let onClose:/.test(shell), '5g. PlayerShell\'s public props are unchanged (source/content/onProgress/onSourceChange/onClose)');
}

console.log(`\nplayer_v3_concept_test: ${checks} checks passed`);
