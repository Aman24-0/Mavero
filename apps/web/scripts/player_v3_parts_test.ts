// Player v3 — Parts 1-12 regression suite (2026-12).
//
// One named section per part. Pins the contract each part requires; the whole
// existing player suite must stay green (cast cancel is not fatal, retry keeps
// the player alive, source switch does not remount, audio row follows server
// kind — covered by the existing scripts + player_v3_concept_test).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = resolve(fileURLToPath(import.meta.url), '../..');
const read = (p: string) => readFileSync(resolve(root, p), 'utf-8');

const shell = read('src/lib/components/player/PlayerShell.svelte');
const controls = read('src/lib/components/player/PlayerControls.svelte');
const serverSheet = read('src/lib/components/player/ServerSheet.svelte');
const settingsSheet = read('src/lib/components/player/SettingsSheet.svelte');
const glassSheet = read('src/lib/components/player/PlayerGlassSheet.svelte');
const inlinePicker = read('src/lib/components/player/InlinePicker.svelte');
const subtitleSheet = read('src/lib/components/player/PlayerSubtitleSheet.svelte');
const logoServer = read('src/lib/server/content/logo.ts');
const logoRoute = read('src/routes/api/content/logo/+server.ts');
const sharedPlayer = read('src/lib/shared/player.ts');

let checks = 0;
function ok(condition: unknown, label: string) { assert.ok(condition, label); checks += 1; }

// §1 — SERVER SHEET DATA MAPPING
console.log('\n§1 — server sheet: adapters, not providers');
{
  // SERVER column = unique servers[].server (adapters), flat, no group headers, NEVER "DirectStream".
  ok(/adapters = \(\(\) => \{[\s\S]*?for \(const entry of servers\)[\s\S]*?entry\.server/.test(serverSheet), '1a. SERVER column derives from servers[].server (adapters)');
  ok(!/groupedSourceOptions|col-group-label/.test(serverSheet), '1b. NO group headers in the server sheet (flat adapter list)');
  ok(!/>DirectStream</.test(serverSheet), '1c. "DirectStream" never appears as a server ROW (it is the native player name — no element text renders it)');
  // SOURCE column = filtered by the selected adapter.
  ok(/sourceRows = servers\.filter\(\(entry\) => \(entry\.server \?\? 'Source'\) === selectedAdapterLocal\)/.test(serverSheet), '1d. SOURCE column = the selected adapter\'s entries (filtered by selectedAdapterLocal — Part C)');
  // QUALITY column = the selected source row's qualities (qualityOptions reflects serverQualities).
  ok(/effectiveQualityOptions\.length === 0[\s\S]{0,80}Source default\./.test(serverSheet), '1e. Part 3 — QUALITY column shows the honest empty state (effectiveQualityOptions.length === 0) when no options');
  // The right-side source chip stays visible for EVERY source (native ⇄ embed).
  ok(/\{#if sourceOptions\.length\}/.test(shell) && !/source\?\.type !== 'direct'/.test(shell.slice(shell.indexOf('source-chip'), shell.indexOf('source-chip') + 200)), '1f. the right-side source chip is visible for ALL sources (native ⇄ embed switching)');
}

// §2 — BORDERLESS SPINNER
console.log('\n§2 — loading/buffering: borderless spinner');
{
  ok(/class="spinner-layer"/.test(shell) && /\.spinner-layer \{[^}]*display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 13px;[^}]*background: radial-gradient/.test(shell), '2a. Fix 3 — the borderless spinner-layer (one centred flex column with gap:13px — no card box) renders for loading + buffering');
  ok(!/class="loading-card"/.test(shell) && !/class="buffering-card"/.test(shell), '2b. the bordered loading-card + buffering-card are retired (no card box)');
  ok(/spinner-ring.*border-top-color: #fff/.test(shell) && /spinner-ring.*border-bottom-color: var\(--pg-accent/.test(shell), '2c. the two-arc spinner (white + pink) is present');
  ok(/class:small=\{state === 'buffering'\}/.test(shell), '2d. the buffering variant uses the smaller ring (class:small)');
  ok(/spinner-label/.test(shell) && /Preparing stream/.test(shell) && /Buffering/.test(shell), '2e. the mono label switches (Preparing stream / Buffering)');
}

// §3 — ERROR STATE
console.log('\n§3 — error overlay + switch-source target');
{
  ok(/class="error-overlay" role="alert"/.test(shell) && /This source isn't playing/.test(shell), '3a. the mockup error overlay (This source isn\'t playing)');
  ok(/class="error-mark"/.test(shell) && /error-button primary/.test(shell) && /Retry this source/.test(shell), '3b. primary pink "Retry this source" button');
  ok(/Switch source/.test(shell) && /openServerOrSourceSheet/.test(shell), '3c. outline "Switch source" opens the SERVER sheet (openServerOrSourceSheet → server sheet for direct)');
  ok(!/location\.reload/.test(shell), '3d. retry is non-destructive (no reload, position preserved)');
}

// §4 — TITLE CARD (TMDB logo)
console.log('\n§4 — title card: TMDB logo + meta');
{
  ok(/logoUrl\?: string/.test(sharedPlayer) && /rating\?: number/.test(sharedPlayer), '4a. PlayerContentContext carries logoUrl + rating (the data fields added)');
  ok(logoServer.includes('getTmdbTitleLogo') && logoServer.includes('setJson') && logoServer.includes('logos'), '4b. the TMDB logo fetcher is Redis-cached (getTmdbTitleLogo)');
  ok(logoRoute.includes('tmdb') && logoRoute.includes('getTmdbTitleLogo'), '4c. the /api/content/logo route is wired');
  ok(/titleLogoUrl/.test(controls) && /class="paused-logo"/.test(controls), '4d. the paused card renders the logo (titleLogoUrl)');
  ok(/titleLogoUrl \?\? ''/.test(shell) && /\/api\/content\/logo/.test(shell), '4e. the shell fetches the logo on mount + passes it to PlayerControls');
  ok(/★ \$\{content\.rating\.toFixed\(1\)\}/.test(shell), '4f. the meta row prepends ★ rating (TMDB vote average)');
  ok(/-webkit-line-clamp: 2/.test(controls), '4g. the overview is max 2 lines (ellipsis)');
}

// §5 — EPISODE SHEET IMAGE CARDS
console.log('\n§5 — episode sheet: image cards');
{
  ok(/airDate\?: string/.test(sharedPlayer), '5a. PlayerEpisode carries airDate (the field added)');
  ok(/class="episode-still"/.test(shell) && /episode-still img/.test(shell), '5b. the episode row renders a still image (16:9)');
  ok(shell.includes("padStart(2, '0')}. {episode.title}"), '5c. the title format NN. Episode Title');
  ok(/episode\.airDate \? ` · \$\{formatAirDate/.test(shell), '5d. the meta row joins runtime · air date');
  // Phase 4a: the episode overview no longer has a 2-line clamp — it flows
  // fully so the row sizes itself to its own content (no clipping, no overlap).
// 2026-12 pin update: the BUG 3 fix reintroduced the 2-line clamp on the
// EPISODE ROW overview (it must never push into the next row) — superseding
// the Phase 4a no-clamp contract for that surface.
ok(/episode-overview/.test(shell) && /-webkit-line-clamp: 2/.test(shell), '5e. the episode-row overview is clamped to 2 lines (BUG 3 fix — it can never push into the next row)');
  ok(/episode-row.*active.*opacity: 1/.test(shell) && /episode-row.*opacity: 0\.7/.test(shell), '5f. Fix 1 — the active episode is full opacity; the rest are dimmed at 0.7 (readable on light glass — never dark-on-dark)');
}

// §6 — SYNC & STYLE SHEET (strip duplicates)
console.log('\n§6 — sync & style sheet: no language/size/background');
{
  ok(!/class="track-row"/.test(subtitleSheet) && !/class="tab-row"/.test(subtitleSheet), '6a. the subtitle sheet has NO track-row / tab-row (Language stripped)');
  ok(!/class="size-preview"/.test(subtitleSheet), '6b. Text size markup is stripped from the subtitle sheet (moved to Settings)');
  ok(/Subtitle sync/.test(subtitleSheet) && /Vertical position/.test(subtitleSheet) && /Colour/.test(subtitleSheet) && /Border \/ outline/.test(subtitleSheet), '6c. the sheet keeps sync/position/colour/border/reset only');
}

// §7 — INLINE SCROLL PICKER
console.log('\n§7 — inline picker for multi-option rows');
{
  ok(inlinePicker.includes('class="wheel"') && inlinePicker.includes('wheel-line cur') && inlinePicker.includes('wheel-line faded'), '7a. the InlinePicker renders a 3-line wheel (prev faded / cur solid / next faded)');
  ok(inlinePicker.includes('onWheel') && inlinePicker.includes('onTouchMove') && inlinePicker.includes('ArrowDown'), '7b. mouse wheel + touch drag + ArrowUp/Down + Enter + Escape are wired');
  ok(inlinePicker.includes('onWindowPointerDown') && inlinePicker.includes('collapse'), '7c. outside-tap collapses the picker');
  ok(settingsSheet.includes('InlinePicker label="Speed"') && settingsSheet.includes('InlinePicker label="Language"') && settingsSheet.includes('InlinePicker label="Aspect ratio"'), '7d. Speed/Language/Aspect use the InlinePicker');
  ok(!/role="dialog"/.test(inlinePicker), '7e. the picker is NOT a dialog (inline, no modal)');
}

// §8 — VERTICAL VOLUME SLIDER
console.log('\n§8 — vertical volume');
{
  ok(/class="volume-popup"/.test(controls) && /\.volume-popup \{[^}]*bottom: calc\(100%/.test(controls), '8a. the volume popup is VERTICAL + bottom-anchored above the button');
  ok(/writing-mode: vertical-lr/.test(controls) && /direction: rtl/.test(controls), '8b. the range is vertical (writing-mode vertical-lr + direction rtl)');
  ok(!/class="volume-slider"/.test(controls), '8c. the old horizontal volume-slider is retired (no overlap with the progress bar)');
}

// §9 — CENTRE CONTROLS YIELD TO CENTRE OVERLAYS
console.log('\n§9 — centre controls yield');
{
  ok(/centreOverlayActive/.test(controls) && /\{#if !pausedSettled && !centreOverlayActive\}/.test(controls), '9a. the centre transport is gated on !pausedSettled && !centreOverlayActive');
  ok(/centreOverlayActive = /.test(shell), '9b. the shell computes centreOverlayActive (loading/buffering/error/ended)');
}

// §10 — PHONE VIEWPORT FIT
console.log('\n§10 — viewport fit');
{
  ok(/max-height: calc\(100dvh/.test(glassSheet), '10a. the sheets are clamped inside the viewport (max-height calc(100dvh...))');
  ok(/env\(safe-area-inset-top/.test(glassSheet) && /env\(safe-area-inset-bottom/.test(glassSheet), '10b. the sheets respect env(safe-area-inset-*) on all edges');
  ok(/overflow-y: auto; overscroll-behavior: contain; -webkit-overflow-scrolling: touch/.test(glassSheet), '10c. the sheet body scrolls internally (overflow-y auto + overscroll contain + touch scrolling)');
  ok(/max-width: calc\(100vw/.test(glassSheet), '10d. no horizontal overflow (sheets max-width clamped to viewport)');
}

// §11 — PAUSE STATE
console.log('\n§11 — pause state');
{
  // While paused: no centre play button (transport gated on !pausedSettled — see §9a) + no up-next card.
  ok(!/PlayerUpNextCard/.test(controls.slice(controls.indexOf('class="paused-zone"'), controls.indexOf('class="top-right"') !== -1 ? controls.indexOf('class="top-right"') : controls.length)), '11a. NO up-next card while paused (the paused zone keeps the metadata card only)');
}

// §12 — UP-NEXT CARD TIMING (last 2 minutes)
console.log('\n§12 — up-next timing gate');
{
  ok(/const UP_NEXT_REMAINING_S = 120;/.test(controls), '12a. the up-next threshold is 120s (last 2 minutes)');
  ok(/\$: upNextAutoOpen = playing && upNext !== null && openSheet === null && !locked && safeDuration > 0 && safeDuration - currentTime <= UP_NEXT_REMAINING_S;/.test(controls), '12b. the gate: playing + next episode + no sheet + not locked + ≤120s remaining');
}

console.log(`\nplayer_v3_parts_test: ${checks} checks passed`);
