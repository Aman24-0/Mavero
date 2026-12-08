/**
 * Categories — standalone page (redesign v2, BUG 2 fix).
 * Full feature set: CRUD + source assignment + reordering + delete button.
 * Reuses the SAME service-layer functions as the old api-sources page.
 */
import { error, fail } from '@sveltejs/kit';
import { requireAdmin } from '$lib/server/streaming/admin-auth';
import { createSupabaseAdminClient } from '$lib/server/supabase/admin';
import {
  listAdminCategories, listSourceCategories, listAdminSources,
  createCategory, updateCategory, deleteCategory,
  assignSourceToCategory, deleteSourceCategory,
  reorderCategorySources,
} from '$lib/server/streaming/admin-service';
import {
  parseId, parseCategoryForm, parseSourceAssignmentForm,
  parseBulkOrderedIds, StreamingValidationError,
} from '$lib/server/streaming/validation';
import type { Actions, PageServerLoad } from './$types';

function messageFrom(error: unknown, fallback: string): string {
  if (error instanceof StreamingValidationError) return error.message;
  if (error instanceof Error) return error.message;
  return fallback;
}

export const load: PageServerLoad = async ({ locals, url }) => {
  await requireAdmin(locals, { redirectTo: '/admin/categories' });

  // Parallel load — categories + sources + source-category assignments
  const [categories, sources, sourceCategories] = await Promise.all([
    listAdminCategories(locals.supabase),
    listAdminSources(locals.supabase),
    listSourceCategories(locals.supabase),
  ]);

  return {
    categories,
    sources,
    sourceCategories,
    notice: url.searchParams.get('notice'),
  };
};

export const actions: Actions = {
  create: async ({ request, locals }) => {
    await requireAdmin(locals, { redirectTo: '/admin/categories' });
    try {
      const category = await createCategory(locals.supabase, parseCategoryForm(await request.formData()) as import('$lib/server/streaming/types').CategoryInsert);
      return { ok: true, message: `Created ${category.name}.` };
    } catch (error) {
      return fail(400, { message: messageFrom(error, 'Unable to create category.') });
    }
  },
  update: async ({ request, locals }) => {
    await requireAdmin(locals, { redirectTo: '/admin/categories' });
    try {
      const form = await request.formData();
      const id = parseId(form, 'Category');
      await updateCategory(locals.supabase, id, parseCategoryForm(form, { forUpdate: true }));
      return { ok: true, message: 'Category updated.' };
    } catch (error) {
      return fail(400, { message: messageFrom(error, 'Unable to update category.') });
    }
  },
  delete: async ({ request, locals }) => {
    await requireAdmin(locals, { redirectTo: '/admin/categories' });
    try {
      const form = await request.formData();
      const id = parseId(form, 'Category');
      await deleteCategory(locals.supabase, id);
      return { ok: true, message: 'Category deleted.' };
    } catch (error) {
      return fail(400, { message: messageFrom(error, 'Unable to delete category.') });
    }
  },
  assignSource: async ({ request, locals }) => {
    await requireAdmin(locals, { redirectTo: '/admin/categories' });
    try {
      const { source_id, category_id } = parseSourceAssignmentForm(await request.formData());
      await assignSourceToCategory(locals.supabase, source_id, category_id);
      return { ok: true, message: 'Source assigned to category.' };
    } catch (error) {
      return fail(400, { message: messageFrom(error, 'Unable to assign source.') });
    }
  },
  removeSource: async ({ request, locals }) => {
    await requireAdmin(locals, { redirectTo: '/admin/categories' });
    try {
      const { source_id, category_id } = parseSourceAssignmentForm(await request.formData());
      await deleteSourceCategory(locals.supabase, source_id, category_id);
      return { ok: true, message: 'Source removed from category.' };
    } catch (error) {
      return fail(400, { message: messageFrom(error, 'Unable to remove source.') });
    }
  },
  reorderSources: async ({ request, locals }) => {
    await requireAdmin(locals, { redirectTo: '/admin/categories' });
    try {
      const form = await request.formData();
      const categoryId = String(form.get('category_id') ?? '');
      const orderedIds = parseBulkOrderedIds(form, 'ordered_source_ids', 'Source');
      await reorderCategorySources(locals.supabase, categoryId, orderedIds);
      return { ok: true, message: 'Sources reordered.' };
    } catch (error) {
      return fail(400, { message: messageFrom(error, 'Unable to reorder sources.') });
    }
  },
};
