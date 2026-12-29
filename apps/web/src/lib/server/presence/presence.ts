/**
 * User presence (2026-12-29) — "who is online now" + "when was this user
 * last online".
 *
 * Source of truth is the EXISTING device_sessions registry:
 *   - every authenticated server request already heartbeats last_seen_at
 *     (hooks.server.ts → register_device_session RPC, throttled 5 min);
 *   - the client ALSO posts a tiny presence ping while its tab is VISIBLE
 *     (POST /api/presence/ping, every 60s) so a user watching something
 *     (long client-side stretches with no server request) still counts as
 *     online.
 *
 * ONLINE WINDOW = 2 minutes. The ping runs every 60s while the tab is
 * visible, so a live viewer stays inside the window; hiding the tab /
 * closing the page stops the pings and the user drops offline within two
 * minutes (the pagehide beacon is a last touch, not a guarantee).
 *
 * No new table: last_seen_at already exists, and the partial index
 * device_sessions_user_active_idx (user_id, last_seen_at DESC)
 * WHERE revoked_at IS NULL backs the per-user MAX query.
 */

import type { SupabaseAdminClient } from '$lib/server/supabase/admin';

/** A user counts as online when their last touch is inside this window. */
export const PRESENCE_ONLINE_WINDOW_MS = 2 * 60 * 1000; // 2 minutes

/** The ping never writes more than once per this interval per session. */
const PRESENCE_TOUCH_MIN_INTERVAL_MS = 30 * 1000; // 30 seconds

/** In-memory throttle cache (per server instance) — bounded. */
const touchCache = new Map<string, number>();
const TOUCH_CACHE_MAX_ENTRIES = 2000;

export type UserPresence = {
  /** ISO timestamp of the user's most recent session touch, or null. */
  lastSeenAt: string | null;
  /** True when lastSeenAt is inside the online window. */
  online: boolean;
};

/**
 * Touch the CURRENT device session's last_seen_at (throttled to one write
 * per 30s per session, plus an in-memory cache so repeat pings cost nothing).
 * Never throws — a presence write must never break a page.
 */
export async function touchPresenceSession(
  admin: SupabaseAdminClient,
  params: { userId: string; supabaseSessionId: string },
): Promise<boolean> {
  const nowMs = Date.now();
  const cacheKey = `${params.userId}:${params.supabaseSessionId}`;
  const cachedAt = touchCache.get(cacheKey);
  if (cachedAt !== undefined && nowMs - cachedAt < PRESENCE_TOUCH_MIN_INTERVAL_MS) return true;

  try {
    const cutoff = new Date(nowMs - PRESENCE_TOUCH_MIN_INTERVAL_MS).toISOString();
    const { data, error } = await admin
      .from('device_sessions')
      .update({ last_seen_at: new Date(nowMs).toISOString() })
      .eq('user_id', params.userId)
      .eq('supabase_session_id', params.supabaseSessionId)
      .is('revoked_at', null)
      .lt('last_seen_at', cutoff)
      .select('id');
    if (error) return false;

    if (touchCache.size >= TOUCH_CACHE_MAX_ENTRIES) {
      for (const [key, ts] of touchCache) {
        if (nowMs - ts >= PRESENCE_TOUCH_MIN_INTERVAL_MS) touchCache.delete(key);
      }
      if (touchCache.size >= TOUCH_CACHE_MAX_ENTRIES) {
        const oldest = touchCache.keys().next().value;
        if (oldest !== undefined) touchCache.delete(oldest);
      }
    }
    touchCache.set(cacheKey, nowMs);
    return (data ?? []).length > 0;
  } catch {
    return false;
  }
}

/**
 * Per-user presence map: user_id → { lastSeenAt, online }.
 * Reads ONLY non-revoked device_sessions rows (user_id + last_seen_at) and
 * takes the MAX per user in memory — the table is tiny (one row per device
 * session) and the query is served by the partial index.
 */
export async function getUserPresenceMap(
  admin: SupabaseAdminClient,
  nowMs: number = Date.now(),
): Promise<Record<string, UserPresence>> {
  const { data, error } = await admin
    .from('device_sessions')
    .select('user_id,last_seen_at')
    .is('revoked_at', null)
    .order('last_seen_at', { ascending: false })
    .limit(5000);
  if (error) return {};

  const latest = new Map<string, number>();
  for (const row of (data ?? []) as Array<{ user_id: string | null; last_seen_at: string | null }>) {
    if (!row.user_id || !row.last_seen_at) continue;
    const ts = Date.parse(row.last_seen_at);
    if (!Number.isFinite(ts)) continue;
    const current = latest.get(row.user_id);
    if (current === undefined || ts > current) latest.set(row.user_id, ts);
  }

  const map: Record<string, UserPresence> = {};
  for (const [userId, ts] of latest) {
    map[userId] = {
      lastSeenAt: new Date(ts).toISOString(),
      online: nowMs - ts <= PRESENCE_ONLINE_WINDOW_MS,
    };
  }
  return map;
}
