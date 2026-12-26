import { ResolverError } from './errors';

/**
 * Phase 1 production hardening (audit PRV-09) — resolver overall deadline.
 *
 * Problem: /api/playback/resolve had NO overall request deadline. Individual
 * upstream operations have their own timeouts (TMDB fetch 8s, addon fetches
 * 10-30s), but a pathological dependency chain (several sequential DB reads,
 * a slow content load, the health flush) could still extend the whole
 * request without bound.
 *
 * This module adds ONE resolver-level deadline that COMPLEMENTS (never
 * replaces) the existing per-operation timeouts:
 *
 *   * `throwIfExpired()` — cheap checkpoint between phases/attempts;
 *   * `guard(work)` — races one async operation against the deadline. The
 *     losing operation is DRAINED (a rejection after the deadline fired can
 *     never become an unhandled rejection) and its value is discarded, so
 *     stale/aborted operations cannot overwrite later source results;
 *   * the deadline always produces the TYPED `RESOLUTION_TIMEOUT`
 *     ResolverError — never a generic timeout exception.
 *
 * Pure and dependency-free so the deadline behavior is fully testable under
 * tsx (service.ts itself is env-wired).
 */

/**
 * Default overall budget for one public resolve request (ms).
 *
 * 2026-12-01 — LOWERED from 20s to 8s. Netlify kills a synchronous function at
 * ~10s; with a 20s resolver budget a slow set of adapters ran 11.8s and the
 * platform killed the function mid-flight, so the page died with "The signal
 * dropped" and the player spinner hung (the #3 report — caught live by the
 * slow-request Telegram alert: 11864 ms and 9968 ms).
 *
 * 7s leaves ~3s for cold start + serialization, and expiry produces the TYPED
 * RESOLUTION_TIMEOUT, so the player shows "this source is taking too long, try
 * another" instead of a dead page. Partial merges are already tolerated: a
 * group that has not settled by the deadline is simply absent.
 *
 * 2026-12-04 — Part 5: lowered from 8s to 5.5s.
 * 2026-12-05 — Bug 2: raised from 5.5s to 7s. A cold resolve at 6010ms
 * timed out and alerted, but the resolve was HEALTHY — it succeeded ~2s
 * after the deadline fired. The parallel fan-out (each adapter budgeted at
 * 2.5s) fits in 7s; 5.5s was too tight for a cold Lambda that
 * also pays boot + DB + Redis connect on top of the adapter budgets.
 * Netlify kills a function at ~10s; 7s leaves headroom and still returns
 * before the client gives up (15s client-side timeout).
 *
 * 2026-12-25 — raised from 9s to 10s (a long-budget member was added). With
 * that member's budget at 8s the resolve landed at 8.5-9.4s — past the 9s
 * deadline and inside the "Slow request ... limit 9000 ms" alert on EVERY play.
 *
 * 2026-12-25 (round 2) — raised from 10s to 12s per the owner's instruction
 * ("the long-budget member's adapter budget → 10_000;
 * RESOLVER_OVERALL_DEADLINE_MS → 12_000;
 * the slow-request alert threshold follows the deadline constant" — the
 * alert calls in routes/api/playback/resolve/+server.ts read THIS constant,
 * so they follow automatically). The numbers must stay consistent:
 * member budget 10s < deadline 12s, ~2s headroom for boot + DB +
 * serialization. That member answered in ~3.0-3.5s live, so the deadline is
 * a backstop, not the expected wall clock. CAVEAT (known, accepted): Netlify
 * kills a synchronous function at ~10s — if a resolve ever exceeds that
 * before the 12s deadline fires, the platform kills the function (the
 * client's 15s timeout then shows the generic drop). The member's own
 * budget + the worker's bounded route make that window unreachable in
 * practice; the typed RESOLUTION_TIMEOUT still ships first on every path
 * that honours the deadline.
 * 2026-12-26 — that long-budget member was REMOVED outright, but the 12s
 * deadline is kept: it is a safe backstop for the remaining fan-out and
 * lowering it again would churn the slow-request alerting for no gain.
 */
export const RESOLVER_OVERALL_DEADLINE_MS = 12_000;

export type ResolutionDeadline = {
  /** True once the deadline has fired. */
  readonly expired: boolean;
  /** Throws the typed RESOLUTION_TIMEOUT error when the deadline fired. */
  throwIfExpired(): void;
  /**
   * Races `work` against the deadline. On deadline expiry the typed error
   * wins, `work` keeps running detached but drained, and its eventual
   * result is discarded (stale operations cannot overwrite later results).
   */
  guard<T>(work: Promise<T>): Promise<T>;
  /** Stops the timer. MUST be called when the resolution settles. */
  dispose(): void;
};

export function createResolutionDeadline(deadlineMs: number = RESOLVER_OVERALL_DEADLINE_MS): ResolutionDeadline {
  let expired = false;
  let fireDeadline: (() => void) | undefined;

  // Rejects with the typed error exactly once, when the timer fires.
  const deadlinePromise = new Promise<never>((_, reject) => {
    fireDeadline = () => {
      expired = true;
      reject(new ResolverError('RESOLUTION_TIMEOUT'));
    };
  });
  // The deadline may fire with no guard in flight — never an unhandled rejection.
  deadlinePromise.catch(() => {});

  const timer = setTimeout(() => fireDeadline?.(), Math.max(1, deadlineMs));
  // A serverless request may settle before the deadline; do not hold the runtime.
  timer.unref?.();

  return {
    get expired() {
      return expired;
    },
    throwIfExpired(): void {
      if (expired) throw new ResolverError('RESOLUTION_TIMEOUT');
    },
    async guard<T>(work: Promise<T>): Promise<T> {
      // Drain the work promise up-front: if the deadline wins the race, a
      // later rejection of the detached work can never become unhandled.
      work.catch(() => {});
      return Promise.race([work, deadlinePromise]);
    },
    dispose(): void {
      clearTimeout(timer);
    },
  };
}
