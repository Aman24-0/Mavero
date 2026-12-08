/**
 * Categories — standalone page (redesign v2).
 * Moved out of the Embed tabs into its own drawer page.
 */
import { error, fail } from '@sveltejs/kit';
import { requireAdmin } from '$lib/server/streaming/admin-auth';
import { createSupabaseAdminClient } from '$lib/server/supabase/admin';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
  await requireAdmin(locals, { redirectTo: '/admin/categories' });

  const adminClient = createSupabaseAdminClient();
  const { data: categories, error: err } = await adminClient
    .from('streaming_categories')
    .select('*')
    .order('ordering', { ascending: true })
    .order('name', { ascending: true });

  if (err) throw error(500, 'Failed to load categories.');

  return {
    categories: categories ?? [],
    notice: null as string | null,
  };
};

export const actions: Actions = {
  create: async ({ request, locals }) => {
    await requireAdmin(locals, { redirectTo: '/admin/categories' });
    const form = await request.formData();
    const name = String(form.get('name') ?? '');
    const slug = String(form.get('slug') ?? '');
    if (!name || !slug) return fail(400, { message: 'Name and slug required.' });
    const adminClient = createSupabaseAdminClient();
    const { error: e } = await adminClient
      .from('streaming_categories')
      .insert({ name, slug, enabled: true, ordering: 999 });
    if (e) return fail(400, { message: e.message });
    return { ok: true };
  },
  update: async ({ request, locals }) => {
    await requireAdmin(locals, { redirectTo: '/admin/categories' });
    const form = await request.formData();
    const id = String(form.get('id') ?? '');
    const name = String(form.get('name') ?? '');
    const ordering = parseInt(String(form.get('ordering') ?? '0'), 10);
    const enabled = String(form.get('enabled')) === 'true';
    const adminClient = createSupabaseAdminClient();
    const { error: e } = await adminClient
      .from('streaming_categories')
      .update({ name, ordering, enabled, updated_at: new Date().toISOString() })
      .eq('id', id);
    if (e) return fail(400, { message: e.message });
    return { ok: true };
  },
  delete: async ({ request, locals }) => {
    await requireAdmin(locals, { redirectTo: '/admin/categories' });
    const form = await request.formData();
    const id = String(form.get('id') ?? '');
    const adminClient = createSupabaseAdminClient();
    const { error: e } = await adminClient
      .from('streaming_categories')
      .delete()
      .eq('id', id);
    if (e) return fail(400, { message: e.message });
    return { ok: true };
  },
};
