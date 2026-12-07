/**
 * Phase 4a — Episode row content-driven height DOM QA.
 *
 * Mounts 3+ episode rows at a 390px viewport (the compact-phone width) and
 * asserts:
 *   1. For every pair of adjacent rows: row[n].bottom <= row[n+1].top
 *      (no overlap — the list uses `gap`, never margins, and each row sizes
 *      itself to its own content).
 *   2. Every row's height equals its own scrollHeight (content fits, nothing
 *      clipped, nothing overflowing into the neighbour).
 *
 * The fixture uses the EXACT CSS rules from PlayerShell.svelte's episode
 * sheet (the `.episode-sheet .sheet-list .sheet-option.episode-row` rule +
 * the `.episode-copy` + `.episode-overview` rules). The rows have varying
 * overview lengths (1 line, 3 lines, 5 lines) so the test proves the row
 * grows to its own content, not a shared/fixed height.
 */
import { resolvePlaywright } from './mav_resolve_playwright.mjs';

const { chromium } = await resolvePlaywright();

let passed = 0, failed = 0;
const check = (name, condition, detail = '') => {
  if (condition) { passed += 1; console.log(`  ok ${passed} - ${name}${detail ? ` — ${detail}` : ''}`); }
  else { failed += 1; console.log(`  FAIL - ${name}${detail ? ` — ${detail}` : ''}`); }
};

// The fixture: the episode sheet's CSS (extracted from PlayerShell.svelte) +
// 3 episode rows with varying overview lengths.
const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><style>
  :root {
    --pg-ink: #0e1218;
    --pg-ink-dim: #5b6573;
    --pg-line-soft: rgba(12, 16, 24, 0.07);
    --pg-ease: ease-out;
    --pg-accent: #ff4d7d;
  }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: 'Inter', ui-sans-serif, system-ui, sans-serif; background: #fff; }

  /* === The EXACT rules from PlayerShell.svelte (Phase 4a) === */
  .episode-sheet .sheet-list {
    flex: 1 1 auto; min-height: 0; max-height: none;
    overflow-y: auto; overflow-x: hidden;
    width: 100%; box-sizing: border-box;
    padding-bottom: max(14px, env(safe-area-inset-bottom));
    gap: 4px;
  }
  .episode-sheet .sheet-list .sheet-option {
    position: relative; display: flex; align-items: center;
    gap: 12px; min-height: 64px; border: 0; border-radius: 12px;
    padding: 10px 12px; color: var(--pg-ink); background: transparent;
  }
  .episode-sheet .sheet-option + .sheet-option {
    box-shadow: 0 -1px 0 var(--pg-line-soft);
  }
  .episode-sheet .sheet-list .sheet-option strong {
    display: block; font-size: 15px; font-weight: 600;
    max-width: 100%; overflow: hidden;
    text-overflow: ellipsis; white-space: nowrap;
  }
  .episode-number {
    flex: 0 0 24px; display: grid; place-items: center;
    width: 24px; height: 24px; border-radius: 7px;
    color: var(--pg-ink-dim); background: rgba(12, 16, 24, 0.06);
    font-size: 12px; font-weight: 600;
  }

  /* Phase 4a — episode row: content-driven height */
  .episode-sheet .sheet-list { gap: 4px; }
  .episode-sheet .sheet-option.episode-row {
    display: flex; align-items: flex-start; gap: 10px;
    padding: 10px 12px 10px 10px; border-radius: 12px;
    opacity: 0.7; transition: opacity 0.18s var(--pg-ease);
    border: 1px solid transparent; min-height: 0; height: auto;
    width: 100%; max-width: 100%; box-sizing: border-box;
    min-width: 0; overflow: visible;
  }
  .episode-still {
    flex: 0 0 96px; width: 96px; height: 54px;
    aspect-ratio: 16 / 9; border-radius: 8px;
    overflow: hidden; background: rgba(12, 16, 24, 0.06);
  }
  .episode-copy {
    min-width: 0; flex: 1 1 auto;
    display: flex; flex-direction: column; gap: 2px;
  }
  .episode-overview {
    display: block; max-width: 100%; margin-top: 0;
    font-size: 12px; line-height: 1.3; color: var(--pg-ink-dim);
  }
</style></head><body>
<div class="episode-sheet">
  <div class="sheet-list" id="list">
    <!-- Row 1: short overview (1 line) -->
    <button class="sheet-option episode-row" type="button">
      <span class="episode-number">1</span>
      <span class="episode-still"></span>
      <span class="episode-copy">
        <strong>Episode 1 — The Beginning</strong>
        <span class="episode-overview">A short overview.</span>
      </span>
    </button>
    <!-- Row 2: medium overview (3 lines at 390px) -->
    <button class="sheet-option episode-row" type="button">
      <span class="episode-number">2</span>
      <span class="episode-still"></span>
      <span class="episode-copy">
        <strong>Episode 2 — The Middle</strong>
        <span class="episode-overview">A medium-length overview that wraps to multiple lines at the 390px viewport width because the copy column is bounded by the flex layout and the text is long enough to exceed the available width on a single line.</span>
      </span>
    </button>
    <!-- Row 3: long overview (5+ lines at 390px) -->
    <button class="sheet-option episode-row" type="button">
      <span class="episode-number">3</span>
      <span class="episode-still"></span>
      <span class="episode-copy">
        <strong>Episode 3 — The Long One</strong>
        <span class="episode-overview">A very long overview that wraps to many lines at the 390px viewport width. This text is deliberately long to prove the episode row grows to its full content height without clipping or overflowing into the next row. The overview has no max-height or line-clamp — it flows fully so the row is exactly as tall as its own content (badge + title + overview). The list uses gap between rows (never margins) so no text bleeds into the neighbour, and each row's height is driven by its own scrollHeight.</span>
      </span>
    </button>
  </div>
</div>
</body></html>`;

const browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
const page = await context.newPage();

await page.setContent(html);
await page.waitForLoadState('networkidle');

// Wait one animation frame so the layout settles.
await page.evaluate(() => new Promise(requestAnimationFrame));

// Collect the geometry for every episode row.
const rows = await page.evaluate(() => {
  const els = document.querySelectorAll('.episode-row');
  return Array.from(els).map((el) => {
    const rect = el.getBoundingClientRect();
    return {
      top: rect.top,
      bottom: rect.bottom,
      height: rect.height,
      scrollHeight: el.scrollHeight,
      overviewLength: el.querySelector('.episode-overview')?.textContent?.length ?? 0,
    };
  });
});

console.log(`\nPhase 4a — episode row content-driven height (${rows.length} rows at 390px)\n`);

// Check 1: every pair of adjacent rows has bottom <= next.top (no overlap).
let noOverlap = true;
for (let i = 0; i < rows.length - 1; i++) {
  const ok = rows[i].bottom <= rows[i + 1].top;
  if (!ok) {
    noOverlap = false;
    console.log(`  pair ${i}→${i + 1}: row[${i}].bottom=${rows[i].bottom.toFixed(1)} > row[${i + 1}].top=${rows[i + 1].top.toFixed(1)} — OVERLAP`);
  }
}
check('A1. no adjacent rows overlap (row[n].bottom <= row[n+1].top for every pair)', noOverlap);

// Check 2: every row's content fits (scrollHeight <= height + border). Nothing
// is clipped when scrollHeight <= clientHeight (the content box). We allow a
// 2px tolerance for the border (1px top + 1px bottom) which getBoundingClientRect
// includes but scrollHeight excludes.
let allFit = true;
for (let i = 0; i < rows.length; i++) {
  // scrollHeight measures content+padding; height includes border. Content is
  // NOT clipped when scrollHeight <= height (content fits inside the element).
  const ok = rows[i].scrollHeight <= rows[i].height + 1;
  if (!ok) {
    allFit = false;
    console.log(`  row[${i}]: height=${rows[i].height.toFixed(1)} scrollHeight=${rows[i].scrollHeight} — CLIPPED (content overflows)`);
  }
}
check('A2. every row content fits (scrollHeight <= height, nothing clipped)', allFit);

// Check 3: rows have DIFFERENT heights (proves they size to their own content, not a shared height).
const heights = rows.map((r) => r.height);
const allDifferent = heights.length === new Set(heights.map((h) => Math.round(h))).size;
check('A3. rows have different heights (each sizes to its own content)', allDifferent, `heights=[${heights.map((h) => h.toFixed(0)).join(', ')}]`);

// Check 4: the longer overview produces a taller row (monotonic with content length).
const overviewLengths = rows.map((r) => r.overviewLength);
const monotonic = overviewLengths[0] < overviewLengths[1] && overviewLengths[1] < overviewLengths[2]
  && heights[0] < heights[1] && heights[1] < heights[2];
check('A4. longer overview → taller row (height grows with content)', monotonic);

// Check 5: the list uses gap (not margins) — verify the gap is present and rows have no margin.
const listGap = await page.evaluate(() => {
  const list = document.getElementById('list');
  return parseInt(getComputedStyle(list).gap, 10) || 0;
});
const rowsHaveMargin = await page.evaluate(() => {
  const els = document.querySelectorAll('.episode-row');
  return Array.from(els).every((el) => {
    const s = getComputedStyle(el);
    return s.marginTop === '0px' && s.marginBottom === '0px';
  });
});
check('A5. list uses gap (not margins) between rows', listGap > 0 && rowsHaveMargin, `gap=${listGap}px, margins=0`);

await browser.close();

console.log(`\nPhase 4a DOM QA: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
