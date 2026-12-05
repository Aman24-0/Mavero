// Round 57 — deterministic Server sheet DOM QA. Mounts the REAL PlayerControls
// in headless Chromium, opens via the real chip, and proves fixed pixel sizing.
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
const servers = [
  { url: 'https://v1.example.com/m1.m3u8', label: 'Hindi', server: 'Vidsrc' },
  { url: 'https://v2.example.com/m2.m3u8', label: 'English', server: 'Vidsrc' },
  { url: 'https://v3.example.com/m3.m3u8', label: 'Auto', server: 'Vidstream' },
  { url: 'https://v4.example.com/m4.m3u8', label: 'Auto', server: 'Vidstream' },
  { url: 'https://v5.example.com/m5.m3u8', label: 'Auto', server: 'VidVelvet' },
  { url: 'https://v6.example.com/m6.m3u8', label: 'Auto', server: 'VidVelvet' },
  { url: 'https://v7.example.com/m7.m3u8', label: '1080p', server: 'VidFlix' },
  { url: 'https://v8.example.com/m8.m3u8', label: '720p', server: 'VidFlix' },
  { url: 'https://v9.example.com/m9.m3u8', label: 'Hindi', server: 'VidMovies' },
  { url: 'https://v10.example.com/m10.m3u8', label: 'English', server: 'VidMovies' },
  { url: 'https://v11.example.com/m11.m3u8', label: 'Tamil', server: 'VidMovies' },
  { url: 'https://v12.example.com/m12.m3u8', label: 'Auto', server: 'VidMovies' },
];
try {
  // 2026-12 v3 port: the server sheet is now THREE COLUMNS (Server | Source |
  // Quality) opened from the top-left SERVER PILL (the V2 .select-control.server
  // chip is retired). Mounts the REAL PlayerControls, opens via the pill, and
  // proves the three-column structure + the viewport fit + the empty state.
  const sourceOptions = [
    { id: 'src-vidcat', name: 'VidCat', status: 'active' },
    { id: 'src-vidfly', name: 'VidFly', status: 'active' },
    { id: 'src-vidblue', name: 'VidBlue', status: 'maintenance' },
    { id: 'src-vidtv', name: 'VidTV', status: 'active' },
  ];
  for (const { width, height, label } of [
    { width: 390, height: 844, label: 'portrait phone' },
    { width: 844, height: 390, label: 'landscape phone' },
  ]) {
    console.log(`\n§ v3 server sheet — ${label} (${width}×${height})`);
    const page = await browser.newPage({ viewport: { width, height } });
    await page.goto(`${base}/index.html`, { waitUntil: 'networkidle' });
    await page.evaluate(({ items, srvs }) => window.mountControls({ sourceOptions: items, activeSourceId: items[0].id, servers: srvs, selectedServer: srvs[0].url }), { items: sourceOptions, srvs: servers });
    await page.waitForTimeout(100);
    await page.click('.server-pill');
    await page.waitForTimeout(140);
    const m = await page.evaluate(() => {
      const sheet = document.querySelector('.glass-sheet');
      const cols = sheet ? [...sheet.querySelectorAll('.col')] : [];
      const titles = cols.map((c) => c.querySelector('.col-title')?.textContent?.trim() ?? '');
      const serverRows = sheet ? [...sheet.querySelectorAll('.col:nth-child(1) .row')] : [];
      const sourceRows = sheet ? [...sheet.querySelectorAll('.col:nth-child(2) .row')] : [];
      const qualityRows = sheet ? [...sheet.querySelectorAll('.col:nth-child(3) .row')] : [];
      const r = (el) => el?.getBoundingClientRect() ?? null;
      const sr = r(sheet);
      return {
        sheetPresent: Boolean(sheet), sheetHeight: sr?.height ?? -1, sheetBottom: sr?.bottom ?? -1,
        colCount: cols.length, titles,
        serverRows: serverRows.length, sourceRows: sourceRows.length, qualityRows: qualityRows.length,
        firstServerName: serverRows[0]?.querySelector('.rn')?.textContent?.trim() ?? '',
      };
    });
    console.log('  DOM metrics:', JSON.stringify(m));
    check(`${label}: the glass-sheet opens from the server pill`, m.sheetPresent, `sheet=${m.sheetPresent}`);
    check(`${label}: three columns render (Server | Source | Quality)`, m.colCount === 3 && m.titles.join('|') === 'Server|Source|Quality', `cols=${m.colCount} titles=${m.titles.join('|')}`);
    check(`${label}: SERVER column lists the ADAPTERS (unique servers[].server)`, m.serverRows === 5, `rows=${m.serverRows} expected=5 adapters (Vidsrc/Vidstream/VidVelvet/VidFlix/VidMovies)`);
    check(`${label}: SOURCE column lists the SELECTED adapter's entries (Vidsrc = 2)`, m.sourceRows === 2, `rows=${m.sourceRows} expected=2 (Vidsrc: Hindi + English)`);
    check(`${label}: QUALITY column lists the engine levels + Auto`, m.qualityRows === 4, `rows=${m.qualityRows} expected=4 (Auto+3)`);
    check(`${label}: the sheet fits the viewport`, m.sheetHeight <= height - 8 && m.sheetBottom <= height, `sheet=${m.sheetHeight}px bottom=${m.sheetBottom}px viewport=${height}px`);
    await page.close();
  }
  console.log('\n§ v3 server sheet — empty Source column');
  {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.goto(`${base}/index.html`, { waitUntil: 'networkidle' });
    await page.evaluate((items) => window.mountControls({ sourceOptions: items, activeSourceId: items[0].id, servers: [], selectedServer: '' }), sourceOptions);
    await page.waitForTimeout(100);
    await page.click('.server-pill');
    await page.waitForTimeout(140);
    const state = await page.evaluate(() => {
      const sheet = document.querySelector('.glass-sheet');
      const sourceCol = sheet?.querySelector('.col:nth-child(2)');
      const empty = sourceCol?.querySelector('.empty')?.textContent?.trim() ?? '';
      const qualityCol = sheet?.querySelector('.col:nth-child(3)');
      const qualityEmpty = qualityCol?.querySelector('.empty')?.textContent?.trim() ?? '';
      return { sourceEmpty: empty, qualityEmpty, serverRows: sheet?.querySelectorAll('.col:nth-child(1) .row').length ?? 0 };
    });
    console.log('  Empty-state metrics:', JSON.stringify(state));
    check('empty Source column: honest empty state renders', state.sourceEmpty === 'Single source — nothing to switch.', state.sourceEmpty);
    check('empty Source column: SERVER column shows the honest empty state (no adapters)', state.serverRows === 0, `rows=${state.serverRows}`);
    await page.close();
  }
} catch (error) {
  console.error('FATAL:', error);
  failed += 1;
} finally {
  await browser.close();
  server.close();
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
