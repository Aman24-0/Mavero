// Player v3 concept port — rendered DOM QA (2026-12).
//
// Mounts the REAL PlayerControls (and the shell for the lock test) in
// headless Chromium and proves the v3 contract HOLDS at runtime:
//   §1 LOCK      — after locking, the unlock control exists, is visible and
//                  unlockable; the bar/transport are hidden; locking twice
//                  cannot strand the user. (Mounted on the REAL shell — the
//                  unlock pill lives there.)
//   §2 LANDSCAPE — at 844×390 the bottom bar is present and within the
//                  viewport. (Mounted on PlayerControls.)
//   §3 AUDIO ROW — for a 'split' source the row is non-interactive and reads
//                  "Default (from source)"; for an 'hls' source it cycles
//                  tracks; changing the server updates it. (Mounted on
//                  PlayerControls with the settings sheet open.)
//   §4 SETTINGS  — the Quality row is ABSENT from the settings sheet; the
//                  Quality column exists in the server sheet.
import { resolvePlaywright } from './mav_resolve_playwright.mjs';
import { execSync } from 'node:child_process';
import { resolve, dirname, normalize, join, sep } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const { chromium } = await resolvePlaywright();
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = '/tmp/mavero-controls-qa-dist';
execSync('./node_modules/.bin/vite build --config scripts/player_v2_dom_qa.vite.config.mjs', { cwd: root, stdio: 'pipe' });
let passed = 0;
let failed = 0;
const check = (name, condition, detail = '') => {
  if (condition) { passed += 1; console.log(`  ok ${passed} - ${name}${detail ? ` — ${detail}` : ''}`); }
  else { failed += 1; console.log(`  FAIL - ${name}${detail ? ` — ${detail}` : ''}`); }
};
const browser = await chromium.launch({
  ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
    : existsSync('/usr/bin/chromium') ? { executablePath: '/usr/bin/chromium' } : {}),
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
const { createServer } = await import('node:http');
const server = createServer((req, res) => {
  const rawPath = (req.url ?? '/').split('?')[0];
  const requestedFile = rawPath === '/' ? '/index.html' : rawPath;
  const fullPath = normalize(join(dist, decodeURIComponent(requestedFile).slice(1)));
  if (!fullPath.startsWith(dist + sep)) { res.writeHead(403); res.end('Forbidden'); return; }
  try {
    const body = readFileSync(fullPath);
    const contentType = fullPath.endsWith('.html') ? 'text/html' : fullPath.endsWith('.css') ? 'text/css' : 'text/javascript';
    res.writeHead(200, { 'content-type': contentType });
    res.end(body);
  } catch { res.writeHead(404); res.end('Not found'); }
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const base = `http://127.0.0.1:${server.address().port}`;

const sourceOptions = [
  { id: 'src-vidcat', name: 'VidCat', status: 'active' },
  { id: 'src-vidfly', name: 'VidFly', status: 'active' },
  { id: 'src-vidtv', name: 'VidTV', status: 'active' },
];
const splitServers = [
  { url: 'https://v1.example.com/m1.m3u8', label: 'English', server: 'Vidsrc', language: 'English' },
  { url: 'https://v2.example.com/m2.m3u8', label: 'Hindi', server: 'Vidsrc', language: 'Hindi' },
];

try {
  // =========================================================================
  // §1 — LOCK (on the REAL shell — the unlock pill is shell-level).
  // =========================================================================
  console.log('\n§1 — lock: unlock pill always visible + unlockable');
  {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.goto(`${base}/shell.html`, { waitUntil: 'networkidle' });
    // Mount the REAL shell (the unlock pill is shell-level). The harness
    // exposes window.mountShell; the shell mounts with a fake direct source
    // so PlayerControls renders.
    await page.evaluate(() => window.mountShell({}));
    await page.waitForTimeout(200);
    // Lock via the top-right pill lock button.
    await page.click('.controls .top-right .ib[aria-label="Lock player controls"]');
    await page.waitForTimeout(120);
    let state = await page.evaluate(() => {
      const unlock = document.querySelector('.unlock-pill');
      const r = unlock?.getBoundingClientRect();
      const overlay = document.querySelector('.direct-controls-overlay');
      const overlayVisible = overlay ? overlay.classList.contains('visible') : true;
      const bar = document.querySelector('.controls .bar');
      const transport = document.querySelector('.controls .transport');
      const barOpacity = bar ? getComputedStyle(bar).opacity : '1';
      const transportOpacity = transport ? getComputedStyle(transport).opacity : '1';
      const lockHint = document.querySelector('.lock-hint');
      return {
        unlockPresent: Boolean(unlock),
        unlockVisible: Boolean(r && r.width > 0 && r.height > 0),
        unlockLabel: unlock?.getAttribute('aria-label') ?? '',
        overlayVisible,
        barHidden: !overlayVisible || barOpacity === '0',
        transportHidden: !overlayVisible || transportOpacity === '0',
        lockHintPresent: Boolean(lockHint),
      };
    });
    console.log('  locked state:', JSON.stringify(state));
    check('1a. the unlock pill exists while locked', state.unlockPresent);
    check('1b. the unlock pill is VISIBLE (non-zero box) while locked', state.unlockVisible, `aria-label="${state.unlockLabel}"`);
    check('1c. the unlock pill carries the aria-label', state.unlockLabel === 'Unlock player controls');
    check('1d. the lock hint renders while locked', state.lockHintPresent);
    // The bar/transport are hidden while locked (the controls overlay faded via .visible=false + opacity:0).
    check('1e. the bottom bar is hidden while locked', state.barHidden, `overlayVisible=${state.overlayVisible}`);
    check('1f. the centre transport is hidden while locked', state.transportHidden, `overlayVisible=${state.overlayVisible}`);
    // Unlock via the pill — the bar returns.
    await page.click('.unlock-pill');
    await page.waitForTimeout(150);
    state = await page.evaluate(() => ({
      unlockGone: !document.querySelector('.unlock-pill'),
      overlayVisible: document.querySelector('.direct-controls-overlay')?.classList.contains('visible') ?? true,
    }));
    check('1g. tapping the unlock pill unlocks (the pill leaves)', state.unlockGone);
    check('1h. after unlock the bottom bar returns (overlay visible)', state.overlayVisible, `overlayVisible=${state.overlayVisible}`);
    // Locking twice cannot strand: lock → unlock → lock cycle. After unlock
    // the lock button's aria-label flips back to "Lock player controls".
    await page.click('.controls .top-right .ib[aria-label="Lock player controls"]');
    await page.waitForTimeout(100);
    const locked1 = await page.evaluate(() => Boolean(document.querySelector('.unlock-pill')));
    await page.click('.unlock-pill');
    await page.waitForTimeout(100);
    const unlocked = await page.evaluate(() => !document.querySelector('.unlock-pill'));
    await page.click('.controls .top-right .ib[aria-label="Lock player controls"]');
    await page.waitForTimeout(100);
    const locked2 = await page.evaluate(() => Boolean(document.querySelector('.unlock-pill')));
    check('1i. locking twice cannot strand (lock → unlock → lock cycle works)', locked1 && unlocked && locked2, `locked1=${locked1} unlocked=${unlocked} locked2=${locked2}`);
    await page.close();
  }

  // =========================================================================
  // §2 — LANDSCAPE: the bottom bar is present and within the viewport.
  // =========================================================================
  console.log('\n§2 — landscape: bottom bar present + within viewport (844×390, 740×360)');
  {
    for (const { width, height } of [{ width: 844, height: 390 }, { width: 740, height: 360 }]) {
      const page = await browser.newPage({ viewport: { width, height } });
      await page.goto(`${base}/index.html`, { waitUntil: 'networkidle' });
      await page.evaluate(({ items, srvs }) => window.mountControls({ sourceOptions: items, activeSourceId: items[0].id, servers: srvs, selectedServer: srvs[0].url }), { items: sourceOptions, srvs: splitServers });
      await page.waitForTimeout(120);
      const bar = await page.evaluate(() => {
        const el = document.querySelector('.controls .bar');
        const r = el?.getBoundingClientRect();
        return { present: Boolean(el), top: r?.top ?? -1, bottom: r?.bottom ?? -1, height: r?.height ?? -1, vw: window.innerWidth, vh: window.innerHeight };
      });
      console.log(`  ${width}×${height} bar:`, JSON.stringify(bar));
      check(`${width}×${height}: the bottom bar is present`, bar.present);
      check(`${width}×${height}: the bottom bar is WITHIN the viewport`, bar.bottom <= bar.vh && bar.top >= 0, `top=${bar.top} bottom=${bar.bottom} vh=${bar.vh}`);
      check(`${width}×${height}: the bottom bar has non-zero height (visible)`, bar.height > 0, `height=${bar.height}`);
      await page.close();
    }
  }

  // =========================================================================
  // §3 — AUDIO ROW: split → "Default (from source)" non-interactive; hls →
  // cycles tracks; changing the server updates it.
  // =========================================================================
  console.log('\n§3 — audio row follows the server kind');
  {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.goto(`${base}/index.html`, { waitUntil: 'networkidle' });
    // split: no engine audio tracks → the row is static "Default (from source)".
    await page.evaluate(({ items, srvs }) => window.mountControls({ sourceOptions: items, activeSourceId: items[0].id, servers: srvs, selectedServer: srvs[0].url, audioTracks: [], selectedAudioTrack: null }), { items: sourceOptions, srvs: splitServers });
    await page.waitForTimeout(100);
    await page.click('.controls .ib.gear');
    await page.waitForTimeout(140);
    let audio = await page.evaluate(() => {
      const sheet = document.querySelector('.glass-sheet.right');
      const audioGroup = sheet ? [...sheet.querySelectorAll('.sgroup')].find((g) => g.querySelector('.sgroup-title')?.textContent?.includes('Audio')) : null;
      const row = audioGroup?.querySelector('.srow');
      const sv = row?.querySelector('.sv')?.textContent?.trim() ?? '';
      const note = audioGroup?.querySelector('.srow-note')?.textContent?.trim() ?? '';
      const disabled = row?.hasAttribute('disabled') || row?.getAttribute('aria-disabled') === 'true';
      return { sv, note, disabled };
    });
    console.log('  split audio row:', JSON.stringify(audio));
    check('3a. split: the audio row reads "Default (from source)"', audio.sv === 'Default (from source)', `sv="${audio.sv}"`);
    check('3b. split: the audio row is NOT clickable (disabled)', audio.disabled);
    check('3c. split: the note explains the per-language rule', audio.note.includes('one URL per language'));
    // Close the settings sheet, then switch to hls (engine exposes tracks).
    await page.click('.glass-sheet .sheet-close');
    await page.waitForTimeout(120);
    await page.evaluate(() => window.updateControlsProps({ audioTracks: [{ id: 0, name: 'English' }, { id: 1, name: 'Hindi' }, { id: 2, name: 'Japanese' }], selectedAudioTrack: 0 }));
    await page.waitForTimeout(100);
    await page.click('.controls .ib.gear');
    await page.waitForTimeout(140);
    audio = await page.evaluate(() => {
      const sheet = document.querySelector('.glass-sheet.right');
      const audioGroup = sheet ? [...sheet.querySelectorAll('.sgroup')].find((g) => g.querySelector('.sgroup-title')?.textContent?.includes('Audio')) : null;
      const row = audioGroup?.querySelector('.srow');
      const sv = row?.querySelector('.sv')?.textContent?.trim() ?? '';
      const note = audioGroup?.querySelector('.srow-note')?.textContent?.trim() ?? '';
      const disabled = row?.hasAttribute('disabled') || row?.getAttribute('aria-disabled') === 'true';
      return { sv, note, disabled };
    });
    console.log('  hls audio row:', JSON.stringify(audio));
    check('3d. hls: the audio row shows the REAL current track (English)', audio.sv === 'English', `sv="${audio.sv}"`);
    check('3e. hls: the audio row IS clickable (not disabled)', !audio.disabled);
    check('3f. hls: the note explains the multi-audio rule', audio.note.includes('multiple audio tracks'));
    // Part 7 — the audio row is an InlinePicker: click to OPEN, step the
    // highlight to the next track (click the faded next line), then commit it
    // (click the centred cur line). The picker shows prev/cur/next.
    await page.click('.glass-sheet .inline-picker .srow[aria-label^="Audio track"]');
    await page.waitForTimeout(120);
    await page.click('.glass-sheet .inline-picker .wheel .wheel-line.faded:last-of-type');
    await page.waitForTimeout(80);
    await page.click('.glass-sheet .inline-picker .wheel .wheel-line.cur');
    await page.waitForTimeout(120);
    audio = await page.evaluate(() => {
      const sheet = document.querySelector('.glass-sheet.right');
      const audioGroup = sheet ? [...sheet.querySelectorAll('.sgroup')].find((g) => g.querySelector('.sgroup-title')?.textContent?.includes('Audio')) : null;
      return { sv: audioGroup?.querySelector('.srow .sv')?.textContent?.trim() ?? '' };
    });
    check('3g. hls: selecting the next track via the InlinePicker wheel (Hindi)', audio.sv === 'Hindi', `sv="${audio.sv}"`);
    await page.close();
  }

  // =========================================================================
  // §4 — SETTINGS: no Quality row; server sheet: Quality column.
  // =========================================================================
  console.log('\n§4 — settings: no Quality row; server sheet: Quality column');
  {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.goto(`${base}/index.html`, { waitUntil: 'networkidle' });
    await page.evaluate(({ items, srvs }) => window.mountControls({ sourceOptions: items, activeSourceId: items[0].id, servers: srvs, selectedServer: srvs[0].url }), { items: sourceOptions, srvs: splitServers });
    await page.waitForTimeout(100);
    // Settings sheet: no Quality group.
    await page.click('.controls .ib.gear');
    await page.waitForTimeout(140);
    const settings = await page.evaluate(() => {
      const sheet = document.querySelector('.glass-sheet.right');
      const groups = sheet ? [...sheet.querySelectorAll('.sgroup-title')].map((el) => el.textContent?.trim() ?? '') : [];
      return { hasQuality: groups.some((g) => g.includes('Quality')), groups };
    });
    check('4a. the settings sheet has NO Quality row/group', !settings.hasQuality, `groups=${settings.groups.join('|')}`);
    await page.click('.glass-sheet .sheet-close');
    await page.waitForTimeout(120);
    // Server sheet: the Quality column exists.
    await page.click('.controls .server-pill');
    await page.waitForTimeout(140);
    const server = await page.evaluate(() => {
      const sheet = document.querySelector('.glass-sheet.left');
      const cols = sheet ? [...sheet.querySelectorAll('.col-title')].map((el) => el.textContent?.trim() ?? '') : [];
      return { hasQualityColumn: cols.some((c) => c === 'Quality'), cols };
    });
    check('4b. the server sheet carries the Quality column', server.hasQualityColumn, `cols=${server.cols.join('|')}`);
    await page.close();
  }
} catch (error) {
  console.error('FATAL:', error);
  failed += 1;
} finally {
  await browser.close();
  server.close();
}
console.log(`\nplayer_v3_concept_dom_qa: ${passed} passed, ${failed} failed (of ${passed + failed})`);
if (failed > 0) process.exit(1);
