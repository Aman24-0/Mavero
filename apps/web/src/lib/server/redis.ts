/**
 * Upstash Redis — the SHARED store behind global rate limiting (Phase 1
 * hardening, finding F-06).
 *
 * Why REST and not the `@upstash/redis` package: Netlify functions are
 * short-lived and cannot hold a persistent TCP connection, so the REST API is
 * the right transport — and a plain `fetch` client keeps the dependency tree
 * untouched (nothing to install, nothing to break the build).
 *
 * DARK BY DEFAULT: with no credentials every helper reports "unavailable" and
 * the caller falls back to the existing in-process limiter, so adding this file
 * cannot change behaviour until the env vars exist.
 *
 *   UPSTASH_REDIS_REST_URL    e.g. https://eu1-xxxx.upstash.io
 *   UPSTASH_REDIS_REST_TOKEN  the REST token
 */

import { env } from '$env/dynamic/private';

const TIMEOUT_MS = 1_500;

function baseUrl(): string {
  return (env.UPSTASH_REDIS_REST_URL ?? '').trim().replace(/\/+$/, '');
}

function token(): string {
  return (env.UPSTASH_REDIS_REST_TOKEN ?? '').trim();
}

/** True when the shared store is configured. */
export function redisConfigured(): boolean {
  return baseUrl().length > 0 && token().length > 0;
}

async function command<T>(parts: (string | number)[]): Promise<T | null> {
  if (!redisConfigured()) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(baseUrl(), {
      method: 'POST',
      headers: { authorization: `Bearer ${token()}`, 'content-type': 'application/json' },
      body: JSON.stringify(parts),
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const payload = (await response.json()) as { result?: T; error?: string };
    if (payload.error) return null;
    return (payload.result ?? null) as T | null;
  } catch {
    // Network/timeout → treat as unavailable so callers degrade, never fail.
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** INCR a counter and (on first hit) set its TTL. Returns the new value. */
export async function incrWithTtl(key: string, windowSeconds: number): Promise<number | null> {
  const value = await command<number>(['INCR', key]);
  if (value === null) return null;
  if (value === 1) await command<number>(['EXPIRE', key, Math.max(1, Math.ceil(windowSeconds))]);
  return value;
}

/** DECR a counter (refund path for the reserve/refund rate limiters).
 * Returns the new value; can go negative transiently — callers tolerate it. */
export async function decrCounter(key: string): Promise<number | null> {
  return command<number>(['DECR', key]);
}

/** Read a counter (null when unset/unavailable). */
export async function getCounter(key: string): Promise<number | null> {
  const raw = await command<string>(['GET', key]);
  if (raw === null) return null;
  const parsed = Number.parseInt(String(raw), 10);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Remaining TTL in seconds (null when unavailable). */
export async function ttlSeconds(key: string): Promise<number | null> {
  return command<number>(['TTL', key]);
}

/** Small JSON blob cache (used by the alert de-dupe). */
export async function setJson(key: string, value: unknown, ttl: number): Promise<void> {
  await command<string>(['SET', key, JSON.stringify(value), 'EX', Math.max(1, Math.ceil(ttl))]);
}

export async function getJson<T>(key: string): Promise<T | null> {
  const raw = await command<string>(['GET', key]);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}
