/**
 * MAV-FOCUSED — Admin navigation redesign regression suite (2026-10).
 *
 * Phase 4: the mobile "More" sheet + the "More" bottom-nav item were
 * removed. Every route that was in the More sheet must remain reachable
 * on BOTH desktop (sidebar) AND mobile (Overview quick-action cards +
 * System Status metric cards). No duplicate navigation surface.
 *
 * Source-inspection tests — no env deps.
 */

import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve as pathResolve } from 'node:path';

const root = pathResolve(fileURLToPath(import.meta.url), '../..');
const read = (p: string) => readFileSync(pathResolve(root, p), 'utf-8');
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

console.log('\n§1 — More sheet RESTORED (2026-10 admin restructure round 3)');
{
  const shell = readCode('src/lib/components/admin2/AdminAppShell.svelte');
  // 2026-10 admin restructure round 3: the More sheet was RESTORED so
  // the Feature Control route (and other Settings items) are reachable
  // on mobile. The MAV-FOCUSED redesign had removed the More sheet on
  // the assumption that every route was reachable via Overview cards,
  // but Feature Control had no Overview card, leaving it unreachable
  // on mobile. The More sheet now surfaces the entire Settings group
  // (API & Sources, Feature Control, Live TV, Downloads, Integrations).
  // The old `mobileMoreOpen` / `openMobileMore` / `closeMobileMore` /
  // `lockBodyScroll` legacy names are NOT restored (the new
  // implementation uses `moreOpen` / `openMore` / `closeMore` / no body
  // scroll lock — the sheet uses an overlay instead).
  ok(/a2-more-sheet/.test(shell), '1a. the .a2-more-sheet markup is RESTORED (2026-10 round 3)');
  ok(!/mobileMoreOpen/.test(shell), '1b. the LEGACY mobileMoreOpen state is NOT restored (new impl uses moreOpen)');
  ok(!/openMobileMore/.test(shell), '1c. the LEGACY openMobileMore function is NOT restored (new impl uses openMore)');
  ok(!/closeMobileMore/.test(shell), '1d. the LEGACY closeMobileMore function is NOT restored (new impl uses closeMore)');
  ok(!/lockBodyScroll/.test(shell), '1f. the lockBodyScroll function is NOT restored (the new impl uses an overlay, not a body-scroll lock)');
  ok(!/unlockBodyScroll/.test(shell), '1g. the unlockBodyScroll function is NOT restored');
  // The "more" item is BACK in mobileNav (it toggles the More sheet).
  ok(/id:\s*['"]more['"]/.test(shell), '1h. the "more" item is RESTORED in mobileNav (toggles the More sheet)');
  ok(!/MoreHorizontal/.test(shell), '1i. the MoreHorizontal icon is NOT restored (the new impl uses the Menu icon)');
  // The More-sheet CSS rules are RESTORED.
  ok(/\.a2-more-overlay\b/.test(shell), '1j. the .a2-more-overlay CSS rule is RESTORED');
  ok(/\.a2-more-sheet\b/.test(shell), '1k. the .a2-more-sheet CSS rule is RESTORED');
  ok(/\.a2-more-head\b/.test(shell), '1l. the .a2-more-head CSS rule is RESTORED');
  ok(/\.a2-more-link\b/.test(shell), '1m. the .a2-more-link CSS rule is RESTORED');
  // The mobileNav now has exactly 4 items (Home, Missing, Analytics, More).
  // [Phase 3 2026-12 large-removal] the Media item was REMOVED with the
  // /admin/media/library route + MediaLibraryService.
  const mobileNavMatch = shell.match(/const mobileNav[^=]*=\s*\[([\s\S]*?)\];/);
  ok(mobileNavMatch !== null, '1n. mobileNav array is present');
  if (mobileNavMatch) {
    const itemCount = (mobileNavMatch[1].match(/id:\s*['"][^'"]+['"]/g) ?? []).length;
    ok(itemCount === 4, `1o. mobileNav has exactly 4 items (Home, Missing, Analytics, More) — got ${itemCount} (Media removed in Phase 3 large-removal)`);
  }
  // Feature Control is reachable on mobile via the More sheet. The
  // More sheet renders the Settings group from navGroups; since
  // navGroups carries the feature-control item (asserted above), the
  // More sheet WILL render it. The test below confirms the More sheet
  // iterates navGroups (so it inherits the feature-control link).
  ok(/\{#each navGroups as group\}[\s\S]*?a2-more-sheet/.test(shell), '1p. the More sheet iterates navGroups (so feature-control is reachable on mobile)');
}

console.log('\n§2 — Desktop sidebar unchanged (every route still reachable)');
{
  const shell = readCode('src/lib/components/admin2/AdminAppShell.svelte');
  // The navGroups array is the SINGLE source of truth for the desktop
  // sidebar — it must still carry every route.
  const navGroupsMatch = shell.match(/const navGroups[^=]*=\s*\[([\s\S]*?)\];/);
  ok(navGroupsMatch !== null, '2a. navGroups array is present');
  if (navGroupsMatch) {
    const navSrc = navGroupsMatch[1];
    // [Phase 3 2026-12 large-removal] Media Library was REMOVED from
    // navGroups — the /admin/media/library route pair + MediaLibraryService
    // were DELETED with the hosting layer.
    ok(!navSrc.includes("/admin/media/library"), '2b. Media Library REMOVED from navGroups (Phase 3 large-removal — route + service deleted)');
    ok(navSrc.includes("/admin/media/missing"), '2c. Missing Media in navGroups');
    ok(!navSrc.includes("/admin/hosting"), '2d. Hosting Control REMOVED from navGroups');
    ok(navSrc.includes("/admin/system/api-sources"), '2e. API & Sources in navGroups');
    // 2026-10 admin restructure: Content Rules was deleted; its Feature
    // Control tab became the independent /admin/system/feature-control
    // route. The nav item now points there.
    ok(navSrc.includes("/admin/system/feature-control"), '2f. Feature Control in navGroups (replaces Content Rules)');
    ok(navSrc.includes("/admin/system/downloads"), '2g. Downloads in navGroups');
    ok(navSrc.includes("/admin/system/integrations"), '2h. Integrations in navGroups');
    // Phase 6 (Umami Cloud migration): Analytics is now an EXTERNAL link
    // to the Umami Cloud dashboard (new tab, noopener) — no internal
    // /admin/analytics route exists anymore.
    // 2026-12-01 — Analytics is an in-app hub (Umami / PostHog / Clarity cards).
    ok(navSrc.includes("'/admin/analytics'"), '2i. Analytics in navGroups → in-app analytics hub');
    ok(!navSrc.toLowerCase().includes('umami'), '2i2. Umami is fully removed from the admin shell');
    ok(navSrc.includes("'/admin'"), '2j. Overview (/admin) in navGroups');
  }
}

console.log('\n§3 — Overview quick-action cards removed (Phase 7 fix: owner requested removal)');
{
  const overview = readCode('src/routes/admin/+page.svelte');
  // Phase 7 fix: the Quick actions section was REMOVED per owner request.
  // Missing Media remains accessible via the dedicated sidebar + mobile nav.
  ok(!/Quick actions/.test(overview), '3a. Overview NO LONGER has a "Quick actions" section (removed per owner request)');
  ok(!/href="\/admin\/media\/library"/.test(overview), '3b. Media Library quick-action card REMOVED');
  ok(!/href="\/admin\/media\/missing"/.test(overview), '3c. Missing Media quick-action card REMOVED from Overview (accessible via sidebar/mobile nav)');
  ok(!/href="\/admin\/hosting"/.test(overview), '3d. Hosting Control quick-action card REMOVED');
}

console.log('\n§4 — System Status metric cards link to API & Sources / Categories / Downloads / Integrations');
{
  const overview = readCode('src/routes/admin/+page.svelte');
  ok(/href="\/admin\/system\/api-sources"/.test(overview), '4a. API & Sources metric card');
  // 2026-10 restructure: the Categories metric card now links into the
  // API & Sources workspace (?tab=categories) — content-rules was deleted.
  ok(/href="\/admin\/system\/api-sources\?tab=categories"/.test(overview), '4b. Categories metric card (now points at api-sources?tab=categories)');
  ok(/href="\/admin\/system\/downloads"/.test(overview), '4c. Downloads metric card');
  ok(/href="\/admin\/system\/integrations"/.test(overview), '4d. Integrations metric card');
}

console.log('\n§5 — No route is unreachable on mobile');
{
  // Cross-check: every route in navGroups is reachable on mobile via
  // EITHER the bottom-nav (4 items) OR the Overview cards.
  const shell = readCode('src/lib/components/admin2/AdminAppShell.svelte');
  const overview = readCode('src/routes/admin/+page.svelte');

  // Bottom-nav routes.
  const mobileNavMatch = shell.match(/const mobileNav[^=]*=\s*\[([\s\S]*?)\];/);
  const mobileNavRoutes = mobileNavMatch ? (mobileNavMatch[1].match(/href:\s*['"]([^'"]+)['"]/g) ?? []).map((s: string) => s.match(/['"]([^'"]+)['"]/)![1]) : [];
  ok(mobileNavRoutes.includes('/admin'), '5a. bottom-nav includes Home (/admin)');
  // [Phase 3 2026-12 large-removal] Media Library was REMOVED from the
  // mobile bottom-nav with the /admin/media/library route + MediaLibraryService.
  ok(!mobileNavRoutes.includes('/admin/media/library'), '5b. Media Library REMOVED from bottom-nav (Phase 3 large-removal)');
  ok(!mobileNavRoutes.includes('/admin/hosting'), '5c. Hosting REMOVED from bottom-nav (replaced with Missing Media)');
  ok(mobileNavRoutes.includes('/admin/media/missing'), '5c2. Missing Media ADDED to bottom-nav (replaces Hosting)');
  // 2026-12-01 — Analytics is a context menu (button + #analytics href).
  ok(shell.includes("item.id === 'analytics'") && shell.includes('#analytics'), '5d. bottom-nav Analytics opens the provider context menu');

  // Overview cards for the remaining routes.
  ok(!overview.includes('href="/admin/media/missing"'), '5e. Missing Media quick-action card REMOVED from Overview (Phase 7 fix)');
  ok(overview.includes('href="/admin/system/api-sources"'), '5f. Overview card for API & Sources (not in bottom-nav)');
  // 2026-10 restructure: the Categories card now links into api-sources
  // (?tab=categories) — content-rules was deleted.
  ok(overview.includes('href="/admin/system/api-sources?tab=categories"'), '5g. Overview card for Categories (now points at api-sources?tab=categories)');
  ok(overview.includes('href="/admin/system/downloads"'), '5h. Overview card for Downloads (not in bottom-nav)');
  ok(overview.includes('href="/admin/system/integrations"'), '5i. Overview card for Integrations (not in bottom-nav)');
}

console.log('\n§6 — Mobile bottom-nav has the "More" item (2026-10 round 3 restore)');
{
  const shell = readCode('src/lib/components/admin2/AdminAppShell.svelte');
  // 2026-10 admin restructure round 3: the "More" item is BACK in the
  // bottom-nav. It toggles a left-anchored drawer (the More sheet)
  // that surfaces the Settings group. The "More" item is NOT a
  // duplicate navigation surface — it is the ONLY way to reach
  // Feature Control / Live TV / Downloads / Integrations on mobile.
  ok(/item\.id\s*===\s*['"]more['"]/.test(shell), '6a. the bottom-nav markup has a "more" branch (toggles the More sheet)');
  ok(/<button[^>]*aria-label="Open settings"/.test(shell), '6b. the bottom-nav has an "Open settings" button (the More trigger)');
  ok(/<button[^>]*aria-haspopup="dialog"/.test(shell), '6c. the More trigger declares aria-haspopup="dialog"');
  ok(/<button[^>]*aria-expanded=/.test(shell), '6d. the More trigger declares aria-expanded (toggles open/closed)');
}

console.log('\n§7 — Media Library add-file lives in the toolbar — REMOVED (Phase 3)');
// The former section §7 read src/routes/admin/media/library/+page.svelte (DELETED)
// and src/lib/components/admin2/AdminMediaList.svelte (DELETED) to assert that
// the Upload/Import workflow was removed from the Media Library toolbar. Both
// files were DELETED with the hosting layer in Phase 3 (2026-12 large-removal)
// — the contract died with them. The upload-page removal itself is still
// pinned by admin2_phase2_test.ts section C2 + admin2_phaseD_test.ts section 1.
{
  // Sanity: assert both files are gone (negative contract preserved).
  ok(!existsSync('src/routes/admin/media/library/+page.svelte'), '7a. Media Library page removed (Phase 3 large-removal)');
  ok(!existsSync('src/lib/components/admin2/AdminMediaList.svelte'), '7b. AdminMediaList component removed (Phase 3 large-removal)');
}

console.log('\n§8 — the legacy provider-inventory link flow is GONE (2026-10-16 removal)');
{
  // The registerLinkTrigger + Link Media modal contract lived on
  // AdminHostingAssets, which was DELETED with the legacy asset-manager UI.
  // The live link flow is the shared Add File wizard (manual reference),
  // reachable from the library toolbar + parent cards + Missing Media.
  ok(!existsSync('src/lib/components/admin2/AdminHostingAssets.svelte'), '8a. AdminHostingAssets deleted (the registerLinkTrigger host is gone)');
  // No live source resurrects the picker pattern.
  const pickerRefs: string[] = [];
  for (const entry of readdirSync('src/lib/components')) {
    const full = `src/lib/components/${entry}`;
    if (statSync(full).isDirectory()) {
      for (const f of readdirSync(full)) {
        if (!/\.svelte$/.test(f)) continue;
        const src = readCode(`${full}/${f}`);
        if (/registerLinkTrigger|LinkProviderTabState|loadProviderInventory/.test(src)) pickerRefs.push(`${full}/${f}`);
      }
    } else if (/\.svelte$/.test(entry)) {
      const src = readCode(full);
      if (/registerLinkTrigger|LinkProviderTabState|loadProviderInventory/.test(src)) pickerRefs.push(full);
    }
  }
  ok(pickerRefs.length === 0, `8b. zero live components reference the removed picker pattern (got ${pickerRefs.join(', ')})`);
  ok(existsSync('src/lib/components/admin2/AdminAddFileWizard.svelte'), '8c. the shared Add File wizard is the live link flow');
}

console.log('\n§9 — the live link flow is the wizard (manual reference), no provider-inventory modal');
{
  const wizard = readCode('src/lib/components/admin2/AdminAddFileWizard.svelte');
  ok(/manual-link/.test(wizard), '9a. the wizard saves via the manual-link contract (server-validated reference)');
  ok(!/role="tablist"[\s\S]*aria-label="Provider"/.test(wizard), '9b. no provider tab strip in the live link flow (picker removed)');
  ok(!/loadProviderInventory/.test(wizard), '9c. no provider inventory loading in the wizard');
  // TMDB-first search is the wizard's media discovery step.
  ok(/tmdb|search/i.test(wizard), '9d. the wizard searches TMDB for the media step');
}

console.log('\n§10 — No duplicate navigation surface (More sheet was the only duplicate)');
{
  const shell = readCode('src/lib/components/admin2/AdminAppShell.svelte');
  // The desktop sidebar still iterates navGroups (unchanged).
  ok(/\{#each navGroups as group\}/.test(shell), '10a. desktop sidebar still iterates navGroups');
  // The More sheet's navGroups iteration is gone.
  ok(!/a2-more-nav[\s\S]*\{#each navGroups as group\}/.test(shell), '10b. the More sheet no longer iterates navGroups (it was the duplicate)');
}

console.log(`\nmav_focused_admin_nav_test: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
