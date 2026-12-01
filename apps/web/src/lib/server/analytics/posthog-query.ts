/**
 * PostHog HogQL — the daily Telegram digest (2026-12-01).
 *
 * Uses the Query API with the personal API key (scope `query:read`), which is the
 * documented way to read analytics data server-side. Every query is small, runs
 * once a day, and is wrapped so a PostHog outage degrades to "no digest" instead
 * of a failed scheduler tick.
 *
 * Env (all optional — no key means no digest):
 *   POSTHOG_HOST                 https://eu.i.posthog.com
 *   POSTHOG_PROJECT_ID           377494
 *   POSTHOG_PERSONAL_API_KEY     phx_…   (secret, scope query:read)
 */

import { env } from '$env/dynamic/private';

const TIMEOUT_MS = 8_000;

function host(): string {
  return (env.POSTHOG_HOST ?? 'https://eu.i.posthog.com').trim().replace(/\/+$/, '');
}

function projectId(): string {
  return (env.POSTHOG_PROJECT_ID ?? '').trim();
}

function personalKey(): string {
  return (env.POSTHOG_PERSONAL_API_KEY ?? '').trim();
}

export function digestConfigured(): boolean {
  return personalKey().length > 0 && projectId().length > 0;
}

/** Runs one HogQL query; returns rows (array of objects) or null on failure. */
async function hogql(query: string): Promise<Array<Record<string, unknown>> | null> {
  if (!digestConfigured()) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(`${host()}/api/projects/${projectId()}/query/`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${personalKey()}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ query: { kind: 'HogQLQuery', query } }),
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const payload = (await response.json()) as { results?: unknown[][]; columns?: string[] };
    const columns = payload.columns ?? [];
    const results = payload.results ?? [];
    return results.map((row) => {
      const entry: Record<string, unknown> = {};
      columns.forEach((column, index) => {
        entry[column] = row[index];
      });
      return entry;
    });
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function fmt(value: unknown): string {
  if (typeof value === 'number') return value.toLocaleString('en-IN');
  return typeof value === 'string' && value.length > 0 ? value : '—';
}

function topList(rows: Array<Record<string, unknown>> | null, labelKey: string, countKey: string): string {
  if (!rows || rows.length === 0) return '• none';
  return rows
    .map((row, index) => `${index + 1}. ${fmt(row[labelKey])} — ${fmt(row[countKey])}`)
    .join('\n');
}

/**
 * Builds the digest body. Returns null when PostHog is not configured, so the
 * caller can fall back to the plain "scheduler healthy" message.
 */
export async function buildDailyDigest(): Promise<string | null> {
  if (!digestConfigured()) return null;

  const [users, pageviews, titles, servers, failures] = await Promise.all([
    hogql(`SELECT uniq(distinct_id) AS users, count() AS events FROM events WHERE timestamp >= toStartOfDay(now())`),
    hogql(`SELECT count() AS views FROM events WHERE event = '$pageview' AND timestamp >= toStartOfDay(now())`),
    hogql(
      `SELECT properties.title AS title, count() AS plays FROM events WHERE event = 'playback_started' AND timestamp >= now() - INTERVAL 1 DAY GROUP BY title ORDER BY plays DESC LIMIT 5`,
    ),
    hogql(
      `SELECT properties.server AS server, count() AS plays FROM events WHERE event = 'playback_started' AND timestamp >= now() - INTERVAL 1 DAY GROUP BY server ORDER BY plays DESC LIMIT 5`,
    ),
    hogql(
      `SELECT properties.code AS code, count() AS hits FROM events WHERE event = 'playback_failed' AND timestamp >= now() - INTERVAL 1 DAY GROUP BY code ORDER BY hits DESC LIMIT 5`,
    ),
  ]);

  const userRow = users?.[0] ?? {};
  const viewRow = pageviews?.[0] ?? {};

  return [
    `👥 Users today: *${fmt(userRow.users)}*`,
    `📄 Pageviews today: *${fmt(viewRow.views)}*`,
    `⚡ Events today: *${fmt(userRow.events)}*`,
    '',
    '*Top titles (24h)*',
    topList(titles, 'title', 'plays'),
    '',
    '*Top servers (24h)*',
    topList(servers, 'server', 'plays'),
    '',
    '*Failures (24h)*',
    topList(failures, 'code', 'hits'),
  ].join('\n');
}
