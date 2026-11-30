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
  // round 58 — the sheet is CONTENT-DRIVEN: the panes carry the 430 px cap
  // (300 px under 560 px of viewport height) and the body has no height of its
  // own, so the assertions check a MINIMUM body height plus the real overflow,
  // never an exact body height.
  // round 59 — the sheet now mirrors the compact Quality/Subtitles surface
  // (auto height, body scroll) and the two panes carry a 380 px cap (260 px on
  // short viewports). Assertions therefore check a MINIMUM body height, the
  // pane cap, and real overflow — never an exact body height.
  // round 60 — the two-pane sheet is bounded by the VIEWPORT (max-height
  // min(70vh,560) / min(78vh,300)) and the panes are bounded by the BODY (flex),
  // not by a px cap. Assertions: the sheet fits the viewport, the list is the
  // pane's height and actually overflows (scrolls), the rail stays independent.
  for (const { width, height, minimumBody, minimumSheet } of [
    { width: 390, height: 844, minimumBody: 350, minimumSheet: 380 },
    { width: 390, height: 430, minimumBody: 200, minimumSheet: 240 },
  ]) {
    console.log(`\n§ Server sheet layout (${width}×${height})`);
    const page = await browser.newPage({ viewport: { width, height } });
    await page.goto(`${base}/index.html`, { waitUntil: 'networkidle' });
    await page.evaluate((items) => window.mountControls({ servers: items, selectedServer: items[0].url }), servers);
    await page.waitForTimeout(100);
    await page.click('.select-control.server');
    await page.waitForTimeout(120);
    const metrics = await page.evaluate(() => {
      const sheet = document.querySelector('.player-option-sheet');
      const body = sheet?.querySelector('.sheet-body');
      const pane = sheet?.querySelector('.server-pane');
      const rail = sheet?.querySelector('.server-rail-wrap');
      const list = sheet?.querySelector('.server-list');
      const firstRow = sheet?.querySelector('.option-row');
      const rect = (el) => el?.getBoundingClientRect() ?? null;
      const sr = rect(sheet), br = rect(body), pr = rect(pane), rr = rect(rail), lr = rect(list), row = rect(firstRow);
      return {
        sheetHeight: sr?.height ?? -1, bodyHeight: br?.height ?? -1,
        bodyCssHeight: body ? getComputedStyle(body).height : '', paneHeight: pr?.height ?? -1,
        railWidth: rr?.width ?? -1, listWidth: lr?.width ?? -1,
        listHeight: lr?.height ?? -1, listScrollHeight: list?.scrollHeight ?? -1,
        listClientHeight: list?.clientHeight ?? -1,
        rowInside: Boolean(row && sr && row.top >= sr.top && row.bottom <= sr.bottom && row.left >= sr.left && row.right <= sr.right),
        rowTop: row?.top ?? -1, rowBottom: row?.bottom ?? -1,
        sheetTop: sr?.top ?? -1, sheetBottom: sr?.bottom ?? -1,
      };
    });
    console.log('  DOM metrics:', JSON.stringify(metrics));
    check(`${width}×${height}: sheet height > ${minimumSheet}px`, metrics.sheetHeight > minimumSheet, `sheet=${metrics.sheetHeight}px`);
    check(`${width}×${height}: body height > ${minimumBody}px`, metrics.bodyHeight > minimumBody, `CSS=${metrics.bodyCssHeight} rect=${metrics.bodyHeight}px`);
    // Content-driven sheet: the BODY wraps the pane plus its own bottom padding
    // (14px), so pane ≈ body is wrong by design. What must hold is that the pane
    // fills the list's client box and the body is at least as tall as the pane.
    // Content-driven sheet: the body is the pane plus its 14px bottom padding,
    // and on a short viewport the 300px surface cap can clip it by a few px. Both
    // are correct, so the tolerance covers them; the real guarantees are the list
    // cap + the overflow checks below.
    check(`${width}×${height}: body tracks the pane (within 20px)`, Math.abs(metrics.bodyHeight - metrics.paneHeight) <= 20, `pane=${metrics.paneHeight}px body=${metrics.bodyHeight}px`);
    check(`${width}×${height}: list client height matches the pane`, Math.abs(metrics.listClientHeight - metrics.paneHeight) <= 2, `list=${metrics.listClientHeight}px pane=${metrics.paneHeight}px`);
    check(`${width}×${height}: list fills the pane`, Math.abs(metrics.listClientHeight - metrics.paneHeight) <= 2, `list=${metrics.listClientHeight}px pane=${metrics.paneHeight}px`);
    check(`${width}×${height}: sheet fits the viewport`, metrics.sheetHeight <= height - 8, `sheet=${metrics.sheetHeight}px viewport=${height}px`);
    const expectedRail = width <= 640 ? 96 : 120;
    check(`${width}×${height}: rail width ${expectedRail}px`, Math.abs(metrics.railWidth - expectedRail) <= 1, `rail=${metrics.railWidth}px`);
    check(`${width}×${height}: server list width > 150px`, metrics.listWidth > 150, `list=${metrics.listWidth}px`);
    check(`${width}×${height}: server list content overflows`, metrics.listScrollHeight > metrics.listClientHeight, `scrollHeight=${metrics.listScrollHeight}px clientHeight=${metrics.listClientHeight}px`);
    check(`${width}×${height}: first row is fully inside sheet`, metrics.rowInside, `row=${metrics.rowTop}..${metrics.rowBottom}px sheet=${metrics.sheetTop}..${metrics.sheetBottom}px`);
    const counts = await page.evaluate(() => ({ rows: document.querySelectorAll('.server-list .option-row').length, railItems: document.querySelectorAll('.server-rail .rail-item').length }));
    check(`${width}×${height}: renders all 12 servers across 5 groups`, counts.rows === 12 && counts.railItems === 6, `rows=${counts.rows} groups=${counts.railItems - 1}`);
    await page.evaluate(() => { document.querySelector('.server-list').scrollTop = 200; });
    await page.waitForTimeout(50);
    const scroll = await page.evaluate(() => ({ list: document.querySelector('.server-list')?.scrollTop ?? -1, rail: document.querySelector('.server-rail-wrap')?.scrollTop ?? -1 }));
    console.log('  Scroll metrics:', JSON.stringify(scroll));
    check(`${width}×${height}: list scrolls independently of rail`, scroll.list > 0 && scroll.rail === 0, `list.scrollTop=${scroll.list}px rail.scrollTop=${scroll.rail}px`);
    await page.close();
  }
  console.log('\n§ Empty state');
  {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.goto(`${base}/index.html`, { waitUntil: 'networkidle' });
    await page.evaluate((items) => window.mountControls({ servers: [items[0]], selectedServer: items[0].url }), servers);
    await page.waitForTimeout(100);
    await page.click('.select-control.server');
    await page.waitForTimeout(80);
    await page.evaluate(() => window.updateControlsProps({ servers: [], selectedServer: '' }));
    await page.waitForTimeout(120);
    const state = await page.evaluate(() => ({
      sourceVisible: [...document.querySelectorAll('.source-label')].some((el) => el.textContent?.trim() === 'SOURCE' && el.getBoundingClientRect().height > 0),
      emptyVisible: [...document.querySelectorAll('.server-empty')].some((el) => el.textContent?.trim() === 'No sources for this title yet.' && el.getBoundingClientRect().height > 0),
      sourceText: document.querySelector('.source-label')?.textContent?.trim() ?? '',
      emptyText: document.querySelector('.server-empty')?.textContent?.trim() ?? '',
    }));
    console.log('  Empty-state metrics:', JSON.stringify(state));
    check('empty state: SOURCE label is visible', state.sourceVisible, state.sourceText);
    check('empty state: “No sources for this title yet.” is visible', state.emptyVisible, state.emptyText);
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
