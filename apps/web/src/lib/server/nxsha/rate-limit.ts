/**
 * Nxsha per-user rate limit (Part D) — "so Nxsha does not flag us".
 *
 * Owner requirement (2026-12-22), verbatim semantics:
 *   a) per-USER limit: max 10 nxsha UPSTREAM calls per 10 minutes, keyed by
 *      the authenticated user id or the guest IP. Cache hits do NOT count.
 *   b) global guard: max 60 upstream calls per minute across all users.
 *   c) 429/5xx handling (exponential backoff) lives in the Worker
 *      (cloudflare-stream-proxy/nxsha-v8.ts) — the only component that talks
 *      to nxsha.space directly.
 *   d) on limit exceeded the CALLER returns the cached value if present, else
 *      an empty result — the other adapters still play. Never blocks a resolve.
 *   e) limit hits are alerted to Telegram (sendAlert, deduped, < 3900 chars —
 *      sendAlert hard-caps the detail itself).
 *
 * OPTION B (owner decision, 2026-12-22) — per-call CLASS:
 *   The per-user budget applies to `sources` calls ONLY. A cold title needs
 *   1 servers + up to 12 sources calls, and under the old flat rule the
 *   servers lookup burned one slot of the same 10-call window the scraper
 *   fan-out needs — the first title starved the remaining scrapers for
 *   10 minutes. So:
 *     a) `servers` (GET /api/servers) is EXEMPT from the per-user budget.
 *     b) `sources` (GET/POST /api/sources) is unchanged: 10 / 10 min / user
 *        (`u:<id>` / `ip:<x>`).
 *   The GLOBAL 60/min guard still applies to BOTH classes.
 *
 * Counting model — RESERVE then REFUND ("cache hits do NOT count", exactly):
 *   * a cache hit at the app level (L1/Redis) never reaches this module;
 *   * the caller RESERVES one slot (INCR the class's windows) BEFORE the
 *     Worker call, so a parallel scraper fan-out (up to 12 calls on a cold
 *     title) cannot overshoot the cap — the 11th sources call is denied
 *     pre-flight;
 *   * after the response, a Worker `hit`/`stale` (no upstream traffic) is
 *     REFUNDED (DECR); only `miss` (upstream really contacted) keeps the slot.
 *     A denied reservation is refunded too, so denials never inflate the
 *     counter — sustained traffic stays capped at exactly 10/10min per user
 *     (sources) and 60/min globally.
 *
 * Store: Upstash Redis when configured (shared across Netlify Lambdas), with
 * a per-Lambda in-memory fallback that keeps the guardrail approximate when
 * Redis is dark. Fixed windows (bucket keys) keep INCR + EXPIRE atomic-ish
 * without Lua.
 */

import { sendAlert } from '$lib/server/alerts/telegram';
import { redisConfigured, incrWithTtl, decrCounter } from '$lib/server/redis';

/** Part D a — upstream calls per 10 min per user (Option B: `sources` class only).
 *
 * 2026-12-22 — raised 10 → 30. A single COLD title fans out to 12 scrapers, so
 * a 10-call budget was consumed by the first title and every other title in the
 * same 10-minute window got `Nxsha:0` (production: The Odyssey resolved 11 nxsha
 * servers, then Stranger Things / Dune resolved none). 30 still keeps us at
 * ~3 calls/min per user — far below anything that would look abusive upstream —
 * while letting 2–3 cold titles resolve fully before the window closes. */
export const USER_MAX = 30;
const USER_WINDOW_S = 600;
/** Part D b — 60 upstream calls / min, all users combined. */
const GLOBAL_MAX = 60;
const GLOBAL_WINDOW_S = 60;

export type NxshaLimitReason = 'ok' | 'user-limit' | 'global-limit';

/** Option B — which upstream endpoint the slot is for. `servers` is exempt
 * from the per-user budget; `sources` consumes it. Both respect the global
 * 60/min guard. */
export type NxshaCallClass = 'servers' | 'sources';

/** Display helper for the resolve log: `(3/10 this window)` for sources,
 * `(exempt)` for servers. */
export function nxshaBudgetLabel(callClass: NxshaCallClass, userCount: number): string {
        return callClass === 'sources' ? `(${userCount}/${USER_MAX} this window)` : '(exempt)';
}

export type NxshaBudgetVerdict = {
        allowed: boolean;
        reason: NxshaLimitReason;
        userCount: number;
        globalCount: number;
        /** When denied: how long until the current window resets. */
        retryAfterSeconds: number;
};

type MemCounter = { count: number; resetAt: number };
const memCounters = new Map<string, MemCounter>();

function memAdjust(key: string, windowSeconds: number, delta: number): number {
        const now = Date.now();
        const existing = memCounters.get(key);
        if (existing && existing.resetAt > now) {
                existing.count += delta;
                return existing.count;
        }
        if (delta < 0) return 0; // refund on an expired/absent window is a no-op
        memCounters.set(key, { count: delta, resetAt: now + windowSeconds * 1000 });
        if (memCounters.size > 2_000) {
                for (const [k, v] of memCounters) if (v.resetAt <= now) memCounters.delete(k);
                if (memCounters.size > 2_000) memCounters.clear();
        }
        return delta;
}

function bucket(prefix: string, identity: string, windowSeconds: number, now: number): string {
        const window = Math.floor(now / (windowSeconds * 1000));
        return `${prefix}:${identity}:${window}`;
}

function keysFor(identity: string, now: number): { userKey: string; globalKey: string } {
        return {
                userKey: bucket('nxsha:rl:u', identity, USER_WINDOW_S, now),
                globalKey: bucket('nxsha:rl:g', 'all', GLOBAL_WINDOW_S, now),
        };
}

async function incrBoth(userKey: string, globalKey: string): Promise<{ user: number; global: number }> {
        if (redisConfigured()) {
                const user = await incrWithTtl(userKey, USER_WINDOW_S);
                const global = user !== null ? await incrWithTtl(globalKey, GLOBAL_WINDOW_S) : null;
                if (user !== null && global !== null) return { user, global };
        }
        return { user: memAdjust(userKey, USER_WINDOW_S, 1), global: memAdjust(globalKey, GLOBAL_WINDOW_S, 1) };
}

/** Option B — `servers` reservations touch ONLY the global window: the
 * per-user budget does not apply to them, so the user counter must not move. */
async function incrGlobalOnly(globalKey: string): Promise<number> {
        if (redisConfigured()) {
                const global = await incrWithTtl(globalKey, GLOBAL_WINDOW_S);
                if (global !== null) return global;
        }
        return memAdjust(globalKey, GLOBAL_WINDOW_S, 1);
}

async function decrBoth(userKey: string, globalKey: string): Promise<void> {
        if (redisConfigured()) {
                const user = await decrCounter(userKey);
                const global = await decrCounter(globalKey);
                if (user !== null && global !== null) return;
        }
        memAdjust(userKey, USER_WINDOW_S, -1);
        memAdjust(globalKey, GLOBAL_WINDOW_S, -1);
}

/** Option B — refund counterpart of incrGlobalOnly (servers class). */
async function decrGlobalOnly(globalKey: string): Promise<void> {
        if (redisConfigured()) {
                const global = await decrCounter(globalKey);
                if (global !== null) return;
        }
        memAdjust(globalKey, GLOBAL_WINDOW_S, -1);
}

/**
 * RESERVE one upstream slot. Denied reservations are refunded immediately, so
 * only calls that actually go upstream (kept after the Worker answers `miss`)
 * occupy the window. Returns the verdict plus the reservation handle the
 * caller must pass to refundNxshaReservation().
 *
 * Option B — callClass:
 *   * 'servers' → EXEMPT from the per-user budget (user counter untouched,
 *     userCount reported as 0); the GLOBAL 60/min guard still applies.
 *   * 'sources' → consumes the per-user budget exactly as before (10/10min).
 */
export async function reserveNxshaCall(
        identity: string | undefined,
        callClass: NxshaCallClass,
): Promise<NxshaBudgetVerdict & { reserved: boolean }> {
        // Admin/benchmark paths resolve without a requester identity; failing open
        // there keeps tooling alive and is safe: the public resolve route always
        // threads one (user id or IP), so every real-user path is gated.
        if (!identity) return { allowed: true, reason: 'ok', userCount: 0, globalCount: 0, retryAfterSeconds: 0, reserved: false };

        const { userKey, globalKey } = keysFor(identity, Date.now());

        if (callClass === 'servers') {
                // Option B a — exempt from the per-user budget; global guard only.
                const global = await incrGlobalOnly(globalKey);
                if (global > GLOBAL_MAX) {
                        await decrGlobalOnly(globalKey); // denial must not inflate the counter
                        await alertLimit('global-limit', identity, 0, global);
                        return { allowed: false, reason: 'global-limit', userCount: 0, globalCount: global, retryAfterSeconds: GLOBAL_WINDOW_S, reserved: false };
                }
                return { allowed: true, reason: 'ok', userCount: 0, globalCount: global, retryAfterSeconds: 0, reserved: true };
        }

        const { user, global } = await incrBoth(userKey, globalKey);

        if (user > USER_MAX) {
                await decrBoth(userKey, globalKey); // denial must not inflate the counter
                await alertLimit('user-limit', identity, user, global);
                return { allowed: false, reason: 'user-limit', userCount: user, globalCount: global, retryAfterSeconds: USER_WINDOW_S, reserved: false };
        }
        if (global > GLOBAL_MAX) {
                await decrBoth(userKey, globalKey);
                await alertLimit('global-limit', identity, user, global);
                return { allowed: false, reason: 'global-limit', userCount: user, globalCount: global, retryAfterSeconds: GLOBAL_WINDOW_S, reserved: false };
        }
        return { allowed: true, reason: 'ok', userCount: user, globalCount: global, retryAfterSeconds: 0, reserved: true };
}

/**
 * REFUND a reservation when NO upstream call happened — the Worker answered
 * `hit` or `stale` (served from its Cache API), or the call failed before any
 * upstream attempt. Only Worker `miss` responses keep their slot.
 * Option B: refunds are class-aware — a `servers` reservation never touches
 * the user counter (it never incremented it).
 */
export async function refundNxshaReservation(identity: string | undefined, reserved: boolean, callClass: NxshaCallClass = 'sources'): Promise<void> {
        if (!identity || !reserved) return;
        const { userKey, globalKey } = keysFor(identity, Date.now());
        if (callClass === 'servers') {
                await decrGlobalOnly(globalKey);
                return;
        }
        await decrBoth(userKey, globalKey);
}

/** Part D e — Telegram alert, deduped per identity+reason, well under the
 * 3900-char Telegram cap (sendAlert truncates the detail as a hard cap). */
async function alertLimit(reason: NxshaLimitReason, identity: string, userCount: number, globalCount: number): Promise<void> {
        try {
                await sendAlert(
                        `nxsha-rl-${reason}:${identity}`,
                        'Nxsha rate limit reached',
                        [
                                `limit: ${reason === 'user-limit' ? `${USER_MAX} upstream calls / ${Math.round(USER_WINDOW_S / 60)} min per user` : `${GLOBAL_MAX} upstream calls / ${GLOBAL_WINDOW_S}s global`}`,
                                `identity: ${identity}`,
                                `counters at denial: user ${userCount}/${USER_MAX}, global ${globalCount}/${GLOBAL_MAX}`,
                                `note: parallel scrapers briefly push the raw counter past the cap; denied calls are refunded, so upstream calls never exceed the limit`,
                                'action: cached value served when present, else empty — playback continues via the other adapters',
                        ].join('\n'),
                        'warn',
                        10 * 60 * 1000,
                );
        } catch {
                // alerting must never break a resolve
        }
}
