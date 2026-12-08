/**
 * Admin 2.0 — Phase J design token + shell contract tests (redesign v2).
 * Pins the warm charcoal + amber design system and the hamburger/drawer shell.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

let passed = 0;
function ok(message: string) {
  passed += 1;
  console.log(`  ok ${passed} - ${message}`);
}

const appCss = readFileSync(new URL('../src/app.css', import.meta.url), 'utf8');
const adminAppShell = readFileSync(new URL('../src/lib/components/admin2/AdminAppShell.svelte', import.meta.url), 'utf8');

// ============================================================
// 1. Warm charcoal + amber design tokens
// ============================================================
assert.match(appCss, /--a2-bg: #0b0a09/, 'base background is #0b0a09 (warm charcoal)');
assert.match(appCss, /--a2-surface-1: #181410/, 'surface-1 is #181410');
assert.match(appCss, /--a2-surface-2: #1e1a15/, 'surface-2 is #1e1a15');
assert.match(appCss, /--a2-surface-3: #26211a/, 'surface-3 is #26211a');
ok('1a. Warm charcoal surface hierarchy');

assert.match(appCss, /--a2-amber: #f5a524/, 'amber accent is #f5a524');
assert.match(appCss, /--a2-amber-hi: #ffbe4d/, 'amber highlight is #ffbe4d');
assert.match(appCss, /--a2-amber-ink: #1a1205/, 'amber ink is #1a1205');
assert.match(appCss, /--a2-amber-soft: rgba\(245, 165, 36, 0?\.13\)/, 'amber soft is rgba(245,165,36,.13)');
ok('1b. Amber accent tokens');

assert.match(appCss, /--a2-text: #f3ede5/, 'text is #f3ede5');
assert.match(appCss, /--a2-text-muted: #a79e93/, 'text-muted is #a79e93');
assert.match(appCss, /--a2-text-dim: #6d6459/, 'text-dim is #6d6459');
ok('1c. Warm text tokens');

assert.match(appCss, /IBM Plex Sans/, 'typography uses IBM Plex Sans');
assert.match(appCss, /IBM Plex Mono/, 'typography uses IBM Plex Mono');
ok('1d. IBM Plex typography');

// ============================================================
// 2. No old blue/cyan in admin tokens
// ============================================================
assert.doesNotMatch(appCss, /--a2-cyan: #00d9ff/, 'no old cyan #00d9ff in admin tokens');
assert.doesNotMatch(appCss, /--a2-bg: #050608/, 'no old charcoal #050608');
ok('2a. No old blue/cyan admin tokens');

// ============================================================
// 3. Shell structure — hamburger + drawer
// ============================================================
assert.match(adminAppShell, /mav-burger/, 'shell has hamburger button');
assert.match(adminAppShell, /mav-drawer/, 'shell has drawer');
assert.match(adminAppShell, /mav-scrim/, 'shell has scrim');
assert.match(adminAppShell, /drawerOpen/, 'shell has drawerOpen state');
ok('3a. Hamburger + drawer + scrim structure');

assert.match(adminAppShell, /mav-topbar/, 'shell has top bar');
assert.match(adminAppShell, /mav-eyebrow/, 'shell has eyebrow');
assert.match(adminAppShell, /mav-title-wrap/, 'shell has title wrap');
ok('3b. Top bar with eyebrow + title');

assert.doesNotMatch(adminAppShell, /a2-sidebar/, 'no sidebar');
assert.doesNotMatch(adminAppShell, /a2-bottom-nav/, 'no bottom nav');
assert.doesNotMatch(adminAppShell, /a2-more/, 'no More sheet');
ok('3c. No sidebar / bottom nav / More sheet');

// ============================================================
// 4. Drawer groups
// ============================================================
assert.match(adminAppShell, /id: 'overview'/, 'drawer has Overview');
assert.match(adminAppShell, /id: 'embed'/, 'drawer has Embed');
assert.match(adminAppShell, /id: 'directstream'/, 'drawer has DirectStream');
assert.match(adminAppShell, /id: 'categories'/, 'drawer has Categories');
assert.match(adminAppShell, /id: 'livetv'/, 'drawer has Live TV');
assert.match(adminAppShell, /id: 'downloads'/, 'drawer has Downloads');
assert.match(adminAppShell, /id: 'feature-control'/, 'drawer has Feature Control');
assert.match(adminAppShell, /id: 'integrations'/, 'drawer has Add-ons');
assert.match(adminAppShell, /id: 'notifications'/, 'drawer has Notifications');
ok('4a. All expected drawer items present');

assert.match(adminAppShell, /id: 'posthog'/, 'drawer has PostHog');
assert.match(adminAppShell, /id: 'clarity'/, 'drawer has Clarity');
assert.match(adminAppShell, /external: true/, 'analytics items are external');
ok('4b. Analytics = PostHog + Clarity external links');

// ============================================================
// 5. onDestroy guarded for SSR
// ============================================================
assert.match(adminAppShell, /typeof document !== 'undefined'/, 'onDestroy guards document access');
ok('5a. onDestroy callbacks are SSR-safe (typeof document guard)');

// ============================================================
// 6. Global mav-* CSS classes
// ============================================================
assert.match(appCss, /\.mav-page-bar/, 'global mav-page-bar class');
assert.match(appCss, /\.mav-card\b/, 'global mav-card class');
assert.match(appCss, /\.mav-row\b/, 'global mav-row class');
assert.match(appCss, /\.mav-pill\b/, 'global mav-pill class');
assert.match(appCss, /\.mav-tg\b/, 'global mav-tg (toggle) class');
assert.match(appCss, /\.mav-sheet\b/, 'global mav-sheet class');
ok('6a. Global mav-* CSS classes defined in app.css');

console.log(`\nadmin2_phaseJ_test: ${passed} checks passed`);
