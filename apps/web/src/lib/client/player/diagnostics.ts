/**
 * TASK B (2026-12-26) — PLAYER-SESSION DIAGNOSTICS: real DevTools-level
 * evidence attached to playback failure reports, so the owner never needs
 * DevTools (or a screenshot) to see WHY a title failed.
 *
 * While a player session is open, the collector captures THREE streams:
 *
 *   console — window 'error' + 'unhandledrejection'
 *               { message, source (file:line), stackHead }
 *   network — failed player fetch/XHR (non-2xx or network error)
 *               { method, url (HOST+PATH only), status }
 *   engine  — hls.js / shaka fatal errors (the engines call
 *               recordPlayerEngineDiagnostic directly)
 *               { engine, type, details, host, httpStatus }
 *
 * GUARANTEES:
 *   * Batch + dedupe — the same key fires at most ONCE per session
 *     (console: message+source; network: method+host+path-head+status;
 *     engine: engine+type+details+host).
 *   * Capped — max 10 entries per category per session; every string field
 *     is truncated, so the payload can never blow the report endpoint.
 *   * PRIVATE — no user ids/emails/tokens; URLs are HOST+PATH with the
 *     query/hash STRIPPED and opaque stream ids masked; the path is
 *     collapsed to its head segments so segment paths never pile up.
 *   * NEVER THROWS — every hook is wrapped; a broken patch can never break
 *     playback. A collection failure returns whatever was captured.
 *
 * Lifecycle: PlayerShell calls startPlayerDiagnostics() on mount and
 * stopPlayerDiagnostics() on teardown — the window-level patches exist only
 * while a player session is open.
 */

/** One captured console error (window error / unhandled rejection). */
export type ConsoleDiagnostic = {
  message: string;
  /** 'file:line' of the throw site (when the browser reported one). */
  source: string;
  /** The first lines of the stack (head only — bounded). */
  stackHead: string;
};

/** One captured failed network request. */
export type NetworkDiagnostic = {
  method: string;
  /** HOST+PATH only — query/hash stripped, stream ids masked. */
  url: string;
  /** HTTP status for non-2xx responses; 'network-error' for transport failures. */
  status: number | string;
};

/** One captured engine (hls.js / shaka) fatal error. */
export type EngineDiagnostic = {
  engine: 'hls' | 'dash';
  type: string;
  details: string;
  /** The failing request's HOST only (when the engine reported a URL). */
  host: string;
  /** The HTTP status when the engine carried one (hls.js response.code). */
  httpStatus?: number;
};

/** The payload shape POSTed to /api/playback/report-failure. */
export type PlayerDiagnosticsPayload = {
  console: ConsoleDiagnostic[];
  network: NetworkDiagnostic[];
  engine: EngineDiagnostic[];
  /** Watch/player fixes (topic 3.2) — the embed message probe (VidVault
   *  silent-embed diagnostic). Present only while a probe has data. */
  embed?: EmbedMessageProbe;
};

/**
 * Watch/player fixes (topic 3.2) — EMBED MESSAGE PROBE. The counters the
 * player shell's diagnostic window-'message' listener keeps for the ACTIVE
 * VidVault embed session: how many message events arrived from a vidvault
 * origin at all, how many from the EXACT documented origin, how many whose
 * event.source matched the active embed iframe, and the FIRST payload's
 * top-level KEYS when it was not a documented VidVault shape (keys only —
 * no values, no PII). Attached to the 'vidvault-silent' failure report.
 */
export type EmbedMessageProbe = {
  seenFromOrigin: number;
  exactOrigin: number;
  sourceMatched: number;
  firstUnknownKeys: string[] | null;
};

const MAX_ENTRIES_PER_CATEGORY = 10;
const MAX_FIELD_LENGTH = 220;
const MAX_STACK_HEAD_LENGTH = 500;
/** Path head kept per network entry — collapses CDN segment paths. */
const PATH_SEGMENTS_KEPT = 2;

const EMPTY_PAYLOAD: PlayerDiagnosticsPayload = { console: [], network: [], engine: [] };

let consoleEntries: ConsoleDiagnostic[] = [];
let networkEntries: NetworkDiagnostic[] = [];
let engineEntries: EngineDiagnostic[] = [];
const consoleKeys = new Set<string>();
const networkKeys = new Set<string>();
const engineKeys = new Set<string>();

/** The shell-owned embed message probe (latest snapshot wins). */
let embedProbe: EmbedMessageProbe | null = null;

let active = false;
let installed = false;

function truncate(value: string, max: number): string {
  if (value.length <= max) return value;
  return `${value.slice(0, max)}…`;
}

/**
 * HOST+PATH only, query/hash stripped. Long paths collapse to their head
 * segments (CDN segment URLs share the host + first path segments — the
 * dedupe key needs the head, not every segment name). Opaque stream ids
 * (srv_…) are MASKED — they are signed credentials, never logged.
 */
function sanitizeUrl(raw: string): string {
  try {
    const parsed = new URL(raw, window.location.origin);
    const segments = parsed.pathname.split('/').filter(Boolean).map((segment) => (/^srv_/.test(segment) ? 'masked' : segment));
    const head = segments.slice(0, PATH_SEGMENTS_KEPT).join('/');
    return truncate(`${parsed.host}${head ? `/${head}` : ''}`, MAX_FIELD_LENGTH);
  } catch {
    // Relative/odd input — strip query/hash manually.
    const base = raw.split('?')[0]?.split('#')[0] ?? '';
    return truncate(base.replace(/^srv_[A-Za-z0-9_-]+/g, 'srv_masked'), MAX_FIELD_LENGTH);
  }
}

function consoleKey(entry: ConsoleDiagnostic): string {
  return `${entry.message}|${entry.source}`;
}
function networkKey(entry: NetworkDiagnostic): string {
  return `${entry.method}|${entry.url}|${entry.status}`;
}
function engineKey(entry: EngineDiagnostic): string {
  return `${entry.engine}|${entry.type}|${entry.details}|${entry.host}`;
}

// ── Window error hooks ───────────────────────────────────────────────────────

function onWindowError(event: ErrorEvent): void {
  try {
    const message = typeof event.message === 'string' && event.message.trim() ? event.message.trim() : 'window error';
    const source = event.filename ? `${event.filename.split('/').slice(-1)[0]}:${event.lineno ?? 0}:${event.colno ?? 0}` : '';
    const stack = event.error instanceof Error && typeof event.error.stack === 'string' ? event.error.stack : '';
    recordConsoleDiagnostic({ message: truncate(message, MAX_FIELD_LENGTH), source, stackHead: truncate(stack, MAX_STACK_HEAD_LENGTH) });
  } catch { /* never throws */ }
}

function onUnhandledRejection(event: PromiseRejectionEvent): void {
  try {
    const reason = event?.reason;
    const message = reason instanceof Error ? `${reason.name}: ${reason.message}` : typeof reason === 'string' ? reason : 'unhandled promise rejection';
    const stack = reason instanceof Error && typeof reason.stack === 'string' ? reason.stack : '';
    recordConsoleDiagnostic({ message: truncate(message, MAX_FIELD_LENGTH), source: '', stackHead: truncate(stack, MAX_STACK_HEAD_LENGTH) });
  } catch { /* never throws */ }
}

// ── fetch patch ──────────────────────────────────────────────────────────────

type FetchLike = typeof window.fetch;
let originalFetch: FetchLike | null = null;
let patchedFetch: FetchLike | null = null;

function recordFailedFetch(method: string, url: string, status: number | string): void {
  try {
    // Never capture the report-failure POST itself — a failing telemetry
    // call would otherwise feed back into the next telemetry payload.
    if (url.includes('/api/playback/report-failure')) return;
    const entry: NetworkDiagnostic = { method: method.toUpperCase(), url: sanitizeUrl(url), status };
    const key = networkKey(entry);
    if (networkKeys.has(key)) return;
    if (networkEntries.length >= MAX_ENTRIES_PER_CATEGORY) return;
    networkKeys.add(key);
    networkEntries.push(entry);
  } catch { /* never throws */ }
}

// ── XHR patch (hls.js segments ride XHR by default) ──────────────────────────

type XhrOpenSignature = (method: string, url: string | URL, ...rest: unknown[]) => void;
let originalXhrOpen: XhrOpenSignature | null = null;
let originalXhrSend: ((this: XMLHttpRequest, ...args: unknown[]) => void) | null = null;

function patchXhr(): void {
  try {
    const proto = XMLHttpRequest.prototype as unknown as {
      open: XhrOpenSignature; send: (...args: unknown[]) => void;
    };
    originalXhrOpen = proto.open;
    originalXhrSend = proto.send;
    proto.open = function (this: XMLHttpRequest & { __diag?: { method: string; url: string } }, method: string, url: string | URL, ...rest: unknown[]) {
      try { this.__diag = { method: String(method ?? 'GET'), url: String(url ?? '') }; } catch { /* never throws */ }
      return originalXhrOpen!.call(this, method as string, url as string, ...(rest as [boolean?, string?, string?, string?]));
    };
    proto.send = function (this: XMLHttpRequest & { __diag?: { method: string; url: string } }, ...args: unknown[]) {
      const meta = this.__diag;
      if (meta) {
        // One listener per send — records the OUTCOME and removes itself.
        const recordOutcome = () => {
          try {
            if (this.status >= 400) recordFailedFetch(meta.method, meta.url, this.status);
            else if (this.status === 0) recordFailedFetch(meta.method, meta.url, 'network-error');
          } catch { /* never throws */ }
        };
        this.addEventListener('loadend', recordOutcome, { once: true });
      }
      return originalXhrSend!.call(this, ...args);
    };
  } catch { /* patch unavailable — network capture degrades to fetch only */ }
}

// ── Public API ───────────────────────────────────────────────────────────────

function recordConsoleDiagnostic(entry: ConsoleDiagnostic): void {
  try {
    const key = consoleKey(entry);
    if (consoleKeys.has(key)) return;
    if (consoleEntries.length >= MAX_ENTRIES_PER_CATEGORY) return;
    consoleKeys.add(key);
    consoleEntries.push(entry);
  } catch { /* never throws */ }
}

/** Engines report their fatal errors here (hls.js / shaka fail paths). */
export function recordPlayerEngineDiagnostic(entry: EngineDiagnostic): void {
  try {
    const normalized: EngineDiagnostic = {
      engine: entry.engine,
      type: truncate(entry.type || 'unknown', 80),
      details: truncate(entry.details || '', MAX_FIELD_LENGTH),
      host: truncate(entry.host || '', 120),
      ...(typeof entry.httpStatus === 'number' && entry.httpStatus > 0 ? { httpStatus: entry.httpStatus } : {}),
    };
    const key = engineKey(normalized);
    if (engineKeys.has(key)) return;
    if (engineEntries.length >= MAX_ENTRIES_PER_CATEGORY) return;
    engineKeys.add(key);
    engineEntries.push(normalized);
  } catch { /* never throws */ }
}

/** Host-only extraction for engine-reported URLs (best effort, never throws). */
export function diagnosticUrlHost(raw: unknown): string {
  try {
    if (typeof raw !== 'string' || !raw) return '';
    return new URL(raw, window.location?.origin ?? '').host;
  } catch {
    return '';
  }
}

/**
 * Starts ONE player diagnostics session. Resets any previous capture and
 * installs the window/fetch/XHR hooks (idempotent — a second call while
 * active is a no-op).
 */
export function startPlayerDiagnostics(): void {
  if (typeof window === 'undefined') return;
  consoleEntries = []; networkEntries = []; engineEntries = [];
  consoleKeys.clear(); networkKeys.clear(); engineKeys.clear();
  if (active) return;
  active = true;
  embedProbe = null;
  if (!installed) {
    installed = true;
    window.addEventListener('error', onWindowError);
    window.addEventListener('unhandledrejection', onUnhandledRejection);
    originalFetch = window.fetch;
    patchedFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const method = String(init?.method ?? (typeof input === 'object' && input instanceof Request ? input.method : 'GET')).toUpperCase();
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      try {
        const response = await originalFetch!.call(window, input, init);
        if (response.status >= 400) recordFailedFetch(method, url, response.status);
        return response;
      } catch (error) {
        // Transport-level failure — EXCEPT the session's own teardown aborts
        // (AbortError) are normal playback control flow, not evidence.
        const name = error instanceof Error ? error.name : '';
        if (name !== 'AbortError') recordFailedFetch(method, url, 'network-error');
        throw error;
      }
    }) as FetchLike;
    window.fetch = patchedFetch;
    patchXhr();
  }
}

/** Ends the session (PlayerShell teardown) — hooks removed, capture frozen. */
export function stopPlayerDiagnostics(): void {
  if (!active) return;
  active = false;
  if (!installed) return;
  installed = false;
  window.removeEventListener('error', onWindowError);
  window.removeEventListener('unhandledrejection', onUnhandledRejection);
  if (originalFetch) window.fetch = originalFetch;
  originalFetch = null;
  patchedFetch = null;
  try {
    const proto = XMLHttpRequest.prototype as unknown as { open: XhrOpenSignature; send: (...args: unknown[]) => void };
    if (originalXhrOpen) proto.open = originalXhrOpen;
    if (originalXhrSend) proto.send = originalXhrSend;
  } catch { /* never throws */ }
  originalXhrOpen = null;
  originalXhrSend = null;
}

/**
 * Watch/player fixes (topic 3.2) — the shell publishes its embed message
 * probe counters here (on every counted message and before reporting) so
 * `collectPlayerDiagnostics()` carries the same evidence the one-shot
 * 'vidvault-silent' Telegram report shows. Null clears the probe.
 */
export function recordEmbedMessageProbe(probe: EmbedMessageProbe | null): void {
  try {
    embedProbe = probe
      ? { seenFromOrigin: probe.seenFromOrigin, exactOrigin: probe.exactOrigin, sourceMatched: probe.sourceMatched, firstUnknownKeys: probe.firstUnknownKeys ? [...probe.firstUnknownKeys] : null }
      : null;
  } catch { /* never throws */ }
}

/** The captured payload (a fresh snapshot; safe to mutate on the caller side). */
export function collectPlayerDiagnostics(): PlayerDiagnosticsPayload {
  if (consoleEntries.length === 0 && networkEntries.length === 0 && engineEntries.length === 0 && !embedProbe) return EMPTY_PAYLOAD;
  return {
    console: [...consoleEntries],
    network: [...networkEntries],
    engine: [...engineEntries],
    ...(embedProbe ? { embed: { ...embedProbe, firstUnknownKeys: embedProbe.firstUnknownKeys ? [...embedProbe.firstUnknownKeys] : null } } : {}),
  };
}

/** Test seam — clear every capture without touching the hooks. */
export function __resetPlayerDiagnosticsForTests(): void {
  consoleEntries = []; networkEntries = []; engineEntries = [];
  consoleKeys.clear(); networkKeys.clear(); engineKeys.clear();
  embedProbe = null;
}
