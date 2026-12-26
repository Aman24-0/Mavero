import type { PageServerLoad } from './$types';
import { requireAdmin } from '$lib/server/streaming/admin-auth';
import { getFailureReports } from '$lib/server/playback/failure-store';

/**
 * TASK B (2026-12-26) — the admin ERRORS list: the latest N playback failure
 * reports with their diagnostics JSON (console / network / engine evidence),
 * exactly what the Telegram alert carried — without opening Telegram.
 * Admin-gated (requireAdmin); storage is the Redis/in-memory failure store
 * (see lib/server/playback/failure-store.ts) — the database is untouched.
 */
export const load: PageServerLoad = async ({ locals }) => {
  await requireAdmin(locals, { redirectTo: '/admin' });
  const reports = await getFailureReports();
  return { reports };
};
