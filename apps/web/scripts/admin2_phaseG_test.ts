/**
 * Admin 2.0 — Phase G contracts (redesign v2).
 * Pins the redesigned admin shell + embed page contracts.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

let passed = 0;
function ok(message: string) {
  passed += 1;
  console.log(`  ok ${passed} - ${message}`);
}

const adminAppShell = readFileSync(new URL('../src/lib/components/admin2/AdminAppShell.svelte', import.meta.url), 'utf8');
const embedPage = readFileSync(new URL('../src/routes/admin/embed/+page.svelte', import.meta.url), 'utf8');

// ============================================================
// 1. Embed navigation
// ============================================================
assert.match(adminAppShell, /id: 'embed', label: 'Embed', href: '\/admin\/embed'/, 'nav has Embed');
assert.match(adminAppShell, /matchPrefix: '\/admin\/embed'/, 'Embed has matchPrefix');
ok('1a. Embed nav item points to /admin/embed');

assert.match(embedPage, /AdminAppShell/, 'Embed page uses AdminAppShell');
assert.match(embedPage, /active="embed"/, 'Embed page passes active="embed"');
ok('1b. Embed page wraps in AdminAppShell with active="embed"');

assert.match(embedPage, /Add source/, 'Embed page has Add source button');
assert.match(embedPage, /Defaults/, 'Embed page has Defaults button');
ok('1c. Embed page has page-bar with Defaults + Add source actions');

assert.match(embedPage, /mav-pill primary/, 'Embed page uses amber primary button');
ok('1d. Embed page uses warm amber tokens (mav-pill primary)');

// ============================================================
// 2. Drawer structure
// ============================================================
assert.match(adminAppShell, /mav-drawer/, 'shell has a drawer element');
assert.match(adminAppShell, /mav-burger/, 'shell has a hamburger button');
assert.match(adminAppShell, /drawerOpen/, 'shell has drawerOpen state');
ok('2a. Shell has hamburger + drawer pattern');

assert.match(adminAppShell, /id: 'overview'/, 'drawer has Overview');
assert.match(adminAppShell, /id: 'directstream'/, 'drawer has DirectStream');
assert.match(adminAppShell, /id: 'categories'/, 'drawer has Categories');
assert.match(adminAppShell, /id: 'livetv'/, 'drawer has Live TV');
assert.match(adminAppShell, /id: 'notifications'/, 'drawer has Notifications');
ok('2b. Drawer contains all expected nav items');

assert.match(adminAppShell, /id: 'posthog'/, 'drawer has PostHog');
assert.match(adminAppShell, /id: 'clarity'/, 'drawer has Clarity');
assert.match(adminAppShell, /external: true/, 'analytics items are external links');
ok('2c. Analytics = PostHog + Clarity as external links');

console.log(`\nadmin2_phaseG_test: ${passed} checks passed`);
