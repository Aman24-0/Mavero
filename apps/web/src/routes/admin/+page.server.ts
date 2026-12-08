import type { PageServerLoad } from './$types';
import { requireAdmin } from '$lib/server/streaming/admin-auth';
import { createSupabaseAdminClient } from '$lib/server/supabase/admin';
import { getDownloadersAdminOverview } from '$lib/server/downloader/admin-service';
import { getAddonsAdminOverview } from '$lib/server/streaming/stremio/admin-addons';
import { getLivetvAdminOverview } from '$lib/server/livetv/admin-service';

export const load: PageServerLoad = async ({ locals }) => {
  await requireAdmin(locals, { redirectTo: '/admin' });

  const started = Date.now();
  const adminClient = createSupabaseAdminClient();

  // Parallel load — all queries fire at once (Part 11a: no sequential awaits)
  const [embedResult, dsConfigResult, scrapersResult, downloadersOverview, addonsOverview, livetvOverview] = await Promise.all([
    // Embed sources: count of template/embed/custom sources (not direct)
    adminClient
      .from('streaming_sources')
      .select('id', { count: 'exact', head: true })
      .eq('enabled', true)
      .eq('visibility', 'public')
      .in('status', ['active', 'experimental'])
      .in('integration_type', ['template', 'embed', 'custom']),
    // DirectStream config (adapter toggles)
    adminClient.from('app_config').select('*').eq('id', 1).single(),
    // Nxsha scrapers count
    adminClient.from('nxsha_scrapers').select('scraper_id,enabled'),
    // Integrations (all degrade gracefully)
    getDownloadersAdminOverview(locals.supabase).catch(() => null),
    getAddonsAdminOverview(locals.supabase).catch(() => null),
    getLivetvAdminOverview(locals.supabase).catch(() => null),
  ]);

  // Compute DirectStream source count from live data (Part 7: auto-includes future adapters)
  const cfg = dsConfigResult.data as Record<string, unknown> | null;
  const adapterCount = [
    cfg?.direct_stream_vidsrc_enabled,
    cfg?.direct_stream_vidstream_enabled,
    cfg?.direct_stream_vidvelvet_enabled,
    cfg?.direct_stream_vidmovies_enabled,
    cfg?.direct_stream_moonflix_enabled,
  ].filter(Boolean).length;
  const scraperCount = (scrapersResult.data ?? []).filter((s: Record<string, unknown>) => s.enabled).length;

  const elapsed = Date.now() - started;
  console.log(`[admin/overview] loaded in ${elapsed}ms`);

  return {
    embedSourceCount: embedResult.count ?? 0,
    directStreamCount: adapterCount + scraperCount,
    adapterCount,
    scraperCount,
    downloadersOverview,
    addonsOverview,
    livetvOverview,
    loadMs: elapsed,
  };
};
