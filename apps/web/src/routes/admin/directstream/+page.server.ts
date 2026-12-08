/**
 * DirectStream — standalone page (redesign v2).
 * Owns ALL DirectStream config: native adapters + Nxsha scrapers + settings.
 */
import { error, fail } from '@sveltejs/kit';
import { requireAdmin } from '$lib/server/streaming/admin-auth';
import { createSupabaseAdminClient } from '$lib/server/supabase/admin';
import type { Actions, PageServerLoad } from './$types';

const DEFAULT_DS_CONFIG = {
  vidsrcEnabled: true,
  vidstreamEnabled: true,
  vidvelvetEnabled: true,
  vidmoviesEnabled: true,
  vidmoviesBaseDomain: 'https://ski245raja.bar',
  vidmoviesLanguages: 'Hindi,English,Tamil,Telugu,Kannada,Malayalam',
  moonflixEnabled: true,
  moonflixApiDomain: 'https://vidb-02at.onrender.com',
  moonflixBackupApiDomain: 'https://vidzy-0aej.onrender.com',
  nxshaEnabled: true,
};

export const load: PageServerLoad = async ({ locals }) => {
  await requireAdmin(locals, { redirectTo: '/admin/directstream' });

  const adminClient = createSupabaseAdminClient();

  // Parallel load: dsConfig + nxshaScrapers
  const [cfgResult, scrapersResult] = await Promise.all([
    adminClient.from('app_config').select('*').eq('id', 1).single(),
    adminClient.from('nxsha_scrapers').select('*').order('sort_order', { ascending: true }),
  ]);

  const dsConfig = { ...DEFAULT_DS_CONFIG };
  const cfgAny = cfgResult.data as Record<string, unknown> | null;
  if (cfgAny) {
    if (typeof cfgAny.direct_stream_vidsrc_enabled === 'boolean') dsConfig.vidsrcEnabled = cfgAny.direct_stream_vidsrc_enabled;
    if (typeof cfgAny.direct_stream_vidstream_enabled === 'boolean') dsConfig.vidstreamEnabled = cfgAny.direct_stream_vidstream_enabled;
    if (typeof cfgAny.direct_stream_vidvelvet_enabled === 'boolean') dsConfig.vidvelvetEnabled = cfgAny.direct_stream_vidvelvet_enabled;
    if (typeof cfgAny.direct_stream_vidmovies_enabled === 'boolean') dsConfig.vidmoviesEnabled = cfgAny.direct_stream_vidmovies_enabled;
    if (typeof cfgAny.direct_stream_moonflix_enabled === 'boolean') dsConfig.moonflixEnabled = cfgAny.direct_stream_moonflix_enabled;
    if (typeof cfgAny.direct_stream_nxsha_enabled === 'boolean') dsConfig.nxshaEnabled = cfgAny.direct_stream_nxsha_enabled;
  }

  return {
    dsConfig,
    nxshaScrapers: scrapersResult.data ?? [],
    notice: null as string | null,
  };
};

export const actions: Actions = {
  saveConfig: async ({ request, locals }) => {
    await requireAdmin(locals, { redirectTo: '/admin/directstream' });
    const form = await request.formData();
    const adminClient = createSupabaseAdminClient();
    const { error: e } = await adminClient
      .from('app_config')
      .update({
        direct_stream_vidsrc_enabled: form.get('ds_vidsrc_enabled') === 'true',
        direct_stream_vidstream_enabled: form.get('ds_vidstream_enabled') === 'true',
        direct_stream_vidvelvet_enabled: form.get('ds_vidvelvet_enabled') === 'true',
        direct_stream_vidmovies_enabled: form.get('ds_vidmovies_enabled') === 'true',
        direct_stream_moonflix_enabled: form.get('ds_moonflix_enabled') === 'true',
        direct_stream_nxsha_enabled: form.get('ds_nxsha_enabled') === 'true',
        updated_at: new Date().toISOString(),
      } as Record<string, unknown> as never)
      .eq('id', 1);
    if (e) return fail(400, { message: e.message });
    return { ok: true };
  },
  toggleScraper: async ({ request, locals }) => {
    await requireAdmin(locals, { redirectTo: '/admin/directstream' });
    const form = await request.formData();
    const scraperId = String(form.get('scraper_id') ?? '');
    const enabled = String(form.get('enabled')) === 'true';
    const adminClient = createSupabaseAdminClient();
    const { error: e } = await adminClient
      .from('nxsha_scrapers')
      .update({ enabled, updated_at: new Date().toISOString() })
      .eq('scraper_id', scraperId);
    if (e) return fail(400, { message: e.message });
    return { ok: true };
  },
};
