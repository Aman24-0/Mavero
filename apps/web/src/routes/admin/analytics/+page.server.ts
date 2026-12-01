/**
 * Admin — Analytics hub (2026-12-01).
 *
 * The old "Analytics" nav item opened the Umami dashboard directly. Now it opens
 * this hub with THREE destinations, because each tool answers a different
 * question and the admin should not have to remember three URLs:
 *
 *   Umami    — the historical baseline (kept, not removed)
 *   PostHog  — product analytics: events, funnels, retention, per-title/source data
 *   Clarity  — session recordings + heatmaps
 *
 * Every URL is derived from env so a region/project change never needs a code
 * edit; a tool whose env is missing renders as "not configured" instead of a
 * dead link.
 */

import { requireAdmin } from '$lib/server/streaming/admin-auth';
import { env as publicEnv } from '$env/dynamic/public';
import { env as privateEnv } from '$env/dynamic/private';
import type { PageServerLoad } from './$types';

/** Umami Cloud website dashboard (the pre-existing baseline). */
const UMAMI_DASHBOARD =
  'https://cloud.umami.is/analytics/us/websites/3183b974-d71f-4c82-a3fb-8fde8cfdba49';

export const load: PageServerLoad = async ({ locals }) => {
  await requireAdmin(locals, { redirectTo: '/admin' });

  // Ingest host → app host: the dashboard is on eu.posthog.com, not eu.i.posthog.com.
  const posthogHost = (publicEnv.PUBLIC_POSTHOG_HOST ?? 'https://eu.i.posthog.com').replace(/\/+$/, '').replace('://i.', '://').replace('://eu.i.', '://eu.');
  // The project id is a private env var (it is only used server-side).
  // Accept either name: the private var is the documented one, the PUBLIC_
  // variant is what an operator sometimes creates by mistake.
  const posthogProject = (privateEnv.POSTHOG_PROJECT_ID ?? publicEnv.PUBLIC_POSTHOG_PROJECT_ID ?? '').trim();
  const clarityId = (publicEnv.PUBLIC_CLARITY_ID ?? '').trim();

  return {
    tools: [
      {
        id: 'umami',
        name: 'Umami',
        blurb: 'Historical baseline — traffic, visitors and referrers since launch.',
        href: UMAMI_DASHBOARD,
        configured: true,
      },
      {
        id: 'posthog',
        name: 'PostHog',
        blurb: 'Product analytics — playback events, top titles, sources, retention and failures.',
        href: posthogProject ? `${posthogHost}/project/${posthogProject}` : '',
        configured: Boolean(posthogProject),
      },
      {
        id: 'clarity',
        name: 'Clarity',
        blurb: 'Session recordings and heatmaps — see exactly where users get stuck.',
        href: clarityId ? `https://clarity.microsoft.com/projects/view/${clarityId}/dashboard` : '',
        configured: Boolean(clarityId),
      },
    ],
  };
};
