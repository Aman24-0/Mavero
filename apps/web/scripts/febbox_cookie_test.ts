/**
 * MAVERO — Febbox cookie contract test (Part C).
 *
 * Verifies:
 *   §1 RLS statements exist in the migration.
 *   §2 The settings component contains the input + clear action.
 *   §3 The resolver skips showbox-online when no cookie is present.
 *   §4 The cookie value is never passed to console.* anywhere.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = resolve(fileURLToPath(import.meta.url), '../..');
const read = (p: string) => readFileSync(resolve(root, p), 'utf8');

let passed = 0;
let failed = 0;
function ok(condition: unknown, label: string) {
  if (condition) { passed += 1; console.log(`  ok ${passed} - ${label}`); }
  else { failed += 1; console.log(`  FAIL - ${label}`); }
}

const migration = read('supabase/migrations/20261203000001_user_scraper_credentials.sql');
const settings = read('src/routes/settings/+page.svelte');
const nxsha = read('src/lib/server/resolver/nxsha.ts');

// ===========================================================================
console.log('\n§1 — RLS statements in migration');
// ===========================================================================
{
  ok(migration.includes('create table if not exists public.user_scraper_credentials'), '1a. migration creates user_scraper_credentials table');
  ok(migration.includes('enable row level security'), '1b. RLS enabled');
  ok(migration.includes('user_scraper_credentials own'), '1c. own-row policy exists');
  ok(migration.includes('auth.uid() = user_id'), '1d. policy gates on auth.uid() = user_id');
}

// ===========================================================================
console.log('\n§2 — Settings component has input + clear');
// ===========================================================================
{
  ok(settings.includes('name="febbox_cookie"'), '2a. password-style input named febbox_cookie');
  ok(settings.includes('?/clearFebboxCookie'), '2b. clear action exists');
  ok(settings.includes('?/saveFebboxCookie'), '2c. save action exists');
  ok(settings.includes('mavero:febbox-cookie'), '2d. guest localStorage key mentioned');
}

// ===========================================================================
console.log('\n§3 — Resolver skips showbox-online when no cookie');
// ===========================================================================
{
  ok(nxsha.includes('getFebboxCookie'), '3a. getFebboxCookie function exists');
  ok(nxsha.includes("scraperId(entry) !== 'showbox-online'"), '3b. showbox-online filtered when no cookie');
  ok(nxsha.includes("febboxCookie ? 'present' : 'absent'"), '3c. logs present/absent (never the value)');
  ok(nxsha.includes('new Set<string>()'), '3d. COOKIE_GATED is empty (showbox-online removed)');
}

// ===========================================================================
console.log('\n§4 — Cookie value never passed to console.*');
// ===========================================================================
{
  // Check that febboxCookie variable is never passed to console.* directly
  // (only the present/absent string is logged).
  const consoleLines = nxsha.split('\n').filter((l) => l.includes('console.'));
  const cookieLogged = consoleLines.some((l) =>
    l.includes('febboxCookie')
    && !l.includes("'present'")
    && !l.includes("'absent'")
  );
  ok(!cookieLogged, '4a. febboxCookie value never passed to console.* (only present/absent)');
}

console.log(`\nFebbox cookie test: ${passed} passed, ${failed} failed (of ${passed + failed})`);
if (failed > 0) process.exit(1);
