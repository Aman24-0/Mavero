/**
 * PostHog — SERVER-SIDE capture (2026-12-01).
 *
 * Some events are more trustworthy from the server than from the browser:
 * resolver failures happen in a Netlify function, so an ad-blocker, a closed tab
 * or a CSP hiccup on the client can never lose them.
 *
 * Same transport as the client module (the HTTP ingest endpoint), same public
 * key — no SDK, no extra dependency. Dark by default and fire-and-forget: a
 * failed capture is swallowed, because analytics must never affect a request.
 */

import { env as publicEnv } from '$env/dynamic/public';

const TIMEOUT_MS = 3_000;

function apiKey(): string {
  return (publicEnv.PUBLIC_POSTHOG_KEY ?? '').trim();
}

function host(): string {
  return (publicEnv.PUBLIC_POSTHOG_HOST ?? 'https://eu.i.posthog.com').trim().replace(/\/+$/, '');
}

export function serverAnalyticsConfigured(): boolean {
  return apiKey().length > 0;
}

/**
 * Captures one server event. `distinctId` should be the user id when known,
 * otherwise a stable server-side bucket (`server:anonymous`) so PostHog does not
 * create a person per request.
 */
export async function captureServerEvent(
  event: string,
  props: Record<string, unknown> = {},
  distinctId = 'server:anonymous',
): Promise<void> {
  if (!serverAnalyticsConfigured()) return;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    await fetch(`${host()}/i/v0/e/`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        api_key: apiKey(),
        event,
        properties: { distinct_id: distinctId, $lib: 'mavero-server', ...props },
        timestamp: new Date().toISOString(),
      }),
      signal: controller.signal,
    });
  } catch {
    /* analytics must never surface */
  } finally {
    clearTimeout(timer);
  }
}

/** Convenience wrapper for the resolve route. */
export function captureResolveFailure(input: {
  code: string;
  status: number;
  mediaType?: string;
  tmdbId?: string;
  durationMs: number;
  userId?: string | null;
}): void {
  void captureServerEvent(
    'playback_failed',
    {
      surface: 'resolve',
      code: input.code,
      status: input.status,
      media_type: input.mediaType,
      tmdb_id: input.tmdbId,
      duration_ms: input.durationMs,
    },
    input.userId ?? 'server:anonymous',
  );
}
