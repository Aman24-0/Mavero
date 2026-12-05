/**
 * Alert metrics (Phase 1 hardening, F-12) — the "rate" alerts that a single
 * event cannot express: a resolve failure RATE, and a once-a-day digest.
 *
 * Counters live in the shared Redis store (the same one the rate limiter uses),
 * so every Netlify instance contributes to ONE window. Without Redis every
 * helper is a no-op — the app never depends on the store being present.
 */

import { redisConfigured } from '$lib/server/redis';
import { incrWithTtl, getCounter, setJson, getJson } from '$lib/server/redis';
import { sendAlert } from './telegram';

const WINDOW_SECONDS = 10 * 60; // 10-minute rolling-ish window (fixed bucket)
const MIN_SAMPLES = 20; // never alert on a tiny sample (raised from 10 — Part A)
const FAILURE_RATE_THRESHOLD = 0.3; // 30%

function bucket(prefix: string, spanSeconds: number): string {
  const slot = Math.floor(Date.now() / (spanSeconds * 1000));
  return `mavero:${prefix}:${slot}`;
}

/** Records one resolve outcome ('ok' | 'fail'). Fire-and-forget.
 * Part A — also tracks the EXCLUDED count (prefetch/warm/abort/4xx) so the
 * alert text can report how many were filtered. */
export async function recordResolveOutcome(outcome: 'ok' | 'fail'): Promise<void> {
  if (!redisConfigured()) return;
  const key = bucket('resolve', WINDOW_SECONDS);
  await Promise.all([
    incrWithTtl(`${key}:total`, WINDOW_SECONDS * 2),
    outcome === 'fail' ? incrWithTtl(`${key}:fail`, WINDOW_SECONDS * 2) : Promise.resolve(null),
  ]);
}

/** Part A — records an EXCLUDED resolve (prefetch/warm/abort/4xx). Fire-and-forget. */
export async function recordResolveExcluded(): Promise<void> {
  if (!redisConfigured()) return;
  const key = bucket('resolve', WINDOW_SECONDS);
  await incrWithTtl(`${key}:excluded`, WINDOW_SECONDS * 2);
}

/**
 * Alerts when the resolve failure rate crosses 30% over the window (with at
 * least 10 samples). Deduped by the window slot, so it fires at most once per
 * window even under a storm.
 */
export async function maybeAlertFailureRate(): Promise<void> {
  if (!redisConfigured()) return;
  const key = bucket('resolve', WINDOW_SECONDS);
  const [total, failed] = await Promise.all([
    getCounter(`${key}:total`),
    getCounter(`${key}:fail`),
  ]);
  if (!total || total < MIN_SAMPLES) return;
  const rate = (failed ?? 0) / total;
  if (rate < FAILURE_RATE_THRESHOLD) return;
  // Part A — include the excluded count (prefetch/warm/abort/4xx) in the alert.
  const excluded = await getCounter(`${key}:excluded`);
  const excludedText = excluded ? ` (excluded ${excluded} prefetch/warm)` : '';
  await sendAlert(
    `failrate:${key}`,
    'Resolve failure rate is high',
    `*${Math.round(rate * 100)}%* of resolves failed in the last ${WINDOW_SECONDS / 60} min (${failed ?? 0}/${total})${excludedText}.\nThis usually means the upstream sources are down or a resolver change broke them.`,
    'error',
    0, // the window key already dedupes
  );
}

/** True when this hour is the digest hour (08:00 local-ish = 02:30 UTC). */
function isDigestHour(): boolean {
  return new Date().getUTCHours() === 2;
}

/**
 * Sends ONE digest per day (Redis NX on a date key). Called from the hourly
 * scheduler tick, so the check costs one GET.
 */
export async function maybeSendDailyDigest(summary: string): Promise<void> {
  if (!redisConfigured()) return;
  const day = new Date().toISOString().slice(0, 10);
  const key = `mavero:digest:${day}`;
  const already = await getJson<number>(key);
  if (already) return;
  if (!isDigestHour()) return;
  await setJson(key, Date.now(), 26 * 60 * 60);
  await sendAlert(`digest:${day}`, 'Daily digest', summary, 'info', 0);
}
