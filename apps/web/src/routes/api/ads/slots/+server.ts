import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { listEnabledAdSlots, getAdsEnabled } from '$lib/server/ads/ad-service';

/**
 * Public GET /api/ads/slots — returns every ENABLED ad slot (RLS-gated:
 * anon/authenticated can only SELECT rows where enabled = true) AND the
 * master `adsEnabled` flag (ad_settings singleton). When the master switch
 * is OFF, `adsEnabled` is false and `slots` is returned empty (the client
 * never renders a single ad). The AdSlot component fetches this ONCE per
 * page load via the shared client cache. No auth required; no PII.
 */
export const GET: RequestHandler = async ({ locals }) => {
  try {
    const adsEnabled = await getAdsEnabled(locals.supabase);
    if (!adsEnabled) {
      // Master switch OFF — no slots, no ads anywhere.
      return json({ slots: [], adsEnabled: false }, {
        headers: { 'cache-control': 'public, max-age=30' },
      });
    }
    const slots = await listEnabledAdSlots(locals.supabase);
    return json({ slots, adsEnabled: true }, {
      headers: { 'cache-control': 'public, max-age=60' },
    });
  } catch {
    // Never break the page over an ad read — degrade to no ads.
    return json({ slots: [], adsEnabled: false }, { headers: { 'cache-control': 'no-store' } });
  }
};
