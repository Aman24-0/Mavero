// ============================================================================
// Telegram Channel auto-post — the authenticated tick endpoint.
//
// POST /api/channel/tick
//   x-channel-secret: <CHANNEL_TICK_SECRET>
//   → 200 { ok, scannedAt, proposed, inserted, approvalsSent, errors[] }
//
// The scheduler entrance (GitHub Actions cron, 4×/day IST-aligned) runs the
// whole pipeline in ONE call:
//   1. scan TMDB → light candidates → dedup → enrich → insert 'pending' rows
//   2. pick up to 3 pending rows (release_date desc, popularity tie-break,
//      anime_top_airing only in free slots)
//   3. one APPROVAL REQUEST each → the MaveroAlert chat (TELEGRAM_CHAT_ID):
//      sendPhoto (backdrop) + caption + [✅ Approve] [❌ Reject] keyboard;
//      the returned message_id is stored on the row (status stays 'pending')
//
// SECURITY (ordered — rejection happens BEFORE any DB read or upstream
// request, mirroring the livetv scheduler tick):
//   1. METHOD: POST-only (GET is 405).
//   2. CONFIGURATION: no CHANNEL_TICK_SECRET ⇒ 503 fail-closed.
//   3. AUTH: the header secret is compared TIMING-SAFELY (SHA-256 digests via
//      timingSafeEqual); a mismatch is 401 before ANY work.
//   4. GUARD: the pick is hard-capped at 3 rows → ≤3 approval requests per
//      tick, structurally.
//
// A scan phase failure never blocks the approval phase (the backlog of
// pending rows is processed regardless); a per-row send failure is recorded
// on the row (error column) and retried on the next tick.
// ============================================================================

import { json } from '@sveltejs/kit';
import { createHash, timingSafeEqual } from 'node:crypto';
import { env } from '$env/dynamic/private';
import type { RequestHandler } from './$types';
import { pickForApproval, runChannelScan } from '$lib/server/channel/scanner';
import { markApprovalSent, pendingGroupSiblingIds, setRowError } from '$lib/server/channel/store';
import {
  alertChatId,
  approvalKeyboard,
  channelTelegramConfigured,
  tgSendPhoto,
  tgSendMessage,
} from '$lib/server/channel/telegram';

const NO_STORE = { 'cache-control': 'no-store' } as const;

/** Length-independent timing-safe secret comparison (SHA-256 digests). */
function verifyTickSecret(providedSecret: string | null | undefined, configuredSecret: string): boolean {
  const provided = (providedSecret ?? '').trim();
  if (configuredSecret.length === 0 || provided.length === 0) return false;
  const expectedDigest = createHash('sha256').update(configuredSecret).digest();
  const providedDigest = createHash('sha256').update(provided).digest();
  return timingSafeEqual(expectedDigest, providedDigest);
}

function fail(status: number, code: string, message: string) {
  return json({ ok: false, error: { code, message } }, { status, headers: NO_STORE });
}

export const POST: RequestHandler = async ({ request }) => {
  const configuredSecret = (env.CHANNEL_TICK_SECRET ?? '').trim();
  if (configuredSecret.length === 0) {
    return fail(503, 'CHANNEL_TICK_UNCONFIGURED', 'The channel tick is not configured on this deployment.');
  }
  if (!verifyTickSecret(request.headers.get('x-channel-secret'), configuredSecret)) {
    return fail(401, 'CHANNEL_TICK_UNAUTHORIZED', 'Unauthorized channel tick invocation.');
  }

  const summary = {
    scannedAt: new Date().toISOString(),
    proposed: 0,
    inserted: 0,
    approvalsSent: 0,
    errors: [] as string[],
  };

  // 1. Scan (best-effort — its failure must not block the approval backlog).
  try {
    const scan = await runChannelScan();
    summary.proposed = scan.proposed;
    summary.inserted = scan.inserted;
    summary.errors.push(...scan.errors);
  } catch (error) {
    summary.errors.push(`scan failed: ${error instanceof Error ? error.message : String(error)}`);
  }

  // 2. Pick (≤3) + 3. approval requests.
  if (!channelTelegramConfigured()) {
    summary.errors.push('Telegram env incomplete (TELEGRAM_BOT_TOKEN / TELEGRAM_CHANNEL_ID / TELEGRAM_CHAT_ID) — approvals not sent.');
    return json({ ok: summary.errors.length === 0, ...summary }, { headers: NO_STORE });
  }

  try {
    const rows = await pickForApproval(3);
    const chat = alertChatId();
    for (const row of rows) {
      try {
        const caption = row.caption ?? `🎬 <b>${row.title}</b>`;
        const keyboard = approvalKeyboard(row.id);
        let sent = row.backdrop_url
          ? await tgSendPhoto(chat, row.backdrop_url, caption, keyboard)
          : ({ ok: false, description: 'no backdrop' } as const);
        if (!sent.ok) {
          // Photo missing/rejected → text fallback with the same caption + keyboard.
          sent = await tgSendMessage(chat, caption, keyboard);
        }
        if (sent.ok) {
          // MULTI-EPISODE groups (owner rule, 2026-12-25): rows sharing the
          // group caption are ONE post — ONE approval message covers every
          // sibling row, so none of them is re-picked next tick.
          let siblingIds: string[] = [row.id];
          try {
            siblingIds = await pendingGroupSiblingIds(row);
          } catch (error) {
            summary.errors.push(`group lookup failed for ${row.kind} #${row.tmdb_id}: ${error instanceof Error ? error.message : String(error)}`);
          }
          for (const siblingId of siblingIds) {
            try {
              await markApprovalSent(siblingId, sent.messageId);
            } catch (error) {
              await setRowError(siblingId, `approval mark failed: ${error instanceof Error ? error.message : String(error)}`).catch(() => {});
            }
          }
          summary.approvalsSent += 1;
        } else {
          await setRowError(row.id, `approval send failed: ${sent.description}`);
          summary.errors.push(`approval send failed for ${row.kind} #${row.tmdb_id}: ${sent.description}`);
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        await setRowError(row.id, `approval error: ${message}`).catch(() => {});
        summary.errors.push(`approval error for ${row.kind} #${row.tmdb_id}: ${message}`);
      }
    }
  } catch (error) {
    summary.errors.push(`pick failed: ${error instanceof Error ? error.message : String(error)}`);
  }

  return json({ ok: true, ...summary }, { headers: NO_STORE });
};

export const GET: RequestHandler = () => fail(405, 'METHOD_NOT_ALLOWED', 'POST only.');
