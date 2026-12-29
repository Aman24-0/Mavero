import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { extractSessionId } from '$lib/server/auth/jwt-session-id';
import { createSupabaseAdminClient } from '$lib/server/supabase/admin';
import { touchPresenceSession } from '$lib/server/presence/presence';

/**
 * POST /api/presence/ping
 *
 * Client heartbeat for the admin presence view ("who is online now").
 * The root layout posts this every 60s while the tab is VISIBLE and the
 * user is signed in; the pagehide beacon posts it once more on unload.
 *
 * Security:
 *   - Authentication required (locals.user from the server hook — the hook
 *     also enforces the session-revocation gate).
 *   - The session identity comes from the verified access token's
 *     session_id claim, NEVER from the request body.
 *   - The touch only updates the caller's OWN session row's last_seen_at
 *     (user_id + supabase_session_id + revoked_at IS NULL), throttled to
 *     one write per 30s per session in the service layer.
 *   - No body is read; nothing is returned beyond { ok }.
 */
export const POST: RequestHandler = async ({ locals }) => {
  const noStore = { 'cache-control': 'no-store' };
  const user = locals.user;
  if (!user) return json({ ok: false }, { status: 401, headers: noStore });

  const supabaseSessionId = extractSessionId(locals.session?.access_token ?? null);
  if (!supabaseSessionId) return json({ ok: false }, { status: 401, headers: noStore });

  try {
    await touchPresenceSession(createSupabaseAdminClient(), { userId: user.id, supabaseSessionId });
  } catch {
    // Presence is supporting infrastructure — never break the page.
  }
  return json({ ok: true }, { headers: noStore });
};
