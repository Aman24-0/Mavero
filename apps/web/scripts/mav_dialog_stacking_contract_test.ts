/**
 * Task 3 regression (2026-10-15) — dialog-stack module semantics.
 *
 * Phase 3 large-removal: the legacy Media Library component
 * (AdminMediaList.svelte — the parent that hosted the wizard, delete-confirm,
 * and filter-sheet overlays alongside the episode sheet) was DELETED with the
 * hosting layer. Assertions that pinned AdminMediaList's overlay wiring,
 * Escape handling, and refreshKey bumping are removed with it.
 *
 * Phase 4b: AdminEpisodeSheet.svelte + AdminAddFileWizard.svelte were also
 * DELETED; the §B-§G sections that read these files (z-index ladder,
 * Escape/backdrop ownership, child-dialog rendering, refresh semantics, focus
 * management, and listener hygiene) were removed from this suite. The
 * surviving §A invariants below still pin dialog-stack.svelte.ts unit
 * semantics (the stack module itself is unchanged):
 *
 *   - dialog-stack.svelte.ts unit semantics (§A)
 *
 * Run: pnpm exec tsx --tsconfig ./tsconfig.test.json scripts/mav_dialog_stacking_contract_test.ts
 */

import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  dialogOpened,
  dialogClosed,
  isTopDialog,
  openDialogCount,
  resetDialogStack,
} from '../src/lib/components/admin2/dialog-stack.svelte';

void fileURLToPath;
void path;

let passed = 0;
let failed = 0;
function ok(cond: boolean, label: string): void {
  if (cond) { passed += 1; console.log(`  ok ${passed} - ${label}`); }
  else { failed += 1; console.log(`  FAIL ${passed + failed} - ${label}`); }
}

// Phase 4b: removed reads of AdminEpisodeSheet.svelte + AdminAddFileWizard.svelte
// (deleted with the feature). The §B-§G sections that tested their z-index,
// Escape, refresh, focus, and listener contracts were removed from this suite.

// ===========================================================================
console.log('§A — dialog-stack unit semantics');
// ===========================================================================
resetDialogStack();
ok(openDialogCount() === 0, 'A1a. empty stack starts at zero');
ok(!isTopDialog('a'), 'A1b. nothing is topmost on an empty stack');

dialogOpened('episode-sheet');
ok(isTopDialog('episode-sheet'), 'A2a. the only open dialog is topmost');

dialogOpened('wizard');
ok(isTopDialog('wizard'), 'A3a. the LATER-opened dialog owns topmost');
ok(!isTopDialog('episode-sheet'), 'A3b. the sheet below does NOT own Escape while the wizard is open');

dialogClosed('wizard');
ok(isTopDialog('episode-sheet'), 'A4a. closing the child returns ownership to the sheet');

// Repeated close is idempotent (destroy-time race safety).
dialogClosed('wizard');
ok(isTopDialog('episode-sheet'), 'A5a. double-close is a no-op');

// Out-of-order close (a mid-stack dialog closes) keeps the rest ordered.
dialogOpened('bulk-delete');
dialogOpened('wizard');
dialogClosed('bulk-delete');
ok(isTopDialog('wizard'), 'A6a. mid-stack close preserves the top order');
ok(!isTopDialog('episode-sheet'), 'A6b. sheet still not topmost (wizard remains above)');
resetDialogStack();
ok(openDialogCount() === 0, 'A7a. reset clears the stack (test isolation)');

// ===========================================================================
// Phase 4b: removed §B-§G (read AdminEpisodeSheet.svelte + AdminAddFileWizard.svelte,
// both deleted with the feature). The surviving dialog-stack module unit
// semantics above are independent of those deleted components.
// ===========================================================================

console.log(`\nmav_dialog_stacking_contract_test: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
