// ============================================================================
// Telegram Channel auto-post — the Telegram webhook (callback_query handler).
//
// POST /api/channel/webhook
//   X-Telegram-Bot-Api-Secret-Token: <TELEGRAM_WEBHOOK_SECRET>   (Telegram sets it)
//   body: a Telegram update (only callback_query updates are enabled)
//
// SECURITY (fail-closed, BEFORE any DB/TMDB/Telegram work):
//   1. METHOD: POST-only (GET is 405).
//   2. SECRET: the X-Telegram-Bot-Api-Secret-Token header must equal
//      TELEGRAM_WEBHOOK_SECRET (timing-safe compare; a missing env or a
//      mismatch is 401).
//   3. OWNER: the presser's Telegram user id must equal TELEGRAM_CHAT_ID —
//      only the owner can approve/reject (per the feature contract).
//
// FLOW (callback_query):
//   answerCallbackQuery first (fast ack), then:
//   approve:<row id> → sendPhoto to TELEGRAM_CHANNEL_ID with the stored
//     caption + inline URL buttons (Watch Trailer when known, Watch on
//     Mavero / Watch now), store telegram_channel_message_id, status =
//     'posted', posted_at = now(), then DELETE the approval message from
//     the alert chat.
//   reject:<row id> → DELETE the approval message, status = 'rejected'
//     (the row remains, so the unique index can never re-propose it).
//
// RESPONSE DISCIPLINE: Telegram retries non-2xx webhooks, so EVERY verified
// update gets 200 — processing errors are answered via answerCallbackQuery
// and logged, never surfaced as HTTP failures.
// ============================================================================

import { json } from '@sveltejs/kit';
import { createHash, timingSafeEqual } from 'node:crypto';
import { env } from '$env/dynamic/private';
import type { RequestHandler } from './$types';
import { getPost, markPosted, markRejected, setRowError } from '$lib/server/channel/store';
import {
  alertChatId,
  channelKeyboard,
  channelTelegramConfigured,
  channelId,
  tgAnswerCallbackQuery,
  tgDeleteMessage,
  tgSendPhoto,
  tgSendMessage,
} from '$lib/server/channel/telegram';

const NO_STORE = { 'cache-control': 'no-store' } as const;

type TelegramCallbackQuery = {
  id?: string;
  data?: string;
  from?: { id?: number };
};

type TelegramUpdate = { callback_query?: TelegramCallbackQuery };

/** Length-independent timing-safe secret comparison (SHA-256 digests). */
function verifyWebhookSecret(providedSecret: string | null | undefined, configuredSecret: string): boolean {
  const provided = (providedSecret ?? '').trim();
  if (configuredSecret.length === 0 || provided.length === 0) return false;
  const expectedDigest = createHash('sha256').update(configuredSecret).digest();
  const providedDigest = createHash('sha256').update(provided).digest();
  return timingSafeEqual(expectedDigest, providedDigest);
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function handleCallback(cb: TelegramCallbackQuery): Promise<void> {
  const cbId = String(cb.id ?? '');
  const data = typeof cb.data === 'string' ? cb.data : '';
  const presserId = String(cb.from?.id ?? '');
  const ownerChatId = alertChatId();

  // Only the owner presses these buttons (user id === TELEGRAM_CHAT_ID).
  if (!ownerChatId || presserId !== ownerChatId) {
    await tgAnswerCallbackQuery(cbId, '⛔ Only the owner can approve channel posts.');
    return;
  }

  const match = /^(approve|reject):([0-9a-f-]{36})$/i.exec(data);
  if (!match) {
    await tgAnswerCallbackQuery(cbId, 'Unknown action.');
    return;
  }
  const action = match[1].toLowerCase();
  const rowId = match[2];

  const row = await getPost(rowId);
  if (!row) {
    await tgAnswerCallbackQuery(cbId, '⚠️ Post row not found (already deleted?).');
    return;
  }

  const deleteApprovalMessage = async (): Promise<void> => {
    if (row.telegram_alert_message_id) {
      await tgDeleteMessage(ownerChatId, row.telegram_alert_message_id);
    }
  };

  if (action === 'reject') {
    await deleteApprovalMessage().catch(() => {});
    await markRejected(row.id);
    await tgAnswerCallbackQuery(cbId, '❌ Rejected — never auto-proposed again.');
    return;
  }

  // approve
  if (row.status === 'posted') {
    await tgAnswerCallbackQuery(cbId, 'Already posted to the channel.');
    return;
  }
  if (!channelTelegramConfigured()) {
    await setRowError(row.id, 'approve failed: TELEGRAM_BOT_TOKEN / TELEGRAM_CHANNEL_ID / TELEGRAM_CHAT_ID missing');
    await tgAnswerCallbackQuery(cbId, '⚠️ Channel not configured — check the server env.');
    return;
  }
  const keyboard = channelKeyboard(row.kind, row.trailer_url, row.watch_url);
  if (!keyboard) {
    await setRowError(row.id, 'approve failed: no watch URL on the row');
    await tgAnswerCallbackQuery(cbId, '⚠️ Post has no watch URL — rejected send.');
    return;
  }
  const caption = row.caption ?? `🎬 <b>${row.title}</b>`;
  let sent = row.backdrop_url
    ? await tgSendPhoto(channelId(), row.backdrop_url, caption, keyboard)
    : ({ ok: false, description: 'no backdrop' } as const);
  if (!sent.ok) {
    sent = await tgSendMessage(channelId(), caption, keyboard);
  }
  if (!sent.ok) {
    await setRowError(row.id, `channel send failed: ${sent.description}`);
    await tgAnswerCallbackQuery(cbId, '⚠️ Send failed — the row stays pending, try again.');
    return;
  }
  await markPosted(row.id, sent.messageId);
  await deleteApprovalMessage().catch(() => {});
  await tgAnswerCallbackQuery(cbId, '✅ Posted to the channel.');
}

export const POST: RequestHandler = async ({ request }) => {
  const configuredSecret = (env.TELEGRAM_WEBHOOK_SECRET ?? '').trim();
  if (
    !verifyWebhookSecret(request.headers.get('x-telegram-bot-api-secret-token'), configuredSecret)
  ) {
    return json({ ok: false, error: { code: 'WEBHOOK_UNAUTHORIZED', message: 'Unauthorized webhook call.' } }, { status: 401, headers: NO_STORE });
  }

  let update: TelegramUpdate;
  try {
    update = (await request.json()) as TelegramUpdate;
  } catch {
    // Not JSON — still 200 (Telegram only needs the delivery ack).
    return json({ ok: true }, { headers: NO_STORE });
  }

  const cb = update?.callback_query;
  if (!cb) return json({ ok: true }, { headers: NO_STORE });

  try {
    await handleCallback(cb);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn('[channel-webhook] callback handling failed:', message);
    try {
      await tgAnswerCallbackQuery(String(cb.id ?? ''), '⚠️ Processing error — check the admin page.');
    } catch {
      /* the ack is best-effort */
    }
  }

  // ALWAYS 200 (Telegram retries non-2xx webhooks).
  return json({ ok: true }, { headers: NO_STORE });
};

export const GET: RequestHandler = () =>
  json({ ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: 'POST only.' } }, { status: 405, headers: NO_STORE });
