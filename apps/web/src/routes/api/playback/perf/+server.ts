import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { sendAlert } from '$lib/server/alerts/telegram';

/**
 * Playback performance telemetry (2026-12-30).
 *
 * The player posts ONE small summary per playback session (sendBeacon on
 * unmount): time-to-first-frame, how many times it rebuffered, and the
 * source type. No URLs, no tokens, no user ids — numbers only.
 *
 * The endpoint aggregates per server instance and sends ONE throttled
 * Telegram digest (every 15 minutes at most), so the owner sees the real
 * numbers ("avg TTFF 6.2s, 41% sessions rebuffered") instead of guessing
 * whether a performance fix helped.
 *
 * The payload is untrusted input: every field is clamped to a sane range
 * and non-numeric values are dropped.
 */

type PerfSample = { ttffMs: number; rebuffers: number; sourceType: string };

const MAX_BODY_BYTES = 1024;
const DIGEST_INTERVAL_MS = 15 * 60 * 1000;

let windowStartedAt = Date.now();
let sessions = 0;
let ttffSum = 0;
let ttffCount = 0;
let rebufferSum = 0;
let rebufferedSessions = 0;
let directCount = 0;
let embedCount = 0;

function clampNumber(value: unknown, max: number): number | null {
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return Math.min(parsed, max);
}

async function flushDigest(force = false): Promise<void> {
  const now = Date.now();
  if (!sessions) return;
  if (!force && now - windowStartedAt < DIGEST_INTERVAL_MS) return;
  const avgTtff = ttffCount ? Math.round(ttffSum / ttffCount) : 0;
  const avgRebuffer = sessions ? (rebufferSum / sessions).toFixed(1) : '0';
  const rebufferRate = sessions ? Math.round((rebufferedSessions / sessions) * 100) : 0;
  const lines = [
    `sessions: ${sessions} (direct ${directCount}, embed ${embedCount})`,
    `avg time-to-first-frame: ${avgTtff} ms`,
    `avg rebuffers per session: ${avgRebuffer} · ${rebufferRate}% of sessions rebuffered`,
  ];
  await sendAlert('playback-perf-digest', 'Playback performance (15 min)', lines.join('\n'), 'info', DIGEST_INTERVAL_MS);
  windowStartedAt = now;
  sessions = 0;
  ttffSum = 0;
  ttffCount = 0;
  rebufferSum = 0;
  rebufferedSessions = 0;
  directCount = 0;
  embedCount = 0;
}

export const POST: RequestHandler = async ({ request }) => {
  const noStore = { 'cache-control': 'no-store' };
  try {
    const text = await request.text();
    if (text.length > MAX_BODY_BYTES) return json({ ok: false }, { status: 413, headers: noStore });
    const body = JSON.parse(text) as Record<string, unknown>;

    const ttffMs = clampNumber(body.ttffMs, 120_000);
    const rebuffers = clampNumber(body.rebuffers, 500);
    const sourceType = body.sourceType === 'direct' ? 'direct' : body.sourceType === 'embed' ? 'embed' : 'unknown';

    sessions += 1;
    if (ttffMs !== null) {
      ttffSum += ttffMs;
      ttffCount += 1;
    }
    if (rebuffers !== null) {
      rebufferSum += rebuffers;
      if (rebuffers > 0) rebufferedSessions += 1;
    }
    if (sourceType === 'direct') directCount += 1;
    else if (sourceType === 'embed') embedCount += 1;

    await flushDigest();
  } catch {
    /* telemetry must never break playback */
  }
  return json({ ok: true }, { headers: noStore });
};
