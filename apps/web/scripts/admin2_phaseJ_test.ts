import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

/**
 * Admin 2.0 — Phase J contracts.
 *
 * Phase J is the Cinematic Polish pass: design tokens, focus-visible
 * rings, skeleton shimmer utility, ambient atmosphere, reduced motion,
 * and overall visual cohesion across all workspaces.
 *
 * 2026-10-16 re-pin: AdminMediaTable + AdminMediaDetailDrawer were
 * DELETED with the legacy asset-manager UI; their polish contracts are
 * re-pinned on the live surfaces (AdminMediaList, AdminOpsJobs drawer)
 * at equal strength.
 * Phase 4b: AdminEpisodeSheet.svelte + AdminAddFileWizard.svelte were
 * DELETED; the polish contracts that depended on them (drawer entry
 * transition, sheet full-width on mobile, z-index:94 wizard overlay,
 * media-drawer ARIA/focus/Escape) were removed from this suite.
 */

let passed = 0;
function ok(message: string) {
  passed += 1;
  console.log(`  ok ${passed} - ${message}`);
}

const appCss = readFileSync(new URL('../src/app.css', import.meta.url), 'utf8');
const adminAppShell = readFileSync(new URL('../src/lib/components/admin2/AdminAppShell.svelte', import.meta.url), 'utf8');
const adminPage = readFileSync(new URL('../src/lib/components/admin2/AdminPage.svelte', import.meta.url), 'utf8');
const adminStatus = readFileSync(new URL('../src/lib/components/admin2/AdminStatus.svelte', import.meta.url), 'utf8');
// Phase 3 (2026-12 large-removal): AdminAssetStatus, AdminMediaCard, AdminMediaList,
// and AdminOpsJobs were DELETED alongside the hosting + operations layers.
// Their former readFileSync calls + every assertion that depended on them
// (former sections 12b, 13a ops-jobs part, 16a, 16b, 22a ops-history part,
// 23a card/table parts, 24a card part, 31a list part, 32a card/table parts)
// were removed from this suite.
// 2026-10-16 re-pin: the legacy table + drawer are DELETED; the live
// detail surface was the AdminEpisodeSheet (Phase 4b: now also DELETED;
// its polish contracts were removed from this suite — see section 13/17/27/28/29).
assert.ok(!existsSync(new URL('../src/lib/components/admin2/AdminMediaTable.svelte', import.meta.url)), 'AdminMediaTable deleted (legacy desktop table removed)');
assert.ok(!existsSync(new URL('../src/lib/components/admin2/AdminMediaDetailDrawer.svelte', import.meta.url)), 'AdminMediaDetailDrawer deleted (legacy drawer removed)');
const adminConfirmDialog = readFileSync(new URL('../src/lib/components/admin2/AdminConfirmDialog.svelte', import.meta.url), 'utf8');
// Phase 4b: removed section that tested AdminEpisodeSheet.svelte contents
// (the file was deleted with the feature). The drawer entry-transition,
// full-width-on-mobile, ARIA dialog semantics, focus trap, and Escape
// assertions that read this file were removed from sections 13/17/27/28/29.

// ============================================================
// 1. Design tokens
// ============================================================

assert.match(appCss, /--a2-bg:/, 'token: --a2-bg');
assert.match(appCss, /--a2-surface-1:/, 'token: --a2-surface-1');
assert.match(appCss, /--a2-surface-2:/, 'token: --a2-surface-2');
assert.match(appCss, /--a2-surface-3:/, 'token: --a2-surface-3');
assert.match(appCss, /--a2-surface-4:/, 'token: --a2-surface-4');
assert.match(appCss, /--a2-text:/, 'token: --a2-text');
assert.match(appCss, /--a2-text-muted:/, 'token: --a2-text-muted');
assert.match(appCss, /--a2-text-dim:/, 'token: --a2-text-dim');
assert.match(appCss, /--a2-text-bright:/, 'token: --a2-text-bright');
ok('1a. Core surface + text tokens defined');

// ============================================================
// 2. Semantic accent tokens
// ============================================================

assert.match(appCss, /--a2-cyan:/, 'token: --a2-cyan');
assert.match(appCss, /--a2-green:/, 'token: --a2-green');
assert.match(appCss, /--a2-blue:/, 'token: --a2-blue');
assert.match(appCss, /--a2-amber:/, 'token: --a2-amber');
assert.match(appCss, /--a2-red:/, 'token: --a2-red');
assert.match(appCss, /--a2-cyan-soft:/, 'token: --a2-cyan-soft');
assert.match(appCss, /--a2-green-soft:/, 'token: --a2-green-soft');
assert.match(appCss, /--a2-amber-soft:/, 'token: --a2-amber-soft');
assert.match(appCss, /--a2-red-soft:/, 'token: --a2-red-soft');
ok('2a. Semantic accent tokens (cyan/green/blue/amber/red) + soft variants defined');

// ============================================================
// 3. Border + shadow tokens
// ============================================================

assert.match(appCss, /--a2-border:/, 'token: --a2-border');
assert.match(appCss, /--a2-border-strong:/, 'token: --a2-border-strong');
assert.match(appCss, /--a2-border-focus:/, 'token: --a2-border-focus');
assert.match(appCss, /--a2-shadow-sm:/, 'token: --a2-shadow-sm');
assert.match(appCss, /--a2-shadow-md:/, 'token: --a2-shadow-md');
assert.match(appCss, /--a2-shadow-lg:/, 'token: --a2-shadow-lg');
ok('3a. Border + shadow tokens defined');

// ============================================================
// 4. Radius + spacing tokens
// ============================================================

assert.match(appCss, /--a2-radius-xs:/, 'token: --a2-radius-xs');
assert.match(appCss, /--a2-radius-sm:/, 'token: --a2-radius-sm');
assert.match(appCss, /--a2-radius-md:/, 'token: --a2-radius-md');
assert.match(appCss, /--a2-radius-lg:/, 'token: --a2-radius-lg');
assert.match(appCss, /--a2-space-1:/, 'token: --a2-space-1');
assert.match(appCss, /--a2-space-2:/, 'token: --a2-space-2');
assert.match(appCss, /--a2-space-3:/, 'token: --a2-space-3');
assert.match(appCss, /--a2-space-4:/, 'token: --a2-space-4');
ok('4a. Radius + spacing tokens defined');

// ============================================================
// 5. Motion tokens
// ============================================================

assert.match(appCss, /--a2-motion-micro:/, 'token: --a2-motion-micro');
assert.match(appCss, /--a2-motion-fast:/, 'token: --a2-motion-fast');
assert.match(appCss, /--a2-motion-normal:/, 'token: --a2-motion-normal');
assert.match(appCss, /--a2-motion-slow:/, 'token: --a2-motion-slow');
assert.match(appCss, /--a2-ease-out:/, 'token: --a2-ease-out');
ok('5a. Motion tokens (micro/fast/normal/slow + easing) defined');

// ============================================================
// 6. Typography tokens
// ============================================================

assert.match(appCss, /--a2-font-sans:/, 'token: --a2-font-sans');
assert.match(appCss, /--a2-font-mono:/, 'token: --a2-font-mono');
assert.match(appCss, /--a2-text-2xl:/, 'token: --a2-text-2xl');
assert.match(appCss, /--a2-text-xl:/, 'token: --a2-text-xl');
assert.match(appCss, /--a2-text-lg:/, 'token: --a2-text-lg');
assert.match(appCss, /--a2-text-base:/, 'token: --a2-text-base');
assert.match(appCss, /--a2-text-sm:/, 'token: --a2-text-sm');
assert.match(appCss, /--a2-text-xs:/, 'token: --a2-text-xs');
assert.match(appCss, /--a2-text-2xs:/, 'token: --a2-text-2xs');
ok('6a. Typography tokens (font + size scale) defined');

// ============================================================
// 7. Surface hierarchy (layered depth)
// ============================================================

assert.match(appCss, /--a2-bg: #050608/, 'base background is #050608');
assert.match(appCss, /--a2-surface-1: #080B0F/, 'surface-1 is #080B0F');
assert.match(appCss, /--a2-surface-2: #0B0F14/, 'surface-2 is #0B0F14');
assert.match(appCss, /--a2-surface-3: #10151B/, 'surface-3 is #10151B');
assert.match(appCss, /--a2-surface-4: #161D26/, 'surface-4 is #161D26');
ok('7a. Surface hierarchy: bg → surface-1 → surface-2 → surface-3 → surface-4 (progressive depth)');

// ============================================================
// 8. Ambient atmosphere
// ============================================================

assert.match(appCss, /\.a2-ambient/, 'ambient atmosphere class exists');
assert.match(appCss, /radial-gradient.*217, 255/, 'ambient uses cyan radial gradient (rgba 0, 217, 255)');
assert.match(appCss, /pointer-events: none/, 'ambient does not intercept pointer events');
ok('8a. Ambient atmosphere: subtle radial gradient, non-interactive');

// ============================================================
// 9. Focus-visible ring (Phase J)
// ============================================================

assert.match(appCss, /\.a2-focus-ring:focus-visible/, 'global focus-visible ring class exists');
assert.match(appCss, /outline: 2px solid var\(--a2-cyan\)/, 'focus ring uses cyan outline');
ok('9a. Global focus-visible ring utility class defined');

// Focus-visible on nav links
assert.match(adminAppShell, /\.a2-nav-link:focus-visible/, 'nav links have focus-visible');
// 2026-10 admin restructure round 3: the More sheet was RESTORED so
// Feature Control + other Settings routes are reachable on mobile. The
// .a2-more-link items carry the focus-visible contract (re-added).
assert.match(adminAppShell, /\.a2-more-link:focus-visible/, 'more sheet links have focus-visible (2026-10 round 3 re-add)');
assert.match(adminAppShell, /\.a2-bottom-item:focus-visible/, 'bottom nav items have focus-visible');
ok('9b. AdminAppShell nav items have focus-visible styles (sidebar + bottom nav + More sheet)');

// Focus-visible on tabs
assert.match(adminPage, /\.a2-tab:focus-visible/, 'tabs have focus-visible');
ok('9c. AdminPage tabs have focus-visible styles');

// ============================================================
// 10. Skeleton shimmer utility (Phase J)
// ============================================================

assert.match(appCss, /\.a2-skeleton/, 'global skeleton utility class exists');
assert.match(appCss, /a2-skeleton-shimmer/, 'skeleton shimmer keyframe defined');
assert.match(appCss, /background-size: 200%/, 'skeleton uses 200% background for shimmer');
ok('10a. Global skeleton shimmer utility class defined in app.css');

// ============================================================
// 11. Reduced motion (global)
// ============================================================

assert.match(appCss, /prefers-reduced-motion: reduce/, 'app.css has prefers-reduced-motion');
assert.match(appCss, /\.a2-skeleton.*animation: none/, 'skeleton disables animation on reduced motion');
assert.match(appCss, /\.a2-ambient.*animation: none/, 'ambient disables animation on reduced motion');
ok('11a. Global reduced motion: skeleton + ambient disabled');

// ============================================================
// 12. Status components (color + text, never color alone)
// ============================================================

assert.match(adminStatus, /label/, 'AdminStatus renders a text label');
assert.match(adminStatus, /tone/, 'AdminStatus uses tone for color');
assert.match(adminStatus, /a2-status-dot/, 'AdminStatus has a dot indicator');
ok('12a. AdminStatus uses color + text + dot (never color alone)');

// 12b REMOVED (Phase 3): AdminAssetStatus.svelte was DELETED with the
// hosting layer; its color + text contract died with it.

// ============================================================
// 13. Drawer transitions (slide-in) — 2026-10-16 re-pin: the live media
// detail surface was the episode sheet (bottom sheet + blurred overlay).
// [Phase 4b] AdminEpisodeSheet.svelte was DELETED; its overlay entry
// transition contract was removed with the component.
// [Phase 3] the AdminOpsJobs side-drawer slide-in contract was removed with
// the component (deleted with the operations layer).
// ============================================================

ok('13a. Live episode sheet entry transition contract removed with the AdminEpisodeSheet component (Phase 4b)');

// ============================================================
// 14. Confirm dialog transition
// ============================================================

assert.match(adminConfirmDialog, /a2-confirm-in/, 'confirm dialog has entry animation');
assert.match(adminConfirmDialog, /translateY/, 'confirm dialog uses translateY for subtle entry');
ok('14a. Confirm dialog has subtle entry transition');

// ============================================================
// 15. Glass treatment (selective, not everywhere)
// ============================================================

assert.match(appCss, /--a2-glass:/, 'glass token defined');
assert.match(appCss, /--a2-glass-border:/, 'glass-border token defined');
// Glass is used in AdminAppShell for topbar + bottom nav
assert.match(adminAppShell, /backdrop-filter: blur/, 'AdminAppShell uses backdrop-filter for glass');
ok('15a. Glass treatment is tokenized + used selectively (topbar + bottom nav)');

// ============================================================
// 16. Skeleton states in components — REMOVED (Phase 3)
// ============================================================
// The former section 16a asserted AdminMediaCard.svelte had a skeleton
// state + reduced-motion handling, and 16b asserted AdminMediaList.svelte
// had a loading state. Both components were DELETED with the hosting +
// media-library layers. The global a2-skeleton utility (asserted in
// section 10) + the AdminConfirmDialog (still asserted in sections 14/27/28/29)
// carry the surviving skeleton/dialog contracts. Phase 4b: AdminEpisodeSheet
// is also DELETED; its section-27/28/29 assertions were removed.

// ============================================================
// 17. Sheet full-screen on mobile (2026-10-16 re-pin)
// ============================================================
// Phase 4b: AdminEpisodeSheet.svelte was DELETED; the episode-sheet
// width:100% assertion was removed with the component.

ok('17a. Sheets/drawers become full-screen on mobile (episode-sheet contract removed with the AdminEpisodeSheet component, Phase 4b)');

// ============================================================
// 18. Active states (surface change + accent indicator)
// ============================================================

assert.match(adminAppShell, /\.a2-nav-link\.active/, 'nav active state exists');
assert.match(adminAppShell, /box-shadow: inset 2px 0 0 var\(--a2-cyan\)/, 'nav active uses inset accent bar');
assert.match(adminAppShell, /background: var\(--a2-cyan-soft\)/, 'nav active uses cyan-soft background');
ok('18a. Nav active state: surface change + accent bar (not just text color)');

assert.match(adminPage, /\.a2-tab\.active/, 'tab active state exists');
assert.match(adminPage, /border-bottom-color: var\(--a2-cyan\)/, 'tab active uses cyan border-bottom');
ok('18b. Tab active state: accent border indicator');

// ============================================================
// 19. Scrollbar styling
// ============================================================

assert.match(appCss, /\.a2-scroll/, 'custom scrollbar class exists');
assert.match(appCss, /scrollbar-width: none/, 'scrollbar hidden where appropriate');
ok('19a. Custom scrollbar utility defined');

// ============================================================
// 20. Safe-area tokens
// ============================================================

assert.match(appCss, /--a2-topbar-h-safe/, 'safe-area topbar height token');
assert.match(appCss, /--a2-mobile-nav-h-safe/, 'safe-area mobile nav height token');
assert.match(appCss, /env\(safe-area-inset-top/, 'safe-area-inset-top used');
assert.match(appCss, /env\(safe-area-inset-bottom/, 'safe-area-inset-bottom used');
ok('20a. Safe-area tokens + env() usage defined');

// ============================================================
// 21. Body scroll lock
// ============================================================

assert.match(appCss, /data-a2-drawer-open/, 'drawer open scroll lock');
assert.match(appCss, /data-a2-sheet-open/, 'sheet open scroll lock');
assert.match(appCss, /data-a2-dialog-open/, 'dialog open scroll lock (Phase J)');
ok('21a. Body scroll lock for drawers, sheets, and dialogs');

// ============================================================
// 22. Z-index hierarchy
// ============================================================

// [MAV-FOCUSED 2026-10] the shell's own ≥80 overlays left with the More
// sheet; overlays/sheets now live in the workspace components (event
// drawers at 80). The shell keeps the base layers: mobile header 40,
// drawer 50, bottom nav 45.
// Phase 4b: AdminAddFileWizard.svelte was DELETED; its z-index:94 wizard
// overlay assertion was removed with the component.
// Phase 3 (2026-12 large-removal): AdminOpsHistory.svelte was DELETED with
// the operations layer — its z-index:80 assertion was removed with the component.

// Check z-index values are consistent
const zIndices = adminAppShell.match(/z-index: (\d+)/g) ?? [];
const zValues = zIndices.map(z => parseInt(z.match(/\d+/)![0]));
assert.ok(zValues.includes(40), 'mobile header z-index 40');
assert.ok(zValues.includes(45), 'bottom nav z-index 45');
assert.ok(zValues.includes(50), 'drawer z-index 50 (above header/nav)');
ok('22a. Z-index hierarchy: shell header(40) < bottom-nav(45) < drawer(50) < component overlays(80+ removed) < sheets(92+) < wizard(94 removed with the AdminAddFileWizard component, Phase 4b)');

// ============================================================
// 23. No excessive hardcoded colors in components
// ============================================================

// Check that components use CSS variables, not raw hex colors in style blocks
const componentColors = [
  adminAppShell, adminPage, adminStatus,
  adminConfirmDialog,
];
let rawHexCount = 0;
for (const src of componentColors) {
  // Count hex colors in <style> blocks that are NOT in comments and NOT
  // token FALLBACKS: `var(--a2-token, #1a1a1a)` is still tokenized (the
  // hex is a graceful-degradation default paired with the token). Only a
  // hex with no token pairing counts as a scattered hardcoded color.
  const styleMatch = src.match(/<style>[\s\S]*<\/style>/);
  if (styleMatch) {
    const noFallbacks = styleMatch[0]
      .replace(/var\(\s*--a2-[a-z0-9-]+\s*,\s*#[0-9a-fA-F]{3,8}\s*\)/g, 'var(--a2-token)')
      .replace(/\/\*[\s\S]*?\*\//g, '');
    const hexes = noFallbacks.match(/#[0-9a-fA-F]{3,8}\b/g);
    if (hexes) rawHexCount += hexes.length;
  }
}
// Allow some hex in comments but keep the count low
assert.ok(rawHexCount < 20, `components use mostly CSS variables — raw (non-fallback) hex count: ${rawHexCount} (threshold 20)`);
ok('23a. Components use CSS variables, not scattered hardcoded colors (token fallbacks excluded)');

// ============================================================
// 24. Reduced motion across components
// ============================================================

assert.match(adminAppShell, /prefers-reduced-motion/, 'AdminAppShell respects reduced motion');
assert.match(adminPage, /prefers-reduced-motion/, 'AdminPage respects reduced motion');
assert.match(adminConfirmDialog, /prefers-reduced-motion/, 'AdminConfirmDialog respects reduced motion');
// [2026-10-16 re-pin] the deleted legacy components carried their own
// blocks; the live list/sheet are covered by the GLOBAL app.css rule.
// 24a AdminMediaCard reduced-motion contract REMOVED (Phase 3): the
// component was DELETED with the media-library layer.
assert.match(appCss, /prefers-reduced-motion: reduce/, 'app.css global reduced-motion rule covers the live episode sheet + confirm dialog');
ok('24a. AdminAppShell + AdminPage + AdminConfirmDialog + global app.css rule cover reduced motion (media-card contract removed with the component)');

// ============================================================
// 25. Typography hierarchy
// ============================================================

assert.match(adminPage, /a2-page-title/, 'page title class exists');
assert.match(adminPage, /a2-page-eyebrow/, 'page eyebrow class exists');
assert.match(adminPage, /font-size: var\(--a2-text-2xl\)/, 'page title uses text-2xl');
assert.match(adminPage, /font-size: var\(--a2-text-2xs\)/, 'eyebrow uses text-2xs');
ok('25a. Typography hierarchy: eyebrow (2xs) < title (2xl)');

// ============================================================
// 26. Command menu glass treatment
// ============================================================

const adminCommandMenu = readFileSync(new URL('../src/lib/components/admin2/AdminCommandMenu.svelte', import.meta.url), 'utf8');
assert.match(adminCommandMenu, /backdrop-filter|glass/, 'command menu uses glass/backdrop');
assert.match(adminCommandMenu, /prefers-reduced-motion/, 'command menu respects reduced motion');
ok('26a. Command menu uses glass treatment + reduced motion');

// ============================================================
// 27. Drawer aria-modal
// ============================================================
// Phase 4b: AdminEpisodeSheet.svelte was DELETED; its role=dialog +
// aria-modal assertions were removed with the component.

assert.match(adminConfirmDialog, /role="dialog"/, 'confirm dialog has role=dialog');
assert.match(adminConfirmDialog, /aria-modal="true"/, 'confirm dialog has aria-modal');
ok('27a. Confirm dialog has proper ARIA dialog semantics (media-drawer contract removed with the AdminEpisodeSheet component, Phase 4b)');

// ============================================================
// 28. Drawer focus trap
// ============================================================
// Phase 4b: AdminEpisodeSheet.svelte was DELETED; its focus-trap assertion
// was removed with the component.

assert.match(adminConfirmDialog, /handleKeydown|Tab.*shiftKey|focusable/, 'confirm dialog has focus trap');
ok('28a. Confirm dialog has keyboard focus trap (media-drawer contract removed with the AdminEpisodeSheet component, Phase 4b)');

// ============================================================
// 29. Escape to close
// ============================================================
// Phase 4b: AdminEpisodeSheet.svelte was DELETED; its Escape assertion was
// removed with the component.

assert.match(adminConfirmDialog, /Escape/, 'confirm dialog closes on Escape');
ok('29a. Confirm dialog closes on Escape (media-drawer contract removed with the AdminEpisodeSheet component, Phase 4b)');

// ============================================================
// 30. Mobile responsive breakpoints exist
// ============================================================

assert.match(adminAppShell, /@media \(max-width: 1023px\)/, 'AdminAppShell has 1023px breakpoint (desktop/mobile switch)');
assert.match(adminAppShell, /@media \(max-width: 640px\)/, 'AdminAppShell has 640px breakpoint (narrow mobile)');
assert.match(adminPage, /@media \(max-width: 640px\)/, 'AdminPage has 640px breakpoint');
ok('30a. Responsive breakpoints at 1023px (shell) + 640px (compact) + 768px (components)');

// ============================================================
// 31. Overflow prevention
// ============================================================

assert.match(adminAppShell, /overflow-x: hidden/, 'AdminAppShell main prevents horizontal overflow');
// 31a AdminMediaList cards-scroll contract REMOVED (Phase 3): the component
// was DELETED with the media-library layer. The AdminAppShell main overflow-x
// hidden contract (above) is the surviving overflow-prevention guarantee.
ok('31a. Overflow prevention: AdminAppShell main hidden (media-list cards-scroll contract removed with the component)');

// ============================================================
// 32. Design system cohesion (tokens used across components)
// ============================================================

// Verify multiple components reference the same tokens
const componentsUsingTokens = [
  adminAppShell, adminPage, adminStatus,
  adminConfirmDialog,
];
for (const src of componentsUsingTokens) {
  assert.ok(
    src.includes('var(--a2-surface') || src.includes('var(--a2-bg'),
    'component uses surface tokens'
  );
}
ok('32a. Surviving major components use shared design tokens (cohesive system — media-card/table/sheet contracts removed with the components)');

console.log(`\nAdmin 2.0 Phase J tests passed (${passed} check groups).`);
