/**
 * GET /api/notifications — the notification panel feed (2026-12-02).
 *
 * Signed-in users get their own seen/dismissed state merged in; guests get the
 * same feed without state (the client keeps that in localStorage, so the panel
 * works signed-out without inventing identities).
 *
 * Never returns admin-internal fields (created_by, expires_at) and always caps
 * the list, so the endpoint stays cheap on every app open.
 */

import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

const LIMIT = 30;

export const GET: RequestHandler = async ({ locals }) => {
  const { data, error } = await locals.supabase
    .from('app_notifications')
    .select('id, title, body, level, link_url, link_label, published_at')
    .lte('published_at', new Date().toISOString())
    .order('published_at', { ascending: false })
    .limit(LIMIT);

  if (error) {
    return json({ ok: false, items: [] }, { status: 200, headers: { 'cache-control': 'no-store' } });
  }

  let state: Record<string, { seen: boolean; dismissed: boolean }> = {};
  if (locals.user) {
    const { data: rows } = await locals.supabase
      .from('app_notification_state')
      .select('notification_id, seen_at, dismissed_at')
      .eq('user_id', locals.user.id);
    state = Object.fromEntries(
      (rows ?? []).map((row) => [
        row.notification_id as string,
        { seen: Boolean(row.seen_at), dismissed: Boolean(row.dismissed_at) },
      ]),
    );
  }

  const items = (data ?? [])
    .map((row) => {
      const own = state[row.id as string];
      return {
        id: row.id as string,
        title: row.title as string,
        body: row.body as string,
        level: (row.level as string) ?? 'info',
        linkUrl: (row.link_url as string | null) ?? null,
        linkLabel: (row.link_label as string | null) ?? null,
        publishedAt: row.published_at as string,
        seen: own?.seen ?? false,
        dismissed: own?.dismissed ?? false,
      };
    })
    .filter((item) => !item.dismissed);

  return json({ ok: true, items }, { headers: { 'cache-control': 'no-store' } });
};
