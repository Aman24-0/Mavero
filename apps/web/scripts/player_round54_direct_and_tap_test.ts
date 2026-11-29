/**
 * Round 54 — VidFlix direct playback (no Worker) + tap-to-resume + up-next
 * card + server-sheet scroll + PlayerOptionSheet bodyFixed.
 *
 * Structural checks that the new contract set is in place. No network, no
 * browser — pure source-file string/regex assertions. Mirrors the repo's
 * existing player structural-test convention.
 *
 * Usage:
 *   pnpm exec tsx --tsconfig ./tsconfig.test.json scripts/player_round54_direct_and_tap_test.ts
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

let passed = 0;
function ok(condition: unknown, label: string, hint?: string) {
  assert.ok(condition, hint ? `${label} (${hint})` : label);
  passed += 1;
  console.log(`  ok ${passed} - ${label}`);
}

const here = dirname(fileURLToPath(import.meta.url));
const read = (rel: string): string => readFileSync(resolve(here, '..', rel), 'utf8');

const moonflix = read('src/lib/server/resolver/moonflix.ts');
const viewport = read('src/lib/components/player/PlayerViewport.svelte');
const shell = read('src/lib/components/player/PlayerShell.svelte');
const optionSheet = read('src/lib/components/player/PlayerOptionSheet.svelte');
const livetvProxy = read('src/lib/shared/livetv-proxy.ts');

// ============================================================
console.log('§1 — VidFlix direct playback (no Worker for vidbolt.xyz)');
// ============================================================

// 1. The shared contract exists in livetv-proxy.ts.
ok(livetvProxy.includes('LIVETV_DIRECT_ONLY_HOST_SUFFIXES'), '§1.1 livetv-proxy.ts exports LIVETV_DIRECT_ONLY_HOST_SUFFIXES');
ok(livetvProxy.includes('function isDirectOnlyHost'), '§1.2 livetv-proxy.ts exports isDirectOnlyHost');
ok(livetvProxy.includes('function isDirectOnlyUrl'), '§1.3 livetv-proxy.ts exports isDirectOnlyUrl');
ok(livetvProxy.includes("'vidbolt.xyz'"), '§1.4 vidbolt.xyz is in the direct-only list');

// 2. moonflix.ts uses isDirectOnlyUrl and returns the raw URL BEFORE the Worker wrap.
ok(moonflix.includes('isDirectOnlyUrl'), '§1.5 moonflix.ts imports isDirectOnlyUrl');
ok(/if \(isDirectOnlyUrl\(rawHlsUrl\)\) return rawHlsUrl;/.test(moonflix), '§1.6 moonflix.ts returns the raw URL before the Worker wrap when isDirectOnlyUrl is true');
// The direct-only check must come BEFORE the workerBase wrap.
const directOnlyIdx = moonflix.indexOf('if (isDirectOnlyUrl(rawHlsUrl)) return rawHlsUrl;');
const workerWrapIdx = moonflix.indexOf('const workerBase = (publicEnv.PUBLIC_STREAM_PROXY_URL');
ok(directOnlyIdx > -1 && workerWrapIdx > -1 && directOnlyIdx < workerWrapIdx, '§1.7 the direct-only check runs BEFORE the Worker wrap');

// 3. PlayerViewport.svelte's wrap condition includes !isDirectOnlyUrl(.
ok(viewport.includes('isDirectOnlyUrl'), '§1.8 PlayerViewport.svelte imports isDirectOnlyUrl');
ok(viewport.includes('!isDirectOnlyUrl(mediaUrl)'), '§1.9 PlayerViewport.svelte skips the in-app proxy wrap for direct-only URLs');

// ============================================================
console.log('§2 — Up-next card tap (interactive-target guard)');
// ============================================================

// 4. PlayerShell.svelte's guard list contains .upnext-card.
ok(/\.upnext-card/.test(shell), '§2.1 PlayerShell.svelte guard list contains .upnext-card');
ok(/closest\('\.back-fab.*\.upnext-card'\)/.test(shell), '§2.2 the guard selector includes .upnext-card at the end');

// ============================================================
console.log('§3 — Tap-to-resume only (handleSingleTap gates on !playing)');
// ============================================================

// 5. handleSingleTap gates on !playing.
ok(/function handleSingleTap\(\) \{[\s\S]*?if \(!playing\) void togglePlay\(\);[\s\S]*?\}/.test(shell), '§3.1 handleSingleTap gates on !playing (only resumes when paused)');
ok(!/function handleSingleTap\(\) \{[\s\S]*?^\s*void togglePlay\(\);/m.test(shell), '§3.2 handleSingleTap no longer unconditionally calls togglePlay()');

// ============================================================
console.log('§4 — PlayerOptionSheet bodyFixed (server-sheet independent scroll)');
// ============================================================

// 6. PlayerOptionSheet exposes bodyFixed and .sheet-body.fixed sets overflow: hidden.
ok(optionSheet.includes('export let bodyFixed = false;'), '§4.1 PlayerOptionSheet exposes bodyFixed prop');
ok(optionSheet.includes('class:fixed={bodyFixed}'), '§4.2 the sheet-body element binds class:fixed={bodyFixed}');
ok(/\.sheet-body\.fixed \{ overflow: hidden; display: flex; flex-direction: column; min-height: 0; \}/.test(optionSheet), '§4.3 .sheet-body.fixed sets overflow: hidden + flex column');

// ============================================================
console.log('§5 — Source sheet icon tile dropped (scoped to .source-sheet)');
// ============================================================

// 7. The .source-sheet .option-mark override exists (no tile, no border).
ok(/\.source-sheet \.option-mark \{ border: 0; background: transparent; border-radius: 0; \}/.test(shell), '§5.1 .source-sheet .option-mark drops the tile (border 0, transparent background, radius 0)');
ok(/\.source-sheet \.option-mark\.selected \{ border: 0; background: transparent; color: var\(--accent\); \}/.test(shell), '§5.2 .source-sheet .option-mark.selected keeps the accent color but drops the tile');

// ============================================================
console.log(`\n${passed} passed`);
// ============================================================
process.exit(0);
