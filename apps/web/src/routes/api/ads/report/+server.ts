import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { createSupabaseAdminClient } from '$lib/server/supabase/admin';
import { reportSlotStatus } from '$lib/server/ads/ad-service';

/**
 * Public POST /api/ads/report — fire-and-forget outcome reporting from the
 * AdSlot component. Receives { placement, status, durationMs, blockedUri? }
 * and upserts the latest status into ad_slot_status (service-role write;
 * placement is validated against ad_slots so a public POST can't spoof
 * arbitrary rows). The admin /admin/ads page reads this table for the live
 * green/red/grey status dots.
 *
 * The endpoint never fails the client (fire-and-forget): a DB error returns
 * 200 so the AdSlot's fetch doesn't throw.
 */
const VALID_STATUSES = new Set(['filled', 'empty', 'error']);

export const POST: RequestHandler = async ({ request }) => {
  let body: { placement?: unknown; status?: unknown; durationMs?: unknown; blockedUri?: unknown };
  try {
    body = await request.json();
  } catch {
    return json({ ok: false }, { status: 400 });
  }
  const placement = typeof body.placement === 'string' ? body.placement : '';
  const status = typeof body.status === 'string' && VALID_STATUSES.has(body.status) ? body.status : '';
  if (!placement || !status) return json({ ok: false }, { status: 400 });
  const detail = [
    typeof body.durationMs === 'number' ? `${body.durationMs}ms` : '',
    typeof body.blockedUri === 'string' && body.blockedUri ? `blocked: ${body.blockedUri}` : '',
  ].filter(Boolean).join(' · ') || null;
  try {
    const admin = createSupabaseAdminClient();
    await reportSlotStatus(admin, placement, status, detail);
  } catch {
    // Never fail the client — the report is best-effort.
  }
  return json({ ok: true });
};
