/**
 * MAVERO — DirectStream admin tab contract test (Part B).
 *
 * Verifies:
 *   §1 'directstream' is in VALID_TABS (both +page.svelte and +page.server.ts).
 *   §2 The tabs array includes the DirectStream tab with the right label.
 *   §3 All 14 Nxsha scrapers are rendered (NXSHA_NAMES_UI has 14 entries).
 *   §4 The migration creates nxsha_scrapers with RLS (admin write, auth read).
 *   §5 nxsha.ts reads the scraper toggles and filters disabled scrapers.
 *   §6 DirectStream sources are filtered OUT of the generic Sources tab (B3).
 */

import assert from 'node:assert/strict';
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

const page = read('src/routes/admin/system/api-sources/+page.svelte');
const server = read('src/routes/admin/system/api-sources/+page.server.ts');
const nxsha = read('src/lib/server/resolver/nxsha.ts');
const migration = read('supabase/migrations/20261203000000_nxsha_scrapers.sql');

// ===========================================================================
console.log('\n§1 — VALID_TABS includes directstream');
// ===========================================================================
{
  ok(page.includes("new Set(['providers', 'sources', 'categories', 'directstream'])"), '1a. +page.svelte VALID_TABS includes directstream');
  ok(server.includes("new Set(['providers', 'sources', 'categories', 'directstream'])"), '1b. +page.server.ts VALID_TABS includes directstream');
}

// ===========================================================================
console.log('\n§2 — tabs array includes DirectStream');
// ===========================================================================
{
  ok(page.includes("{ id: 'directstream', label: 'DirectStream' }"), '2a. the tabs array has a directstream entry labelled "DirectStream"');
}

// ===========================================================================
console.log('\n§3 — all 14 Nxsha scrapers rendered');
// ===========================================================================
{
  const expectedNames: Record<string, string> = {
    nitro: 'VidNight', castle: 'VidCat', streamflix: 'VidFly', purstream: 'VidPure',
    vixolity: 'VidVix', awsind: 'VidAuto', bdxs: 'VidBlue', stvv: 'VidTV',
    ophim: 'VidOpen', zoko: 'VidAni', 'em-8': 'Vid4K', mahalala: 'VidMate',
    watchout: 'VidWatch', 'showbox-online': 'Febbox',
  };
  const scraperCount = Object.keys(expectedNames).length;
  ok(scraperCount === 14, '3a. exactly 14 scrapers expected');
  for (const [id, name] of Object.entries(expectedNames)) {
    // Keys with hyphens (em-8, showbox-online) are quoted in JS object literals.
    const found = page.includes(`${id}: '${name}'`) || page.includes(`'${id}': '${name}'`);
    ok(found, `3b. NXSHA_NAMES_UI maps ${id} → ${name}`);
  }
  // Febbox is LOCKED.
  ok(page.includes("locked = id === 'showbox-online'"), '3c. Febbox (showbox-online) renders as LOCKED');
}

// ===========================================================================
console.log('\n§4 — migration creates nxsha_scrapers with RLS');
// ===========================================================================
{
  ok(migration.includes('create table if not exists public.nxsha_scrapers'), '4a. migration creates nxsha_scrapers table');
  ok(migration.includes('scraper_id text primary key'), '4b. scraper_id is the primary key');
  ok(migration.includes('enabled boolean not null default true'), '4c. enabled column with default true');
  ok(migration.includes('sort_order int not null default 0'), '4d. sort_order column');
  ok(migration.includes('enable row level security'), '4e. RLS is enabled');
  ok(migration.includes('nxsha_scrapers admin write'), '4f. admin write policy exists');
  ok(migration.includes('public.is_admin()'), '4g. admin write gated by public.is_admin()');
  ok(migration.includes('nxsha_scrapers authenticated read'), '4h. authenticated read policy exists');
  // All 14 scrapers seeded.
  for (const id of ['nitro', 'castle', 'streamflix', 'purstream', 'vixolity', 'awsind', 'bdxs', 'stvv', 'ophim', 'zoko', 'em-8', 'mahalala', 'watchout', 'showbox-online']) {
    ok(migration.includes(`('${id}', true,`), `4i. migration seeds scraper ${id}`);
  }
}

// ===========================================================================
console.log('\n§5 — nxsha.ts filters disabled scrapers');
// ===========================================================================
{
  ok(nxsha.includes('readEnabledScrapers'), '5a. nxsha.ts has readEnabledScrapers function');
  ok(nxsha.includes("from('nxsha_scrapers')"), '5b. readEnabledScrapers reads from the nxsha_scrapers table');
  ok(nxsha.includes('enabledScrapers'), '5c. the resolve function uses enabledScrapers in the filter chain');
  ok(nxsha.includes('if (!enabledScrapers) return true'), '5d. falls back to all-enabled when the table is missing');
  ok(nxsha.includes('readNxshaMasterEnabled'), '5e. nxsha.ts checks the master switch (app_config)');
  ok(nxsha.includes("from('app_config')"), '5f. master switch reads from app_config');
  ok(nxsha.includes('direct_stream_nxsha_enabled'), '5g. master switch reads the direct_stream_nxsha_enabled column');
}

// ===========================================================================
console.log('\n§6 — DirectStream sources filtered from Sources tab (B3)');
// ===========================================================================
{
  ok(page.includes("!source.slug?.startsWith('direct-stream')"), '6a. sourcesListEntries filters out direct-stream sources');
  ok(page.includes("!candidate.slug?.startsWith('direct-stream')"), '6b. assignableSourcesForCategory filters out direct-stream sources');
}

console.log(`\nDirectStream admin test: ${passed} passed, ${failed} failed (of ${passed + failed})`);
if (failed > 0) process.exit(1);
