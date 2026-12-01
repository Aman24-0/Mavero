/**
 * GET /api/admin/alerts/test — sends one Telegram alert so the operator can
 * verify the bot/chat wiring without waiting for a real incident.
 *
 * ADMIN ONLY (requireAdmin). Never sends the token or the chat id back.
 */

import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { requireAdmin } from '$lib/server/streaming/admin-auth';
import { alertsConfigured, sendAlert } from '$lib/server/alerts/telegram';
import { redisConfigured } from '$lib/server/redis';

export const GET: RequestHandler = async ({ locals }) => {
  await requireAdmin(locals, { redirectTo: '/admin/system/api-sources' });

  if (!alertsConfigured()) {
    return json(
      { ok: false, error: { code: 'ALERTS_NOT_CONFIGURED', message: 'TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID are not set.' } },
      { status: 400, headers: { 'cache-control': 'no-store' } },
    );
  }

  const started = Date.now();
  const sent = await sendAlert(
    `test:${started}`,
    'Mavero alerts are live',
    [
      'This is a test message from the Mavero player backend.',
      `• shared store: ${redisConfigured() ? 'connected' : 'not configured (in-memory fallback)'}`,
      `• time: ${new Date(started).toISOString()}`,
    ].join('\n'),
    'info',
    0,
  );

  return json(
    { ok: sent, sent, durationMs: Date.now() - started },
    { status: sent ? 200 : 502, headers: { 'cache-control': 'no-store' } },
  );
};
