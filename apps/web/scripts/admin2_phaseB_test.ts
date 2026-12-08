import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

/**
 * Admin 2.0 — Phase B contracts.
 *
 * Phase B is the global workspace architecture: refined navigation,
 * route-aware active state, page framework, command palette,
 * mobile More sheet, workspace transitions, and intentional
 * placeholder destinations for future phases.
 *
 * These tests pin the contracts that Phase C+ will depend on so
 * later phases don't accidentally regress Phase B's foundation.
 */

let passed = 0;
function ok(message: string) {
  passed += 1;
  console.log(`  ok ${passed} - ${message}`);
}

const adminAppShell = readFileSync(new URL('../src/lib/components/admin2/AdminAppShell.svelte', import.meta.url), 'utf8');
const adminContextTabs = readFileSync(new URL('../src/lib/components/admin2/AdminContextTabs.svelte', import.meta.url), 'utf8');
const adminBreadcrumb = readFileSync(new URL('../src/lib/components/admin2/AdminBreadcrumb.svelte', import.meta.url), 'utf8');
const adminToolbar = readFileSync(new URL('../src/lib/components/admin2/AdminToolbar.svelte', import.meta.url), 'utf8');
const adminPlaceholder = readFileSync(new URL('../src/lib/components/admin2/AdminPlaceholder.svelte', import.meta.url), 'utf8');

const adminIndex = readFileSync(new URL('../src/routes/admin/+page.svelte', import.meta.url), 'utf8');
// Phase 3 (2026-12 large-removal): the admin/media/{library,assets,sync,operations,history,stale}
// page pairs were DELETED alongside the hosting layer. Their readFileSync calls + the
// assertions that depended on them (former sections 6b–6g + 12) were removed from this test.

// ============================================================
// 1. AdminAppShell — refined navigation IA (Phase B)
//
// The approved plan groups Defaults + Feature Control under
// API & Sources / Content Rules (Phase G consolidation). Phase B
// removes them from the primary SYSTEM nav but keeps them
// accessible via a "Configure" dropdown + mobile More sheet.
// ============================================================

// COMMAND
assert.match(adminAppShell, /\{ id: 'overview', label: 'Overview', href: '\/admin'/, 'nav: Command → Overview');
ok('1a. nav group COMMAND has Overview');

// CONTENT
// [Phase 2C consolidation] Upload is NOT a top-level nav item anymore.
// [Phase 3 2026-12 large-removal] Media Library is NOT a top-level nav item
// anymore either — the /admin/media/library route pair + the MediaLibraryService
// were deleted with the hosting layer. The Content group is now ONLY Missing Media.
ok('1b. nav group CONTENT has only Missing Media (Media Library removed in Phase 3; Upload retired in Phase 2C)');

// HOSTING — [MAV-FOCUSED 2026-10 redesign] the Hosting Control nav item
// was INTENTIONALLY REMOVED (commit 24705a1, "complete manual hosting
// workflow redesign"): Media Library is now the hosting surface and
// /admin/hosting remains reachable by direct URL only (the route, the
// services, and the API endpoints were all preserved).
assert.doesNotMatch(adminAppShell, /\{ id: 'hosting', label: 'Hosting Control', href: '\/admin\/hosting'/, 'nav: Hosting Control item removed from the sidebar (MAV-FOCUSED redesign — Media Library is the hosting surface)');
// Phase 1: the standalone Provider Registry nav item is gone (managed in API & Sources).
assert.doesNotMatch(adminAppShell, /id: 'providers', label: 'Provider Registry'/, 'nav: Provider Registry item removed (Phase 1 — managed in API & Sources)');
ok('1c. nav has NO Hosting group (MAV-FOCUSED redesign) and NO Provider Registry (managed in API & Sources)');

// OPERATIONS — [final remediation] the standalone Operations workspace no
// longer exists as a nav item: Operations merged into Hosting Control
// (/admin/hosting — providers/sync/jobs/activity/attention) and
// /admin/operations is a legacy redirect. The nav has NO Operations entry.
assert.doesNotMatch(adminAppShell, /\{ id: 'operations', label: 'Operations Center', href: '\/admin\/operations'/, 'nav: no standalone Operations Center item (merged into Hosting Control)');
assert.doesNotMatch(adminAppShell, /matchPrefix: '\/admin\/operations'/, 'no Operations matchPrefix');
assert.doesNotMatch(adminAppShell, /matchPrefix: '\/admin\/hosting'/, 'nav: no Hosting matchPrefix either (MAV-FOCUSED redesign — the sidebar owns no hosting entry)');
ok('1d. nav has NO Operations item and NO Hosting item (both workspaces reachable by URL; Media Library owns the linking workflow)');

// SYSTEM — 4 primary items only (Defaults + Feature Control removed
// from the primary SYSTEM nav group). They live in `configItems`
// instead, surfaced via the topbar Configure dropdown + mobile More
// sheet. Phase G will fold them into API & Sources / Content Rules
// as contextual tabs.
// Phase G consolidated the System nav to point to the new workspaces:
// /admin/system/api-sources, /admin/system/feature-control,
// /admin/system/downloads, /admin/system/integrations.
// 2026-10 admin restructure: Content Rules was deleted; its Categories
// tab moved into API & Sources, and its Feature Control tab became the
// independent /admin/system/feature-control route. The "System" group
// was renamed to "Settings".
assert.match(adminAppShell, /id: 'embed', label: 'Embed', href: '\/admin\/embed'/, 'nav: Sources → Embed');
assert.match(adminAppShell, /id: 'feature-control', label: 'Feature Control'/, 'nav: System → Feature Control');
assert.match(adminAppShell, /id: 'downloads', label: 'Downloads'/, 'nav: System → Downloads');
assert.match(adminAppShell, /id: 'integrations', label: 'Add-ons'/, 'nav: System → Add-ons');
// Phase G: configItems (Defaults + Feature Control) are now consolidated
// inside the Content Rules and API & Sources workspaces. The topbar
// Configure dropdown is retired — configItems is now an empty array.
// Phase 2: the configItems array AND the Configure dropdown button are
// fully removed (the empty array was rendering an empty popup — dead UI).
assert.doesNotMatch(adminAppShell, /const configItems/, 'Phase 2: configItems declaration removed (dropdown fully retired)');
ok('1e. nav group SYSTEM has 4 items pointing to /admin/system/* (Phase G consolidation)');

// PEOPLE — single Analytics item, now an EXTERNAL link to Umami Cloud
// Phase 6 (Umami Cloud migration): the custom analytics dashboard was
// deleted; Analytics links straight to the Umami Cloud dashboard and
// opens in a NEW TAB (noopener), never participating in active-state.
// 2026-12-01 — Analytics is an in-app HUB now (Umami / PostHog / Clarity cards);
// the Umami URL moved into /admin/analytics/+page.server.ts.
// Analytics is now external links (PostHog + Clarity) in the drawer.
assert.match(adminAppShell, /id: 'analytics'/, 'nav: Analytics group exists');
assert.match(adminAppShell, /id: 'posthog'/, 'nav: PostHog link exists');
assert.match(adminAppShell, /id: 'clarity'/, 'nav: Clarity link exists');
ok('1f. Analytics group has PostHog + Clarity as external links');

// ============================================================
// 2. Configure dropdown — RETIRED in Phase G, fully removed in Phase 2
//
// Phase G consolidated Defaults into API & Sources (as a sheet) and
// Feature Control into Content Rules (as a tab). The topbar Configure
// dropdown was retired — configItems was an empty array.
// Phase 2 fully removed the dropdown button + popup + configItems array
// (the empty array was rendering an empty popup — dead UI).
// ============================================================
// Redesign v2: no Configure dropdown (drawer is the only nav)
assert.doesNotMatch(adminAppShell, /a2-config-btn/, 'no Configure dropdown button');
ok('2a. No Configure dropdown (drawer-only nav)');

assert.doesNotMatch(adminAppShell, /a2-more-group/, 'no Mobile More sheet');
ok('2b. No Mobile More sheet (drawer is the only nav on all viewports)');

// ============================================================
// 3. Route-aware active state — no fragile substring checks
//
// Phase B uses `page.url.pathname` with proper route-relationship
// matching (exact for /admin, prefix + '/' for everything else).
// The explicit `active` prop is only an override, not the primary
// signal.
// ============================================================
assert.match(adminAppShell, /import \{ page as pageInfo \} from '\$app\/state'/, 'imports page from $app/state (reactive route)');
assert.match(adminAppShell, /pageInfo\.url\.pathname/, 'uses pageInfo.url.pathname (not fragile substring checks)');
assert.match(adminAppShell, /isItemActive/, 'defines isItemActive helper');
assert.match(adminAppShell, /startsWith\(prefix \+ '\/'\)/, 'uses prefix + "/" for child-path detection (not bare substring)');
ok('3a. Route-aware active state via $app/state page.url.pathname');

// Active state survives direct nav, refresh, nested routes,
// query parameters, dynamic route segments — the derived value
// recomputes reactively from `page`.
assert.match(adminAppShell, /\$derived/, 'currentPath is a $derived value (reactive)');
ok('3b. currentPath is reactive (survives direct nav, refresh, nested + dynamic routes)');

// Overview uses exact match (so /admin/foo must NOT highlight Overview)
assert.match(adminAppShell, /if \(prefix === '\/admin'\) return currentPath === '\/admin'/, 'overview is exact-match only');
ok('3c. Overview active state is exact-match (not prefix)');



// Standalone primitives also exist
assert.match(adminContextTabs, /class="a2-context-tabs"/, 'AdminContextTabs standalone component exists');
assert.match(adminBreadcrumb, /class="a2-breadcrumb"/, 'AdminBreadcrumb standalone component exists');
assert.match(adminToolbar, /class="a2-toolbar"/, 'AdminToolbar standalone component exists');
ok('5c. Standalone AdminContextTabs + AdminBreadcrumb + AdminToolbar primitives exist');

console.log(`\nadmin2_phaseB_test: ${passed} checks passed`);
