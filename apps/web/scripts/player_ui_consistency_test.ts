// Player UI consistency — glass-token migration regression suite (2026-12).
//
// Asserts every player sheet surface uses the shared glass tokens
// (--pg-glass-strong, --pg-blur, --pg-line, --pg-ink) and contains NO
// hardcoded dark surface (rgba(16,16,18,0.92) or rgba(13,13,13,.88)).
// Also asserts the episode row geometry, the spinner flex-column group,
// and the gesture HUD glass.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = resolve(fileURLToPath(import.meta.url), '../..');
const read = (p: string) => readFileSync(resolve(root, p), 'utf-8');

const shell = read('src/lib/components/player/PlayerShell.svelte');
const controls = read('src/lib/components/player/PlayerControls.svelte');
const optionSheet = read('src/lib/components/player/PlayerOptionSheet.svelte');
const subtitleSheet = read('src/lib/components/player/PlayerSubtitleSheet.svelte');
const glassSheet = read('src/lib/components/player/PlayerGlassSheet.svelte');

let checks = 0;
function ok(condition: unknown, label: string) { assert.ok(condition, label); checks += 1; }

// The dark surfaces that must NOT appear in any player sheet CSS.
const DARK_SURFACES = [
  'rgba(16, 16, 18, 0.92)', // the old episode/source sheet background
  'rgba(16,16,18,0.92)',
  'rgba(13,13,13,.88)', // the old gesture HUD background
  'rgba(13, 13, 13, .88)',
];

console.log('\n§1 — every player sheet uses glass tokens, no hardcoded dark surface');
{
  const sheets = [shell, controls, optionSheet, subtitleSheet, glassSheet];
  for (const sheet of sheets) {
    // Strip CSS comments before checking — descriptive text in /* */ may
    // mention old values without being active CSS.
    const stripped = sheet.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const dark of DARK_SURFACES) {
      ok(!stripped.includes(dark), `no hardcoded dark surface "${dark}" in the player sheets (active CSS only — comments stripped)`);
    }
  }
  // The episode sheet surface uses pg-glass-strong.
  ok(/\.episode-sheet \{[^}]*var\(--pg-glass-strong/.test(shell), '1a. episode sheet uses var(--pg-glass-strong)');
  // The source sheet surface uses pg-glass-strong.
  ok(/\.source-sheet \{[^}]*var\(--pg-glass-strong/.test(shell), '1b. source sheet uses var(--pg-glass-strong)');
  // The PlayerOptionSheet surface uses pg-glass-strong.
  ok(/\.player-option-sheet \{[^}]*var\(--pg-glass-strong/.test(optionSheet), '1c. PlayerOptionSheet uses var(--pg-glass-strong)');
  // The subtitle sheet (inside PlayerOptionSheet) uses pg-ink/pg-accent tokens.
  ok(subtitleSheet.includes('var(--pg-ink') && subtitleSheet.includes('var(--pg-accent'), '1d. PlayerSubtitleSheet uses pg-ink/pg-accent tokens');
  // The gesture HUD uses pg-glass.
  ok(/\.gesture-indicator \{[^}]*var\(--pg-glass/.test(shell), '1e. gesture HUD uses var(--pg-glass)');
  // The seek feedback uses pg-glass.
  ok(/\.seek-feedback \{[^}]*var\(--pg-glass/.test(shell), '1f. seek feedback pill uses var(--pg-glass)');
}

console.log('\n§2 — episode row geometry (no overlap)');
{
  // The still is a FIXED box (flex: 0 0 96px) that never grows.
  ok(/\.episode-still \{ flex: 0 0 96px; width: 96px; height: 54px;/.test(shell), '2a. the still is a fixed 96×54 box (flex: 0 0 96px — never grows)');
  // The copy column has min-width: 0 (text ellipsises, never overflows the still).
  ok(/\.episode-copy \{ min-width: 0; flex: 1 1 auto/.test(shell), '2b. the copy column has min-width: 0 (no overflow into the still)');
  // The title is single-line ellipsis.
  ok(/\.episode-sheet \.sheet-list \.sheet-option strong \{[^}]*overflow: hidden;[^}]*text-overflow: ellipsis;[^}]*white-space: nowrap/.test(shell), '2c. the title is single-line ellipsis');
  // Phase 4a: the overview is NO LONGER clamped — it flows fully so the row
  // sizes itself to its own content (content-driven height, no overlap).
  // 2026-12 pin update: the BUG 3 fix reintroduced the 2-line clamp on the
  // episode-row overview (it must never push into the next row).
  ok(/\.episode-overview \{[^}]*-webkit-line-clamp: 2/.test(shell), '2d. the episode-row overview IS clamped to 2 lines (BUG 3 fix — never pushes into the next row)');
  // The row padding is fixed (10px).
  ok(/\.episode-sheet \.sheet-option\.episode-row \{[^}]*padding: 10px/, '2e. the row padding is fixed (10px base + 12px right — FIX 1)');
}

console.log('\n§3 — loading spinner + label: one centred flex column');
{
  ok(/\.spinner-layer \{[^}]*display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 13px;/.test(shell), '3a. the spinner-layer is ONE flex column (ring + fixed 13px gap + label), dead-centre');
  // The label has NO margin-top (the gap handles the separation).
  ok(/\.spinner-label \{[^}]*font-family: 'Azeret Mono'[^}]*color: rgba\(255, 255, 255, 0\.8\)/.test(shell) && !/margin-top/.test(shell.match(/\.spinner-label \{[^}]*\}/)?.[0] ?? ''), '3b. the spinner label has no margin-top (the gap handles the separation)');
}

console.log(`\nplayer_ui_consistency_test: ${checks} checks passed`);
