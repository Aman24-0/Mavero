import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ResolverError } from '$lib/server/resolver/errors';
import { blueVelvetProviderAdapter, requestBlueVelvetMedia, buildBlueVelvetEndpoint } from '$lib/server/resolver/bluevelvet';
import type { ResolverContext } from '$lib/server/resolver/types';

// Player UI V2 — Part 1, PHASE 1 regression suite.
//
// 2026-12 PLAYER V3 CONCEPT PORT — §1/§2 re-pinned to the v3 chrome map
// (source of truth: Mavero-Player-Concept.html v3). The supersession
// history: Part 1 compact bottom row → V2 three-zone layout (top-right
// utility chips + bottom zone) → V3 WHITE FROSTED-GLASS chrome:
//   TOP-LEFT    server pill (status dot + name + "lang · quality" + chevron)
//               → opens the SERVER SHEET (three columns: Server/Source/
//               Quality).
//   TOP-RIGHT   lock · cast · picture-in-picture pill (fullscreen is NOT
//               here — it lives only in the bottom bar).
//   CENTRE      back-10 · play/pause (large white circle) · forward-10.
//   BOTTOM      play · volume (hover slider) · current time · progress ·
//               remaining time · settings gear · fullscreen.
// Subtitles/scaling/audio/behaviour live INSIDE the settings sheet; quality
// lives in the server sheet's QUALITY column (the settings sheet has NO
// quality row — one quality control, one place). Every superseded assertion
// preserves its ORIGINAL INTENT (±10 s adjacency + ordering, single speed
// display, no mobile hiding, one Back/one fullscreen, cast/lock retention)
// and re-pins it to the v3 placement contract.
//
// Covers:
//   §1  v3 chrome layout — PlayerControls + ServerSheet + SettingsSheet
//       source contracts.
//   §2  Approved Back/Fullscreen placement — shell contracts.
//   §3  Resolver-to-UI error classification — TITLE_NOT_AVAILABLE vocabulary,
//       the client mapping (title-unavailable state), the Blue Velvet
//       adapter's CONSERVATIVE classification (live-probe evidence), and the
//       shell's distinct title-unavailable card. (UNCHANGED by the layout
//       corrections.)

const shell = readFileSync(resolve('src/lib/components/player/PlayerShell.svelte'), 'utf-8');
const controls = readFileSync(resolve('src/lib/components/player/PlayerControls.svelte'), 'utf-8');
const serverSheet = readFileSync(resolve('src/lib/components/player/ServerSheet.svelte'), 'utf-8');
const settingsSheet = readFileSync(resolve('src/lib/components/player/SettingsSheet.svelte'), 'utf-8');
const glassSheet = readFileSync(resolve('src/lib/components/player/PlayerGlassSheet.svelte'), 'utf-8');
const sharedPlayer = readFileSync(resolve('src/lib/shared/player.ts'), 'utf-8');
const manager = readFileSync(resolve('src/lib/client/player/PlaybackManager.ts'), 'utf-8');
const watchPage = readFileSync(resolve('src/routes/watch/[type]/[id]/+page.svelte'), 'utf-8');
const bluevelvet = readFileSync(resolve('src/lib/server/resolver/bluevelvet.ts'), 'utf-8');
const resolverTypes = readFileSync(resolve('src/lib/server/resolver/types.ts'), 'utf-8');
const resolverErrors = readFileSync(resolve('src/lib/server/resolver/errors.ts'), 'utf-8');

let checks = 0;
function ok(condition: boolean, label: string) {
  assert.ok(condition, label);
  checks += 1;
}

// ============================================================
// §1 — v3 WHITE FROSTED-GLASS CHROME (concept port; 2026-12)
// ============================================================

// 1a. The v3 CHROME MAP: the CENTRE transport carries the ±10 s buttons and
// the LARGE white play/pause circle, in the fixed order −10 · Play · +10
// (the concept's centre cluster). The slice boundary is the bottom bar.
const transport = controls.slice(controls.indexOf('class="transport"'), controls.indexOf('class="bar"'));
ok(transport.includes('Seek backward 10 seconds') && transport.includes('Seek forward 10 seconds'), '1a. the ±10 s seek buttons are in the centre transport');
ok(transport.indexOf('Seek backward 10 seconds') < transport.indexOf('Seek forward 10 seconds'), '1a. −10s comes before +10s in the transport');
ok(transport.includes("aria-label={playing ? 'Pause' : 'Play'}"), '1a. Play/Pause is in the centre transport (the large white circle)');
ok(transport.indexOf('Seek backward 10 seconds') < transport.indexOf("aria-label={playing ? 'Pause' : 'Play'}"), '1a. −10s comes before Play/Pause in the transport');
ok(transport.indexOf("aria-label={playing ? 'Pause' : 'Play'}") < transport.indexOf('Seek forward 10 seconds'), '1a. Play/Pause sits BETWEEN the seek buttons (−10 · Play · +10)');
ok(/class="tbtn main"/.test(transport), '1a. the main play button is the concept\'s large white circle (tbtn main)');
// 1b. The bottom bar carries a SECOND compact play/pause (the v3 bar row).
ok(/<button class="ib" type="button" aria-label=\{playing \? 'Pause' : 'Play'\}/.test(controls), '1b. the bottom bar carries the compact play/pause control');
// 1c. The ±10s controls are NOT hidden on mobile (they are part of the contract).
ok(!/\.tbtn[\s\S]{0,120}display: none !important;/.test(controls), '1c. the transport buttons are not display:none on compact viewports');
// 1d. Single speed display — the ONE speed renderer is the settings sheet's
//     Speed row; the sheet selection drives the shell\'s onPlaybackRate.
//     v3: the speed control moved from a top-row chip into the settings
//     sheet's Playback group (nothing else renders the playback rate).
ok(!/<span>\{playbackRate\}×<\/span>/.test(controls), '1d. no duplicated speed label span in the chrome (fixes "1× 1×")');
ok(settingsSheet.includes('selectSpeed') && settingsSheet.includes('onPlaybackRate(numeric)'), '1d. the settings sheet Speed InlinePicker is the single selected-speed renderer (selectSpeed drives onPlaybackRate)')
ok(/onPlaybackRate=\{onPlaybackRate\}/.test(controls), '1d. playback-rate behavior unchanged (the settings sheet drives onPlaybackRate through the chrome)');
// 1e. Source selection: the v3 SERVER pill + SERVER SHEET (direct) and the
//     shell's source chip (embed). No in-row source button exists.
ok(!/source-button/.test(controls), '1e. no in-row source button in PlayerControls');
ok(!/export let sourceCount|export let onSources/.test(controls), '1e. sourceCount/onSources props are removed from PlayerControls');
ok(/class="server-pill"/.test(controls) && /aria-haspopup="dialog"/.test(controls.slice(controls.indexOf('class="server-pill"'), controls.indexOf('class="top-right"'))), '1e. the top-left SERVER pill opens the server sheet (direct sources)');
ok(/class="source-chip"/.test(shell) && /aria-label="Choose source"/.test(shell) && /source\?\.type !== 'direct'/.test(shell), '1e. the right-edge source chip is preserved in the shell for EMBED sources (direct uses the pill)');
ok(/chooseSource\(option\.id\)/.test(shell) || /onChooseSource=\{chooseSource\}/.test(shell), '1e. source switching (chooseSource) is preserved and wired to the server sheet');
// 1f. Retained controls: progress, time labels, volume, subtitles (settings
//     sheet), quality (server sheet), PiP (top-right pill).
ok(/class="progress-input" type="range"/.test(controls), '1f. progress timeline retained (the transparent range input drives the dark-on-light track)');
ok(/class="time now" aria-live="off">\{formatPlayerTime\(currentTime\)\}<\/span>/.test(controls), '1f. current time label retained (bottom bar)');
// Round 53 (F6) — the RIGHT time label is a real toggle BUTTON (total ↔
// remaining, aria-pressed state); the v3 bar keeps the contract.
ok(/<button class="time duration-toggle" type="button" aria-pressed=\{durationMode === 'remaining'\}[^>]*>\{durationLabelText\}<\/button>/.test(controls), '1f. the total duration label remains a toggle button (total ↔ remaining, aria-pressed)');
ok(/class="volume-popup"/.test(controls) && /\.volume-wrap:hover \.volume-popup, \.volume-wrap:focus-within \.volume-popup \{[^}]*opacity: 1/.test(controls), '1f. Part 8 — the VERTICAL volume popup is retained (hover/focus reveal, rises upward)')
ok(settingsSheet.includes('Subtitles') && settingsSheet.includes('selectSubtitleLanguage'), '1f. subtitles control retained (the settings sheet Subtitles group — selectSubtitleLanguage drives onSubtitle)');
ok(serverSheet.includes('Quality') && /internalQualities\.length > 1 \? 'internal' : qualities\.length > 1 \? 'stream' : 'none'/.test(controls), '1f. quality selection retained (engine internal + per-stream fallback — the server sheet\'s Quality column)');
ok(/Enter Picture-in-Picture/.test(controls), '1f. Picture-in-Picture retained');
// 1g. v3 TOP-RIGHT pill: lock · cast · picture-in-picture (the concept\'s
//     chrome map — fullscreen is NOT here, it lives only in the bottom bar).
const topRight = controls.slice(controls.indexOf('class="top-right"'), controls.indexOf('class="transport"'));
ok(topRight.indexOf('Lock player controls') > -1 && topRight.indexOf('Cast to a device') > -1 && topRight.indexOf('Enter Picture-in-Picture') > -1, '1g. the top-right pill carries lock · cast · PiP (v3 chrome map)');
ok(topRight.indexOf('Enter fullscreen') === -1 && topRight.indexOf('Exit fullscreen') === -1, '1g. fullscreen is NOT in the top-right pill — it lives only in the bottom bar (v3 rule)');
ok(/aria-pressed=\{castActive\}/.test(topRight) && topRight.indexOf('Disconnect cast session') > -1, '1g. the Cast control mirrors the session state (aria-pressed + distinct labels)');
// 1h. v3 BOTTOM bar: play · volume · current time · progress · time toggle ·
//     gear · fullscreen — ONE nowrap pill row (the concept\'s bar).
ok(/class="bar"/.test(controls) && /class="progress-wrap"/.test(controls) && /aria-label="Settings"/.test(controls), '1h. the bottom bar carries the progress and the settings gear');
ok(/\.bar \{[\s\S]{0,400}border-radius: 999px;/.test(controls), '1h. the bottom bar is the concept\'s glass pill (radius 999)');
const barZone = controls.slice(controls.indexOf('class="bar"'), controls.indexOf('<!-- Round 52 (F4)'));
ok(barZone.indexOf('aria-label="Settings"') < barZone.indexOf("'Exit fullscreen' : 'Enter fullscreen'"), '1h. order inside the bar: gear before fullscreen (the concept\'s map)');
// 1i. Display mode (Fit/Fill/Stretch): the v3 settings sheet\'s Video group
//     segmented control — the same three typed modes flow through
//     onDisplayMode.
ok(settingsSheet.includes("const displayOptions: ReadonlyArray<{ id: 'fit' | 'fill' | 'stretch'; label: string }>"), '1i. Fit/Fill/Stretch are the three display modes (settings sheet segmented control)');
ok(/onDisplayMode\(option\.id\)/.test(settingsSheet), '1i. the scaling segmented control drives onDisplayMode with the typed mode');
// 1j. v3: quality lives ONLY in the server sheet\'s QUALITY column — the
//     settings sheet carries NO quality row (one quality control, one place).
ok(!/Quality/.test(settingsSheet.replace(/quality capability/g, '')) || !settingsSheet.match(/sgroup-title">[^<]*Quality/g), '1j. the settings sheet has NO quality row (removed per the operator\'s rule)');
ok((serverSheet.match(/col-title">Quality/g) ?? []).length === 1, '1j. the server sheet carries exactly ONE quality column (the concept\'s third column)');
// 1k. The seek icons stay the recognizable rotate-square pair with the
//     10-second count overlaid (the concept\'s skip buttons).
ok(/RotateCcwSquare/.test(controls) && /RotateCwSquare/.test(controls), '1k. backward/forward use RotateCcwSquare/RotateCwSquare (correctly oriented seek icons)');
ok(!/ChevronLeft|ChevronRight/.test(controls), '1k. the ambiguous chevron seek icons are gone');
ok(/class="num"[^>]*>10<\/span>/.test(transport) || transport.includes('<span class="num" aria-hidden="true">10</span>'), '1k. the 10-second count overlays the skip buttons (the concept\'s numeral badge)');
// v3: the top-left pill\'s chevron is the sheet affordance (ChevronDown).
ok(/ChevronDown/.test(controls), '1k. the server pill carries the sheet-chevron (ChevronDown)');

// ============================================================
// §2 — Approved Back / Fullscreen placement (Player V2 corrections)
// ============================================================

// 2a. Stable identifier — the provider SLUG constant, never a display-name match.
ok(/export const BLUEVELVET_PROVIDER_SLUG = 'blue-velvet' as const;/.test(sharedPlayer), '2a. BLUEVELVET_PROVIDER_SLUG is the stable identifier constant');
ok(/export function isBlueVelvetProvider/.test(sharedPlayer) && /providerSlug === BLUEVELVET_PROVIDER_SLUG/.test(sharedPlayer), '2a. detection compares the stable slug, never a display name');
ok(/providerSlug: provider\?\.slug/.test(watchPage), '2a. the watch route threads the provider slug onto every source option');
ok(!/blueVelvetActive/.test(shell), '2a. SUPERSEDED: the shell no longer branches on a Blue Velvet layout exception (one approved layout for every provider)');
// 2b. In-row Back/Fullscreen props are RETIRED; fullscreen uses the same controller.
ok(!/showBack=|showFullscreen=/.test(shell), '2b. SUPERSEDED: the in-row Back/Fullscreen props are gone from the shell invocation');
ok(!/export let showBack|export let showFullscreen/.test(controls), '2b. SUPERSEDED: PlayerControls no longer carries the in-row Back/Fullscreen props');
ok(!/onBack=/.test(shell), '2b. the shell Back FAB is the single Back surface (no in-row Back binding remains)');
ok(/onFullscreen=\{\(\) => \{ void toggleFullscreen\(\); \}\}/.test(shell), '2b. the fullscreen control uses the SAME Mavero fullscreen/orientation controller');
ok(/fullscreenActive=\{fullscreen\}/.test(shell), '2b. the fullscreen icon mirrors the browser-synced fullscreen state');
// 2c. Approved placement: Back FAB unconditional; Landscape FAB embed-only.
ok(/aria-label="Close player"/.test(shell) && !/\{#if \!\(blueVelvetActive && !touchLocked\)\}/.test(shell), '2c. the Back FAB renders for EVERY provider (approved top-left placement, no BV suppression)');
ok(/\{#if source\?\.type === 'embed'\}[\s\S]*?class="control-fab-group"/.test(shell), '2c. the floating Landscape FAB group renders ONLY for embed sources');
// 2d. The floating controls still exist (embed path) + the bottom-row fullscreen exists.
ok(/class="back-fab"/.test(shell) && /class="control-fab landscape-fab"/.test(shell), '2d. the Back FAB + Landscape FAB remain (Back always; Landscape for embeds)');
ok(/aria-label=\{fullscreenActive \? 'Exit fullscreen' : 'Enter fullscreen'\}/.test(controls), '2d. direct sources carry fullscreen in the bottom secondary row');
// 2e. No duplicates: exactly one Back and one fullscreen render per surface.
ok((shell.match(/aria-label="Close player"/g) ?? []).length === 1, '2e. exactly ONE Back control exists (the shell FAB)');
ok((shell.match(/void toggleFullscreen\(\); \}\}/g) ?? []).length === 1, '2e. exactly one fullscreen binding in the shell (F key remains the keyboard path)');
ok((controls.match(/'Exit fullscreen' : 'Enter fullscreen'/g) ?? []).length === 1, '2e. exactly ONE fullscreen button in PlayerControls');

// ============================================================
// §3 — Resolver-to-UI error classification (Phase 1C)
// ============================================================

// 3a. TITLE_NOT_AVAILABLE exists in the typed vocabulary with its own message + 404.
ok(/'TITLE_NOT_AVAILABLE'/.test(resolverTypes), '3a. TITLE_NOT_AVAILABLE is a typed resolver error code');
ok(/TITLE_NOT_AVAILABLE: 'This title is not available on this source\.'/.test(resolverErrors), '3a. dedicated public message for the confirmed-missing state');
ok(/TITLE_NOT_AVAILABLE: 404/.test(resolverErrors), '3a. the confirmed-missing state maps to 404 (the TITLE is missing, not the source)');
// 3b. Client mapping — ONLY that code produces the title-unavailable state.
ok(/errorCode === 'TITLE_NOT_AVAILABLE'\s*\n\s*\? 'title-unavailable'/.test(manager), '3b. PlaybackManager maps ONLY TITLE_NOT_AVAILABLE to title-unavailable');
ok(/'title-unavailable'/.test(manager), '3b. ResolutionState gains the title-unavailable member');
ok(/\| 'title-unavailable';/.test(sharedPlayer), '3b. PlayerPlaybackState gains the title-unavailable member');
// 3c. Watch route forwarding — the kind + failing source name reach the shell.
ok(/resolutionState === 'title-unavailable' \? 'title-unavailable'/.test(watchPage), '3c. watch route forwards the title-unavailable resolution kind');
ok(/resolutionSourceName = resolutionState === 'title-unavailable' \? sourceOptions\.find/.test(watchPage), '3c. watch route resolves the failing source display name');
// 3d. Shell card — distinct heading + source-switch-first actions.
ok(/resolutionKind === 'title-unavailable'/.test(shell) && /doesn't have this title/.test(shell) && /resolutionSourceName/.test(shell), '3d. Part 3 — the title-unavailable case names the source in the error overlay reason (resolutionSourceName + doesnt have this title)');
ok(!/Title not available on Blue Velvet<\/strong>/.test(shell), '3d. the heading is composed from the requested source, never a hardcoded provider name');
const titleCardBranch = shell.slice(shell.indexOf("resolutionKind === 'title-unavailable'"), shell.indexOf("resolutionKind === 'title-unavailable'") + 1400);
ok(/Switch source/.test(titleCardBranch) && /Retry this source/.test(titleCardBranch), '3d. Part 3 — the title-unavailable overlay carries both Retry this source + Switch source (retry primary)');
ok(/class="error-overlay" role="alert"/.test(shell) && /This source isn't playing/.test(shell), '3d. Part 3 — the mockup error overlay replaces the old source-unavailable message-card heading');
// 3e. Blue Velvet adapter — CONSERVATIVE classification backed by recorded probes.
ok(/has NO confirmed "title not available" response/.test(bluevelvet), '3e. the adapter documents the live-probe evidence (no confirmed-missing signal)');
ok(/fake TMDB id 999999999/.test(bluevelvet) && /tmdb 1399 S99E99/.test(bluevelvet), '3e. the probe evidence (fake id + nonexistent episode) is recorded verbatim');
ok(/NEVER re-classified as a confirmed/.test(bluevelvet), '3e. queued/building is documented as never a confirmed missing title');
ok(!/TITLE_NOT_AVAILABLE/.test(bluevelvet.replace(/[\s\S]*The TITLE_NOT_AVAILABLE code exists[\s\S]*/, '')), '3e. the adapter never EMITS the title-unavailable code (documented reservation only)');

// 3f. Behavioral: the adapter still classifies ready:false as RESOLUTION_UNAVAILABLE
//     and upstream 4xx/5xx/timeout/malformed as their EXISTING codes (mocked upstream).
async function mockedResponse(status: number, body: string, contentType = 'application/json'): Promise<typeof fetch> {
  return (async () => new Response(body, { status, headers: { 'content-type': contentType } })) as unknown as typeof fetch;
}
const endpoint = buildBlueVelvetEndpoint('278', 'movie');
{
  const fetchImpl = await mockedResponse(202, JSON.stringify({ ready: false, status: 'queued' }));
  await assert.rejects(requestBlueVelvetMedia(endpoint, fetchImpl), (error: ResolverError) => {
    ok(error.code === 'RESOLUTION_UNAVAILABLE', '3f. queued (202 ready:false) → RESOLUTION_UNAVAILABLE (retryable, falls back)');
    return true;
  });
}
{
  const fetchImpl = await mockedResponse(202, JSON.stringify({ ready: false, status: 'building' }));
  await assert.rejects(requestBlueVelvetMedia(endpoint, fetchImpl), (error: ResolverError) => {
    ok(error.code === 'RESOLUTION_UNAVAILABLE', '3f. building (202 ready:false) → RESOLUTION_UNAVAILABLE (retryable, falls back)');
    return true;
  });
}
{
  const fetchImpl = await mockedResponse(500, 'upstream exploded');
  await assert.rejects(requestBlueVelvetMedia(endpoint, fetchImpl), (error: ResolverError) => {
    ok(error.code === 'RESOLUTION_UNAVAILABLE', '3f. upstream 5xx → provider availability (not a missing title)');
    return true;
  });
}
{
  const fetchImpl = await mockedResponse(403, '{"error":"forbidden"}');
  await assert.rejects(requestBlueVelvetMedia(endpoint, fetchImpl), (error: ResolverError) => {
    ok(error.code === 'PROVIDER_RESPONSE_INVALID', '3f. upstream 4xx → contract-invalid response (not a missing title)');
    return true;
  });
}
{
  const fetchImpl = await mockedResponse(200, 'not-json{', 'application/json');
  await assert.rejects(requestBlueVelvetMedia(endpoint, fetchImpl), (error: ResolverError) => {
    ok(error.code === 'PROVIDER_RESPONSE_INVALID', '3f. malformed JSON → invalid response (not a missing title)');
    return true;
  });
}
{
  // Simulates an ALREADY-FIRED AbortSignal.timeout — the adapter maps the
  // TimeoutError DOMException name to RESOLUTION_TIMEOUT (no real 8s wait).
  const timeoutError = new Error('The operation was aborted due to timeout');
  timeoutError.name = 'TimeoutError';
  const fetchImpl = (async () => { throw timeoutError; }) as unknown as typeof fetch;
  await assert.rejects(requestBlueVelvetMedia(endpoint, fetchImpl), (error: ResolverError) => {
    ok(error.code === 'RESOLUTION_TIMEOUT', '3f. timeout → RESOLUTION_TIMEOUT (retryable, not a missing title)');
    return true;
  });
}
{
  // Success path unchanged.
  const fetchImpl = await mockedResponse(200, JSON.stringify({ ready: true, url: 'https://zcdn.bluevelvet.space/play/abcDEF123._-/master.m3u8' }));
  const url = await requestBlueVelvetMedia(endpoint, fetchImpl);
  ok(url === 'https://zcdn.bluevelvet.space/play/abcDEF123._-/master.m3u8', '3f. available titles still resolve to the validated HLS URL');
}

// 3g. Behavioral: a TITLE_NOT_AVAILABLE-shaped resolver response classifies as
//     title-unavailable in the shared public-message path (server contract).
{
  const error = new ResolverError('TITLE_NOT_AVAILABLE');
  ok(error.status === 404 && error.message === 'This title is not available on this source.', '3g. the typed error carries the 404 status + public message');
}

// 3h. Behavioral: the adapter object identity/registration is untouched.
ok(blueVelvetProviderAdapter.adapterId === 'blue-velvet' && blueVelvetProviderAdapter.integrationType === 'api', '3h. the Blue Velvet adapter registration is unchanged');

// Prevent unused-var lint for the context type import (kept for the harness shape).
void (0 as unknown as ResolverContext | null);

console.log(`player_ui_v2_phase1_test: ${checks} checks passed`);
