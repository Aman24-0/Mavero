/**
 * Admin 2.0 — Phase 3 — Final Consistency / Deferred Issue Fixes
 *
 * Substantive coverage of all Phase 3 changes:
 *   A. (RETIRED, Phase 6) Analytics mobile card lists — dashboard deleted
 *      with the Umami Cloud migration
 *   B. (RETIRED, Phase 6) Legacy /admin/users/* migration — routes deleted
 *      with the Umami Cloud migration
 *   C. (RETIRED, Phase 3 2026-12 large-removal) Media Library mobile hierarchy
 *      — the /admin/media/library route pair + AdminMediaTree were DELETED
 *      with the hosting layer.
 *   D. Admin Overview caching (deferral documented — no code changes)
 *
 * Offline (regex-on-source) — no live Supabase needed.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

let passed = 0;
function ok(message: string) {
  passed += 1;
  console.log(`  ok ${passed} - ${message}`);
}

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

// Phase 6 (Umami Cloud migration): the analytics dashboard page and the
// legacy /admin/users/* routes were DELETED — sections A (analytics
// mobile card lists) and B (legacy users migration) are retired. Umami
// Cloud serves the analytics surfaces now.
// ============================================================
// C. Media Library mobile experience — RETIRED (Phase 3, 2026-12 large-removal)
// ============================================================
// The former section C read src/routes/admin/media/library/+page.svelte
// (deleted) and asserted it rendered AdminHostingAssets + AdminFilterSheet.
// The /admin/media/library route pair + AdminMediaTree + AdminHostingAssets
// were ALL DELETED with the hosting layer. AdminFilterSheet's only consumers
// were the deleted ops-workspace components — its contract assertions died
// with them. The section is intentionally empty.

// ============================================================
// D. Admin Overview caching — deferral documented
// ============================================================

// D1. Overview server unchanged (no caching added)
const overviewRouteServer = read('src/routes/admin/+page.server.ts');
assert.match(overviewRouteServer, /getAdminOverview/, 'D1a. Overview server still calls getAdminOverview (no cache layer added)');
assert.match(overviewRouteServer, /getDownloadersAdminOverview/, 'D1b. Overview server still calls getDownloadersAdminOverview');
assert.match(overviewRouteServer, /getAddonsAdminOverview/, 'D1c. Overview server still calls getAddonsAdminOverview');
assert.doesNotMatch(overviewRouteServer, /getOrSet|cache\./, 'D1d. Overview server does NOT use cache (Phase 3 audit deferred caching)');
ok('D1. Admin Overview caching deferred (no cache layer added — Phase 3 audit determined it is unsafe due to addon registry lacking invalidation signal)');

// D2. content/cache.ts unchanged (still unused by admin)
const cacheModule = read('src/lib/server/content/cache.ts');
assert.match(cacheModule, /export async function getOrSet/, 'D2a. cache.ts still exports getOrSet');
assert.match(cacheModule, /export function invalidate/, 'D2b. cache.ts still exports invalidate');
ok('D2. content/cache.ts unchanged (existing infrastructure preserved for future use)');

console.log(`\nAdmin 2.0 Phase 3 tests passed (${passed} check groups).`);
