/**
 * Missing Media admin page server.
 *
 * Phase 3 (2026-12-08, large-removal): the hosting layer (Abyss/Vidara +
 * DemandService + media_availability_requests + media_items tables) was
 * deleted. This page previously queried those tables to surface missing-media
 * demand requests. With the data source gone, the page now returns an empty
 * list + a `dataSource: 'none'` flag so the Svelte page renders a clean empty
 * state explaining the page is retained for future use.
 *
 * The route /admin/media/missing stays — it does NOT 404 and does NOT error.
 */

import { error } from '@sveltejs/kit';
import { requireAdmin } from '$lib/server/streaming/admin-auth';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url }) => {
  await requireAdmin(locals, { redirectTo: '/admin/media/missing' });

  const status = url.searchParams.get('status') ?? 'open';
  const limit = Math.min(Math.max(parseInt(url.searchParams.get('limit') ?? '50', 10) || 50, 1), 200);

  // The data source for this page (media_availability_requests) was dropped in
  // Phase 3. Return an empty list + the dataSource flag so the page renders a
  // clean empty state. If a future demand-tracking surface is re-introduced,
  // wire it up here and flip dataSource to the new table name.
  return {
    requests: [],
    statusFilter: status,
    limit,
    dataSource: 'none' as const,
  };
};
