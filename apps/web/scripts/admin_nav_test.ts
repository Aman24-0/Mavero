/**
 * Admin navigation contract tests (redesign v2).
 *
 * Tests the redesigned admin shell structure:
 * - /admin renders AdminAppShell with active="overview"
 * - /admin/categories renders AdminAppShell with active="categories"
 * - legacy redirect routes (/admin/providers, /admin/sources, /admin/defaults)
 *   now redirect to /admin/embed (server-side, no .svelte page needed)
 * - no AdminShell.svelte exists (deleted in Phase 3)
 * - no source file imports AdminShell
 */
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

let passed = 0;
function ok(condition: boolean, message: string) {
  assert.ok(condition, message);
  passed += 1;
  console.log(`  ok ${passed} - ${message}`);
}

const rootLayout = readFileSync(new URL('../src/routes/+layout.svelte', import.meta.url), 'utf8');
const appShell = readFileSync(new URL('../src/lib/components/AppShell.svelte', import.meta.url), 'utf8');
const adminIndex = readFileSync(new URL('../src/routes/admin/+page.svelte', import.meta.url), 'utf8');
const categoriesPage = readFileSync(new URL('../src/routes/admin/categories/+page.svelte', import.meta.url), 'utf8');

// Walk src/ and collect every .svelte/.ts source file
function walkSourceFiles(dir: string, files: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    const s = statSync(p);
    if (s.isDirectory()) walkSourceFiles(p, files);
    else if (/\.(svelte|ts)$/.test(entry)) files.push(p);
  }
  return files;
}

// ============================================================
// 1. Root layout — /admin/* renders bare (no AppShell mount)
// ============================================================
const bareBranch = rootLayout.match(/\{#if page\.url\.pathname[\s\S]*?\{:else\}/);
assert.ok(bareBranch, 'the layout branch structure is intact');
assert.match(bareBranch![0], /page\.url\.pathname\.startsWith\('\/admin'\)/, '/admin/* is in the bare-render branch');
ok(true, 'root layout /admin/* branch structure is intact');

// ============================================================
// 2. Admin pages: overview + categories use AdminAppShell
// ============================================================
assert.match(adminIndex, /<AdminAppShell/, 'overview page wraps in AdminAppShell');
assert.match(adminIndex, /active="overview"/, 'overview page has active="overview"');
ok(true, 'overview page uses AdminAppShell with active="overview"');

assert.match(categoriesPage, /<AdminAppShell/, 'categories page wraps in AdminAppShell');
assert.match(categoriesPage, /active="categories"/, 'categories page has active="categories"');
ok(true, 'categories page uses AdminAppShell with active="categories"');

// Legacy redirect routes no longer have .svelte pages (server-side redirect only)
ok(!existsSync(new URL('../src/routes/admin/providers/+page.svelte', import.meta.url)), 'providers redirect is server-side (no .svelte)');
ok(!existsSync(new URL('../src/routes/admin/sources/+page.svelte', import.meta.url)), 'sources redirect is server-side (no .svelte)');
ok(!existsSync(new URL('../src/routes/admin/defaults/+page.svelte', import.meta.url)), 'defaults redirect is server-side (no .svelte)');

// ============================================================
// 3. AdminShell.svelte was deleted — no source file imports it
// ============================================================
ok(!existsSync(new URL('../src/lib/components/AdminShell.svelte', import.meta.url)), 'AdminShell.svelte has been deleted');
const srcRoot = new URL('../src', import.meta.url).pathname;
const adminShellImporters = walkSourceFiles(srcRoot)
  .filter((f) => {
    const content = readFileSync(f, 'utf8');
    return /from\s+['"]\$lib\/components\/AdminShell['"]/.test(content) || /from\s+['"]\.\.\/AdminShell['"]/.test(content);
  });
ok(adminShellImporters.length === 0, `no source file imports AdminShell (found ${adminShellImporters.length})`);

// ============================================================
// 4. AppShell.svelte (user-facing, not admin) still exists
// ============================================================
ok(existsSync(new URL('../src/lib/components/AppShell.svelte', import.meta.url)), 'AppShell.svelte (user-facing) still exists');

console.log(`\nadmin_nav_test: ${passed} checks passed`);
