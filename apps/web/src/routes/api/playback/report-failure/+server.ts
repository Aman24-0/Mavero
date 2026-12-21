import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { sendAlert } from '$lib/server/alerts/telegram';

/**
 * C) Error telemetry — receives player-side failure reports from
 * trackPlaybackFailure(). Forwards to the existing Telegram alert channel
 * (same bot, same chat — no second channel) with structured fields.
 * Fire-and-forget: returns 200 always.
 *
 * 2026-12-21 hardening (the Dec-21 Telegram 400):
 *   * NEVER send a full signed stream URL — the `server` field used to carry
 *     `selectedServer || source.url.slice(0, 60)` (a /api/playback/stream/
 *     srv_… signed id, hundreds of chars). It is reduced to the HOST only,
 *     never a path or query.
 *   * A Reason line is derived from the stage/errorCode so the owner knows
 *     WHY a title failed without opening Netlify.
 */

/** (2b) Host-only sanitiser — strips scheme, path, query and credentials.
 *  A value that is not a URL passes through trimmed (it is already a label). */
function shortServerLabel(raw: string): string {
  const value = raw.trim();
  if (!value || value === 'unknown') return 'unknown';
  if (!value.includes('://')) return value.slice(0, 60);
  try {
    return new URL(value).host;
  } catch {
    return 'unknown';
  }
}

/** (2c) Reason taxonomy derived from the failure stage + error code — the
 *  same classes the resolver/player logs already use. */
function reasonFor(stage: string, errorCode: string, errorMessage: string): string {
  const hay = `${errorCode} ${errorMessage}`.toLowerCase();
  if (hay.includes('timeout') || hay.includes('timed out') || stage === 'timeout' || stage === 'stall-recovery') return 'timeout';
  if (stage === 'embed-load') return 'embed-crash';
  if (hay.includes('403') || hay.includes('forbidden') || hay.includes('blocked')) return 'upstream-403';
  if (stage === 'resolve') return 'no-sources';
  if (hay.includes('decrypt')) return 'decrypt-failed';
  if (stage === 'media-error') return 'unknown';
  return 'unknown';
}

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
  // (2b) NEVER a signed URL — host only (or an already-short label).
  const server = shortServerLabel(typeof body.server === 'string' ? body.server : 'unknown');
  const errorCode = typeof body.errorCode === 'string' ? body.errorCode : '';
  const errorMessage = typeof body.errorMessage === 'string' ? body.errorMessage : '';
  const elapsedMs = typeof body.elapsedMs === 'number' ? body.elapsedMs : 0;
  const reason = reasonFor(stage, errorCode, errorMessage);

  const detail = [
    `Reason: ${reason}`,
    `Stage: ${stage}`,
    `Title: ${title}`,
    `Source: ${source}`,
    `Server: ${server}`,
    errorCode ? `Code: ${errorCode}` : '',
    errorMessage ? `Message: ${errorMessage}` : '',
    elapsedMs > 0 ? `Elapsed: ${elapsedMs}ms` : '',
  ].filter(Boolean).join('\n');

  // Reuse the existing Telegram alert sender — same bot, same chat.
  // The sender caps the text at 3900 chars (2a) so length can never 400.
  void sendAlert(
    `playback-fail:${stage}:${source}:${title}`,
    `Playback failed: ${stage}`,
    detail,
    'error',
    60_000, // 1-minute dedupe per stage+source+title
  );

  return json({ ok: true });
};
