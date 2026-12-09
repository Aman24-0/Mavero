import type { RequestHandler } from './$types';
import { listEnabledAdSlots, getAdsEnabled, type PublicAdSlot } from '$lib/server/ads/ad-service';

/**
 * GET /ads/frame?placement=<key>
 *
 * Returns a COMPLETE minimal HTML document (NOT the SPA shell) that runs
 * inside an isolated same-origin iframe. The document carries its OWN
 * permissive CSP so Adsterra's loader can pull whatever it needs without
 * the app's strict CSP blocking it.
 *
 * FIX 1 — the frame OWNS the fill verdict (only it can see the ad's real
 * geometry). After injecting the ad, the frame polls every 400ms for up to
 * 10s using measure() — getBoundingClientRect on every ad node, skipping
 * display:none / visibility:hidden / opacity:0, requiring width≥20 AND
 * height≥20. When a real-sized node is found → postMessage to parent
 * {type:'mavero-ad-fill', placement, filled:true, height} + POST to
 * /api/ads/report {placement, status:'filled', detail:'<height>px'}.
 * After 10s with no fill → postMessage {filled:false, height:0} + POST
 * status:'empty'. Empty/disabled/master-off frame posts filled:false
 * immediately.
 */
function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/**
 * The measure + postMessage + report script injected into EVERY frame
 * document (after the ad markup). This is the authoritative fill detector.
 */
const MEASURE_SCRIPT = `<script type="text/javascript" data-cfasync="false">
(function(){
  var P="__PLACEMENT__";
  var DEADLINE=10000, POLL=400;
  var t0=Date.now(), timer=null, deadline=null, done=false;
  function measure(){
    var nodes=document.querySelectorAll('iframe, img, ins, video, canvas, div[id^="container-"], a > img');
    var best=0;
    for(var i=0;i<nodes.length;i++){
      var n=nodes[i];
      var r=n.getBoundingClientRect();
      var cs=getComputedStyle(n);
      if(cs.display==='none'||cs.visibility==='hidden'||parseFloat(cs.opacity)===0) continue;
      if(r.width>=20&&r.height>=20) best=Math.max(best, Math.round(r.height));
    }
    return best;
  }
  function post(filled, height){
    if(done) return; done=true;
    if(timer){clearInterval(timer);timer=null;}
    if(deadline){clearTimeout(deadline);deadline=null;}
    try{ parent.postMessage({type:'mavero-ad-fill',placement:P,filled:filled,height:height||0}, location.origin); }catch(e){}
    try{
      var s=filled?'filled':'empty';
      var x=new XMLHttpRequest();
      x.open('POST','/api/ads/report',true);
      x.setRequestHeader('Content-Type','application/json');
      x.send(JSON.stringify({placement:P,status:s,detail:(height||0)+'px'}));
    }catch(e){}
  }
  timer=setInterval(function(){
    var h=measure();
    if(h>0){ post(true,h); }
  },POLL);
  deadline=setTimeout(function(){ post(false,0); },DEADLINE);
})();
</script>`;

function buildAdDocument(slot: PublicAdSlot): string {
  const scriptUrl = escapeHtml(slot.script_url);
  const slotKey = escapeHtml(slot.slot_key);
  const placement = escapeHtml(slot.placement);
  const measureScript = MEASURE_SCRIPT.replace('__PLACEMENT__', placement);
  if (slot.kind === 'banner') {
    const w = slot.width ?? 728;
    const h = slot.height ?? 90;
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{margin:0;padding:0;box-sizing:border-box}html,body{background:transparent;overflow:hidden;width:${w}px;height:${h}px}</style></head><body><script type="text/javascript">atOptions={key:"${slotKey}",format:"iframe",height:${h},width:${w},async:true};</script><script type="text/javascript" src="${scriptUrl}" async data-cfasync="false"></script>${measureScript}</body></html>`;
  }
  // native
  const containerId = escapeHtml(slot.container_id ?? `ad-${slot.placement}`);
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{margin:0;padding:0;box-sizing:border-box}html,body{background:transparent;overflow:hidden}</style></head><body><div id="${containerId}"></div><script type="text/javascript" src="${scriptUrl}" async data-cfasync="false"></script>${measureScript}</body></html>`;
}

/**
 * The empty/disabled/master-off document — posts filled:false immediately so
 * the parent collapses without waiting for a timeout.
 */
function buildEmptyDocument(placement: string): string {
  const p = escapeHtml(placement);
  return `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body><script type="text/javascript" data-cfasync="false">
(function(){
  try{ parent.postMessage({type:'mavero-ad-fill',placement:"${p}",filled:false,height:0}, location.origin); }catch(e){}
  try{
    var x=new XMLHttpRequest();
    x.open('POST','/api/ads/report',true);
    x.setRequestHeader('Content-Type','application/json');
    x.send(JSON.stringify({placement:"${p}",status:'empty',detail:'disabled/empty'}));
  }catch(e){}
})();
</script></body></html>`;
}

const FRAME_CSP = "default-src * data: blob: 'unsafe-inline' 'unsafe-eval'; frame-src *; frame-ancestors *";

function htmlResponse(html: string): Response {
  return new Response(html, {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'Content-Security-Policy': FRAME_CSP,
    },
  });
}

export const GET: RequestHandler = async ({ url, locals }) => {
  const placement = url.searchParams.get('placement') ?? '';
  if (!placement) return htmlResponse('<!DOCTYPE html><html><head></head><body></body></html>');
  try {
    const adsEnabled = await getAdsEnabled(locals.supabase);
    if (!adsEnabled) return htmlResponse(buildEmptyDocument(placement));
    const slots = await listEnabledAdSlots(locals.supabase);
    const slot = slots.find((s) => s.placement === placement);
    if (!slot) return htmlResponse(buildEmptyDocument(placement));
    return htmlResponse(buildAdDocument(slot));
  } catch {
    return htmlResponse(buildEmptyDocument(placement));
  }
};
