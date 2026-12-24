/**
 * Client analytics — the single transport (PostHog), 2026-12-02.
 *
 * (`track(name, props)`) so the ~30 existing events needed no rewrite, and the
 * pending-auth marker that lets a plain POST form report login/signup after the
 * redirect lands on a fresh document.
 *
 * Contract:
 *   * SSR-SAFE — no-op without `window`.
 *   * NEVER THROWS — analytics can never break playback, auth or navigation.
 *   * ADMIN EXCLUDED — /admin/* is not product traffic.
 */

import { phTrack } from './posthog';
import { gaEvent } from './ga';

const PENDING_AUTH_EVENT_KEY = 'mavero:analytics-pending-auth-event';

export type PendingAuthEvent = 'login' | 'signup_completed';

/**
 * Record the auth event that should fire once the post-auth redirect lands.
 * Best-effort: sessionStorage may be unavailable (privacy mode) — the marker is
 * an analytics hint and must never break the auth flow.
 */
export function markPendingAuthEvent(eventName: PendingAuthEvent): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(PENDING_AUTH_EVENT_KEY, eventName);
  } catch {
    /* ignore */
  }
}

/**
 * Consume the pending marker (consume-on-read, so the event fires exactly once).
 */
export function consumePendingAuthEvent(): PendingAuthEvent | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(PENDING_AUTH_EVENT_KEY);
    if (raw !== 'login' && raw !== 'signup_completed') return null;
    window.sessionStorage.removeItem(PENDING_AUTH_EVENT_KEY);
    return raw;
  } catch {
    return null;
  }
}

/**
 * Test seam: when a sink is registered, events go to it instead of the network.
 * Lets the suite assert the emitted events without a browser or a PostHog key.
 */
type AnalyticsSink = (eventName: string, data?: Record<string, unknown>) => void;
let sink: AnalyticsSink | null = null;

export function __setAnalyticsSink(next: AnalyticsSink | null): void {
  sink = next;
}

/** Fire one analytics event. Never throws; a no-op on the server and in /admin. */
export function track(eventName: string, data?: Record<string, unknown>): void {
  if (typeof window !== 'undefined' && window.location?.pathname.indexOf('/admin') === 0) return;
  if (sink) {
    sink(eventName, data);
    return;
  }
  phTrack(eventName, data);
  // GA4 (2026-12-24) — same event name and flat params; gaEvent drops nested
  // values and enforces the GA4 naming rules itself.
  gaEvent(eventName, data);
}

/**
 * C) Error telemetry — track a player failure with structured properties
 * so PostHog and the Telegram alert can filter by stage/source/server.
 * Fire-and-forget: never throws, never blocks.
 */
export function trackPlaybackFailure(params: {
  stage: 'resolve' | 'embed-load' | 'media-error' | 'timeout' | 'stall-recovery';
  title: string;
  source?: string;
  server?: string;
  errorCode?: string;
  errorMessage?: string;
  elapsedMs?: number;
}): void {
  track('playback_failed', {
    stage: params.stage,
    title: params.title,
    source: params.source ?? 'unknown',
    server: params.server ?? 'unknown',
    error_code: params.errorCode ?? '',
    error_message: params.errorMessage ?? '',
    elapsed_ms: params.elapsedMs ?? 0,
  });
  // C) Also POST to /api/ads/report-style endpoint so the admin can see it
  // without Telegram — fire-and-forget, never blocks.
  if (typeof fetch !== 'undefined') {
    try {
      void fetch('/api/playback/report-failure', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
        keepalive: true,
      }).catch(() => undefined);
    } catch { /* must never throw */ }
  }
}
