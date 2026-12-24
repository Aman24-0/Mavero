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
  const [embedResult, dsConfigResult, downloadersOverview, addonsOverview, livetvOverview] = await Promise.all([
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
    // Integrations (all degrade gracefully)
    getDownloadersAdminOverview(locals.supabase).catch(() => null),
    getAddonsAdminOverview(locals.supabase).catch(() => null),
    getLivetvAdminOverview(locals.supabase).catch(() => null),
  ]);

  // Compute DirectStream source count from live data (Part 7: auto-includes future adapters)
  const cfg = dsConfigResult.data as Record<string, unknown> | null;
  const adapterCount = [
    cfg?.direct_stream_vidstream_enabled,
    cfg?.direct_stream_vidmovies_enabled,
    cfg?.direct_stream_vidgrid_enabled,
  ].filter(Boolean).length;

  const elapsed = Date.now() - started;
  console.log(`[admin/overview] loaded in ${elapsed}ms`);

  return {
    embedSourceCount: embedResult.count ?? 0,
    directStreamCount: adapterCount,
    adapterCount,
    downloadersOverview,
    addonsOverview,
    livetvOverview,
    loadMs: elapsed,
  };
};
