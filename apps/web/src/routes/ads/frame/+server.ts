import type { RequestHandler } from './$types';
import { listEnabledAdSlots, getAdsEnabled, type PublicAdSlot } from '$lib/server/ads/ad-service';

/**
 * FIX A(a): GET /ads/frame?placement=<key>
 *
 * Returns a COMPLETE minimal HTML document (NOT the SPA shell) that runs
 * inside an isolated same-origin iframe. The document carries its OWN
 * permissive CSP ("default-src * data: blob: 'unsafe-inline' 'unsafe-eval';
 * frame-src *") so Adsterra's loader can pull whatever resources it needs
 * (eval, blob, extra CDNs) WITHOUT the app's strict CSP blocking them. The
 * app's CSP no longer needs ANY ad host — the ad lives in this document.
 *
 * The document:
 *   - transparent background, no margins
 *   - reads ?placement, looks up the matching ENABLED ad_slots row
 *   - checks ad_settings.ads_enabled — if OFF, returns an empty body
 *   - native → container div + script; banner → window.atOptions + script
 *   - data-cfasync="false" on every injected script
 *
 * Cache-Control: no-store (the admin edits land immediately).
 */
function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function buildAdDocument(slot: PublicAdSlot): string {
  const scriptUrl = escapeHtml(slot.script_url);
  const slotKey = escapeHtml(slot.slot_key);
  if (slot.kind === 'banner') {
    const w = slot.width ?? 728;
    const h = slot.height ?? 90;
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{margin:0;padding:0;box-sizing:border-box}html,body{background:transparent;overflow:hidden;width:${w}px;height:${h}px}</style></head><body><script type="text/javascript">atOptions={key:"${slotKey}",format:"iframe",height:${h},width:${w},async:true};</script><script type="text/javascript" src="${scriptUrl}" async data-cfasync="false"></script></body></html>`;
  }
  // native
  const containerId = escapeHtml(slot.container_id ?? `ad-${slot.placement}`);
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{margin:0;padding:0;box-sizing:border-box}html,body{background:transparent;overflow:hidden}</style></head><body><div id="${containerId}"></div><script type="text/javascript" src="${scriptUrl}" async data-cfasync="false"></script></body></html>`;
}

const EMPTY_DOC = '<!DOCTYPE html><html><head><meta charset="utf-8"></head><body></body></html>';

const FRAME_CSP = "default-src * data: blob: 'unsafe-inline' 'unsafe-eval'; frame-src *; frame-ancestors *";

export const GET: RequestHandler = async ({ url, locals }) => {
  const placement = url.searchParams.get('placement') ?? '';
  if (!placement) {
    return new Response(EMPTY_DOC, {
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'Content-Security-Policy': FRAME_CSP,
      },
    });
  }
  try {
    const adsEnabled = await getAdsEnabled(locals.supabase);
    if (!adsEnabled) {
      return new Response(EMPTY_DOC, {
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
          'Content-Security-Policy': FRAME_CSP,
        },
      });
    }
    const slots = await listEnabledAdSlots(locals.supabase);
    const slot = slots.find((s) => s.placement === placement);
    if (!slot) {
      return new Response(EMPTY_DOC, {
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
          'Content-Security-Policy': FRAME_CSP,
        },
      });
    }
    const html = buildAdDocument(slot);
    return new Response(html, {
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'Content-Security-Policy': FRAME_CSP,
      },
    });
  } catch {
    return new Response(EMPTY_DOC, {
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'Content-Security-Policy': FRAME_CSP,
      },
    });
  }
};
