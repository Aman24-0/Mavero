import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { sendAlert } from '$lib/server/alerts/telegram';

/**
 * C) Error telemetry — receives player-side failure reports from
 * trackPlaybackFailure(). Forwards to the existing Telegram alert channel
 * (same bot, same chat — no second channel) with structured fields.
 * Fire-and-forget: returns 200 always.
 */
export const POST: RequestHandler = async ({ request }) => {
  let body: { stage?: unknown; title?: unknown; source?: unknown; server?: unknown; errorCode?: unknown; errorMessage?: unknown; elapsedMs?: unknown };
  try {
    body = await request.json();
  } catch {
    return json({ ok: false });
  }
  const stage = typeof body.stage === 'string' ? body.stage : 'unknown';
  const title = typeof body.title === 'string' ? body.title : 'unknown';
  const source = typeof body.source === 'string' ? body.source : 'unknown';
  const server = typeof body.server === 'string' ? body.server : 'unknown';
  const errorCode = typeof body.errorCode === 'string' ? body.errorCode : '';
  const errorMessage = typeof body.errorMessage === 'string' ? body.errorMessage : '';
  const elapsedMs = typeof body.elapsedMs === 'number' ? body.elapsedMs : 0;

  const detail = [
    `Stage: ${stage}`,
    `Title: ${title}`,
    `Source: ${source}`,
    `Server: ${server}`,
    errorCode ? `Code: ${errorCode}` : '',
    errorMessage ? `Message: ${errorMessage}` : '',
    elapsedMs > 0 ? `Elapsed: ${elapsedMs}ms` : '',
  ].filter(Boolean).join('\n');

  // Reuse the existing Telegram alert sender — same bot, same chat.
  void sendAlert(
    `playback-fail:${stage}:${source}:${title}`,
    `Playback failed: ${stage}`,
    detail,
    'error',
    60_000, // 1-minute dedupe per stage+source+title
  );

  return json({ ok: true });
};
