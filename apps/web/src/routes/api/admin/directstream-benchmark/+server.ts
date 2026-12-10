import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { requireAdmin } from '$lib/server/streaming/admin-auth';
import { createSupabaseAdminClient } from '$lib/server/supabase/admin';
import { BENCHMARK_TITLES, runBenchmarkTitle } from '$lib/server/resolver/benchmark';

/**
 * Admin-only DirectStream benchmark.
 *
 *   GET  → the title list (so the UI can render the run matrix)
 *   POST { titleKey } → runs ONE title and returns the measurement
 *
 * One title per request on purpose: the resolver can take up to ~9s and the
 * platform kills a sync function at ~10s, so the UI loops over the matrix and
 * aggregates. Every number returned comes from the real production resolver —
 * nothing is simulated or estimated.
 */

const DIRECT_STREAM_SOURCE_SLUG = 'direct-stream-vidsrc';

export const GET: RequestHandler = async ({ locals }) => {
  await requireAdmin(locals, { redirectTo: '/admin/directstream' });
  return json({
    ok: true,
    titles: BENCHMARK_TITLES.map(({ key, label }) => ({ key, label })),
  });
};

export const POST: RequestHandler = async ({ request, locals }) => {
  await requireAdmin(locals, { redirectTo: '/admin/directstream' });

  let body: { titleKey?: unknown };
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: 'Invalid JSON body.' }, { status: 400 });
  }

  const titleKey = typeof body.titleKey === 'string' ? body.titleKey : '';
  const title = BENCHMARK_TITLES.find((candidate) => candidate.key === titleKey);
  if (!title) return json({ ok: false, error: 'Unknown benchmark title.' }, { status: 400 });

  const admin = createSupabaseAdminClient();

  const { data: source, error: sourceError } = await admin
    .from('streaming_sources')
    .select('id')
    .eq('slug', DIRECT_STREAM_SOURCE_SLUG)
    .maybeSingle();

  if (sourceError || !source) {
    return json({ ok: false, error: 'The DirectStream source row was not found.' }, { status: 500 });
  }

  try {
    const measurement = await runBenchmarkTitle(admin, source.id, title);
    return json({ ok: true, measurement });
  } catch (error) {
    // The runner already maps resolver failures into `outcome`; anything that
    // reaches here is an infrastructure problem (DB client, unexpected throw).
    console.error('[benchmark] run failed', {
      titleKey,
      name: (error as Error)?.name ?? 'unknown',
    });
    return json({ ok: false, error: 'Benchmark run failed.' }, { status: 500 });
  }
};
