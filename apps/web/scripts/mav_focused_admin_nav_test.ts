/**
 * Admin nav contract tests (redesign v2).
 * Pins the drawer-based navigation structure.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

let passed = 0;
let failed = 0;
const check = (name, condition, detail = '') => {
  if (condition) { passed += 1; console.log(`  ok ${passed} - ${name}${detail ? ` — ${detail}` : ''}`); }
  else { failed += 1; console.log(`  FAIL - ${name}${detail ? ` — ${detail}` : ''}`); }
};

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string): string => readFileSync(path.join(REPO_ROOT, rel), 'utf8');

const shell = read('src/lib/components/admin2/AdminAppShell.svelte');
const overview = read('src/routes/admin/+page.svelte');

console.log('mav_focused_admin_nav_test: drawer-based navigation (redesign v2)\n');

// §1 — Drawer is the only nav (no sidebar, no bottom-nav, no More sheet)
console.log('§1 — Drawer is the only nav');
{
  check('1a. shell has mav-drawer', shell.includes('mav-drawer'));
  check('1b. shell has mav-burger (hamburger)', shell.includes('mav-burger'));
  check('1c. no sidebar markup', !shell.includes('a2-sidebar'));
  check('1d. no bottom-nav markup', !shell.includes('a2-bottom-nav') && !shell.includes('mobileNav'));
  check('1e. no More sheet markup', !shell.includes('a2-more'));
}

// §2 — navGroups contains the right routes
console.log('\n§2 — navGroups contents');
{
  const navGroupsMatch = shell.match(/const navGroups[^=]*=\s*\[([\s\S]*?)\];/);
  check('2a. navGroups array present', navGroupsMatch !== null);
  if (navGroupsMatch) {
    const navSrc = navGroupsMatch[1];
    check('2b. Embed in navGroups', navSrc.includes("/admin/embed"));
    check('2c. DirectStream in navGroups', navSrc.includes("/admin/directstream"));
    check('2d. Categories in navGroups', navSrc.includes("/admin/categories"));
    check('2e. Live TV in navGroups', navSrc.includes("/admin/system/livetv"));
    check('2f. Downloads in navGroups', navSrc.includes("/admin/system/downloads"));
    check('2g. Feature Control in navGroups', navSrc.includes("/admin/system/feature-control"));
    check('2h. Add-ons in navGroups', navSrc.includes("/admin/system/integrations"));
    check('2i. Notifications in navGroups', navSrc.includes("/admin/notifications"));
    check('2j. PostHog in navGroups', navSrc.includes("posthog"));
    check('2k. Clarity in navGroups', navSrc.includes("clarity"));
    check('2l. no Missing Media in navGroups', !navSrc.includes("/admin/media/missing"));
    check('2m. no old api-sources in navGroups', !navSrc.includes("/admin/system/api-sources"));
  }
}

// §3 — Overview page
console.log('\n§3 — Overview page');
{
  check('3a. overview uses AdminAppShell', overview.includes('AdminAppShell'));
  check('3b. overview has active="overview"', overview.includes('active="overview"'));
  check('3c. overview has 2 stat cards (Embed + DirectStream)', overview.includes('Embed sources') && overview.includes('DirectStream sources'));
  check('3d. no Categories card', !overview.includes('Categories'));
}

// §4 — Drawer closes on item tap, scrim tap, Escape
console.log('\n§4 — Drawer behaviour');
{
  check('4a. drawer has closeDrawer function', shell.includes('closeDrawer'));
  check('4b. scrim click closes drawer', shell.includes('onclick={closeDrawer}'));
  check('4c. Escape closes drawer', shell.includes("e.key === 'Escape'"));
  check('4d. nav items close drawer on click', shell.includes('handleNavClick'));
}

// §5 — Analytics are external links
console.log('\n§5 — Analytics external links');
{
  check('5a. PostHog is external', shell.includes("id: 'posthog'") && shell.includes('external: true'));
  check('5b. Clarity is external', shell.includes("id: 'clarity'") && shell.includes('external: true'));
}

// §6 — Route-aware active state
console.log('\n§6 — Route-aware active state');
{
  check('6a. isItemActive function exists', shell.includes('isItemActive'));
  check('6b. uses $derived for currentPath', shell.includes('$derived'));
  check('6c. overview is exact-match', shell.includes("prefix === '/admin'"));
}

console.log(`\nmav_focused_admin_nav_test: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
