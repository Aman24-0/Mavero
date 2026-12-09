import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { listEnabledAdSlots } from '$lib/server/ads/ad-service';

/**
 * Public GET /api/ads/slots — returns every ENABLED ad slot (RLS-gated:
 * anon/authenticated can only SELECT rows where enabled = true). The AdSlot
 * component fetches this ONCE per page load via the shared client cache and
 * reads its placement from the result. No auth required; no PII.
 *
 * The response is cached at the browser for 60s (the admin edits land on the
 * NEXT page load — the whole point of the /admin/ads table is that a key
 * change needs NO deploy).
 */
export const GET: RequestHandler = async ({ locals }) => {
  try {
    const slots = await listEnabledAdSlots(locals.supabase);
    return json({ slots }, {
      headers: { 'cache-control': 'public, max-age=60' },
    });
  } catch {
    // Never break the page over an ad read — degrade to no ads.
    return json({ slots: [] }, { headers: { 'cache-control': 'no-store' } });
  }
};
