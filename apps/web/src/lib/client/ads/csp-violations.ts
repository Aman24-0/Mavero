/**
 * FIX 1: CSP violation catcher. The owner cannot open DevTools, so the browser
 * itself reports what CSP blocks. This module listens ONCE for
 * `securitypolicyviolation` events and stores the last 20 in memory; the admin
 * Ads page reads them via `getCspViolations()` and renders a Diagnostics card
 * with a Copy button.
 *
 * The violations are session-scoped (in-memory) — navigating to /admin/ads
 * after browsing the app shows everything captured this session. No PII is
 * stored (the SecurityPolicyViolationEvent carries only directive, blockedURI,
 * sourceFile, lineNumber — never page content or user data).
 */
export type CspViolation = {
  directive: string;
  blockedURI: string;
  sourceFile: string;
  lineNumber: number;
  at: string; // ISO timestamp
};

const MAX_VIOLATIONS = 20;
let violations: CspViolation[] = [];
let listenerInstalled = false;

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
    violations = [v, ...violations].slice(0, MAX_VIOLATIONS);
  });
}

export function getCspViolations(): CspViolation[] {
  return violations;
}

export function clearCspViolations(): void {
  violations = [];
}

/**
 * FIX 1c: in-page AdSlot diagnostic. When a slot fails to fill, record
 * { placement, scriptUrl, containerId, childrenFound, durationMs } so the
 * admin Diagnostics card can show it alongside the CSP violations.
 */
export type AdDiagnostic = {
  placement: string;
  scriptUrl: string;
  containerId: string | null;
  childrenFound: number;
  durationMs: number;
  at: string;
};

const MAX_DIAGNOSTICS = 20;
let diagnostics: AdDiagnostic[] = [];

export function recordAdDiagnostic(d: AdDiagnostic): void {
  diagnostics = [d, ...diagnostics].slice(0, MAX_DIAGNOSTICS);
}

export function getAdDiagnostics(): AdDiagnostic[] {
  return diagnostics;
}

export function clearAdDiagnostics(): void {
  diagnostics = [];
}
