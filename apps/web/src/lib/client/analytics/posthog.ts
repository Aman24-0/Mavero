/**
 * PostHog client (2026-12-01) — product analytics transport.
 *
 * WHY NO `posthog-js`: adding the SDK means a new dependency + lockfile churn for
 * a handful of events. PostHog's documented HTTP ingestion endpoint does the same
 * job in ~60 lines, keeps the bundle untouched, and gives exact control over the
 * event budget (~1M events/month on the free tier).
 *
 * Contract:
 *   * DARK BY DEFAULT — no `PUBLIC_POSTHOG_KEY` → every call is a no-op.
 *   * NEVER THROWS — analytics can never affect playback, auth or navigation.
 *   * IDENTITY — a persisted anonymous id (localStorage) until sign-in, then the
 *     Supabase user id. The email is never sent.
 *   * ADMIN EXCLUDED — /admin/* is not product traffic.
 *   * `keepalive` — events survive an in-flight navigation (the player uses SPA
 *     links everywhere).
 */

import { env as publicEnv } from '$env/dynamic/public';

type Props = Record<string, unknown>;

const ANON_KEY = 'mavero:ph-anon-id';
/** PostHog batches nothing for us: we send small JSON bodies one at a time. */
const SEND_TIMEOUT_MS = 4_000;

function apiKey(): string {
  return (publicEnv.PUBLIC_POSTHOG_KEY ?? '').trim();
}

/**
 * Ingest base URL.
 *
 * `PUBLIC_POSTHOG_PROXY_URL` (e.g. https://stream.maveroweb.space/ingest) wins:
 * it routes events through OUR Cloudflare Worker, so ad-blockers that block
 * *.posthog.com cannot drop them. Falls back to the direct ingest host.
 */
function host(): string {
  // Our own Worker is the DEFAULT (no env needed): ad-blockers cannot block it.
  const proxy = (publicEnv.PUBLIC_POSTHOG_PROXY_URL ?? 'https://ingest.maveroweb.space').trim().replace(/\/+$/, '');
  if (proxy) return proxy;
  return (publicEnv.PUBLIC_POSTHOG_HOST ?? 'https://eu.i.posthog.com').trim().replace(/\/+$/, '');
}

/** True when PostHog is configured for this deployment. */
export function posthogConfigured(): boolean {
  return apiKey().length > 0;
}

/**
 * TRUE when this page must NOT send analytics. Four gates, in order of impact:
 *
 *   1. SSR / no window.
 *   2. /admin/* — the control surface is not product traffic.
 *   3. NON-PRODUCTION HOSTS (deploy previews, *.netlify.app, *.workers.dev,
 *      localhost). Preview deploys were inflating the numbers with our own
 *      builds; only the real domain counts.
 *   4. AUTOMATION — `navigator.webdriver` plus the user-agent markers used by
 *      Lighthouse/PageSpeed, headless Chrome and crawlers. These run real JS from
 *      datacentres (mostly US), so without this gate they look exactly like
 *      users. Clarity already drops them; PostHog does not.
 */
const PROD_HOSTS = new Set(['maveroweb.space', 'www.maveroweb.space']);
const BOT_UA = /bot|crawler|spider|headless|lighthouse|pagespeed|prerender|phantom|slurp|bingpreview|facebookexternalhit|whatsapp|telegram|nexus 5x|googleother|google-inspectiontool/i;

function suppressed(): boolean {
  if (typeof window === 'undefined') return true;
  const { pathname, hostname } = window.location ?? { pathname: '', hostname: '' };
  if (pathname.indexOf('/admin') === 0) return true;
  if (!PROD_HOSTS.has(hostname)) return true;
  const nav = window.navigator as Navigator | undefined;
  if (nav?.webdriver === true) return true;
  if (BOT_UA.test(nav?.userAgent ?? '')) return true;
  return false;
}

function uuid(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  } catch {
    /* fall through */
  }
  return `anon-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Stable anonymous id for this browser (never an email, never a user id). */
function anonId(): string {
  try {
    const existing = window.localStorage.getItem(ANON_KEY);
    if (existing) return existing;
    const created = uuid();
    window.localStorage.setItem(ANON_KEY, created);
    return created;
  } catch {
    return uuid();
  }
}

/** The identity used for `distinct_id` — the signed-in user once known. */
let identifiedId: string | null = null;

/** True once `phIdentify()` has run in this page lifetime. */
export function posthogIdentified(): boolean {
  return identifiedId !== null;
}

/**
 * Sends one event. Fire-and-forget: a failed send is swallowed, because losing
 * an analytics event must never be visible to a user.
 */
/**
 * Device context. The SDK derives these automatically; on the raw HTTP path we
 * send them ourselves so dashboards can break down by browser/OS/device and so a
 * 1-event "user" from a datacentre is obvious at a glance.
 */
function deviceContext(): Props {
  try {
    const ua = window.navigator?.userAgent ?? '';
    const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Unknown';
    const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad|iPod/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'Unknown';
    const device = /iPad|Tablet/.test(ua) ? 'Tablet' : /Mobi|Android|iPhone/.test(ua) ? 'Mobile' : 'Desktop';
    return { $browser: browser, $os: os, $device_type: device };
  } catch {
    return {};
  }
}

function send(event: string, properties: Props, distinctId?: string): void {
  if (!posthogConfigured() || suppressed()) return;
  const distinct_id = distinctId ?? identifiedId ?? anonId();
  const body = JSON.stringify({
    api_key: apiKey(),
    event,
    properties: {
      distinct_id,
      // `$lib` marks the source so PostHog can separate our events from SDK ones.
      $lib: 'mavero-web',
      ...deviceContext(),
      ...properties,
    },
    timestamp: new Date().toISOString(),
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
  try {
    void fetch(`${host()}/i/v0/e/`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
      keepalive: true,
      signal: controller.signal,
    })
      .catch(() => {})
      .finally(() => clearTimeout(timer));
  } catch {
    clearTimeout(timer);
  }
}

/** Kept for API compatibility with the SDK-shaped call sites. */
export async function initPostHog(): Promise<void> {
  // Nothing to boot: the transport is stateless. The call stays so the layout
  // reads naturally and a future SDK swap needs no call-site change.
}

/** Capture one event. Never throws. */
export function phTrack(event: string, props?: Props): void {
  try {
    send(event, props ?? {});
  } catch {
    /* noop */
  }
}

/** Capture a pageview (SPA navigation aware — the layout calls this). */
export function phPageview(pathname: string, search: string, title?: string): void {
  try {
    const url = `${window.location.origin}${pathname}${search}`;
    send('$pageview', {
      $current_url: url,
      $pathname: pathname,
      ...(title ? { $title: title } : {}),
    });
  } catch {
    /* noop */
  }
}

/** Identify the signed-in user. `id` is the Supabase user id; no email. */
export function phIdentify(id: string, props?: Props): void {
  if (!posthogConfigured() || suppressed() || !id) return;
  identifiedId = id;
  try {
    send('$identify', { $set: { ...(props ?? {}) }, $anon_distinct_id: anonId() }, id);
  } catch {
    /* noop */
  }
}

/** Clear the identity on sign-out (next session starts anonymous). */
export function phReset(): void {
  identifiedId = null;
}

/** Super properties (sent with every event from now on). */
let superProps: Props = {};
export function phRegister(props: Props): void {
  superProps = { ...superProps, ...props };
  try {
    send('$set', { $set: superProps });
  } catch {
    /* noop */
  }
}
