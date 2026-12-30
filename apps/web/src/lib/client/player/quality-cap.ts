/**
 * Quality cap policy (2026-12-30) — the DATA-USAGE half of the player
 * performance pass.
 *
 * Why: hls.js runs ABR with `capLevelToPlayerSize: false` by default, so a
 * 360px phone on a fast network happily pulls 1080p segments (~4-6 Mbps ≈
 * 2 GB/hour). Users reported "taking so much net". This module answers one
 * question — "what is the highest video height this device should get?" —
 * and the HLS engine clamps its ABR ladder to it.
 *
 * Rules (first match wins):
 *   1. Data-saver ON (the Settings toggle, localStorage `mavero:data-saver`,
 *      OR the browser's own `navigator.connection.saveData`) → 480p.
 *   2. Slow network (effectiveType 2g / slow-2g) → 360p.
 *   3. 3g → 480p.
 *   4. Small screen (viewport width ≤ 768px) → 720p.
 *   5. Otherwise → 0 = no cap (ABR free).
 *
 * Everything is a read-only heuristic on the client — a cap only ever LOWERS
 * the ladder; it can never force a level above what ABR would pick.
 */

export const DATA_SAVER_STORAGE_KEY = 'mavero:data-saver';

/** Highest video height for this device/connection (0 = no cap). */
export function maxHeightForDevice(): number {
  if (typeof window === 'undefined') return 0;
  const connection = (navigator as unknown as { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (isDataSaverEnabled(connection?.saveData)) return 480;
  const effectiveType = connection?.effectiveType ?? '';
  if (effectiveType === 'slow-2g' || effectiveType === '2g') return 360;
  if (effectiveType === '3g') return 480;
  if (window.innerWidth <= 768) return 720;
  return 0;
}

/** True when the user (Settings toggle) or the browser asked to save data. */
export function isDataSaverEnabled(browserSaveData?: boolean): boolean {
  if (browserSaveData === true) return true;
  try {
    return window.localStorage.getItem(DATA_SAVER_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

/** Persists the Settings "Data saver" toggle. */
export function setDataSaverPreference(enabled: boolean): void {
  try {
    if (enabled) window.localStorage.setItem(DATA_SAVER_STORAGE_KEY, '1');
    else window.localStorage.removeItem(DATA_SAVER_STORAGE_KEY);
  } catch {
    /* storage blocked — the browser's own saveData flag still applies */
  }
}

/**
 * Picks the highest ladder index whose height fits under the cap.
 * Returns -1 when nothing fits (the engine then leaves ABR untouched).
 */
export function levelIndexForHeightCap(levels: ReadonlyArray<{ height?: number }> | undefined, capHeight: number): number {
  if (!levels?.length || capHeight <= 0) return -1;
  let best = -1;
  let bestHeight = 0;
  for (let index = 0; index < levels.length; index += 1) {
    const height = Number(levels[index]?.height ?? 0);
    if (!Number.isFinite(height) || height <= 0) continue;
    if (height <= capHeight && height > bestHeight) {
      bestHeight = height;
      best = index;
    }
  }
  return best;
}
