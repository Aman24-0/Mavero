/**
 * MAVERO — lazy image CLS guard (Part 4).
 *
 * Walks every .svelte file in src/ and fails if any <img loading="lazy">
 * lacks BOTH explicit width and height attributes. This is the only way
 * the CLS warning ("image specifies loading=lazy without explicit width
 * and height") stays fixed — a source grep catches the offender before
 * it reaches the browser.
 *
 * An <img> that has an aspect-ratio class (e.g. class="ar-16-9") is also
 * accepted — the CSS box is stable even without explicit dimensions.
 */

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(import.meta.url), '../..');
const srcDir = join(root, 'src');

let passed = 0;
let failed = 0;
const offenders: string[] = [];

function walk(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      results.push(...walk(full));
    } else if (entry.endsWith('.svelte')) {
      results.push(full);
    }
  }
  return results;
}

const files = walk(srcDir);

for (const file of files) {
  const raw = readFileSync(file, 'utf8');
  // Strip comments so <img> tags mentioned in documentation don't false-positive.
  const source = raw
    .replace(/\/\/[^\n]*/g, '')        // line comments
    .replace(/\/\*[\s\S]*?\*\//g, '')  // block comments
    .replace(/<!--[\s\S]*?-->/g, '');  // HTML comments
  // Find all <img ... loading="lazy" ... > tags.
  // Regex: <img followed by attributes, must contain loading="lazy"
  const imgRegex = /<img\s[^>]*?loading=["']lazy["'][^>]*?>/gi;
  let match: RegExpExecArray | null;
  while ((match = imgRegex.exec(source)) !== null) {
    const tag = match[0];
    const hasWidth = /\swidth=["'\d]/i.test(tag) || /\swidth=\{[^}]+\}/i.test(tag);
    const hasHeight = /\sheight=["'\d]/i.test(tag) || /\sheight=\{[^}]+\}/i.test(tag);
    const hasAspectRatio = /\sclass=["'][^"']*ar-\d/i.test(tag);

    if (!hasWidth || !hasHeight) {
      if (!hasAspectRatio) {
        const rel = file.replace(root + '/', '');
        offenders.push(`${rel}: <img loading="lazy"> missing width/height — ${tag.slice(0, 120)}`);
      }
    }
  }
}

passed = files.length;
if (offenders.length === 0) {
  console.log(`\nLazy image CLS guard: PASS — ${files.length} .svelte files scanned, zero offenders.`);
} else {
  failed = offenders.length;
  console.log(`\nLazy image CLS guard: FAIL — ${offenders.length} offender(s) in ${files.length} files:`);
  for (const o of offenders) {
    console.log(`  ${o}`);
  }
}

console.log(`\nLazy image CLS test: ${passed} files scanned, ${failed} offender(s).`);
if (failed > 0) process.exit(1);
