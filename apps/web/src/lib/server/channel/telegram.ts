/**
 * Telegram Channel auto-post — Bot API helpers (channel-scoped).
 *
 * A SMALL, self-contained client for the channel feature. The existing
 * `$lib/server/alerts/telegram.ts` module (operator alerts, Markdown, dedupe,
 * flood guards) is intentionally NOT touched — this feature has different
 * surfaces (sendPhoto with inline keyboards, deleteMessage, callback answers,
 * setWebhook) and its own env vars:
 *
 *   TELEGRAM_BOT_TOKEN        the bot (existing)
 *   TELEGRAM_CHANNEL_ID       the public channel (posts land here)
 *   TELEGRAM_CHAT_ID          the MaveroAlert chat (approval requests +
 *                             the only user allowed to press the buttons)
 *
 * Every helper returns a plain `{ ok, messageId?, description? }` — callers
 * decide how to persist failures (row.error) without exceptions crossing
 * feature boundaries. The token is never logged or returned.
 */

import { env } from '$env/dynamic/private';
import { PRODUCTION_ORIGIN } from '$lib/shared/seo';

const TG_TIMEOUT_MS = 10_000;
/** sendPhoto caption limit (Telegram hard cap for media captions). */
const CAPTION_LIMIT = 1_024;

export type TgOutcome = { ok: true; messageId: number } | { ok: false; description: string };

type TgApiResponse<T> = { ok?: boolean; result?: T; description?: string; error_code?: number };

function botToken(): string {
  return (env.TELEGRAM_BOT_TOKEN ?? '').trim();
}

/** True when token + channel + alert chat are all present (booleans only). */
export function channelTelegramConfigured(): boolean {
  return (
    botToken().length > 0 &&
    (env.TELEGRAM_CHANNEL_ID ?? '').trim().length > 0 &&
    (env.TELEGRAM_CHAT_ID ?? '').trim().length > 0
  );
}

/** True when the public channel id is configured (for posting). */
export function channelPostConfigured(): boolean {
  return botToken().length > 0 && (env.TELEGRAM_CHANNEL_ID ?? '').trim().length > 0;
}

function alertChatId(): string {
  return (env.TELEGRAM_CHAT_ID ?? '').trim();
}

function channelId(): string {
  return (env.TELEGRAM_CHANNEL_ID ?? '').trim();
}

async function tgCall<T>(method: string, payload: Record<string, unknown>): Promise<TgOutcome & { raw?: T }> {
  const token = botToken();
  if (!token) return { ok: false, description: 'TELEGRAM_BOT_TOKEN is not configured.' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TG_TIMEOUT_MS);
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const body = (await response.json().catch(() => ({}))) as TgApiResponse<T>;
    if (!response.ok || !body.ok) {
      return { ok: false, description: body.description ?? `HTTP ${response.status}` };
    }
    return { ok: true, messageId: 0, raw: body.result as T };
  } catch (error) {
    return { ok: false, description: error instanceof Error ? error.message : String(error) };
  } finally {
    clearTimeout(timer);
  }
}

/** Fits a caption under Telegram's media-caption limit (truncates the tail only). */
function fitCaption(caption: string): string {
  if (caption.length <= CAPTION_LIMIT) return caption;
  return caption.slice(0, CAPTION_LIMIT - 1) + '…';
}

type TgMessage = { message_id?: number };

/** Sends a photo post; `photo` is a public https URL (TMDB backdrop). */
export async function tgSendPhoto(
  chatId: string,
  photo: string,
  caption: string,
  replyMarkup: Record<string, unknown> | null,
): Promise<TgOutcome> {
  const response = await tgCall<TgMessage>('sendPhoto', {
    chat_id: chatId,
    photo,
    caption: fitCaption(caption),
    parse_mode: 'HTML',
    ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
  });
  if (!response.ok) return response;
  const messageId = response.raw?.message_id;
  return typeof messageId === 'number'
    ? { ok: true, messageId }
    : { ok: false, description: 'Telegram returned no message id.' };
}

/** Text fallback when there is no backdrop (or the photo URL was rejected). */
export async function tgSendMessage(
  chatId: string,
  text: string,
  replyMarkup: Record<string, unknown> | null,
): Promise<TgOutcome> {
  const response = await tgCall<TgMessage>('sendMessage', {
    chat_id: chatId,
    text: fitCaption(text),
    parse_mode: 'HTML',
    disable_web_page_preview: false,
    ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
  });
  if (!response.ok) return response;
  const messageId = response.raw?.message_id;
  return typeof messageId === 'number'
    ? { ok: true, messageId }
    : { ok: false, description: 'Telegram returned no message id.' };
}

export async function tgDeleteMessage(chatId: string, messageId: number): Promise<TgOutcome> {
  const response = await tgCall<unknown>('deleteMessage', { chat_id: chatId, message_id: messageId });
  if (!response.ok) return { ok: false, description: response.description };
  return { ok: true, messageId: 0 };
}

export async function tgAnswerCallbackQuery(callbackQueryId: string, text: string): Promise<void> {
  await tgCall<unknown>('answerCallbackQuery', {
    callback_query_id: callbackQueryId,
    text,
    show_alert: false,
  });
}

export async function tgSetWebhook(url: string, secretToken: string): Promise<TgOutcome> {
  const response = await tgCall<unknown>('setWebhook', {
    url,
    secret_token: secretToken,
    allowed_updates: ['callback_query'],
    drop_pending_updates: false,
  });
  if (!response.ok) return { ok: false, description: response.description };
  return { ok: true, messageId: 0 };
}

/** approve / reject keyboard for the approval request in the alert chat. */
export function approvalKeyboard(rowId: string): Record<string, unknown> {
  return {
    inline_keyboard: [[
      { text: '✅ Approve', callback_data: `approve:${rowId}` },
      { text: '❌ Reject', callback_data: `reject:${rowId}` },
    ]],
  };
}

/**
 * The PUBLIC post's buttons: watch links only (episode kinds and the
 * top-airing digest get a single "Watch now" button; everything else gets
 * Trailer (when known) + Watch on Mavero in one row).
 */
/**
 * Telegram inline-button URLs MUST be absolute — a relative `/watch/...` is
 * rejected with "Bad Request: inline keyboard button URL '...' is invalid:
 * URL host is empty" (hit in production on the first Approve, 2026-12-24).
 * The scanner stores app-relative paths, so normalise here — the single place
 * every channel keyboard is built.
 */
function absoluteUrl(raw: string | null | undefined): string {
  const url = (raw ?? '').trim();
  if (!url) return '';
  if (/^https?:\/\//i.test(url)) return url;
  return `${PRODUCTION_ORIGIN}${url.startsWith('/') ? '' : '/'}${url}`;
}

export function channelKeyboard(
  kind: string,
  trailerUrl: string | null,
  watchUrl: string | null,
): Record<string, unknown> | null {
  const watch = absoluteUrl(watchUrl);
  if (!watch) return null;
  const single = kind === 'episode' || kind === 'anime_episode' || kind === 'anime_top_airing';
  if (single) return { inline_keyboard: [[{ text: '▶ Watch now', url: watch }]] };
  const row: Array<Record<string, string>> = [];
  const trailer = absoluteUrl(trailerUrl);
  if (trailer) row.push({ text: '▶ Watch Trailer', url: trailer });
  row.push({ text: '▶ Watch on Mavero', url: watch });
  return { inline_keyboard: [row] };
}

export { alertChatId, channelId };
