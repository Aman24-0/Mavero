/**
 * Admin 2.0 — Integrations page server.
 *
 * Phase 2 (2026-12-08, large-removal): the CloudStream Extension feature was
 * removed entirely. The page now exposes ONLY the Stremio add-on surface.
 * The `?tab=extension` URL is no longer accepted; `?tab=addon` is the only
 * valid tab and is the default. All CloudStream/repository/extension/builder
 * actions and imports were deleted with the feature.
 */

import { fail, redirect } from '@sveltejs/kit';
import { isRedirect } from '@sveltejs/kit';
import { error } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { requireAdmin } from '$lib/server/streaming/admin-auth';
import {
  listAdminAddons,
  previewAddonFromManifestUrl,
  createAddonFromManifestUrl,
  setAddonEnabled,
  setAddonLinkTypes,
  refreshAddonById,
  setAddonPosition,
  deleteAddonById,
} from '$lib/server/streaming/stremio/admin-addons';
import { classifyAdminMutationError } from '$lib/server/streaming/mutation-result';
import { StreamingValidationError } from '$lib/server/streaming/validation';
import { ManifestServiceError } from '$lib/server/streaming/stremio/errors';
import { AddonUnsupportedError } from '$lib/server/streaming/stremio/admin-addons';
import { computeAdminGlobalPositions, setGlobalSourcePosition, validatedAddonOrderKey } from '$lib/server/downloader/source-order';

const REDIRECT = '/admin/system/integrations';

/**
 * Tab contract after Phase 2: only `addon` (Stremio) is valid. The historical
 * `extension` value is rejected server-side so a stale bookmark cannot land
 * on a non-existent surface.
 */
const VALID_TABS = new Set(['addon']);

function addonActionError(error: unknown, fallback: string) {
  if (error instanceof StreamingValidationError || error instanceof AddonUnsupportedError || error instanceof ManifestServiceError) {
    return fail(400, { message: error.message });
  }
  const result = classifyAdminMutationError(error, fallback);
  return fail(result.status === 'unknown' ? 503 : 400, { message: result.message, mutationStatus: result.status });
}

export const load: PageServerLoad = async ({ locals, url }) => {
  await requireAdmin(locals, { redirectTo: REDIRECT });

  // URL-driven tab state: default = addon. `?tab=extension` (the historical
  // CloudStream tab) is rejected with a 400 + a helpful message rather than
  // silently rendering nothing.
  const tab = url.searchParams.get('tab') ?? 'addon';
  if (!VALID_TABS.has(tab)) {
    throw error(400, 'Invalid tab. Use ?tab=addon.');
  }

  const addons = await listAdminAddons(locals.supabase);

  // The GLOBAL source ordering state (add-on rank map). Degrades to the
  // fallback map when the ordering table is absent (pre-migration).
  let globalPositions: Record<string, number> = {};
  try {
    for (const [key, value] of await computeAdminGlobalPositions(locals.supabase)) {
      globalPositions[key] = value;
    }
  } catch (err) {
    console.warn('[Integrations] global source order lookup failed', err instanceof Error ? err.message : err);
  }

  return {
    addons,
    tab,
    globalPositions,
    notice: url.searchParams.get('notice'),
  };
};

export const actions: Actions = {
  // -----------------------------------------------------------------
  // Stremio Add-on actions (preserved verbatim from the pre-Phase-2 page)
  // -----------------------------------------------------------------
  previewAddon: async ({ request, locals }) => {
    await requireAdmin(locals, { redirectTo: REDIRECT });
    try {
      const form = await request.formData();
      const manifestUrl = String(form.get('manifestUrl') ?? '');
      const preview = await previewAddonFromManifestUrl(locals.supabase, manifestUrl);
      return { preview };
    } catch (error) {
      if (isRedirect(error)) throw error;
      return addonActionError(error, 'Unable to preview addon.');
    }
  },
  confirmAddon: async ({ request, locals }) => {
    await requireAdmin(locals, { redirectTo: REDIRECT });
    try {
      const form = await request.formData();
      const manifestUrl = String(form.get('manifestUrl') ?? '');
      const addon = await createAddonFromManifestUrl(locals.supabase, manifestUrl);
      throw redirect(303, `${REDIRECT}?notice=${encodeURIComponent(`Added ${addon.name}.`)}`);
    } catch (error) {
      if (isRedirect(error)) throw error;
      return addonActionError(error, 'Unable to add addon.');
    }
  },
  setEnabled: async ({ request, locals }) => {
    await requireAdmin(locals, { redirectTo: REDIRECT });
    try {
      const form = await request.formData();
      const id = String(form.get('id') ?? '');
      const enabled = String(form.get('enabled')) === 'true';
      await setAddonEnabled(locals.supabase, id, enabled);
      throw redirect(303, `${REDIRECT}?notice=Addon%20${enabled ? 'enabled' : 'disabled'}.`);
    } catch (error) {
      if (isRedirect(error)) throw error;
      return addonActionError(error, 'Unable to update addon.');
    }
  },
  refreshAddon: async ({ request, locals }) => {
    await requireAdmin(locals, { redirectTo: REDIRECT });
    try {
      const form = await request.formData();
      const id = String(form.get('id') ?? '');
      await refreshAddonById(locals.supabase, id);
      throw redirect(303, `${REDIRECT}?notice=Addon%20refreshed.`);
    } catch (error) {
      if (isRedirect(error)) throw error;
      return addonActionError(error, 'Unable to refresh addon.');
    }
  },
  setAddonPosition: async ({ request, locals }) => {
    await requireAdmin(locals, { redirectTo: REDIRECT });
    try {
      const form = await request.formData();
      const id = String(form.get('id') ?? '');
      const position = parseInt(String(form.get('position') ?? '0'), 10);
      let orderKey: string;
      try {
        orderKey = validatedAddonOrderKey(id);
      } catch {
        throw new StreamingValidationError('Addon not found.');
      }
      const globalResult = await setGlobalSourcePosition(locals.supabase, orderKey, position);
      if (!globalResult.ok) {
        if (globalResult.code === 'TABLE_MISSING') {
          await setAddonPosition(locals.supabase, id, position);
        } else {
          throw new Error(globalResult.message);
        }
      }
      throw redirect(303, `${REDIRECT}?notice=Addon%20position%20updated.`);
    } catch (error) {
      if (isRedirect(error)) throw error;
      return addonActionError(error, 'Unable to update position.');
    }
  },
  deleteAddon: async ({ request, locals }) => {
    await requireAdmin(locals, { redirectTo: REDIRECT });
    try {
      const form = await request.formData();
      const id = String(form.get('id') ?? '');
      await deleteAddonById(locals.supabase, id);
      throw redirect(303, `${REDIRECT}?notice=Addon%20deleted.`);
    } catch (error) {
      if (isRedirect(error)) throw error;
      return addonActionError(error, 'Unable to delete addon.');
    }
  },
  saveLinkTypes: async ({ request, locals }) => {
    await requireAdmin(locals, { redirectTo: REDIRECT });
    try {
      const form = await request.formData();
      const id = String(form.get('id') ?? '');
      const { getLinkTypesConfig } = await import('$lib/shared/download-link-types');
      const config = getLinkTypesConfig(Object.fromEntries(form));
      await setAddonLinkTypes(locals.supabase, id, config);
      throw redirect(303, `${REDIRECT}?notice=Link%20types%20saved.`);
    } catch (error) {
      if (isRedirect(error)) throw error;
      return addonActionError(error, 'Unable to save link types.');
    }
  },
};
