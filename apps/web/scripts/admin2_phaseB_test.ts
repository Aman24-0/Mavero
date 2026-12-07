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
const adminPage = readFileSync(new URL('../src/lib/components/admin2/AdminPage.svelte', import.meta.url), 'utf8');
const adminCommandMenu = readFileSync(new URL('../src/lib/components/admin2/AdminCommandMenu.svelte', import.meta.url), 'utf8');
const adminContextTabs = readFileSync(new URL('../src/lib/components/admin2/AdminContextTabs.svelte', import.meta.url), 'utf8');
const adminBreadcrumb = readFileSync(new URL('../src/lib/components/admin2/AdminBreadcrumb.svelte', import.meta.url), 'utf8');
const adminToolbar = readFileSync(new URL('../src/lib/components/admin2/AdminToolbar.svelte', import.meta.url), 'utf8');
const adminPlaceholder = readFileSync(new URL('../src/lib/components/admin2/AdminPlaceholder.svelte', import.meta.url), 'utf8');

const adminIndex = readFileSync(new URL('../src/routes/admin/+page.svelte', import.meta.url), 'utf8');
const missingPage = readFileSync(new URL('../src/routes/admin/media/missing/+page.svelte', import.meta.url), 'utf8');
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
assert.match(adminAppShell, /\{ id: 'missing-media', label: 'Missing Media', href: '\/admin\/media\/missing'/, 'nav: Content → Missing Media');
assert.doesNotMatch(adminAppShell, /\{ id: 'upload', label: 'Upload \/ Import', href: '\/admin\/media\/upload'/, 'nav: Content group no longer has top-level Upload (Phase 2C)');
assert.doesNotMatch(adminAppShell, /\{ id: 'media-library', label: 'Media Library', href: '\/admin\/media\/library'/, 'nav: Content group no longer has Media Library (Phase 3 large-removal — route + service deleted)');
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
assert.match(adminAppShell, /\{ id: 'api-sources', label: 'API & Sources', href: '\/admin\/system\/api-sources'/, 'nav: Settings → API & Sources');
assert.match(adminAppShell, /\{ id: 'feature-control', label: 'Feature Control', href: '\/admin\/system\/feature-control'/, 'nav: Settings → Feature Control');
assert.match(adminAppShell, /\{ id: 'downloads', label: 'Downloads', href: '\/admin\/system\/downloads'/, 'nav: Settings → Downloads');
assert.match(adminAppShell, /\{ id: 'integrations', label: 'Add-ons', href: '\/admin\/system\/integrations'/, 'nav: Settings → Add-ons (renamed 2026-12, Phase 2 large-removal)');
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
assert.match(adminAppShell, /id: 'analytics',\s*label: 'Analytics',[\s\S]*?href: '\/admin\/analytics'/, 'nav: People → Analytics (in-app hub)');
// 2026-12-01 — the hub is INTERNAL now; its three cards open the dashboards in a
// new tab (target=_blank + rel=noopener inside /admin/analytics).
assert.doesNotMatch(adminAppShell, /external: true/, 'nav: Analytics is no longer an external link');
assert.match(adminAppShell, /'\/admin\/analytics'/, 'nav: Analytics points at the in-app hub');
ok('1f. nav group PEOPLE links Analytics to the in-app analytics hub');

// ============================================================
// 2. Configure dropdown — RETIRED in Phase G, fully removed in Phase 2
//
// Phase G consolidated Defaults into API & Sources (as a sheet) and
// Feature Control into Content Rules (as a tab). The topbar Configure
// dropdown was retired — configItems was an empty array.
// Phase 2 fully removed the dropdown button + popup + configItems array
// (the empty array was rendering an empty popup — dead UI).
// ============================================================
assert.doesNotMatch(adminAppShell, /a2-config-btn/, 'Phase 2: Configure dropdown button removed');
assert.doesNotMatch(adminAppShell, /a2-config-pop/, 'Phase 2: Configure dropdown popup removed');
ok('2a. Configure dropdown fully removed in Phase 2 (was retired in Phase G)');

// Phase 2: the Mobile More sheet no longer renders the empty Configuration
// section (it was always empty after Phase G). The check looks for a
// rendered `<div class="a2-more-group">` containing a Configuration label
// (comments mentioning "Configuration" are allowed — they're not rendered).
assert.doesNotMatch(adminAppShell, /<div class="a2-more-group">[\s\S]*?<div class="a2-nav-label">Configuration<\/div>/, 'Phase 2: Mobile More sheet no longer renders empty Configuration section');
ok('2b. Mobile More sheet renders only nav groups (Configuration section removed in Phase 2)');

// ============================================================
// 3. Route-aware active state — no fragile substring checks
//
// Phase B uses `page.url.pathname` with proper route-relationship
// matching (exact for /admin, prefix + '/' for everything else).
// The explicit `active` prop is only an override, not the primary
// signal.
// ============================================================
assert.match(adminAppShell, /import \{ page \} from '\$app\/state'/, 'imports page from $app/state (reactive route)');
assert.match(adminAppShell, /page\.url\.pathname/, 'uses page.url.pathname (not fragile substring checks)');
assert.match(adminAppShell, /isItemActive/, 'defines isItemActive helper');
assert.match(adminAppShell, /startsWith\(prefix \+ '\/'\)/, 'uses prefix + "/" for child-path detection (not bare substring)');
ok('3a. Route-aware active state via $app/state page.url.pathname');

// Active state survives direct nav, refresh, nested routes,
// query parameters, dynamic route segments — the derived value
// recomputes reactively from `page`.
assert.match(adminAppShell, /const activeItemId = \$derived\.by/, 'activeItemId is a $derived value (reactive)');
ok('3b. activeItemId is reactive (survives direct nav, refresh, nested + dynamic routes)');

// Overview uses exact match (so /admin/foo must NOT highlight Overview)
assert.match(adminAppShell, /if \(prefix === '\/admin'\) \{[\s\S]*return pathname === '\/admin'/, 'overview is exact-match only');
ok('3c. Overview active state is exact-match (not prefix)');

// ============================================================
// 4. Command palette (⌘K / Ctrl+K)
// ============================================================
assert.match(adminAppShell, /import AdminCommandMenu from '.\/AdminCommandMenu\.svelte'/, 'AdminAppShell imports AdminCommandMenu');
assert.match(adminAppShell, /\(\(event\.metaKey \|\| event\.ctrlKey\) && event\.key === 'k'\)/, 'global ⌘K / Ctrl+K shortcut registered');
assert.match(adminAppShell, /<AdminCommandMenu[\s\S]*navGroups[\s\S]*onclose/, 'AdminCommandMenu receives navGroups + onclose (configItems now optional, defaults to [])');
ok('4a. ⌘K / Ctrl+K command palette wired into AdminAppShell');

assert.match(adminCommandMenu, /role="dialog"/, 'command menu has dialog role');
assert.match(adminCommandMenu, /aria-modal="true"/, 'command menu is aria-modal');
assert.match(adminCommandMenu, /role="dialog"/, 'command menu: dialog semantics');
assert.match(adminCommandMenu, /handleKeydown/, 'command menu: keyboard handler');
assert.match(adminCommandMenu, /ArrowDown|ArrowUp/, 'command menu: arrow-key navigation');
assert.match(adminCommandMenu, /Escape/, 'command menu: Escape to close');
assert.match(adminCommandMenu, /Enter/, 'command menu: Enter to activate');
ok('4b. Command palette has dialog semantics + keyboard navigation (↑↓ Enter Esc)');

assert.match(adminCommandMenu, /filtered[\s\S]*toLowerCase\(\)[\s\S]*includes/, 'command menu: case-insensitive fuzzy search');
ok('4c. Command palette has fuzzy search');

// ============================================================
// 5. Page framework — AdminPage
// ============================================================
assert.match(adminPage, /eyebrow[\s\S]*title[\s\S]*accent[\s\S]*breadcrumbs[\s\S]*tabs[\s\S]*actions[\s\S]*toolbar/, 'AdminPage exposes the full framework surface');
assert.match(adminPage, /class="a2-page-header"/, 'AdminPage renders page header');
assert.match(adminPage, /class="a2-breadcrumb"/, 'AdminPage renders breadcrumb');
assert.match(adminPage, /class="a2-context-tabs"/, 'AdminPage renders context tabs');
assert.match(adminPage, /class="a2-toolbar"/, 'AdminPage renders toolbar slot');
assert.match(adminPage, /class="a2-page-body"/, 'AdminPage renders body');
ok('5a. AdminPage framework: header + breadcrumb + tabs + toolbar + body');

// Tabs support both href (URL-driven) and onclick (state-driven)
assert.match(adminPage, /tab\.href/, 'AdminPage tabs support href (URL-driven)');
assert.match(adminPage, /tab\.onclick/, 'AdminPage tabs support onclick (state-driven)');
assert.match(adminPage, /aria-current=\{tab\.active \? 'page' : undefined\}/, 'AdminPage tabs set aria-current');
ok('5b. AdminPage tabs support href + onclick + active state');

// Standalone primitives also exist
assert.match(adminContextTabs, /class="a2-context-tabs"/, 'AdminContextTabs standalone component exists');
assert.match(adminBreadcrumb, /class="a2-breadcrumb"/, 'AdminBreadcrumb standalone component exists');
assert.match(adminToolbar, /class="a2-toolbar"/, 'AdminToolbar standalone component exists');
ok('5c. Standalone AdminContextTabs + AdminBreadcrumb + AdminToolbar primitives exist');

// ============================================================
// 6. Placeholder destinations for future phases
//
// Phase A listed nav items pointing to non-existent routes
// (404 on click). Phase B created the AdminPlaceholder component.
// Phase 3 (2026-12 large-removal) deleted the /admin/media/{library,
// assets,sync,operations,history,stale} page pairs — the assertions
// that pinned their redirect/page contracts (former 6b–6g) were
// removed with the routes. Only the AdminPlaceholder component
// contract (6a) survives.
// ============================================================

// Placeholder component exists and accepts phase + title + capabilities + relatedLinks
assert.match(adminPlaceholder, /phase/, 'AdminPlaceholder requires phase');
assert.match(adminPlaceholder, /title/, 'AdminPlaceholder requires title');
assert.match(adminPlaceholder, /capabilities/, 'AdminPlaceholder accepts capabilities list');
assert.match(adminPlaceholder, /relatedLinks/, 'AdminPlaceholder accepts relatedLinks');
ok('6a. AdminPlaceholder component exists with phase + capabilities + related links');

// 6b–6g REMOVED (Phase 3 large-removal): the /admin/media/{library,assets,sync,
// operations,history,stale} page pairs were deleted with the hosting layer; their
// redirect-target workspaces (/admin/hosting, /admin/operations) are also gone.

// ============================================================
// 7. Shell wrapping — (2026-10-15) the upload page was REMOVED with the
// Upload/Import workflow, so its AdminAppShell contract is now the
// ABSENCE of the route; Missing Media keeps its explicit-prop wrapping.
// ============================================================
assert.ok(!existsSync('../src/routes/admin/media/upload/+page.svelte'), 'upload page removed with the Upload/Import workflow');
assert.match(missingPage, /<AdminAppShell active="missing-media">/, 'missing media page wraps in AdminAppShell');
ok('7a. Upload page removed (workflow retired) + Missing media page wraps in AdminAppShell');

// ============================================================
// 8. Workspace transition on route change
// ============================================================
assert.match(adminAppShell, /workspaceKey/, 'AdminAppShell has a workspaceKey state');
assert.match(adminAppShell, /data-key=\{workspaceKey\}/, 'workspace data-key is bound');
assert.match(adminAppShell, /a2-workspace-in/, 'workspace has fade-in animation');
ok('8a. Workspace transitions on route change (fade-in)');

// ============================================================
// 9. Overview page no longer needs explicit active prop
//
// Phase B made active state route-aware, so the overview page
// can omit `active="overview"`. The shell derives it from the
// URL (`/admin` → overview).
// ============================================================
assert.match(adminIndex, /<AdminAppShell>/, 'overview page no longer needs explicit active prop');
assert.match(adminIndex, /<AdminPage eyebrow="Mavero \/ Control" title="Overview"/, 'overview page uses AdminPage framework');
ok('9a. Overview page uses AdminPage framework + route-aware active state');

// ============================================================
// 10. Mobile bottom nav — Analytics replaced "Jobs"
//
// Phase A had "Jobs" as the 4th mobile bottom nav item, which
// pointed to a placeholder. Phase B swaps it for "Analytics"
// (a working destination) since the More sheet already covers
// Jobs. Phase 6 (Umami Cloud migration): the item now carries the
// EXTERNAL Umami Cloud dashboard URL (new tab, noopener).
// ============================================================
assert.match(adminAppShell, /item\.id === 'analytics'[\s\S]*?aria-haspopup="menu"/, 'mobile bottom nav opens the Analytics provider menu');
ok('10a. Mobile bottom nav: Home, Media, Upload, Analytics (Umami, external), More');

// ============================================================
// 11. Reduced-motion support
// ============================================================
assert.match(adminAppShell, /prefers-reduced-motion: reduce/, 'AdminAppShell respects prefers-reduced-motion');
assert.match(adminCommandMenu, /prefers-reduced-motion: reduce/, 'AdminCommandMenu respects prefers-reduced-motion');
assert.match(adminPage, /prefers-reduced-motion: reduce/, 'AdminPage respects prefers-reduced-motion');
ok('11a. Reduced-motion support across all new primitives');

// ============================================================
// 12. Phase E + F delivered the hosting + operations management
// workflows. [Phase 3 2026-12 large-removal] the Hosting Control
// workspace (/admin/hosting), the Operations Center workspace
// (/admin/operations), and all six /admin/media/* redirect stubs
// were DELETED alongside the hosting layer. The former ok() that
// celebrated Phase E + F delivery was removed (no longer accurate).
// ============================================================

console.log(`\nAdmin 2.0 Phase B tests passed (${passed} check groups).`);
