/**
 * Google Analytics 4 client (2026-12-24) — traffic + event analytics.
 *
 * Mirrors the PostHog transport contract (posthog.ts) so both can run side by
 * side while GA4 is being evaluated:
 *
 *   * DARK BY DEFAULT — no PUBLIC_GA_ID → every call is a no-op.
 *   * NEVER THROWS — analytics can never affect playback, auth or navigation.
 *   * ADMIN EXCLUDED — /admin/* is not product traffic.
 *   * PRODUCTION ONLY — preview deploys, localhost and automation are not users.
 *   * SPA-AWARE — send_page_view is OFF; the layout sends one page_view per
 *     client-side navigation (the same place it calls phPageview).
 *
 * No SDK: gtag.js is injected once and driven through the dataLayer shim.
 */

import { env as publicEnv } from '$env/dynamic/public';

type Props = Record<string, unknown>;

const PROD_HOSTS = new Set(['maveroweb.space', 'www.maveroweb.space']);
// `nexus 5x` is Googlebot's smartphone UA ("Linux; Android 6.0.1; Nexus 5X
// Build/MMB29P ... Chrome/159 Mobile Safari") — it has NO "Googlebot" token, so
// the old regex let it through and it appeared as a US "user" in GA4 (2026-12-24).
const BOT_UA = /bot|crawler|spider|headless|lighthouse|pagespeed|prerender|phantom|slurp|bingpreview|facebookexternalhit|whatsapp|telegram|nexus 5x|googleother|google-inspectiontool/i;

/** GA4 event-name rules: starts with a letter, [A-Za-z0-9_], ≤ 40 chars. */
const GA_EVENT_NAME = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
/** GA4 rejects these as custom event names. */
const GA_RESERVED = new Set(['page_view', 'session_start', 'first_visit', 'user_engagement', 'ad_impression']);

function gaId(): string {
  return (publicEnv.PUBLIC_GA_ID ?? '').trim();
}

/** True when GA4 is configured for this deployment. */
export function gaConfigured(): boolean {
  return gaId().length > 0;
}

/** Same four gates as posthog.ts — admin, non-prod host, automation, SSR. */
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

type Gtag = (...args: unknown[]) => void;

declare global {
  interface Window {
    gtag?: Gtag;
    dataLayer?: unknown[];
  }
}

let booted = false;

/** Inject gtag.js once. Safe to call repeatedly; a no-op when unconfigured. */
export function initGA(): void {
  if (typeof window === 'undefined' || booted) return;
  if (suppressed()) return;
  const id = gaId();
  if (!id) return;
  booted = true;
  try {
    window.dataLayer = window.dataLayer || [];
    // gtag() must push the ARGUMENTS object, not an array — GA4 depends on it.
    window.gtag = function gtag() {
      // eslint-disable-next-line prefer-rest-params
      window.dataLayer!.push(arguments);
    };
    window.gtag('js', new Date());
    // send_page_view: false — the SPA layout sends its own page_view per nav.
    window.gtag('config', id, { send_page_view: false });
    const script = document.createElement('script');
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`;
    document.head.appendChild(script);
  } catch {
    /* analytics must never break the app */
  }
}

/** One page_view per client-side navigation (called from the layout). */
export function gaPageview(pathname: string, search: string, title?: string): void {
  if (!booted || suppressed()) return;
  try {
    window.gtag?.('event', 'page_view', {
      page_path: `${pathname}${search}`,
      page_location: `${window.location.origin}${pathname}${search}`,
      ...(title ? { page_title: title } : {}),
    });
  } catch {
    /* noop */
  }
}

/**
 * Send one custom event. GA4 only accepts flat params (string | number |
 * boolean) — nested values are dropped, and a name that violates the GA4
 * rules is skipped rather than silently rejected by Google.
 */
export function gaEvent(event: string, props?: Props): void {
  if (!booted || suppressed()) return;
  if (!GA_EVENT_NAME.test(event) || GA_RESERVED.has(event)) return;
  try {
    const params: Record<string, string | number | boolean> = {};
    for (const [key, value] of Object.entries(props ?? {})) {
      if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
        params[key] = value;
      }
    }
    window.gtag?.('event', event, params);
  } catch {
    /* noop */
  }
}

/** Identify the signed-in user (the Supabase user id — never an email). */
export function gaIdentify(id: string): void {
  if (!booted || suppressed() || !id) return;
  try {
    window.gtag?.('set', 'user_id', id);
  } catch {
    /* noop */
  }
}

/** Clear the identity on sign-out. */
export function gaReset(): void {
  if (!booted || suppressed()) return;
  try {
    window.gtag?.('set', 'user_id', null);
  } catch {
    /* noop */
  }
}
