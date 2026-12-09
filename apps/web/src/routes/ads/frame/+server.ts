import type { RequestHandler } from './$types';
import { listEnabledAdSlots, getAdsEnabled, type PublicAdSlot } from '$lib/server/ads/ad-service';

/**
 * GET /ads/frame?placement=<key>
 *
 * Returns a COMPLETE minimal HTML document (NOT the SPA shell) that runs
 * inside an isolated same-origin iframe. The document carries its OWN
 * permissive CSP so Adsterra's loader can pull whatever it needs.
 *
 * FIX 1 — the frame OWNS the fill verdict. After injecting the ad, the frame
 * polls every 400ms for 10s. measure() queries ONLY real ad nodes
 * (iframe, img, ins, video, canvas — NOT script tags or the container div),
 * skips display:none / visibility:hidden / opacity:0, and requires
 * width≥20 AND height≥20. A banner that did not fill leaves no such node.
 *
 * FIX 5 — responsive: when window.innerWidth < 700, a 728x90 banner uses
 * the 300x250 key instead (mapped from detail.banner.mobile). The body uses
 * min-height (not a fixed height) so a taller creative is not clipped.
 *
 * On fill → postMessage {type:'mavero-ad-fill', placement, filled:true,
 * height} + POST /api/ads/report {placement, status:'filled', height}.
 * After 10s no fill → postMessage {filled:false, height:0} + POST
 * status:'empty'. Empty/disabled/master-off posts filled:false immediately.
 */
function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/**
 * The measure + postMessage + report script. Queries ONLY real ad nodes —
 * NOT <script> tags or the container <div>. A banner that didn't fill
 * leaves none of these nodes with real size.
 */
const MEASURE_SCRIPT = `<script type="text/javascript" data-cfasync="false">
(function(){
  var P="__PLACEMENT__";
  var DEADLINE=10000, POLL=400;
  var timer=null, deadline=null, done=false;
  function measure(){
    var nodes=document.querySelectorAll('iframe, img, ins, video, canvas');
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
      x.send(JSON.stringify({placement:P,status:s,height:height||0}));
    }catch(e){}
  }
  timer=setInterval(function(){
    var h=measure();
    if(h>0){ post(true,h); }
  },POLL);
  deadline=setTimeout(function(){ post(false,0); },DEADLINE);
})();
</script>`;

// FIX 5: the 300x250 mobile key — used when the viewport is < 700px for a
// 728x90 banner placement (a 728px unit inside a ~360px viewport is often
// not filled). The frame script swaps atOptions before the loader runs.
const MOBILE_KEY = 'ffec1f042e61dbf0fe39e655a06281ce';
const MOBILE_SCRIPT_URL = 'https://bancadeltempoidea.org/22/ffec1f042e61dbf0fe39e655a06281ce';

function buildAdDocument(slot: PublicAdSlot): string {
  const scriptUrl = escapeHtml(slot.script_url);
  const slotKey = escapeHtml(slot.slot_key);
  const placement = escapeHtml(slot.placement);
  const measureScript = MEASURE_SCRIPT.replace('__PLACEMENT__', placement);
  if (slot.kind === 'banner') {
    const w = slot.width ?? 728;
    const h = slot.height ?? 90;
    // FIX 5b: body uses min-height (not fixed height) so a taller creative
    // is not clipped. The responsive swap uses the mobile key on narrow
    // screens for 728x90 units.
    const responsiveSwap = w >= 700 ? `<script type="text/javascript" data-cfasync="false">
if(window.innerWidth<700){
  atOptions={key:"${MOBILE_KEY}",format:"iframe",height:250,width:300,async:true};
  document.write('<scr'+'ipt type="text/javascript" src="${MOBILE_SCRIPT_URL}" async data-cfasync="false"></scr'+'ipt>');
}else{
  atOptions={key:"${slotKey}",format:"iframe",height:${h},width:${w},async:true};
}</script><script type="text/javascript" src="${scriptUrl}" async data-cfasync="false"></script>` : `<script type="text/javascript">atOptions={key:"${slotKey}",format:"iframe",height:${h},width:${w},async:true};</script><script type="text/javascript" src="${scriptUrl}" async data-cfasync="false"></script>`;
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{margin:0;padding:0;box-sizing:border-box}html,body{background:transparent;overflow:hidden;min-height:${h}px;height:auto}</style></head><body>${responsiveSwap}${measureScript}</body></html>`;
  }
  // native
  const containerId = escapeHtml(slot.container_id ?? `ad-${slot.placement}`);
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{margin:0;padding:0;box-sizing:border-box}html,body{background:transparent;overflow-y:auto}</style></head><body><div id="${containerId}"></div><script type="text/javascript" src="${scriptUrl}" async data-cfasync="false"></script>${measureScript}</body></html>`;
}

function buildEmptyDocument(placement: string): string {
  const p = escapeHtml(placement);
  return `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body><script type="text/javascript" data-cfasync="false">
(function(){
  try{ parent.postMessage({type:'mavero-ad-fill',placement:"${p}",filled:false,height:0}, location.origin); }catch(e){}
  try{
    var x=new XMLHttpRequest();
    x.open('POST','/api/ads/report',true);
    x.setRequestHeader('Content-Type','application/json');
    x.send(JSON.stringify({placement:"${p}",status:'empty',height:0}));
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
