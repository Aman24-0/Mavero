/**
 * Admin — Analytics hub (2026-12-01).
 *
 * this hub with THREE destinations, because each tool answers a different
 * question and the admin should not have to remember three URLs:
 *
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
