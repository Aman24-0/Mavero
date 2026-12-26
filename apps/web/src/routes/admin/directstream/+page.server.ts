/**
 * DirectStream — standalone page (redesign v2).
 * Owns ALL DirectStream config: native adapters + settings.
 */
import { fail } from '@sveltejs/kit';
import { requireAdmin } from '$lib/server/streaming/admin-auth';
import { createSupabaseAdminClient } from '$lib/server/supabase/admin';
import type { Actions, PageServerLoad } from './$types';

const DEFAULT_DS_CONFIG = {
  vidstreamEnabled: true,
  vidmoviesEnabled: true,
  vidboxEnabled: true,
  vidmoviesBaseDomain: 'https://ski245raja.bar',
  vidmoviesLanguages: 'Hindi,English,Tamil,Telugu,Kannada,Malayalam',
};

export const load: PageServerLoad = async ({ locals }) => {
  await requireAdmin(locals, { redirectTo: '/admin/directstream' });

  const adminClient = createSupabaseAdminClient();

  // Load the app_config row (single read).
  const cfgResult = await adminClient.from('app_config').select('*').eq('id', 1).single();

  const dsConfig = { ...DEFAULT_DS_CONFIG };
  const cfgAny = cfgResult.data as Record<string, unknown> | null;
  if (cfgAny) {
    if (typeof cfgAny.direct_stream_vidstream_enabled === 'boolean') dsConfig.vidstreamEnabled = cfgAny.direct_stream_vidstream_enabled;
    if (typeof cfgAny.direct_stream_vidmovies_enabled === 'boolean') dsConfig.vidmoviesEnabled = cfgAny.direct_stream_vidmovies_enabled;
    // 2026-12-26 — the VidBox (MovieBox) toggle. The owner adds the
    // `direct_stream_vidbox_enabled` column; until then the default (true)
    // applies.
    if (typeof cfgAny.direct_stream_vidbox_enabled === 'boolean') dsConfig.vidboxEnabled = cfgAny.direct_stream_vidbox_enabled;
  }

  return {
    dsConfig,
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
        direct_stream_vidstream_enabled: form.get('ds_vidstream_enabled') === 'true',
        direct_stream_vidmovies_enabled: form.get('ds_vidmovies_enabled') === 'true',
        direct_stream_vidbox_enabled: form.get('ds_vidbox_enabled') === 'true',
        updated_at: new Date().toISOString(),
      } as Record<string, unknown> as never)
      .eq('id', 1);
    if (e) return fail(400, { message: e.message });
    return { ok: true };
  },
};
