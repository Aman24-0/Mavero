import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { env } from '$env/dynamic/private';

// Part 2a — warm endpoint: performs one cheap resolve of tmdb 550 (Fight Club,
// movie) and returns 204. Keeps the Netlify function warm so real users don't
// pay the cold-start boot cost.
//
// SECURITY: requires a secret header (WARM_SECRET env var). A request without
// the correct header gets 401 and does nothing — this endpoint cannot be
// abused as a free proxy.
// SILENT: no analytics events, no alerts, no slow-request logging.
// NOT IN NAV/SITEMAP: this is an internal API route under /api/internal/.

export const POST: RequestHandler = async ({ request }) => {
  const secret = (env.WARM_SECRET ?? '').trim();
  if (!secret) {
    // If the operator has not configured WARM_SECRET, the endpoint is inert.
    return json({ ok: false, error: { code: 'WARM_UNCONFIGURED' } }, { status: 503 });
  }
  const provided = request.headers.get('x-warm-secret') ?? '';
  if (provided !== secret) {
    return json({ ok: false, error: { code: 'UNAUTHORIZED' } }, { status: 401 });
  }

  // Fire a fetch to our own resolve endpoint — this warms the Lambda's
  // module-level caches, DB connection pool, and the shared Redis cache for
  // a popular title. The result is discarded. No analytics, no alerts.
  try {
    const baseUrl = request.url.split('/api/internal/warm')[0];
    await fetch(`${baseUrl}/api/playback/resolve`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-mavero-warm': '1' },
      body: JSON.stringify({
        sourceId: '00000000-0000-4000-8000-000000000001',
        contentId: '550',
        mediaType: 'movie',
        enableFallback: true,
        fast: true,
      }),
      signal: AbortSignal.timeout(8_000),
    });
  } catch {
    // Silent — a warm failure must never alert or block.
  }

  return new Response(null, { status: 204 });
};
