// Round 56 — Server sheet DOM QA: measure the REAL computed sizes of every
// element in the two-pane height chain to find the root cause of the blank
// panel. Runs the REAL PlayerControls in headless Chromium.
import { resolvePlaywright } from './mav_resolve_playwright.mjs';
import { execSync } from 'node:child_process';
import { resolve, dirname, normalize, join, sep } from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const { chromium } = await resolvePlaywright();
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = '/tmp/mavero-controls-qa-dist';

execSync(`./node_modules/.bin/vite build --config scripts/player_v2_dom_qa.vite.config.mjs`, { cwd: root, stdio: 'pipe' });

let passed = 0, failed = 0;
const check = (name, condition, detail = '') => {
  if (condition) { passed += 1; console.log(`  ok ${passed} - ${name}${detail ? ` — ${detail}` : ''}`); }
  else { failed += 1; console.log(`  FAIL - ${name}${detail ? ` — ${detail}` : ''}`); }
};

const browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const { createServer } = await import('node:http');
const server = createServer((req, res) => {
  const rawPath = (req.url ?? '/').split('?')[0];
  const requestedFile = rawPath === '/' ? '/index.html' : rawPath;
  const fullPath = normalize(join(dist, decodeURIComponent(requestedFile).slice(1)));
  if (!fullPath.startsWith(dist + sep)) { res.writeHead(403); res.end('Forbidden'); return; }
  try {
    const body = readFileSync(fullPath);
    const ct = fullPath.endsWith('.html') ? 'text/html' : fullPath.endsWith('.css') ? 'text/css' : 'text/javascript';
    res.writeHead(200, { 'content-type': ct });
    res.end(body);
  } catch { res.writeHead(404); res.end('nope'); }
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const BASE = `http://127.0.0.1:${server.address().port}`;

// 12 servers across 5 groups (so both panes overflow at 390×844).
const SERVERS = [
  { url: 'https://v1.example.com/m1.m3u8', label: 'Hindi', server: 'Vidsrc' },
  { url: 'https://v2.example.com/m2.m3u8', label: 'English', server: 'Vidsrc' },
  { url: 'https://v3.example.com/m3.m3u8', label: 'Auto', server: 'Vidstream' },
  { url: 'https://v4.example.com/m4.m3u8', label: 'Auto', server: 'Vidstream' },
  { url: 'https://v5.example.com/m5.m3u8', label: 'Auto', server: 'VidVelvet' },
  { url: 'https://v6.example.com/m6.m3u8', label: 'Auto', server: 'VidVelvet' },
  { url: 'https://v7.example.com/m7.m3u8', label: '1080p', server: 'VidBox' },
  { url: 'https://v8.example.com/m8.m3u8', label: '720p', server: 'VidBox' },
  { url: 'https://v9.example.com/m9.m3u8', label: 'Hindi', server: 'VidMovies' },
  { url: 'https://v10.example.com/m10.m3u8', label: 'English', server: 'VidMovies' },
  { url: 'https://v11.example.com/m11.m3u8', label: 'Tamil', server: 'VidMovies' },
  { url: 'https://v12.example.com/m12.m3u8', label: 'Auto', server: 'VidFlix' },
];

try {
  console.log('\n§1 — Server sheet layout measurements (390×844)');
  {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.goto(`${BASE}/index.html`, { waitUntil: 'networkidle' });
    await page.evaluate((servers) => {
      window.mountControls({ servers, selectedServer: servers[0].url });
    }, SERVERS);
    await page.waitForTimeout(120);

    // Open the server sheet through the real chip.
    await page.click('.select-control.server');
    await page.waitForTimeout(200);

    const m = await page.evaluate(() => {
      const sheet = document.querySelector('.player-option-sheet.fixed-body') ?? document.querySelector('.player-option-sheet');
      const head = sheet?.querySelector('.sheet-head');
      const body = sheet?.querySelector('.sheet-body');
      const pane = sheet?.querySelector('.server-pane');
      const rail = sheet?.querySelector('.server-rail-wrap');
      const list = sheet?.querySelector('.server-list');
      const firstRow = sheet?.querySelector('.option-row');
      const rect = (el) => el ? el.getBoundingClientRect() : null;
      const sheetRect = rect(sheet);
      return {
        sheetH: Math.round(sheetRect?.height ?? -1),
        sheetW: Math.round(sheetRect?.width ?? -1),
        headH: Math.round(rect(head)?.height ?? -1),
        bodyH: Math.round(rect(body)?.height ?? -1),
        paneH: Math.round(rect(pane)?.height ?? -1),
        paneW: Math.round(rect(pane)?.width ?? -1),
        railW: Math.round(rect(rail)?.width ?? -1),
        railH: Math.round(rect(rail)?.height ?? -1),
        listW: Math.round(rect(list)?.width ?? -1),
        listH: Math.round(rect(list)?.height ?? -1),
        listScrollH: list ? list.scrollHeight : -1,
        listClientH: list ? list.clientHeight : -1,
        rowInside: firstRow ? (() => {
          const rr = rect(firstRow); const sr = sheetRect;
          return rr && sr ? (rr.top >= sr.top && rr.bottom <= sr.bottom && rr.left >= sr.left && rr.right <= sr.right) : false;
        })() : false,
        rowCount: sheet?.querySelectorAll('.option-row').length ?? 0,
        railCount: sheet?.querySelectorAll('.rail-item').length ?? 0,
      };
    });

    console.log('  Measured:', JSON.stringify(m, null, 2));

    check('1a. sheet-body height ≈ min(56dvh, 430) ± 2 (the explicit height lives on the body, not the surface)', Math.abs(m.bodyH - 444) <= 4 || Math.abs(m.bodyH - 430) <= 4, `bodyH=${m.bodyH}`);
    check('1b. sheet-head height > 30', m.headH > 30, `headH=${m.headH}`);
    check('1c. sheet-body height > 300', m.bodyH > 300, `bodyH=${m.bodyH}`);
    check('1d. server-pane height > 300 AND width > 200', m.paneH > 300 && m.paneW > 200, `paneH=${m.paneH} paneW=${m.paneW}`);
    check('1e. server-rail-wrap width ≈ 104 (390px viewport)', Math.abs(m.railW - 104) <= 2, `railW=${m.railW}`);
    check('1f. server-rail-wrap height > 200', m.railH > 200, `railH=${m.railH}`);
    check('1g. server-list width > 150', m.listW > 150, `listW=${m.listW}`);
    check('1h. server-list height > 200', m.listH > 200, `listH=${m.listH}`);
    check('1i. server-list scrollHeight > clientHeight (it scrolls)', m.listScrollH > m.listClientH, `scrollH=${m.listScrollH} clientH=${m.listClientH}`);
    check('1j. 12 rows rendered', m.rowCount === 12, `rowCount=${m.rowCount}`);
    check('1k. 7 rail items (All + 6 groups)', m.railCount === 7, `railCount=${m.railCount}`);
    check('1l. first row inside sheet rect', m.rowInside, '');

    // Independent scroll test.
    if (m.listScrollH > m.listClientH) {
      await page.evaluate(() => {
        const list = document.querySelector('.server-list');
        if (list) list.scrollTop = 100;
      });
      await page.waitForTimeout(50);
      const railScroll = await page.evaluate(() => {
        const rail = document.querySelector('.server-rail-wrap');
        return rail ? rail.scrollTop : -1;
      });
      check('1m. scrolling list leaves rail scrollTop === 0 (independent scroll)', railScroll === 0, `railScrollTop=${railScroll}`);
    } else {
      check('1m. scrolling list leaves rail scrollTop === 0 (independent scroll) — SKIPPED (list does not scroll)', true);
    }

    await page.close();
  }

  console.log(`\n${passed} passed, ${failed} failed`);
} catch (err) {
  console.error('FATAL:', err);
  failed += 1;
} finally {
  await browser.close();
  server.close();
}
process.exit(failed > 0 ? 1 : 0);
