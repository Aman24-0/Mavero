import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { sendAlert } from '$lib/server/alerts/telegram';
import { recordFailureReport, type StoredFailureReport } from '$lib/server/playback/failure-store';

/**
 * C) Error telemetry — receives player-side failure reports from
 * trackPlaybackFailure(). Forwards to the existing Telegram alert channel
 * (same bot, same chat — no second channel) with structured fields.
 * Fire-and-forget: returns 200 always.
 *
 * 2026-12-21 hardening (the Dec-21 Telegram 400):
 *   * NEVER send a full signed stream URL — the `server` field used to carry
 *     `selectedServer || source.url.slice(0, 60)` (a /api/playback/stream/
 *     srv_… signed id, hundreds of chars). It is reduced to the HOST only,
 *     never a path or query.
 *   * A Reason line is derived from the stage/errorCode so the owner knows
 *     WHY a title failed without opening Netlify.
 *
 * TASK B (2026-12-26) — DIAGNOSTICS: the report may carry a `diagnostics`
 * field ({ console, network, engine }) captured by the player session
 * (lib/client/player/diagnostics.ts):
 *   * console  — window 'error' + 'unhandledrejection' (message, file:line,
 *                stack head);
 *   * network  — failed player fetch/XHR (method, HOST+PATH, status);
 *   * engine   — hls.js/shaka fatals (type, details, url host, httpStatus).
 * A compact summary rides the Telegram alert; the full sanitized payload is
 * STORED (lib/server/playback/failure-store.ts) for the admin Errors page.
 * PRIVACY: the payload is re-sanitized server-side (caps, truncation,
 * string-only fields) — the client is untrusted input, never trusted.
 */

/** (2b) Host-only sanitiser — strips scheme, path, query and credentials.
 *  A value that is not a URL passes through trimmed (it is already a label). */
function shortServerLabel(raw: string): string {
  const value = raw.trim();
  if (!value || value === 'unknown') return 'unknown';
  if (!value.includes('://')) return value.slice(0, 60);
  try {
    return new URL(value).host;
  } catch {
    return 'unknown';
  }
}

/** (2c) Reason taxonomy derived from the failure stage + error code — the
 *  same classes the resolver/player logs already use. */
function reasonFor(stage: string, errorCode: string, errorMessage: string): string {
  const hay = `${errorCode} ${errorMessage}`.toLowerCase();
  if (hay.includes('timeout') || hay.includes('timed out') || stage === 'timeout' || stage === 'stall-recovery') return 'timeout';
  if (stage === 'embed-load') return 'embed-crash';
  if (hay.includes('403') || hay.includes('forbidden') || hay.includes('blocked')) return 'upstream-403';
  if (stage === 'resolve') return 'no-sources';
  if (hay.includes('decrypt')) return 'decrypt-failed';
  if (stage === 'media-error') return 'unknown';
  return 'unknown';
}

// ── TASK B — diagnostics sanitisation (the client payload is UNTRUSTED) ─────

const MAX_DIAGNOSTIC_ENTRIES = 10;
const MAX_DIAGNOSTIC_FIELD_LENGTH = 220;

function diagString(value: unknown, max = MAX_DIAGNOSTIC_FIELD_LENGTH): string {
  return typeof value === 'string' ? value.slice(0, max) : '';
}

function diagNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : undefined;
}

type RawDiagnostics = {
  console?: unknown;
  network?: unknown;
  engine?: unknown;
};

/** Re-sanitizes the client's diagnostics payload: caps, truncates, string-only. */
function sanitizeDiagnostics(raw: unknown): StoredFailureReport['diagnostics'] | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const source = raw as RawDiagnostics;

  const consoleList: Array<{ message: string; source: string; stackHead: string }> = [];
  if (Array.isArray(source.console)) {
    for (const entry of source.console.slice(0, MAX_DIAGNOSTIC_ENTRIES)) {
      if (!entry || typeof entry !== 'object') continue;
      const record = entry as Record<string, unknown>;
      const message = diagString(record.message);
      if (!message) continue;
      consoleList.push({ message, source: diagString(record.source, 120), stackHead: diagString(record.stackHead, 500) });
    }
  }

  const networkList: Array<{ method: string; url: string; status: number | string }> = [];
  if (Array.isArray(source.network)) {
    for (const entry of source.network.slice(0, MAX_DIAGNOSTIC_ENTRIES)) {
      if (!entry || typeof entry !== 'object') continue;
      const record = entry as Record<string, unknown>;
      const url = diagString(record.url, 160);
      if (!url) continue;
      const status = typeof record.status === 'number' ? record.status : diagString(record.status, 20);
      networkList.push({ method: diagString(record.method, 8) || 'GET', url, status });
    }
  }

  const engineList: Array<{ engine: string; type: string; details: string; host: string; httpStatus?: number }> = [];
  if (Array.isArray(source.engine)) {
    for (const entry of source.engine.slice(0, MAX_DIAGNOSTIC_ENTRIES)) {
      if (!entry || typeof entry !== 'object') continue;
      const record = entry as Record<string, unknown>;
      const engine = diagString(record.engine, 8);
      if (engine !== 'hls' && engine !== 'dash') continue;
      const item: { engine: string; type: string; details: string; host: string; httpStatus?: number } = {
        engine,
        type: diagString(record.type, 80),
        details: diagString(record.details),
        host: diagString(record.host, 120),
      };
      const httpStatus = diagNumber(record.httpStatus);
      if (httpStatus !== undefined) item.httpStatus = httpStatus;
      engineList.push(item);
    }
  }

  if (consoleList.length === 0 && networkList.length === 0 && engineList.length === 0) return undefined;
  return {
    ...(consoleList.length > 0 ? { console: consoleList } : {}),
    ...(networkList.length > 0 ? { network: networkList } : {}),
    ...(engineList.length > 0 ? { engine: engineList } : {}),
  };
}

/** The compact per-category summary lines for the Telegram alert. */
function diagnosticsSummary(diagnostics: StoredFailureReport['diagnostics']): string[] {
  if (!diagnostics) return [];
  const lines: string[] = [];
  const consoleCount = diagnostics.console?.length ?? 0;
  const networkCount = diagnostics.network?.length ?? 0;
  const engineCount = diagnostics.engine?.length ?? 0;
  lines.push(`Diag: ${consoleCount} console / ${networkCount} net / ${engineCount} engine`);
  for (const entry of diagnostics.engine?.slice(0, 3) ?? []) {
    lines.push(`eng: ${entry.engine} ${entry.type}${entry.httpStatus ? ` HTTP ${entry.httpStatus}` : ''}${entry.host ? ` ${entry.host}` : ''}`);
  }
  for (const entry of diagnostics.network?.slice(0, 3) ?? []) {
    lines.push(`net: ${entry.method} ${entry.url} → ${entry.status}`);
  }
  for (const entry of diagnostics.console?.slice(0, 2) ?? []) {
    lines.push(`err: ${entry.message}${entry.source ? ` (${entry.source})` : ''}`);
  }
  return lines;
}

export const POST: RequestHandler = async ({ request }) => {
  let body: { stage?: unknown; title?: unknown; source?: unknown; server?: unknown; errorCode?: unknown; errorMessage?: unknown; elapsedMs?: unknown; diagnostics?: unknown };
  try {
    body = await request.json();
  } catch {
    return json({ ok: false });
  }
  const stage = typeof body.stage === 'string' ? body.stage : 'unknown';
  const title = typeof body.title === 'string' ? body.title.slice(0, 120) : 'unknown';
  const source = typeof body.source === 'string' ? body.source.slice(0, 120) : 'unknown';
  // (2b) NEVER a signed URL — host only (or an already-short label).
  const server = shortServerLabel(typeof body.server === 'string' ? body.server : 'unknown');
  const errorCode = typeof body.errorCode === 'string' ? body.errorCode.slice(0, 80) : '';
  const errorMessage = typeof body.errorMessage === 'string' ? body.errorMessage.slice(0, 400) : '';
  const elapsedMs = typeof body.elapsedMs === 'number' && Number.isFinite(body.elapsedMs) ? Math.max(0, Math.floor(body.elapsedMs)) : 0;
  const reason = reasonFor(stage, errorCode, errorMessage);
  // TASK B — sanitize the (untrusted) diagnostics payload.
  const diagnostics = sanitizeDiagnostics(body.diagnostics);

  const detail = [
    `Reason: ${reason}`,
    `Stage: ${stage}`,
    `Title: ${title}`,
    `Source: ${source}`,
    `Server: ${server}`,
    errorCode ? `Code: ${errorCode}` : '',
    errorMessage ? `Message: ${errorMessage}` : '',
    elapsedMs > 0 ? `Elapsed: ${elapsedMs}ms` : '',
    // TASK B — the DevTools-level evidence summary (bounded).
    ...diagnosticsSummary(diagnostics),
  ].filter(Boolean).join('\n');

  // TASK B — store the (sanitized) report so the admin Errors page can show
  // the latest N with the diagnostics JSON. Fire-and-forget; never blocks.
  void recordFailureReport({
    at: Date.now(),
    stage,
    title,
    source,
    server,
    errorCode,
    errorMessage,
    elapsedMs,
    ...(diagnostics ? { diagnostics } : {}),
  });

  // Reuse the existing Telegram alert sender — same bot, same chat.
  // The sender caps the text at 3900 chars (2a) so length can never 400.
  void sendAlert(
    `playback-fail:${stage}:${source}:${title}`,
    `Playback failed: ${stage}`,
    detail,
    'error',
    60_000, // 1-minute dedupe per stage+source+title
  );

  return json({ ok: true });
};
