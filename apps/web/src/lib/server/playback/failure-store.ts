/**
 * TASK B (2026-12-26) — playback failure report store (the admin errors list).
 *
 * The report-failure endpoint forwards every player failure to Telegram AND
 * stores the latest N reports (with the diagnostics JSON) so the admin
 * "Errors" page can show them WITHOUT opening Telegram.
 *
 * STORAGE — deliberately NOT the database (the DB is out of bounds for this
 * task, and these reports are operational telemetry, not product data):
 *   * Upstash Redis (the same shared store the rate limiter + alert dedupe
 *     use) — one JSON array under `mavero:playback:failure-reports`, capped
 *     at the latest 20 reports, 7-day TTL. Read → prepend → trim → write;
 *     the non-atomic read-modify-write is acceptable for a best-effort
 *     operator list (worst case one report is lost when two instances race).
 *   * In-process fallback — when Redis is not configured, the same array is
 *     kept in module memory (per instance, per warm lambda — still enough
 *     for a quick admin look).
 *
 * NEVER THROWS: a broken store can never fail the failure report itself.
 */

import { redisConfigured, setJson, getJson } from '$lib/server/redis';

/** The persisted report shape (already sanitized by the endpoint). */
export type StoredFailureReport = {
  /** Received-at epoch ms. */
  at: number;
  stage: string;
  title: string;
  source: string;
  /** Host-only server label (sanitized by the endpoint before storage). */
  server: string;
  errorCode: string;
  errorMessage: string;
  elapsedMs: number;
  /** TASK B diagnostics: { console, network, engine } (capped, token-free). */
  diagnostics?: {
    console?: Array<{ message: string; source: string; stackHead: string }>;
    network?: Array<{ method: string; url: string; status: number | string }>;
    engine?: Array<{ engine: string; type: string; details: string; host: string; httpStatus?: number }>;
  };
};

const REDIS_KEY = 'mavero:playback:failure-reports';
const REDIS_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days
const MAX_REPORTS = 20;

/** In-process fallback when Redis is unavailable. */
let memoryReports: StoredFailureReport[] = [];

function trim(list: StoredFailureReport[]): StoredFailureReport[] {
  return list.slice(0, MAX_REPORTS);
}

/** Records one report (latest first). Fire-and-forget; never throws. */
export async function recordFailureReport(report: StoredFailureReport): Promise<void> {
  try {
    if (redisConfigured()) {
      const existing = (await getJson<StoredFailureReport[]>(REDIS_KEY)) ?? [];
      const next = trim([report, ...existing.filter((entry) => entry && typeof entry === 'object')]);
      await setJson(REDIS_KEY, next, REDIS_TTL_SECONDS);
      return;
    }
    memoryReports = trim([report, ...memoryReports]);
  } catch {
    // The store must never break the report path — the Telegram alert
    // already went out (or degraded on its own).
  }
}

/** The latest N reports, newest first. Empty array when nothing was stored. */
export async function getFailureReports(): Promise<StoredFailureReport[]> {
  try {
    if (redisConfigured()) {
      const stored = (await getJson<StoredFailureReport[]>(REDIS_KEY)) ?? [];
      return Array.isArray(stored) ? stored.filter((entry) => entry && typeof entry === 'object') : [];
    }
    return [...memoryReports];
  } catch {
    return [];
  }
}
