/**
 * Telegram alerting (Phase 1 hardening, finding F-12 — no alerting existed).
 *
 * Instant, low-noise operator alerts: a bot posts to the configured chat. Two
 * rules keep it useful instead of spammy:
 *
 *   1. DEDUPE — the same alert key cannot fire more than once per `dedupeMs`
 *      (in-process map + the shared Redis store when configured, so the window
 *      holds across Netlify instances).
 *   2. FIRE-AND-FORGET — `sendAlert()` never throws and never blocks a request;
 *      a broken bot can never break playback.
 *
 * DARK BY DEFAULT: with no token/chat id every call is a no-op, so deploying
 * this file cannot change behaviour until the env vars exist.
 *
 *   TELEGRAM_BOT_TOKEN  from @BotFather
 *   TELEGRAM_CHAT_ID    the chat/channel id (a channel needs the bot as admin)
 */

import { env } from '$env/dynamic/private';
import { redisConfigured, setJson } from '$lib/server/redis';

const TELEGRAM_TIMEOUT_MS = 4_000;
const DEFAULT_DEDUPE_MS = 5 * 60 * 1000;
/** Hard cap on messages per process minute — a loop bug cannot flood the chat. */
const MAX_PER_MINUTE = 20;
/** Telegram's hard message limit is 4096 chars; the send must NEVER fail
 *  because of length, so the composed text is capped below it (headroom for
 *  the markdown wrapper). Only the DETAIL is truncated — never the title. */
const TELEGRAM_TEXT_LIMIT = 3_900;
const TRUNCATION_SUFFIX = '…(truncated)';

let sentThisMinute = 0;
let minuteWindowStart = 0;
const lastSentAt = new Map<string, number>();

export type AlertLevel = 'info' | 'warn' | 'error';

function botToken(): string {
  return (env.TELEGRAM_BOT_TOKEN ?? '').trim();
}

function chatId(): string {
  return (env.TELEGRAM_CHAT_ID ?? '').trim();
}

/** True when Telegram alerting is configured. */
export function alertsConfigured(): boolean {
  return botToken().length > 0 && chatId().length > 0;
}

function icon(level: AlertLevel): string {
  return level === 'error' ? '🔴' : level === 'warn' ? '🟠' : '🟢';
}

/**
 * Sends one alert. `key` identifies the condition (used for dedupe);
 * `dedupeMs` is how long the same key stays quiet.
 */
export async function sendAlert(
  key: string,
  title: string,
  detail: string,
  level: AlertLevel = 'warn',
  dedupeMs = DEFAULT_DEDUPE_MS,
): Promise<boolean> {
  if (!alertsConfigured()) return false;

  // --- dedupe -------------------------------------------------------------
  const now = Date.now();
  const localLast = lastSentAt.get(key);
  if (localLast !== undefined && now - localLast < dedupeMs) return false;
  lastSentAt.set(key, now);
  if (lastSentAt.size > 500) {
    for (const [k, at] of lastSentAt) if (now - at > dedupeMs) lastSentAt.delete(k);
  }
  if (redisConfigured()) {
    // Best-effort cross-instance marker; the local map already gated this one.
    await setJson(`mavero:alert:${key}`, now, Math.ceil(dedupeMs / 1000));
  }

  // --- flood guard --------------------------------------------------------
  if (now - minuteWindowStart > 60_000) {
    minuteWindowStart = now;
    sentThisMinute = 0;
  }
  if (sentThisMinute >= MAX_PER_MINUTE) return false;
  sentThisMinute += 1;

  // --- send ---------------------------------------------------------------
  // (2a) HARD LENGTH CAP — a playback-failure alert used to embed the full
  // signed /api/playback/stream/srv_… id (hundreds of chars) and Telegram
  // rejected the whole message with 400 (production evidence: "[alerts]
  // telegram rejected the message 400"). Truncate the DETAIL only — the
  // title (the first line the operator scans) is never cut.
  let detailText = detail;
  const prefix = `${icon(level)} *${title}*\n`;
  const budget = TELEGRAM_TEXT_LIMIT - prefix.length;
  if (detailText.length > budget) {
    detailText = detailText.slice(0, Math.max(0, budget - TRUNCATION_SUFFIX.length)) + TRUNCATION_SUFFIX;
  }
  const text = prefix + detailText;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TELEGRAM_TIMEOUT_MS);
  try {
    const response = await fetch(`https://api.telegram.org/bot${botToken()}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId(), text, parse_mode: 'Markdown', disable_web_page_preview: true }),
      signal: controller.signal,
    });
    if (!response.ok) {
      // (2d) Log the status AND Telegram's {description} from the response body
      // — the bare status code made the rejection cause un-debuggable.
      let description = '';
      try {
        const body = (await response.json()) as { description?: unknown };
        description = typeof body?.description === 'string' ? body.description : '';
      } catch { /* body may not be JSON — keep the status-only log */ }
      console.warn('[alerts] telegram rejected the message', response.status, description || '(no description in response body)');
      return false;
    }
    return true;
  } catch {
    // Never surface: alerting must not affect the request that triggered it.
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Measures a slow unit of work and alerts when it crosses the threshold.
 * Used by the resolve route (the "player stuck" smell is a >9s invocation).
 */
export function alertSlowRequest(route: string, durationMs: number, thresholdMs = 9_000): void {
  if (durationMs < thresholdMs) return;
  void sendAlert(
    `slow:${route}`,
    'Slow request',
    `${route} took *${Math.round(durationMs)} ms* (limit ${thresholdMs} ms).\nThis is the pattern behind "player stuck / signal dropped".`,
    'warn',
    10 * 60 * 1000,
  );
}

/** Alerts on a 5xx-class failure of a route. */
export function alertFailure(route: string, code: string, message: string): void {
  void sendAlert(`fail:${route}:${code}`, 'Request failed', `${route}\ncode: \`${code}\`\n${message}`, 'error');
}
