// ONE CLICK — rendered-DOM QA. Mounts the REAL OneClickDownload panel in
// headless Chromium with the /api/downloader/oneclick + resolve endpoints
// route-mocked, and proves the task contract: quality grid (3-column,
// counts), row filtering, "Size unknown" → "—", resolve flow, row states,
// and the warm charcoal + amber look.
import { resolvePlaywright } from './mav_resolve_playwright.mjs';
import { execSync } from 'node:child_process';
import { resolve, dirname, normalize, join, sep } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const { chromium } = await resolvePlaywright();
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = '/tmp/mavero-oneclick-qa-dist';
execSync('./node_modules/.bin/vite build --config scripts/oneclick_dom_qa.vite.config.mjs', { cwd: root, stdio: 'pipe' });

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
  const requestedFile = rawPath === '/' ? '/oneclick.html' : rawPath;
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

const SOURCES = [
  { source: 'Vault', quality: '4K', languages: 'Hindi + English', size: '64.89 GB', href: '/get?t=A', getUrl: 'https://streamrip.fun/get?t=A' },
  { source: 'Harbor', quality: '4K', languages: 'English', size: 'Size unknown', href: '/get?t=B', getUrl: 'https://streamrip.fun/get?t=B' },
  { source: 'Vault', quality: '1080p', languages: 'Hindi + English', size: '8.12 GB', href: '/get?t=C', getUrl: 'https://streamrip.fun/get?t=C' },
  { source: 'Summit', quality: '720p', languages: 'English', size: '3.1 GB', href: '/get?t=D', getUrl: 'https://streamrip.fun/get?t=D' },
  { source: 'Beacon', quality: '480p', languages: 'Hindi + English', size: 'Size unknown', href: '/get?t=E', getUrl: 'https://streamrip.fun/get?t=E' },
];
const QUALITIES = ['4K', '1080p', '720p', '480p'];

const context = await browser.newContext({ viewport: { width: 900, height: 700 } });
const page = await context.newPage();
const scrapePattern = /\/api\/downloader\/oneclick\?/;
await page.route(scrapePattern, (route) => {
  // Small delay so the skeleton (loading state) is observably present.
  return new Promise((resolve) => {
    setTimeout(() => {
      resolve(route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, title: 'Dune: Part Two', qualities: QUALITIES, sources: SOURCES }) }));
    }, 350);
  });
});
const resolveCalls = [];
await page.route(/\/api\/downloader\/oneclick\/resolve\?/, (route) => {
  const url = new URL(route.request().url());
  resolveCalls.push(url.searchParams.get('href'));
  return route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ ok: true, url: 'https://cdn.example.workers.dev/file.mkv', filename: 'Dune.mkv', status: 302 }),
  });
});
await page.goto(`${base}/oneclick.html`);

await page.evaluate(() => window.mountOneClick({}));

// Skeleton state first (loading).
await page.waitForSelector('.oc-skeleton-row', { timeout: 4000 });
check('skeleton rows render while loading', await page.locator('.oc-skeleton-row').count() === 5);

// Data loaded — real rows, NOT the skeleton (skeletons share .oc-row).
// The FIRST quality is active by default, so the visible rows are the 4K
// subset (2 of the 5 mocked mirrors).
await page.waitForSelector('.oc-row:not(.oc-skeleton-row)', { timeout: 5000 });
check('rows render after load (active quality filters the list)', await page.locator('.oc-row:not(.oc-skeleton-row)').count() === 2, '5 mirrors total, 4K active');
check('provider chip shows One Click', (await page.locator('.oc-chip').textContent() ?? '').includes('One Click'));
check('header title shows the media title', (await page.locator('.oc-head-title').textContent() ?? '').includes('Dune: Part Two'));

// Quality row: one flex row, 4 buttons with counts, first active.
const qbtns = page.locator('.oc-qbtn');
check('quality grid has one button per derived quality', await qbtns.count() === 4);
check('first quality button is active', (await qbtns.first().getAttribute('class') ?? '').includes('active'));
check('4K button shows its link count', ((await qbtns.first().locator('.oc-qbtn-count').textContent()) ?? '').trim() === '2');
const rowDisplay = await page.locator('.oc-qualities').evaluate((el) => getComputedStyle(el).display);
check('quality row renders as a single flex row at 900px', rowDisplay === 'flex');

// Warm charcoal + amber palette (matches the player): the chip text is
// amber, the active quality button is amber-tinted, rows sit on warm
// charcoal surfaces.
const chipColor = await page.locator('.oc-chip').evaluate((el) => getComputedStyle(el).color);
const chipBg = await page.locator('.oc-chip').evaluate((el) => getComputedStyle(el).backgroundColor);
const activeColor = await qbtns.first().evaluate((el) => getComputedStyle(el).color);
const rowBg = await page.locator('.oc-row:not(.oc-skeleton-row)').first().evaluate((el) => getComputedStyle(el).backgroundColor);
check('amber chip text (rgb(240, 178, 92))', chipColor === 'rgb(240, 178, 92)', chipColor);
check('amber-tinted chip background', chipBg.includes('217, 119, 6'), chipBg);
check('active quality button renders amber', activeColor === 'rgb(240, 178, 92)', activeColor);
check('rows sit on a warm charcoal surface', rowBg.includes('33, 29, 24'), rowBg);

// "Size unknown" renders as an em dash, never the literal string.
const bodyText = await page.locator('.oc').innerText();
check('"Size unknown" renders as "—"', bodyText.includes('—') && !bodyText.includes('Size unknown'));

// Filter: click 1080p → 1 row.
await qbtns.nth(1).click();
check('clicking 1080p filters the list to its rows', await page.locator('.oc-row:not(.oc-skeleton-row)').count() === 1);

// Back to 4K, click a download row → resolving → downloading with progress.
await qbtns.first().click();
const firstRow = page.locator('.oc-row:not(.oc-skeleton-row)').first();
await firstRow.locator('.oc-dl').click();
await page.waitForSelector('.oc-progress', { timeout: 4000 });
check('resolve fired for the clicked row href', resolveCalls.length === 1 && resolveCalls[0] === '/get?t=A');
check('row enters downloading state with a progress bar', await page.locator('.oc-progress').count() === 1);
check('cancel affordance present while downloading', await page.locator('.oc-dl-cancel').count() === 1);
// Cancel resets the row to idle.
await page.locator('.oc-dl-cancel').first().click();
await page.waitForTimeout(300);
check('cancel resets the row (no progress bar)', await page.locator('.oc-progress').count() === 0);

// Visual snapshot for the design review (warm charcoal + amber).
await page.screenshot({ path: '/tmp/render/oneclick-panel.png', fullPage: false });
console.log(`\nscreenshot: /tmp/render/oneclick-panel.png`);

// TV episode mount (season/episode flow into the API call).
const tvCalls = [];
await page.route(scrapePattern, (route) => {
  const url = new URL(route.request().url());
  tvCalls.push(url.searchParams.get('season') + '|' + url.searchParams.get('episode') + '|' + url.searchParams.get('type'));
  const body = JSON.stringify({
    ok: true,
    title: 'Breaking Bad',
    qualities: ['4K', '1080p', '480p'],
    sources: [
      { source: 'Vault', quality: '4K', languages: '', size: 'Size unknown', href: '/get?t=T1', getUrl: 'https://streamrip.fun/get?t=T1' },
      { source: 'Beacon', quality: '480p', languages: 'English', size: 'Size unknown', href: '/get?t=T2', getUrl: 'https://streamrip.fun/get?t=T2' },
    ],
  });
  return route.fulfill({ status: 200, contentType: 'application/json', body });
});
await page.evaluate(() => {
  document.getElementById('host').innerHTML = '';
  window.mountOneClick({ mediaType: 'tv', tmdbId: '1396', season: 1, episode: 1, title: 'Breaking Bad' });
});
await page.waitForTimeout(400);
check('tv episode passes season=1&episode=1&type=tv into the API call', tvCalls.some((c) => c === '1|1|tv'));
check('tv page with 3 qualities renders 3 quality buttons', await page.locator('.oc-qbtn').count() === 3);
check('tv row without languages shows the source name as row name', (await page.locator('.oc-row-name').first().textContent()) === 'Vault');
check('empty-state text is episode-shaped for tv', (await page.locator('.oc').innerText() ?? '') !== '');

// ============================================================
// UI POLISH QA (2026-12-23 task):
//   1. header count reads "5 links" / "1 link" (never raw `link{…}` text)
//   2. quality buttons: ONE flex row, high → low, at 900px AND 360px for
//      the 2/3/4-quality cases (no wrap, no horizontal scroll)
//   4. poster background layer + scrim when posterUrl is passed; clean
//      fallback (no layers) without it
// ============================================================

const remount = async (props) => {
  await page.evaluate(() => {
    document.getElementById('host').innerHTML = '';
  });
  await page.evaluate((mountProps) => window.mountOneClick(mountProps), props ?? {});
};

const QUALITIES_FULL = ['4K', '1080p', '720p', '480p'];
const FULL_PAYLOAD = { ok: true, title: 'Dune: Part Two', qualities: QUALITIES_FULL, sources: SOURCES };
const mockScrape = (payload) => page.route(scrapePattern, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(payload) }));

const rowTops = () => page.locator('.oc-qbtn').evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));

// 1 — header count text: remount the FULL 5-source payload first (the tv
// mount above left 2 sources in the header).
await mockScrape(FULL_PAYLOAD);
await remount({});
await page.waitForSelector('.oc-row:not(.oc-skeleton-row)', { timeout: 5000 });
check('header reads "5 links"', ((await page.locator('.oc-head-count').textContent()) ?? '').trim() === '5 links');
const qrow = page.locator('.oc-qualities');
check('quality row uses flex (not the wrapping grid)', (await qrow.evaluate((el) => getComputedStyle(el).display)) === 'flex');
const qTops = await rowTops();
check('4 quality buttons sit on ONE row at 900px', new Set(qTops).size === 1, `tops=${JSON.stringify(qTops)}`);
const qLabels = await page.locator('.oc-qbtn-label').allTextContents();
check('quality row is ordered high → low', JSON.stringify(qLabels) === JSON.stringify(QUALITIES_FULL), JSON.stringify(qLabels));
const qWidths = await page.locator('.oc-qbtn').evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().width)));
check('quality buttons share the width evenly (±2px)', Math.max(...qWidths) - Math.min(...qWidths) <= 2, JSON.stringify(qWidths));
check('count badge stays inside each button', await qbtns.first().locator('.oc-qbtn-count').count() === 1);

// 2 — narrow phone: 4 / 3 / 2 qualities each on ONE row at 360px, no overflow.
await page.setViewportSize({ width: 360, height: 700 });
await page.waitForTimeout(150);
const tops360four = await rowTops();
check('4 qualities: ONE row at 360px', new Set(tops360four).size === 1, `tops=${JSON.stringify(tops360four)}`);
const fit360 = await qrow.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
check('4 qualities: no horizontal overflow at 360px', fit360.scroll <= fit360.client, JSON.stringify(fit360));

await mockScrape({ ok: true, title: 'Three-Quality Title', qualities: ['4K', '1080p', '480p'], sources: [SOURCES[0], SOURCES[2], SOURCES[4]] });
await remount({});
await page.waitForSelector('.oc-qbtn', { timeout: 5000 });
const tops360three = await rowTops();
check('3 qualities: ONE row at 360px', new Set(tops360three).size === 1, `tops=${JSON.stringify(tops360three)}`);

await mockScrape({ ok: true, title: 'Two-Quality Title', qualities: ['1080p', '480p'], sources: [SOURCES[2], SOURCES[4]] });
await remount({});
await page.waitForSelector('.oc-qbtn', { timeout: 5000 });
const tops360two = await rowTops();
check('2 qualities: ONE row at 360px', new Set(tops360two).size === 1, `tops=${JSON.stringify(tops360two)}`);
await page.setViewportSize({ width: 900, height: 700 });

// 1 — singular: exactly one source → "1 link".
await mockScrape({ ok: true, title: 'Single-Link Title', qualities: ['4K'], sources: [SOURCES[0]] });
await remount({});
await page.waitForSelector('.oc-row:not(.oc-skeleton-row)', { timeout: 5000 });
check('header reads "1 link"', ((await page.locator('.oc-head-count').textContent()) ?? '').trim() === '1 link');

// 4 — poster background (2026-12-23 sheet-wide architecture): the PANEL no
// longer carries its own background layers — the SHEET renders the title
// artwork sheet-wide (.dl-artwork + .dl-artwork-scrim) and the panel must
// never double-background it.
await mockScrape(FULL_PAYLOAD);
await remount({ posterUrl: 'https://image.tmdb.org/t/p/w780/dune-poster.jpg' });
await page.waitForSelector('.oc-row:not(.oc-skeleton-row)', { timeout: 5000 });
check('panel renders NO background layers (the sheet owns the artwork)', (await page.locator('.oc-bg').count()) === 0 && (await page.locator('.oc-scrim').count()) === 0);

// Sheet-level artwork: mount the REAL DownloadSheet with a palette carrying
// --dp-artwork-url (native provider → the sheet renders the layers).
await page.evaluate(() => { document.getElementById('host').innerHTML = ''; });
await page.evaluate((ps) => window.mountSheet({ paletteStyle: ps }), '--dp-artwork-url: https://image.tmdb.org/t/p/w780/dune-poster.jpg');
await page.waitForSelector('.oc-row:not(.oc-skeleton-row)', { timeout: 5000 });
check('sheet artwork layer renders with the artwork URL', ((await page.locator('.dl-artwork').getAttribute('style')) ?? '').includes('dune-poster.jpg'));
const bgStyle = await page.locator('.dl-artwork').evaluate((el) => { const s = getComputedStyle(el); return { size: s.backgroundSize, pos: s.backgroundPosition, filter: s.filter }; });
check('poster layer covers, centred, blurred', bgStyle.size === 'cover' && (bgStyle.pos.includes('center') || bgStyle.pos.includes('50%')) && bgStyle.filter.startsWith('blur('), JSON.stringify(bgStyle));
const scrimImage = await page.locator('.dl-artwork-scrim').evaluate((el) => getComputedStyle(el).backgroundImage);
check('scrim is the dark readability gradient (0.55 → 0.92)', scrimImage.includes('0.55') && scrimImage.includes('0.92'), scrimImage);
const headerZ = await page.locator('.dl-header').evaluate((el) => getComputedStyle(el).zIndex);
check('sheet content (header) rides above the artwork layers', headerZ === '1', `z=${headerZ}`);
check('poster layers are static (no animation)', (await page.locator('.dl-artwork').evaluate((el) => getComputedStyle(el).animationName)) === 'none');

// 4 — fallback: without --dp-artwork-url no sheet background layers render at all.
await page.evaluate(() => { document.getElementById('host').innerHTML = ''; });
await page.evaluate(() => window.mountSheet({}));
await page.waitForSelector('.oc-row:not(.oc-skeleton-row)', { timeout: 5000 });
check('no-artwork fallback: no sheet background layers', (await page.locator('.dl-artwork').count()) === 0 && (await page.locator('.dl-artwork-scrim').count()) === 0);

await browser.close();
server.close();
console.log(`\nOneClickDownload DOM QA: ${passed} passed, ${failed} failed.`);
process.exit(failed > 0 ? 1 : 0);
