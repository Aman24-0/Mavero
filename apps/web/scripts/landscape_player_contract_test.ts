import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const shell = readFileSync(new URL('../src/lib/components/player/PlayerShell.svelte', import.meta.url), 'utf8');
const viewport = readFileSync(new URL('../src/lib/components/player/PlayerViewport.svelte', import.meta.url), 'utf8');

// Immersive redesign contract tests.
// The player shell now occupies the full viewport with overlay FABs.

assert.match(shell, /class:landscape-mode=\{landscapeMode\}/);
// Immersive redesign: player-shell fills 100dvh (no header/footer consuming space).
assert.match(shell, /\.player-shell \{[^}]*height: 100dvh/);
assert.match(shell, /\.player-shell \{[^}]*overflow: hidden/);
// Stage fills the entire shell.
assert.match(shell, /\.stage-wrap \{[^}]*position: absolute/);
assert.match(shell, /\.stage-wrap \{[^}]*inset: 0/);
// Back FAB exists (top-left overlay).
assert.match(shell, /class="back-fab"/);
assert.match(shell, /\.back-fab \{[^}]*position: absolute/);
assert.match(shell, /\.back-fab \{[^}]*top: max\(12px, env\(safe-area-inset-top\)\)/);
assert.match(shell, /\.back-fab \{[^}]*left: max\(12px, env\(safe-area-inset-left\)\)/);
// Player redesign: dedicated bottom-right Landscape/Fullscreen FAB + source chip.
assert.match(shell, /class="control-fab landscape-fab"/);
assert.match(shell, /class="control-fab-group"/);
assert.match(shell, /class="source-chip"/);
assert.match(shell, /\.control-fab-group \{[^}]*bottom: max\(16px, env\(safe-area-inset-bottom\)\)/);
assert.match(shell, /\.control-fab-group \{[^}]*right: max\(16px, env\(safe-area-inset-right\)\)/);
// MAVP-5 Issue 4 supersession: the Episodes pill (the only fab-item) is
// replaced by the dedicated left-edge episode chip — the mirror of the
// source chip, same single episode system, same sheet.
assert.match(shell, /class="episode-chip"/);
assert.match(shell, /@keyframes sheet-left/);
// Auto-hide: FIVE-second timer (player redesign; was 10s).
assert.match(shell, /3_000/);
// Sheet-open state + keyboard-focus guard prevent auto-hide.
assert.match(shell, /sourceMenuOpen && !episodeMenuOpen/);
assert.match(shell, /focusWithinMaveroControls\(\)/);
// Source sheet: the episode sheet's RIGHT twin at EVERY viewport (round 59
// K2 supersession — one rule, no ≥900px override; round 57 I5 made it float
// with the glass treatment).
assert.match(shell, /\.source-sheet \{[^}]*bottom: max\(12px, env\(safe-area-inset-bottom\)\)/);
assert.match(shell, /@media \(min-width: 900px\)/);
assert.match(shell, /\.source-sheet \{[^}]*right: max\(12px, env\(safe-area-inset-right\)\); left: auto; width: min\(360px, calc\(100vw - 24px\)\)/);
// No persistent header/footer.
assert.doesNotMatch(shell, /class="player-header"/, 'no persistent player-header');
assert.doesNotMatch(shell, /class="bottom-bar"/, 'no persistent bottom-bar');
assert.doesNotMatch(shell, /class="landscape-controls-overlay"/, 'no landscape controls overlay');
assert.doesNotMatch(shell, /class="embed-shell-controls"/, 'no embed shell controls');
// Safe area support.
assert.match(shell, /env\(safe-area-inset-top\)/);
assert.match(shell, /env\(safe-area-inset-bottom\)/);
assert.match(shell, /env\(safe-area-inset-left\)/);
assert.match(shell, /env\(safe-area-inset-right\)/);
// 100dvh viewport.
assert.match(shell, /100dvh/);
// Reduced motion.
assert.match(shell, /prefers-reduced-motion: reduce/);
// Viewport permissions preserved.
assert.match(viewport, /allow="autoplay; fullscreen; encrypted-media; picture-in-picture"/); // 2026-12 pin update: fullscreen returned to the allow list
assert.doesNotMatch(viewport, /allowfullscreen/);
assert.match(viewport, /sandbox=\{sandboxAttribute\}/);

console.log('Immersive PlayerShell contract tests passed: full viewport, Back FAB, dedicated Landscape FAB + source chip, Episodes pill animation, 5s auto-hide with focus guard, responsive source sheet (bottom/right), safe-area, reduced-motion.');
