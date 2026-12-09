/**
 * /admin/ads — Adsterra ad-slot management + master switch + live status.
 * The whole point: change a key/URL without a deploy. Service-role writes;
 * the public /api/ads/slots endpoint reads enabled rows (RLS-gated).
 */
import { fail } from '@sveltejs/kit';
import { requireAdmin } from '$lib/server/streaming/admin-auth';
import { createSupabaseAdminClient } from '$lib/server/supabase/admin';
import {
  listAllAdSlots,
  updateAdSlot,
  setAdsEnabled,
  getAdsEnabled,
  listSlotStatuses,
  type AdSlotRow,
} from '$lib/server/ads/ad-service';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
  await requireAdmin(locals, { redirectTo: '/admin/ads' });
  const admin = createSupabaseAdminClient();
  const [slots, adsEnabled, statuses] = await Promise.all([
    listAllAdSlots(admin),
    getAdsEnabled(admin),
    listSlotStatuses(admin),
  ]);
  const enabledCount = slots.filter((s) => s.enabled).length;
  return {
    slots,
    adsEnabled,
    statuses,
    statusLine: `${enabledCount} slot${enabledCount === 1 ? '' : 's'} enabled · Adsterra · Movies category`,
  };
};

export const actions: Actions = {
  toggleMaster: async ({ request, locals }) => {
    await requireAdmin(locals, { redirectTo: '/admin/ads' });
    const admin = createSupabaseAdminClient();
    const form = await request.formData();
    const enabled = form.get('ads_enabled') === 'true';
    try {
      await setAdsEnabled(admin, enabled);
      return { ok: true, message: `Ads system ${enabled ? 'ON' : 'OFF'}.` };
    } catch (error) {
      return fail(400, { message: error instanceof Error ? error.message : 'Unable to toggle master switch.' });
    }
  },
  update: async ({ request, locals }) => {
    await requireAdmin(locals, { redirectTo: '/admin/ads' });
    const admin = createSupabaseAdminClient();
    const form = await request.formData();
    const placement = String(form.get('placement') ?? '');
    if (!placement) return fail(400, { message: 'Placement is required.' });
    const kind = String(form.get('kind') ?? '');
    const slotKey = String(form.get('slot_key') ?? '');
    const scriptUrl = String(form.get('script_url') ?? '');
    const containerId = String(form.get('container_id') ?? '').trim() || null;
    const widthRaw = form.get('width');
    const heightRaw = form.get('height');
    const enabled = form.get('enabled') === 'true';
    const notes = String(form.get('notes') ?? '').trim() || null;
    if (!slotKey || !scriptUrl) return fail(400, { message: 'Slot key and script URL are required.' });
    const patch: Partial<AdSlotRow> = {
      slot_key: slotKey,
      script_url: scriptUrl,
      container_id: containerId,
      enabled,
      notes,
    };
    if (kind === 'native' || kind === 'banner') patch.kind = kind;
    if (widthRaw !== null && widthRaw !== '') {
      const w = Number(widthRaw);
      if (Number.isFinite(w) && w > 0) patch.width = w;
    } else {
      patch.width = null;
    }
    if (heightRaw !== null && heightRaw !== '') {
      const h = Number(heightRaw);
      if (Number.isFinite(h) && h > 0) patch.height = h;
    } else {
      patch.height = null;
    }
    try {
      await updateAdSlot(admin, placement, patch);
      return { ok: true, message: `Updated ${placement}.` };
    } catch (error) {
      return fail(400, { message: error instanceof Error ? error.message : 'Unable to update ad slot.' });
    }
  },
  toggle: async ({ request, locals }) => {
    await requireAdmin(locals, { redirectTo: '/admin/ads' });
    const admin = createSupabaseAdminClient();
    const form = await request.formData();
    const placement = String(form.get('placement') ?? '');
    const enabled = form.get('enabled') === 'true';
    if (!placement) return fail(400, { message: 'Placement is required.' });
    try {
      await updateAdSlot(admin, placement, { enabled });
      return { ok: true, message: `${placement} ${enabled ? 'enabled' : 'disabled'}.` };
    } catch (error) {
      return fail(400, { message: error instanceof Error ? error.message : 'Unable to toggle ad slot.' });
    }
  },
};
