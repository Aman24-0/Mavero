/**
 * FIX 1 + FIX B: CSP violation catcher + ad diagnostics, PERSISTED to
 * sessionStorage so they survive a full page reload within the same tab.
 * Each CSP violation is ALSO POSTed to /api/ads/report so the admin page
 * can read it from the DB (ad_slot_status) — not just the browser.
 *
 * No PII is stored (the SecurityPolicyViolationEvent carries only directive,
 * blockedURI, sourceFile, lineNumber — never page content or user data).
 */
export type CspViolation = {
  directive: string;
  blockedURI: string;
  sourceFile: string;
  lineNumber: number;
  at: string; // ISO timestamp
};

export type AdDiagnostic = {
  placement: string;
  scriptUrl: string;
  containerId: string | null;
  childrenFound: number;
  durationMs: number;
  at: string;
};

const MAX_ENTRIES = 20;
const CSP_KEY = 'mavero:ad-csp';
const DIAG_KEY = 'mavero:ad-diag';
let listenerInstalled = false;

// ----- sessionStorage helpers (survive a full reload within the tab) -----
function loadFromSession<T>(key: string): T[] {
  if (typeof sessionStorage === 'undefined') return [];
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, MAX_ENTRIES) : [];
  } catch { return []; }
}
function saveToSession<T>(key: string, entries: T[]): void {
  if (typeof sessionStorage === 'undefined') return;
  try { sessionStorage.setItem(key, JSON.stringify(entries.slice(0, MAX_ENTRIES))); } catch { /* */ }
}

// ----- CSP violations -----
export function initCspViolationListener(): void {
  if (typeof document === 'undefined' || listenerInstalled) return;
  listenerInstalled = true;
  document.addEventListener('securitypolicyviolation', (event: SecurityPolicyViolationEvent) => {
    const v: CspViolation = {
      directive: event.violatedDirective ?? '',
      blockedURI: event.blockedURI ?? '',
      sourceFile: event.sourceFile ?? '',
      lineNumber: event.lineNumber ?? 0,
      at: new Date().toISOString(),
    };
    const existing = loadFromSession<CspViolation>(CSP_KEY);
    const updated = [v, ...existing].slice(0, MAX_ENTRIES);
    saveToSession(CSP_KEY, updated);
    // FIX B(b): also POST to /api/ads/report so the admin can read it from DB.
    postReport('csp', 'error', `${v.directive} ${v.blockedURI}`);
  });
}

export function getCspViolations(): CspViolation[] {
  return loadFromSession<CspViolation>(CSP_KEY);
}

export function clearCspViolations(): void {
  if (typeof sessionStorage !== 'undefined') {
    try { sessionStorage.removeItem(CSP_KEY); } catch { /* */ }
  }
}

// ----- ad fill diagnostics -----
export function recordAdDiagnostic(d: AdDiagnostic): void {
  const existing = loadFromSession<AdDiagnostic>(DIAG_KEY);
  const updated = [d, ...existing].slice(0, MAX_ENTRIES);
  saveToSession(DIAG_KEY, updated);
}

export function getAdDiagnostics(): AdDiagnostic[] {
  return loadFromSession<AdDiagnostic>(DIAG_KEY);
}

export function clearAdDiagnostics(): void {
  if (typeof sessionStorage !== 'undefined') {
    try { sessionStorage.removeItem(DIAG_KEY); } catch { /* */ }
  }
}

// ----- shared POST reporter (fire-and-forget) -----
function postReport(placement: string, status: string, detail: string): void {
  if (typeof fetch === 'undefined') return;
  try {
    void fetch('/api/ads/report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ placement, status, detail }),
      keepalive: true,
    }).catch(() => undefined);
  } catch { /* must never throw */ }
}
