import type { LayoutServerLoad } from './$types';
import { parseDeviceMetadata, readDeviceHintCookie, DEVICE_HINT_COOKIE } from '$lib/server/auth/device-metadata';
import { isAdminUser } from '$lib/server/streaming/admin-auth';
import { getAppConfig } from '$lib/server/app-config';
import { hasActiveAdFree } from '$lib/server/ads/ad-service';
import type { ClientDeviceType } from '$lib/shared/device-class';

// Phase 2-A (audit PERF-001) — Session resolution optimization.
//
// The server hook (src/hooks.server.ts) resolves auth ONCE per request and
// stores the result on `locals.session` / `locals.user`. The previous
// implementation re-called `locals.safeGetSession()` here — a SECOND
// Supabase Auth network roundtrip (getSession + getUser) on every page
// navigation. That doubled the auth cost of every server-rendered route.
//
// We now read the already-resolved `locals.user` directly. The hook is the
// authoritative resolver; re-resolving here added latency without adding
// security (the hook already failed-closed on missing env and on auth
// initialization errors — see hooks.server.ts). Routes whose session
// genuinely changes mid-request (e.g. /auth/reset after
// exchangeCodeForSession) still call safeGetSession themselves — they
// don't go through this layout projection.
//
// Phase 2-B (audit PERF-002) — Auth payload projection.
//
// The client only needs IDENTITY: an opaque user id, the email, the display
// name, and whether the user is authenticated. The previous implementation
// serialized the full Supabase `Session` (access_token, refresh_token,
// expires_at, …) AND the full `User` object (user_metadata, app_metadata,
// identities, …) into the page payload.
//
// We now serialize a minimal projection. No access token, no refresh token,
// no expires_at, no identities, no app_metadata, no aud, no SSB event tokens.
// The session object is preserved server-side (locals.session) for any
// server route that genuinely needs the access token (e.g. calling Supabase
// on behalf of the user); the client never receives it.
//
// Client consumers of the layout payload were updated to read
// `data.user?.email`, `data.user?.displayName`, `data.isAuthenticated`
// instead of `data.user?.email`, `data.user?.user_metadata?.display_name`,
// `Boolean(data.user)`. The shape is intentionally smaller — no client
// behavior depends on tokens or full user metadata.
//
// Newtask §7/RC-13 — Device-type projection.
//
// The device class is derived SERVER-SIDE from the request User-Agent plus
// client hints (sec-ch-ua brands for Brave detection, the descriptive
// mavero:device-hint cookie for iPad-as-Mac tablet detection) using the
// SAME parser that feeds the device_sessions registry — so what the UI
// decides always matches what the registry recorded for this request.
// This is descriptive metadata only: it is NOT an identity, NOT PII
// beyond the standard User-Agent, and NOT used for authorization.
// Derived capabilities live in src/lib/shared/device-class.ts so the
// big-screen / QR-scanner decision is identical on server and client.
export const load: LayoutServerLoad = async ({ locals, request, cookies }) => {
  const deviceMetadata = parseDeviceMetadata(request.headers.get('user-agent'), {
    clientHintsBrands: request.headers.get('sec-ch-ua'),
    touchCapable: readDeviceHintCookie(cookies.get(DEVICE_HINT_COOKIE)),
  });
  const deviceType: ClientDeviceType = deviceMetadata.deviceType;

  // projections were REMOVED together with the custom analytics pipeline
  // visitor identity — the layout no longer projects analytics fields.

  const user = locals.user;
  if (!user) {
    // Guests: app config only — fail-safe, never throws. No profiles
    // lookup is needed (zero extra DB cost for the unauthenticated
    // majority). Guests never have an ad-free subscription.
    const appConfig = await getAppConfig(locals.supabase);
    return { user: null, isAuthenticated: false, deviceType, devtoolExempt: false, isAdmin: false, appConfig, hasActiveAdFree: false };
  }
  // Authenticated users: the app-config read and the admin-capability
  // read are INDEPENDENT — they now run CONCURRENTLY (production-
  // hardening round). The layout runs on EVERY request, so the removed
  // serial wait is a direct cut off every authenticated server render.
  const userMeta = user.user_metadata;
  const displayName = typeof userMeta?.display_name === 'string' && userMeta.display_name.trim()
    ? userMeta.display_name.trim()
    : null;
  // DevTools-protection capability — server-resolved per request from
  // the TRUSTED session (locals.user, resolved by hooks.server.ts) via
  // the canonical profiles.role check. Non-throwing and fail-closed:
  // any lookup error resolves to false (protection ON). This boolean is
  // a UI-deterrence capability ONLY — it decides whether the client
  // initializes the DevTools detector; it is never an authorization
  // signal (requireAdmin()/RLS remain the sole security boundaries) and
  // no other profile data is exposed with it. One indexed PK read per
  // authenticated full page load — comparable to the session
  // registration the hook already performs.
  const [appConfig, devtoolExempt, adFree] = await Promise.all([
    getAppConfig(locals.supabase),
    isAdminUser(locals.supabase, user.id),
    hasActiveAdFree(locals.supabase, user.id)
  ]);
  return {
    user: {
      id: user.id,
      email: user.email,
      displayName,
      // Settings email-verified hint — a plain boolean projection (no
      // timestamps leave the server). `email_confirmed_at` is null until
      // Supabase confirms the address, so Boolean() is the honest flag.
      emailVerified: Boolean(user.email_confirmed_at)
    },
    isAuthenticated: true,
    deviceType,
    devtoolExempt,
    isAdmin: devtoolExempt,
    appConfig,
    hasActiveAdFree: adFree
  };
};
