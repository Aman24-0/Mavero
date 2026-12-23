// DOWNLOAD SHEET — provider dropdown stacking / paint-order QA.
//
// Mounts the REAL DownloadSheet in headless Chromium with a native provider
// (One Click) active and the dropdown OPEN, then:
//   Step 1 (measure): reports the stacking-context chain from the menu up to
//     .dl-layer (every ancestor carrying z-index / position / transform /
//     filter / backdrop-filter / will-change / isolation / opacity < 1),
//     document.elementFromPoint() at the centre of a menu item, the menu's
//     computed background-color alpha, and saves screenshots to
//     docs/qa/downloadsheet-dropdown/.
//   Step 3 (prove): the same checks are ASSERTED — menu portaled outside
//     .dl-sheet, elementFromPoint returns the menu item, opaque background,
//     full menu visible (not clipped) incl. past the sheet's bottom edge,
//     inside the viewport at 360px, and close behaviour (outside-click /
//     Escape / item click / focus return) intact.
//
// Usage: node scripts/downloadsheet_dropdown_qa.mjs [before|after]
import { resolvePlaywright } from './mav_resolve_playwright.mjs';
import { execSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { resolve, dirname, join, normalize, sep } from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const TAG = (process.argv[2] ?? 'after').replace(/[^a-z0-9-]/gi, '');
const { chromium } = await resolvePlaywright();
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = '/tmp/mavero-dlsheet-qa-dist';
execSync('./node_modules/.bin/vite build --config scripts/downloadsheet_dropdown_qa.vite.config.mjs', { cwd: root, stdio: 'pipe' });

let passed = 0;
let failed = 0;
const check = (name, condition, detail = '') => {
  if (condition) { passed += 1; console.log(`  ok ${passed} - ${name}${detail ? ` — ${detail}` : ''}`); }
  else { failed += 1; console.log(`  FAIL - ${name}${detail ? ` — ${detail}` : ''}`); }
};

const SHOT_DIR = resolve(root, 'docs/qa/downloadsheet-dropdown');
mkdirSync(SHOT_DIR, { recursive: true });

const browser = await chromium.launch({
  ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
    : {}),
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});

const { createServer } = await import('node:http');
const POSTER_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="450"><rect width="300" height="450" fill="#5a3a1e"/><circle cx="150" cy="180" r="80" fill="#c98a3d"/></svg>`;
const server = createServer((req, res) => {
  const rawPath = (req.url ?? '/').split('?')[0];
  if (rawPath === '/poster.svg') {
    res.writeHead(200, { 'content-type': 'image/svg+xml' });
    res.end(POSTER_SVG);
    return;
  }
  const requestedFile = rawPath === '/' ? '/downloadsheet.html' : rawPath;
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
  { source: 'Harbor', quality: '4K', languages: 'English', size: '8.12 GB', href: '/get?t=B', getUrl: 'https://streamrip.fun/get?t=B' },
  { source: 'Vault', quality: '1080p', languages: 'Hindi + English', size: '8.12 GB', href: '/get?t=C', getUrl: 'https://streamrip.fun/get?t=C' },
  { source: 'Summit', quality: '720p', languages: 'English', size: '3.1 GB', href: '/get?t=D', getUrl: 'https://streamrip.fun/get?t=D' },
  { source: 'Beacon', quality: '480p', languages: 'Hindi + English', size: '2.05 GB', href: '/get?t=E', getUrl: 'https://streamrip.fun/get?t=E' },
];
const FULL_PAYLOAD = { ok: true, title: 'Dune: Part Two', qualities: ['4K', '1080p', '720p', '480p'], sources: SOURCES };

const context = await browser.newContext({ viewport: { width: 900, height: 700 } });
const page = await context.newPage();

// Any EXTERNAL request (provider iframe after a menu switch) resolves to a
// harmless HTML page — no real network in the QA run.
await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) =>
  route.fulfill({ status: 200, contentType: 'text/html', body: '<html><body>mock provider</body></html>' }));
// One Click scrape payload (quality buttons + link rows render in the body —
// the exact content the owner sees painting OVER the open menu).
await page.route(/\/api\/downloader\/oneclick\?/, (route) =>
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(FULL_PAYLOAD) }));

await page.goto(`${base}/downloadsheet.html`);

const PALETTE_STYLE = [
  '--dp-deep: hsl(215, 30%, 7%)',
  '--dp-deep-alt: hsl(32, 45%, 11.5%)',
  '--dp-surface: hsla(32, 45%, 32%, 0.1)',
  '--dp-accent: hsl(32, 80%, 60%)',
  '--dp-accent-soft: hsla(32, 80%, 60%, 0.12)',
  '--dp-accent-border: hsla(32, 80%, 62%, 0.3)',
  '--dp-glow: hsla(32, 80%, 55%, 0.22)',
  `--dp-artwork-url: ${base}/poster.svg`,
].join('; ');

// ----- Mount + open the dropdown over the native body -----
await page.evaluate((ps) => window.mountDownloadSheet({ paletteStyle: ps }), PALETTE_STYLE);
await page.waitForSelector('.oc-row:not(.oc-skeleton-row)', { timeout: 6000 });
check('sheet body renders the native provider panel (4 quality buttons)', (await page.locator('.oc-qbtn').count()) === 4);
await page.locator('.dl-dropdown-trigger').click();
await page.waitForSelector('.dl-dropdown-menu', { timeout: 3000 });
await page.waitForTimeout(300); // entry animation + rAF positioning

// ----- STEP 1: MEASURE (stacking chain / hit-test / alpha) -----
const m = await page.evaluate(() => {
  const menu = document.querySelector('.dl-dropdown-menu');
  if (!menu) return { present: false };
  const chain = [];
  let el = menu;
  while (el) {
    const cs = getComputedStyle(el);
    const reasons = [];
    if (cs.position !== 'static' && cs.zIndex !== 'auto') reasons.push(`z-index:${cs.zIndex} on ${cs.position}`);
    if (cs.transform !== 'none') reasons.push(`transform:${cs.transform}`);
    if (cs.filter !== 'none') reasons.push(`filter:${cs.filter}`);
    if (cs.backdropFilter && cs.backdropFilter !== 'none') reasons.push(`backdrop-filter:${cs.backdropFilter}`);
    if (cs.willChange && /transform|filter|opacity|paint|composite/i.test(cs.willChange)) reasons.push(`will-change:${cs.willChange}`);
    if (cs.isolation === 'isolate') reasons.push('isolation:isolate');
    if (parseFloat(cs.opacity) < 1) reasons.push(`opacity:${cs.opacity}`);
    const cls = String(el.className?.baseVal ?? el.className ?? '').trim().split(/\s+/).filter(Boolean).join('.');
    chain.push({ label: `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ''}`, stackingContext: reasons.length > 0, reasons, zIndex: cs.zIndex, position: cs.position });
    if (el.classList?.contains('dl-layer')) break;
    el = el.parentElement;
  }
  const mcs = getComputedStyle(menu);
  const item = menu.querySelector('.dl-dropdown-item');
  const r = item.getBoundingClientRect();
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  const rgba = mcs.backgroundColor.match(/rgba?\(([^)]+)\)/);
  const parts = rgba ? rgba[1].split(',').map((s) => parseFloat(s)) : [];
  const alpha = parts.length >= 4 ? parts[3] : 1;
  const mr = menu.getBoundingClientRect();
  const sheet = document.querySelector('.dl-sheet');
  const sr = sheet?.getBoundingClientRect();
  return {
    present: true,
    menu: { zIndex: mcs.zIndex, position: mcs.position, backgroundColor: mcs.backgroundColor, backgroundImage: mcs.backgroundImage, alpha },
    styleAttr: menu.getAttribute('style') ?? '',
    chain,
    hit: hit ? { tag: hit.tagName, cls: String(hit.className).slice(0, 90), isItem: hit === item, insideMenu: menu.contains(hit), insideBody: !!hit.closest('.dl-body'), insideSheet: !!hit.closest('.dl-sheet') } : null,
    deepAlt: getComputedStyle(menu).getPropertyValue('--dp-deep-alt').trim(),
    rect: { top: Math.round(mr.top), left: Math.round(mr.left), right: Math.round(mr.right), bottom: Math.round(mr.bottom), width: Math.round(mr.width), height: Math.round(mr.height) },
    sheetRect: sr ? { top: Math.round(sr.top), bottom: Math.round(sr.bottom) } : null,
    inLayer: !!menu.closest('.dl-layer') && !menu.closest('.dl-sheet'),
  };
});

console.log('\n--- STACKING CONTEXT CHAIN (menu → .dl-layer) ---');
for (const entry of m.chain) {
  console.log(`  ${entry.label}  z=${entry.zIndex} pos=${entry.position}${entry.stackingContext ? `  ⬅ SC: ${entry.reasons.join(', ')}` : ''}`);
}
console.log(`\nmenu computed: zIndex=${m.menu.zIndex} position=${m.menu.position}`);
console.log(`menu background-color=${m.menu.backgroundColor} (alpha=${m.menu.alpha})`);
console.log(`menu background-image=${m.menu.backgroundImage}`);
console.log(`--dp-deep-alt resolved = ${m.deepAlt}`);
console.log(`menu style attr = ${m.styleAttr}`);
console.log(`menu rect = ${JSON.stringify(m.rect)}`);
console.log(`elementFromPoint at menu item centre = ${m.hit ? JSON.stringify(m.hit) : 'null (nothing hit)'}`);

// ----- STEP 3 contract (all green AFTER the fix; before/after diff is the evidence) -----
console.log('\n--- CONTRACT CHECKS ---');
check('menu is portaled OUTSIDE .dl-sheet (child of .dl-layer, not header)', m.inLayer === true, `inLayer=${m.inLayer}`);
check('menu uses position: fixed in the top layer', m.menu.position === 'fixed', m.menu.position);
check('menu background alpha is 1 (opaque surface, token-independent)', m.menu.alpha === 1, `alpha=${m.menu.alpha} bg=${m.menu.backgroundColor}`);
check('elementFromPoint at menu item centre hits the menu item (or its content)', m.hit?.insideMenu === true, m.hit ? `${m.hit.tag}.${m.hit.cls} insideMenu=${m.hit.insideMenu}` : 'null');
check('no sheet body element hits above the open menu', m.hit?.insideBody !== true, m.hit ? `hit inside body=${m.hit.insideBody}` : 'null hit');
await page.screenshot({ path: `${SHOT_DIR}/${TAG}-menu-open-900.png` });
console.log(`screenshot: docs/qa/downloadsheet-dropdown/${TAG}-menu-open-900.png`);

// ----- Close behaviour (must not regress) -----
const trigger = page.locator('.dl-dropdown-trigger');
const ensureDropdownClosed = async () => {
  if ((await page.locator('.dl-dropdown-menu').count()) > 0) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(120);
  }
};

await page.keyboard.press('Escape');
await page.waitForTimeout(120);
check('Escape closes the dropdown', (await page.locator('.dl-dropdown-menu').count()) === 0);
check('Escape does NOT close the sheet', (await page.locator('.dl-sheet').count()) === 1);
check('aria-expanded=false after Escape', (await trigger.getAttribute('aria-expanded')) === 'false');
check('focus returns to the trigger after Escape', await page.evaluate(() =>
  document.activeElement instanceof HTMLElement && document.activeElement.classList.contains('dl-dropdown-trigger')));

await ensureDropdownClosed();
await trigger.click();
await page.waitForSelector('.dl-dropdown-menu', { timeout: 3000 });
await page.locator('#dl-sheet-title').click();
await page.waitForTimeout(120);
check('outside click (sheet title) closes the dropdown', (await page.locator('.dl-dropdown-menu').count()) === 0);

await ensureDropdownClosed();
await trigger.click();
await page.waitForSelector('.dl-dropdown-menu', { timeout: 3000 });
let itemClickError = '';
try {
  await page.locator('.dl-dropdown-item', { hasText: 'Multi_Links' }).click({ timeout: 2500 });
} catch (err) {
  itemClickError = String(err).split('\n').slice(0, 3).join(' | ');
}
check('menu item click lands on the item (no hit interception)', itemClickError === '', itemClickError.slice(0, 160));
await page.waitForTimeout(150);
check('menu item click switches the active provider', ((await trigger.textContent()) ?? '').includes('Multi_Links'), (await trigger.textContent()) ?? '');
check('menu item click closes the dropdown', (await page.locator('.dl-dropdown-menu').count()) === 0);
check('focus returns to the trigger after item click', await page.evaluate(() =>
  document.activeElement instanceof HTMLElement && document.activeElement.classList.contains('dl-dropdown-trigger')));

// Second Escape with the dropdown closed must close the sheet.
await ensureDropdownClosed();
await trigger.click();
await page.waitForSelector('.dl-dropdown-menu', { timeout: 3000 });
await page.keyboard.press('Escape');
await page.waitForTimeout(120);
await page.keyboard.press('Escape');
await page.waitForTimeout(120);
check('second Escape (dropdown closed) closes the sheet', (await page.evaluate(() => window.__sheetClosed ?? 0)) === 1);

// ----- TALL MENU: escapes the sheet's overflow: hidden, stays in the viewport -----
await page.setViewportSize({ width: 1280, height: 520 });
await page.evaluate(() => { document.getElementById('host').innerHTML = ''; window.__sheetClosed = 0; });
await page.evaluate((ps) => window.mountDownloadSheet({ paletteStyle: ps, providers: window.__tallProviders }), PALETTE_STYLE);
await page.waitForSelector('.oc-row:not(.oc-skeleton-row)', { timeout: 6000 });
await page.locator('.dl-dropdown-trigger').click();
await page.waitForSelector('.dl-dropdown-menu', { timeout: 3000 });
await page.waitForTimeout(300);
const tall = await page.evaluate(() => {
  const menu = document.querySelector('.dl-dropdown-menu');
  const sheet = document.querySelector('.dl-sheet');
  const mr = menu.getBoundingClientRect();
  const sr = sheet.getBoundingClientRect();
  return {
    menu: { top: mr.top, left: mr.left, right: mr.right, bottom: mr.bottom, height: mr.height },
    sheetBottom: sr.bottom,
    vw: window.innerWidth, vh: window.innerHeight,
    inLayer: !!menu.closest('.dl-layer') && !menu.closest('.dl-sheet'),
    items: menu.querySelectorAll('.dl-dropdown-item').length,
  };
});
console.log(`\ntall menu rect = ${JSON.stringify(tall.menu)} | sheetBottom=${Math.round(tall.sheetBottom)} viewport=${tall.vw}x${tall.vh}`);
check('12-provider menu renders all items', tall.items === 12, `items=${tall.items}`);
check('tall menu is portaled (outside .dl-sheet)', tall.inLayer === true);
check('tall menu stays fully inside the viewport', tall.menu.top >= 8 && tall.menu.left >= 8 && tall.menu.right <= tall.vw - 8 && tall.menu.bottom <= tall.vh - 8, JSON.stringify(tall.menu));
check('tall menu extends PAST the sheet bottom without clipping', tall.menu.bottom > tall.sheetBottom, `menuBottom=${Math.round(tall.menu.bottom)} vs sheetBottom=${Math.round(tall.sheetBottom)}`);
await page.screenshot({ path: `${SHOT_DIR}/${TAG}-menu-open-tall.png` });

// ----- 360px PHONE: menu inside the viewport, repositions on resize -----
const leftDesktop = tall.menu.left;
await page.setViewportSize({ width: 360, height: 700 });
await page.waitForTimeout(250);
const phone = await page.evaluate(() => {
  const menu = document.querySelector('.dl-dropdown-menu');
  const mr = menu.getBoundingClientRect();
  return { top: mr.top, left: mr.left, right: mr.right, bottom: mr.bottom, width: mr.width, vw: window.innerWidth, vh: window.innerHeight };
});
check('menu repositions on viewport resize', Math.abs(phone.left - leftDesktop) > 40, `left ${Math.round(leftDesktop)} → ${Math.round(phone.left)}`);
check('at 360px the menu stays inside the viewport', phone.top >= 8 && phone.left >= 8 && phone.right <= phone.vw - 8 && phone.bottom <= phone.vh - 8, JSON.stringify(phone));
check('at 360px the menu width fits the screen', phone.width <= phone.vw - 16, `width=${Math.round(phone.width)}`);
await page.screenshot({ path: `${SHOT_DIR}/${TAG}-menu-open-360.png` });

await browser.close();
server.close();
console.log(`\nDownloadSheet dropdown QA (${TAG}): ${passed} passed, ${failed} failed.`);
process.exit(failed > 0 ? 1 : 0);
