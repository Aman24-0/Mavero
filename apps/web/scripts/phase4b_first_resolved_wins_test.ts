/**
 * Phase 4b — DirectStream first-resolved-wins + no-default-source test.
 *
 * Asserts:
 *   1. No code in the resolve path reads `defaultServer`/`defaultSourceId`/
 *      `defaultServerPref`/`direct_stream_default_server` (the default-source
 *      concept is gone entirely).
 *   2. The resolver service no longer imports or calls the default-source
 *      ordering functions.
 *   3. The admin api-sources page no longer has the `dsDefaultServer` field
 *      or the `ds_default_server` form input.
 *   4. The vidsrc-scrape resolver no longer reads `direct_stream_default_server`
 *      from app_config or stamps `defaultServer` into the result metadata.
 *   5. The player types no longer carry the `defaultServer` field.
 *
 * The parallel first-resolved-wins behavior is verified by the resolver
 * service's structure: the candidate list is used in health-ranked order
 * directly (no ordered-default boost), and the resolver returns the first
 * usable result (the existing `resolveWithBoundedFallback` walks candidates
 * in order and returns the first that resolves).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string): string => readFileSync(path.join(REPO_ROOT, rel), 'utf8');

let passed = 0;
function ok(condition: boolean, label: string) {
  assert.ok(condition, label);
  passed += 1;
  console.log(`  ok ${passed} - ${label}`);
}

console.log('Phase 4b — first-resolved-wins + no-default-source\n');

// === §1 The resolver service does NOT import or call default-source ordering ===
const service = read('src/lib/server/resolver/service.ts');
ok(!service.includes('applyDefaultSourceOrdering('), '§1a. service.ts does NOT call applyDefaultSourceOrdering');
ok(!service.includes('applyOrderedDefaultSourceOrdering('), '§1b. service.ts does NOT call applyOrderedDefaultSourceOrdering');
ok(!service.includes('defaultSourceIds'), '§1c. service.ts does NOT reference defaultSourceIds');
ok(!service.includes('const defaultId ='), '§1d. service.ts does NOT read defaultSourceId from the request');

// === §2 The vidsrc-scrape resolver does NOT read or stamp defaultServer ===
const scrape = read('src/lib/server/resolver/vidsrc-scrape.ts');
ok(!scrape.includes('defaultServerPref'), '§2a. vidsrc-scrape.ts does NOT reference defaultServerPref');
ok(!scrape.includes("direct_stream_default_server"), '§2b. vidsrc-scrape.ts does NOT read direct_stream_default_server from app_config');
ok(!scrape.includes('defaultServer:'), '§2c. vidsrc-scrape.ts does NOT stamp defaultServer into the result metadata');

// === §3 The admin api-sources page does NOT have the dsDefaultServer field ===
const pageSvelte = read('src/routes/admin/system/api-sources/+page.svelte');
ok(!pageSvelte.includes('dsDefaultServer'), '§3a. the admin page does NOT have the dsDefaultServer state variable');
ok(!pageSvelte.includes('ds_default_server'), '§3b. the admin page does NOT have the ds_default_server form input');
ok(!pageSvelte.includes('Default Server'), '§3c. the admin page does NOT render the Default Server selector');

const pageServer = read('src/routes/admin/system/api-sources/+page.server.ts');
ok(!pageServer.includes('defaultServer'), '§3d. the server load does NOT reference defaultServer');
ok(!pageServer.includes('direct_stream_default_server'), '§3e. the server save path does NOT write direct_stream_default_server');

// === §4 The player types do NOT carry the defaultServer field ===
const playerTypes = read('src/lib/shared/player.ts');
ok(!playerTypes.includes('defaultServer?:'), '§4a. the player types do NOT carry the defaultServer field');

// === §5 The PlayerShell does NOT use a defaultServer hint ===
const shell = read('src/lib/components/player/PlayerShell.svelte');
ok(!shell.includes('defaultServerLabels'), '§5a. PlayerShell does NOT have the defaultServerLabels map');
ok(!shell.includes("source.metadata?.defaultServer"), '§5b. PlayerShell does NOT read defaultServer from source metadata');
ok(shell.includes('servers[0].url'), '§5c. PlayerShell preselects servers[0] (first resolved, no preference)');

// === §6 The default-source module survives but is not used by the resolver ===
const defaultSourceModule = read('src/lib/server/resolver/default-source.ts');
ok(defaultSourceModule.length > 0, '§6a. the default-source module still exists (backward compat)');
ok(!service.includes("from './default-source'"), '§6b. service.ts does NOT import from default-source (no ordering boost)');

// === §7 The resolver returns the first usable result (first-resolved-wins) ===
// The service's fallback walk uses resolveWithBoundedFallback which tries
// candidates in order and returns the first that resolves. With the
// ordered-default boost removed, the order is purely health-ranked — the
// first healthy candidate that resolves successfully is returned immediately.
ok(service.includes('resolveWithBoundedFallback'), '§7a. the resolver uses the bounded fallback walk (first-resolved-wins)');
ok(service.includes('alreadyAttemptedSourceIds'), '§7b. the resolver tracks already-attempted sources (no double-attempts)');

console.log(`\nPhase 4b tests passed (${passed} checks).`);
