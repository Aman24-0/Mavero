/**
 * POST /api/csp-report — the Content-Security-Policy violation collector.
 *
 * The strict CSP we ship blocks things; without a collector we never learn WHAT
 * it blocked (the Lighthouse "CSP blocks eval" report names no source). This
 * endpoint receives both the legacy `application/csp-report` body and the modern
 * `application/reports+json` array, logs one compact line, and raises ONE deduped
 * Telegram alert per (directive, blocked-uri) pair.
 *
 * Anonymous by design (browsers post here without credentials). It never returns
 * data and never echoes the payload back — a violation report can carry page
 * text, so it is treated as untrusted input: parsed defensively, length-capped,
 * and never rendered.
 */

import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { sendAlert } from '$lib/server/alerts/telegram';

const MAX_BODY_CHARS = 8_192;

type Violation = { directive: string; blocked: string; documentUri: string };

function clip(value: unknown, max = 200): string {
  return typeof value === 'string' ? value.slice(0, max) : '';
}

function parseViolations(raw: string): Violation[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  const out: Violation[] = [];
  // Legacy shape: { "csp-report": { "violated-directive": …, "blocked-uri": … } }
  if (parsed && typeof parsed === 'object' && 'csp-report' in parsed) {
    const report = (parsed as { 'csp-report'?: Record<string, unknown> })['csp-report'];
    if (report) {
      out.push({
        directive: clip(report['violated-directive'] ?? report['effective-directive'], 60),
        blocked: clip(report['blocked-uri'] ?? report['source-file'], 200),
        documentUri: clip(report['document-uri'], 200),
      });
    }
  }
  // Modern shape: [ { type: 'csp-violation', body: { effectiveDirective, blockedURL, documentURL } } ]
  if (Array.isArray(parsed)) {
    for (const entry of parsed.slice(0, 20)) {
      const body = (entry as { body?: Record<string, unknown> })?.body;
      if (!body) continue;
      out.push({
        directive: clip(body.effectiveDirective ?? body['violated-directive'], 60),
        blocked: clip(body.blockedURL ?? body.blockedURI, 200),
        documentUri: clip(body.documentURL ?? body.documentURI, 200),
      });
    }
  }
  return out.filter((violation) => violation.directive.length > 0);
}

export const POST: RequestHandler = async ({ request }) => {
  // No auth, no cookies needed — and never accept a huge body.
  const raw = (await request.text()).slice(0, MAX_BODY_CHARS);
  const violations = parseViolations(raw);

  for (const violation of violations) {
    const key = `csp:${violation.directive}:${violation.blocked}`;
    console.warn('[csp] blocked', violation.directive, '←', violation.blocked, '@', violation.documentUri);
    // One alert per distinct (directive, blocked) pair, at most every 30 min.
    void sendAlert(
      key,
      'CSP blocked a resource',
      `directive: \`${violation.directive}\`\nblocked: \`${violation.blocked}\`\npage: \`${violation.documentUri}\``,
      'warn',
      30 * 60 * 1000,
    );
  }

  return json({ ok: true, received: violations.length }, { headers: { 'cache-control': 'no-store' } });
};

/** Some browsers preflight report posts. Answer it cheaply. */
export const OPTIONS: RequestHandler = async () =>
  new Response(null, { status: 204, headers: { allow: 'POST, OPTIONS', 'cache-control': 'no-store' } });
