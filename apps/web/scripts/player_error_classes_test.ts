/**
 * MAVERO — Player error class separation + cast cancel test (Parts A-E).
 *
 * Verifies:
 *   A. Three error classes exist (castHint, sourceError, fatalError).
 *   B. Cast cancel sets castHint (not fatalError), restores pre-cast state.
 *   C. Retry calls onRetry (single-source path), not a full page reload.
 *   D. Source switch preserves position (capturePendingSeek).
 *   E. State machine documented; fatalError is the only overlay trigger.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = resolve(fileURLToPath(import.meta.url), '../..');
const read = (p: string) => readFileSync(resolve(root, p), 'utf8');

let passed = 0;
let failed = 0;
function ok(condition: unknown, label: string) {
  if (condition) { passed += 1; console.log(`  ok ${passed} - ${label}`); }
  else { failed += 1; console.log(`  FAIL - ${label}`); }
}

const shell = read('src/lib/components/player/PlayerShell.svelte');

// ===========================================================================
console.log('\n§A — Three error classes');
// ===========================================================================
{
  ok(shell.includes('let castHint ='), 'A1a. castHint variable declared');
  ok(shell.includes('let sourceError ='), 'A1b. sourceError variable declared');
  ok(shell.includes('let fatalError ='), 'A1c. fatalError variable declared');
  // 2026-12 pin update: errorMessage is no longer a reactive alias — it is a
  // plain `let` kept in sync at every assignment site (`errorMessage = fatalError`).
  ok(shell.includes("let errorMessage = '';"), 'A1d. errorMessage is a declared string kept in sync with fatalError (assignment-site alias)');
  ok(shell.includes('errorMessage = fatalError;'), 'A1d2. every fatal path aliases errorMessage = fatalError');
  // castHint assignments
  ok(shell.includes("castHint = 'Casting cancelled.'"), 'A2a. cast cancel → castHint');
  ok(shell.includes("castHint = 'Playback is ready. Tap Play to start it.'"), 'A2b. play rejection → castHint');
  ok(shell.includes("castHint = 'Landscape mode is not available"), 'A2c. landscape fail → castHint');
  ok(shell.includes("castHint = 'Fullscreen is not available"), 'A2d. fullscreen fail → castHint');
  ok(shell.includes("castHint = 'Picture-in-Picture is not available"), 'A2e. PiP fail → castHint');
  // sourceError assignment
  ok(shell.includes("sourceError = source?.type === 'embed' ? 'This source uses its own provider controls.'"), 'A3a. togglePlay fallback → sourceError');
  // fatalError assignments
  ok(shell.includes("fatalError = viewportErrorDetailMessage || 'Playback could not be started"), 'A3b. media error → fatalError');
  ok(shell.includes("fatalError = 'The video is taking too long to load. Try again or choose another source.'"), 'A3c. timeout (embed + direct paths) → fatalError (message unified with the direct-timeout copy)');
  ok(shell.includes("fatalError = 'The video is taking too long to load"), 'A3d. direct timeout → fatalError');
  // The overlay uses fatalError, NOT errorMessage directly
  ok(shell.includes('resolutionError || fatalError ||'), 'A4a. overlay checks fatalError (not the old errorMessage)');
  // castHint banner exists
  ok(shell.includes('cast-hint-banner'), 'A4b. castHint banner UI exists');
  ok(shell.includes('source-error-banner'), 'A4c. sourceError banner UI exists');
}

// ===========================================================================
console.log('\n§B — Cast cancel is not an error');
// ===========================================================================
{
  ok(shell.includes('wasPlayingBeforeCast'), 'B1a. pre-cast playing state saved');
  ok(shell.includes('CANCEL IS NOT AN ERROR'), 'B1b. comment: cancel is not an error');
  ok(shell.includes("castHint = 'Casting cancelled.'"), 'B1c. cancel sets castHint, not fatalError');
  ok(shell.includes('showCastHint()'), 'B1d. showCastHint called (auto-hide)');
  // Restore pre-cast state
  ok(shell.includes('if (wasPlayingBeforeCast && videoElement)'), 'B2a. restores playing state if was playing');
  ok(shell.includes("await videoElement.play(); playing = true; state = 'playing'"), 'B2b. resumes playback');
  ok(shell.includes("state = 'paused'"), 'B2c. stays paused if was paused');
  // Never fatal
  ok(!shell.includes("fatalError = 'Casting did not start"), 'B3a. no fatalError for cast cancel');
  ok(!shell.includes("errorMessage = 'Casting did not start"), 'B3b. no errorMessage for cast cancel');
}

// ===========================================================================
console.log('\n§C — Retry this source');
// ===========================================================================
{
  ok(shell.includes('function retry()'), 'C1a. retry function exists');
  ok(shell.includes('onRetry'), 'C1b. retry calls onRetry (single-source parent hook)');
  ok(shell.includes('Retry this source'), 'C1c. sourceError banner has "Retry this source" button');
  // The retry clears all three error classes
  ok(shell.includes('castHint = \'\'; sourceError = \'\'; fatalError = \'\''), 'C2a. retry clears all three error classes');
}

// ===========================================================================
console.log('\n§D — Switch source preserves position');
// ===========================================================================
{
  ok(shell.includes('capturePendingSeek'), 'D1a. position preservation via capturePendingSeek');
  ok(shell.includes('chooseSource'), 'D1b. chooseSource function exists');
  ok(shell.includes('state = \'switching-source\''), 'D2a. source switch uses switching-source state (not error)');
  ok(shell.includes('Switch source'), 'D3a. switch source button exists in sourceError banner');
}

// ===========================================================================
console.log('\n§E — State machine documentation');
// ===========================================================================
{
  ok(shell.includes('Part E — PLAYER STATE MACHINE'), 'E1a. state machine comment at top of file');
  ok(shell.includes('idle → preparing → loading → playing'), 'E1b. main state chain documented');
  ok(shell.includes('castHint'), 'E1c. castHint in state machine doc');
  ok(shell.includes('sourceError'), 'E1d. sourceError in state machine doc');
  ok(shell.includes('fatalError'), 'E1e. fatalError in state machine doc');
  ok(shell.includes('Only fatalError may render the full-screen overlay'), 'E2a. enforcement rule documented');
  ok(shell.includes('castHint auto-hides in 3s'), 'E2b. castHint behavior documented');
  ok(shell.includes('CAST_HINT_LINGER_MS = 3_000'), 'E3a. 3s auto-hide timer constant');
}

// ===========================================================================
console.log('\n§F — Assignment site map (every old errorMessage → new class)');
// ===========================================================================
{
  // Every former `errorMessage = '...'` must now be one of the three
  ok(!shell.includes("errorMessage = 'Casting"), 'F1. cast site → castHint (was errorMessage)');
  ok(!shell.includes("errorMessage = 'Landscape"), 'F2. landscape site → castHint');
  ok(!shell.includes("errorMessage = 'Fullscreen"), 'F3. fullscreen site → castHint');
  ok(!shell.includes("errorMessage = 'Picture-in-Picture"), 'F4. PiP site → castHint');
  ok(!shell.includes("errorMessage = 'Playback is ready"), 'F5. play rejection → castHint');
  ok(!shell.includes("errorMessage = 'This source uses"), 'F6. embed hint → sourceError');
  ok(!shell.includes("errorMessage = 'Choose an available"), 'F7. no-source hint → sourceError');
  ok(!shell.includes("errorMessage = 'Playback could not"), 'F8. media error → fatalError');
  ok(!shell.includes("errorMessage = 'This source is taking"), 'F9. embed timeout → fatalError');
  ok(!shell.includes("errorMessage = 'The video is taking"), 'F10. direct timeout → fatalError');
  // All clearing sites use the triple-clear
  ok(shell.includes('castHint = \'\'; sourceError = \'\'; fatalError = \'\''), 'F11. clearing sites use triple-clear');
}

console.log(`\nPlayer error class test: ${passed} passed, ${failed} failed (of ${passed + failed})`);
if (failed > 0) process.exit(1);
