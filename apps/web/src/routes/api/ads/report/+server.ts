import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { createSupabaseAdminClient } from '$lib/server/supabase/admin';
import { reportSlotStatus, listAllAdSlots } from '$lib/server/ads/ad-service';

/**
 * Public POST /api/ads/report — fire-and-forget outcome reporting from the
 * AdSlot component AND from the CSP violation catcher. Receives
 * { placement, status, durationMs?, detail?, blockedUri? } and upserts the
 * latest status into ad_slot_status (service-role write; placement is
 * validated against ad_slots so a public POST can't spoof arbitrary rows —
 * the special placement 'csp' is allowed for CSP-violation reports).
 *
 * FIX C: validates placement against ad_slots using the SERVICE-ROLE client
 * (RLS bypass). Never fails the client — returns 200 even on a DB error so
 * the AdSlot's fetch doesn't throw.
 */
const VALID_STATUSES = new Set(['filled', 'empty', 'error']);

export const POST: RequestHandler = async ({ request }) => {
  let body: { placement?: unknown; status?: unknown; durationMs?: unknown; detail?: unknown; blockedUri?: unknown; height?: unknown };
  try {
    body = await request.json();
  } catch {
    return json({ ok: false }, { status: 400 });
  }
  const placement = typeof body.placement === 'string' ? body.placement : '';
  const status = typeof body.status === 'string' && VALID_STATUSES.has(body.status) ? body.status : '';
  if (!placement || !status) return json({ ok: false }, { status: 400 });

  // FIX C: validate placement against ad_slots (service-role). The special
  // 'csp' placement is allowed for CSP-violation reports from the catcher.
  try {
    const admin = createSupabaseAdminClient();
    if (placement !== 'csp') {
      const slots = await listAllAdSlots(admin);
      if (!slots.some((s) => s.placement === placement)) {
        return json({ ok: false, error: 'unknown placement' });
      }
    }
    const height = typeof body.height === 'number' && body.height >= 0 ? body.height : null;
    const detail = [
      typeof body.durationMs === 'number' ? `${body.durationMs}ms` : '',
      typeof body.detail === 'string' && body.detail ? body.detail : '',
      typeof body.blockedUri === 'string' && body.blockedUri ? `blocked: ${body.blockedUri}` : '',
    ].filter(Boolean).join(' · ') || null;
    await reportSlotStatus(admin, placement, status, detail, height);
  } catch {
    // Never fail the client — the report is best-effort.
  }
  return json({ ok: true });
};
