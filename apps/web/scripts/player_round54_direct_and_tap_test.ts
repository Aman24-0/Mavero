/**
 * Round 54/55 — VidFlix in-app proxy + tap-to-resume + up-next card
 * hardening + server-sheet height/scroll + PlayerOptionSheet bodyFixed.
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
const streamProxy = read('src/routes/api/livetv/stream-proxy/+server.ts');
const upnextCard = read('src/lib/components/player/PlayerUpNextCard.svelte');

// ============================================================
console.log('§1 — VidFlix TV through the in-app proxy (round 55 rename)');
// ============================================================

// 1. The shared contract exists in livetv-proxy.ts (renamed from direct-only).
ok(livetvProxy.includes('LIVETV_INAPP_PROXY_ONLY_HOST_SUFFIXES'), '§1.1 livetv-proxy.ts exports LIVETV_INAPP_PROXY_ONLY_HOST_SUFFIXES');
ok(livetvProxy.includes('function isInAppProxyOnlyHost'), '§1.2 livetv-proxy.ts exports isInAppProxyOnlyHost');
ok(livetvProxy.includes('function isInAppProxyOnlyUrl'), '§1.3 livetv-proxy.ts exports isInAppProxyOnlyUrl');
ok(livetvProxy.includes("'vidbolt.xyz'"), '§1.4 vidbolt.xyz is in the in-app-proxy-only list');
ok(livetvProxy.includes('function hasHlsQuerySignal'), '§1.5 livetv-proxy.ts exports hasHlsQuerySignal');
// The old names are gone.
ok(!livetvProxy.includes('LIVETV_DIRECT_ONLY_HOST_SUFFIXES'), '§1.6 the old LIVETV_DIRECT_ONLY_HOST_SUFFIXES name is gone');
ok(!livetvProxy.includes('function isDirectOnlyHost'), '§1.7 the old isDirectOnlyHost name is gone');
ok(!livetvProxy.includes('function isDirectOnlyUrl'), '§1.8 the old isDirectOnlyUrl name is gone');

// 2. moonflix.ts uses isInAppProxyOnlyUrl and returns the raw URL BEFORE the Worker wrap.
ok(moonflix.includes('isInAppProxyOnlyUrl'), '§1.9 moonflix.ts imports isInAppProxyOnlyUrl');
ok(/if \(isInAppProxyOnlyUrl\(rawHlsUrl\)\) return rawHlsUrl;/.test(moonflix), '§1.10 moonflix.ts returns the raw URL before the Worker wrap when isInAppProxyOnlyUrl is true');
// The in-app-proxy-only check must come BEFORE the workerBase wrap.
const inAppOnlyIdx = moonflix.indexOf('if (isInAppProxyOnlyUrl(rawHlsUrl)) return rawHlsUrl;');
const workerWrapIdx = moonflix.indexOf('const workerBase = (publicEnv.PUBLIC_STREAM_PROXY_URL');
ok(inAppOnlyIdx > -1 && workerWrapIdx > -1 && inAppOnlyIdx < workerWrapIdx, '§1.11 the in-app-proxy-only check runs BEFORE the Worker wrap');

// 3. PlayerViewport.svelte wraps isInAppProxyOnlyUrl URLs BEFORE the !workerBase branch.
ok(viewport.includes('isInAppProxyOnlyUrl'), '§1.12 PlayerViewport.svelte imports isInAppProxyOnlyUrl');
ok(/if \(origin && isInAppProxyOnlyUrl\(mediaUrl\)\)/.test(viewport), '§1.13 PlayerViewport.svelte wraps isInAppProxyOnlyUrl URLs even when PUBLIC_STREAM_PROXY_URL is set');
const viewportInAppIdx = viewport.indexOf('if (origin && isInAppProxyOnlyUrl(mediaUrl))');
const viewportFallbackIdx = viewport.indexOf('if (!workerBase && origin && isLivetvProxyUrl(mediaUrl))');
ok(viewportInAppIdx > -1 && viewportFallbackIdx > -1 && viewportInAppIdx < viewportFallbackIdx, '§1.14 the in-app-proxy-only wrap runs BEFORE the !workerBase fallback branch');

// 4. routes/api/livetv/stream-proxy/+server.ts imports and uses hasHlsQuerySignal.
ok(streamProxy.includes('hasHlsQuerySignal'), '§1.15 stream-proxy +server.ts imports hasHlsQuerySignal');
ok(/hasHlsQuerySignal\(finalUrl\)/.test(streamProxy), '§1.16 stream-proxy uses hasHlsQuerySignal(finalUrl) in the isManifest check');

// ============================================================
console.log('§2 — Up-next card tap (interactive-target guard + hardening)');
// ============================================================

// 5. PlayerShell.svelte's guard list contains .upnext-card.
ok(/\.upnext-card/.test(shell), '§2.1 PlayerShell.svelte guard list contains .upnext-card');
ok(/closest\('\.back-fab.*\.upnext-card'\)/.test(shell), '§2.2 the guard selector includes .upnext-card at the end');

// 6. PlayerUpNextCard.svelte calls stopPropagation on both the card and the button.
ok(/onclick=\{\(event\) => event\.stopPropagation\(\)\}/.test(upnextCard), '§2.3 the card root stops click propagation');
ok(/onpointerdown=\{\(event\) => event\.stopPropagation\(\)\}/.test(upnextCard), '§2.4 the card root stops pointerdown propagation');
ok(/onpointerup=\{\(event\) => event\.stopPropagation\(\)\}/.test(upnextCard), '§2.5 the card root stops pointerup propagation');
ok(/function handleUpNext\(event: MouseEvent\)[\s\S]*?event\.stopPropagation\(\);[\s\S]*?onUpNext\?\.\(\);/.test(upnextCard), '§2.6 the button handler stops propagation and fires onUpNext defensively');
ok(upnextCard.includes('[upnext] play clicked'), '§2.7 the diagnostic console.info line is present');

// ============================================================
console.log('§3 — Tap-to-resume only (handleSingleTap gates on !playing)');
// ============================================================

// 7. handleSingleTap gates on !playing.
ok(/function handleSingleTap\(\) \{[\s\S]*?if \(!playing\) void togglePlay\(\);[\s\S]*?\}/.test(shell), '§3.1 handleSingleTap gates on !playing (only resumes when paused)');
ok(!/function handleSingleTap\(\) \{[\s\S]*?^\s*void togglePlay\(\);/m.test(shell), '§3.2 handleSingleTap no longer unconditionally calls togglePlay()');

// ============================================================
console.log('§4 — PlayerOptionSheet bodyFixed + fixed-body height (server-sheet)');
// ============================================================

// 8. PlayerOptionSheet exposes bodyFixed and .sheet-body.fixed + .fixed-body.
ok(optionSheet.includes('export let bodyFixed = false;'), '§4.1 PlayerOptionSheet exposes bodyFixed prop');
ok(optionSheet.includes('class:fixed={bodyFixed}'), '§4.2 the sheet-body element binds class:fixed={bodyFixed}');
ok(optionSheet.includes('class:fixed-body={bodyFixed}'), '§4.3 the surface element binds class:fixed-body={bodyFixed}');
// Round 59 — the server sheet moved to the compact, content-driven design
// (it mirrors the Quality sheet). .sheet-body.fixed no longer carries ANY
// height: the cap lives on the two panes (430px / 300px short viewport), which
// is what keeps a long list scrollable and a short one compact.
ok(/\.sheet-body\.fixed \{[\s\S]*?overflow: hidden;[\s\S]*?display: flex;[\s\S]*?flex-direction: column;[\s\S]*?\}/.test(optionSheet) && !/\.sheet-body\.fixed \{[\s\S]*?height: 430px/.test(optionSheet), '§4.4 .sheet-body.fixed is a clipping flex column with NO height of its own (round 59)');
ok(/@media \(max-height: 560px\)[\s\S]*?\.player-option-sheet\.fixed-body \{ max-height: min\(78vh, 300px\); \}/.test(optionSheet), '§4.6 short viewports cap the surface at 78vh/300px (round 60)');
ok(/\.player-option-sheet\.fixed-body \{ display: flex; flex-direction: column; height: auto; max-height: min\(70vh, 560px\); overflow: hidden; \}/.test(optionSheet), '§4.5 .player-option-sheet.fixed-body is display: flex (not grid) + a VIEWPORT-relative cap (round 60)');

// ============================================================
console.log('§5 — Source sheet icon tile dropped (scoped to .source-sheet)');
// ============================================================

// 9. The .source-sheet .option-mark override exists (no tile, no border).
ok(/\.source-sheet \.option-mark \{ border: 0; background: transparent; border-radius: 0; \}/.test(shell), '§5.1 .source-sheet .option-mark drops the tile (border 0, transparent background, radius 0)');
ok(/\.source-sheet \.option-mark\.selected \{ border: 0; background: transparent; color: var\(--pg-accent, #ff4d7d\); \}/.test(shell), '§5.2 .source-sheet .option-mark.selected keeps the accent color but drops the tile (Fix 5 — migrated from var(--accent) to var(--pg-accent))');

// ============================================================
console.log(`\n${passed} passed`);
// ============================================================
process.exit(0);
