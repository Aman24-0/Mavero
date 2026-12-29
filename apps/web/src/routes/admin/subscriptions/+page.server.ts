/**
 * /admin/subscriptions — ad-free subscription management.
 * The owner activates 30 days here to test ads-off WITHOUT a payment gateway.
 * Service-role writes; admin-only.
 */
import { fail } from '@sveltejs/kit';
import { requireAdmin } from '$lib/server/streaming/admin-auth';
import { createSupabaseAdminClient } from '$lib/server/supabase/admin';
import {
  listUsersWithSubscriptions,
  activateSubscription30,
  cancelSubscription,
} from '$lib/server/ads/ad-service';
import { getUserPresenceMap } from '$lib/server/presence/presence';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
  await requireAdmin(locals, { redirectTo: '/admin/subscriptions' });
  const admin = createSupabaseAdminClient();
  // FIX 4: every user appears, LEFT JOINed to their subscription (null when
  // none) — the owner's own account shows up even with no subscription row.
  // 2026-12-29 — presence: per-user last_seen_at (device_sessions) → online
  // within the 2-minute window, plus the last-seen timestamp.
  const [users, presence] = await Promise.all([
    listUsersWithSubscriptions(admin),
    getUserPresenceMap(admin),
  ]);
  return { users, presence };
};

export const actions: Actions = {
  activate: async ({ request, locals }) => {
    await requireAdmin(locals, { redirectTo: '/admin/subscriptions' });
    const admin = createSupabaseAdminClient();
    const form = await request.formData();
    const userId = String(form.get('user_id') ?? '');
    if (!userId) return fail(400, { message: 'User ID is required.' });
    try {
      const row = await activateSubscription30(admin, userId);
      return { ok: true, message: `Activated 30 days (expires ${row.expires_at ?? '—'}).` };
    } catch (error) {
      return fail(400, { message: error instanceof Error ? error.message : 'Unable to activate.' });
    }
  },
  cancel: async ({ request, locals }) => {
    await requireAdmin(locals, { redirectTo: '/admin/subscriptions' });
    const admin = createSupabaseAdminClient();
    const form = await request.formData();
    const userId = String(form.get('user_id') ?? '');
    if (!userId) return fail(400, { message: 'User ID is required.' });
    try {
      await cancelSubscription(admin, userId);
      return { ok: true, message: 'Subscription cancelled (ads return).' };
    } catch (error) {
      return fail(400, { message: error instanceof Error ? error.message : 'Unable to cancel.' });
    }
  },
};
