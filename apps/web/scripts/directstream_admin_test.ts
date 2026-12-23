/**
 * DirectStream admin contract test (redesign v2).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string): string => readFileSync(path.join(REPO_ROOT, rel), 'utf8');

let passed = 0;
let failed = 0;
function ok(condition: boolean, label: string) {
  if (condition) { passed += 1; console.log(`  ok ${passed} - ${label}`); }
  else { failed += 1; console.log(`  FAIL - ${label}`); }
}

const nxsha = read('src/lib/server/resolver/nxsha.ts');
const migration = read('supabase/migrations/20261203000000_nxsha_scrapers.sql');

// ===========================================================================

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
    // The scraper registry moved OUT of the embed page into the resolver
    // module (NXSHA_NAMES in nxsha.ts) — that is the file the rendered
    // contract now lives in.
    const found = nxsha.includes(`${id}: '${name}'`) || nxsha.includes(`'${id}': '${name}'`);
    ok(found, `3b. ${name} (${id}) is rendered in the nxsha scraper registry`);
  }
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

console.log(`DirectStream admin test: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
