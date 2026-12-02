/**
 * Admin — Notifications page guard (2026-12-02).
 *
 * The page itself is client-driven (the API is the single source of truth), so
 * this loader only enforces the admin session.
 */

import { requireAdmin } from '$lib/server/streaming/admin-auth';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
  await requireAdmin(locals, { redirectTo: '/admin' });
  return {};
};
