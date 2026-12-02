/**
 * POST /api/notifications/state — mark a notification SEEN or DISMISSED.
 *
 *   seen    → the auto-opened sheet was closed; the item stays in the panel.
 *   dismiss → "clear"; the item leaves that user's panel for good.
 *
 * Guests have no rows: the client keeps the same state in localStorage and the
 * endpoint simply answers ok, so the UI has one code path.
 */

import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const POST: RequestHandler = async ({ request, locals }) => {
  let payload: { id?: unknown; action?: unknown };
  try {
    payload = await request.json();
  } catch {
    return json({ ok: false, error: 'INVALID_BODY' }, { status: 400 });
  }

  const id = typeof payload.id === 'string' ? payload.id : '';
  const action = payload.action === 'dismiss' ? 'dismiss' : payload.action === 'seen' ? 'seen' : '';
  if (!UUID.test(id) || !action) return json({ ok: false, error: 'INVALID_INPUT' }, { status: 400 });

  if (!locals.user) return json({ ok: true, guest: true }, { headers: { 'cache-control': 'no-store' } });

  const now = new Date().toISOString();
  const patch = action === 'dismiss' ? { dismissed_at: now, seen_at: now } : { seen_at: now };

  const { error } = await locals.supabase
    .from('app_notification_state')
    .upsert({ user_id: locals.user.id, notification_id: id, ...patch }, { onConflict: 'user_id,notification_id' });

  if (error) return json({ ok: false, error: 'WRITE_FAILED' }, { status: 500 });
  return json({ ok: true }, { headers: { 'cache-control': 'no-store' } });
};
