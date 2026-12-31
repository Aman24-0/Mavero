/**
 * Phase 1 production hardening (audit SEC-003 / DL-5 / STM-11) —
 * application-level rate limiting for the highest-risk public endpoints.
 *
 * SCOPE (deliberately minimal — this is NOT a distributed rate-limit system):
 * The audited endpoints drive server-side upstream fetches (addon
 * resolution budgets of 30–40s, TMDB classification, 4K API calls) per
 * request. This module adds a bounded, per-instance fixed-window counter
 * so a single misbehaving client cannot drive unbounded upstream work.
 *
 * SERVERLESS HONESTY (required by the audit):
 * Instances of this Map are NOT shared across Netlify function instances —
 * per-instance memory is not a global guarantee. This is the smallest
 * practical in-process protection; the DEPLOYMENT-LEVEL control (Netlify
 * per-IP rate limits / WAF rules) is documented in DEPLOYMENT.md and is
 * the authoritative global layer. This module never pretends otherwise —
 * see the "Deployment" section of DEPLOYMENT.md.
 *
 * BOUNDED MEMORY:
 * The bucket map is hard-capped (MAX_TRACKED_BUCKETS). When the cap is hit,
 * expired buckets are evicted first, then the oldest-inserted ones — the
 * map can never grow without bound regardless of traffic shape.
 *
 * IDENTITY:
 * Authenticated users are keyed by user id (`u:<id>`) where the endpoint
 * already resolved a session; otherwise by the first trusted-proxy IP
 * (`ip:<x-forwarded-for>` as Netlify sets it). Endpoints that never resolve
 * a session fall back to IP-only identity. No identity material is logged.
 *
 * RESPONSE CONVENTION:
 * `limitExceeded` callers return a consistent 429 with a `retry-after`
 * header and the standard `{ ok: false, error: { code, message } }`
 * envelope (code RATE_LIMITED). No internal state is exposed.
 */

import { incrWithTtl, redisConfigured } from '$lib/server/redis';

export type RateLimitRule = {
  /** Maximum requests allowed per window. */
  limit: number;
  /** Window length in milliseconds. */
  windowMs: number;
};

export type RateLimitVerdict = {
  allowed: boolean;
  /** Seconds until the window resets (for the retry-after header). */
  retryAfterSeconds: number;
  remaining: number;
};

export const RATE_LIMITED_ERROR_CODE = 'RATE_LIMITED';
export const RATE_LIMITED_MESSAGE = 'Too many requests. Please slow down and try again shortly.';

/**
 * Per-endpoint rules. Chosen to keep legitimate interactive use far above
 * the ceiling while capping the upstream cost a single client can drive:
 *   * resolve: 3 attempts ≤ 3× bounded fallbacks — 30/min is generous.
 *   * downloader batch: each call can spend a 40s upstream budget → 10/min.
 *   * downloader addon/tabs: the progressive UI fires one request per tab
 *     (≤20) → 30/min protects without breaking the flow.
 *   * 4k: one upstream fetch per call → 20/min.
 *   * json downloaders: one server-side API fetch per call → 20/min
 *     (mirrors the 4K ceiling; each call drives one upstream fetch).
 *   * search: TMDB classification per query → 30/min.
 *   * stremio session: token minting per play → 20/min.
 *   * pairing create: unauthenticated TV challenge creation → 10/min per IP
 *     (tighter than search because each challenge persists a row + secret_hash).
 *   * pairing poll: unauthenticated TV status polling → 60/min per IP+secret
 *     (the TV polls every 3s; 60/min accommodates 5min TTL with margin).
 *   * pairing approve: authenticated phone approval → 20/min per user
 *     (each approval calls Supabase generateLink which is rate-limited server-side).
 *   * pairing exchange: unauthenticated TV exchange → 10/min per IP
 *     (each exchange consumes a Supabase OTP).
 *   * pairing info: unauthenticated metadata lookup → 30/min per IP
 *     (called once per phone authorization page load; the secret is
 *     in the POST body, not the URL).
 *   * pairing cancel: unauthenticated cancellation → 20/min per IP
 *     (called once per cancel action; low-frequency but abuse-protected).
 *   * pairing code lookup (manual "Enter TV code" path): the 8-char
 *     short code has ~2^40 entropy — brute-force protection is
 *     mandatory. Dual buckets: 10/min per USER (abusive account) and
 *     30/min per IP (distributed probing). With these caps an attacker
 *     gets at most a few hundred guesses per 5-min code lifetime per IP
 *     against a 2^39 expected-guess space.
 */
export const RATE_LIMIT_RULES = {
  resolve: { limit: 30, windowMs: 60_000 },
  downloaderMavero: { limit: 10, windowMs: 60_000 },
  downloaderAddon: { limit: 30, windowMs: 60_000 },
  downloaderTabs: { limit: 30, windowMs: 60_000 },
  downloader4k: { limit: 20, windowMs: 60_000 },
  downloaderJson: { limit: 20, windowMs: 60_000 },
  // ONE CLICK (native downloader): the scrape endpoint counts ONLY cache
  // misses (the endpoint checks the parsed-result cache BEFORE the rate
  // limit — cache hits/stale serves never reach this bucket), so 20 per
  // 10 MINUTES bounds the real upstream scrapes per identity. 10-min window
  // per the task contract (matches the shared per-user convention).
  downloaderOneClick: { limit: 20, windowMs: 600_000 },
  // ONE CLICK resolve: one bounded upstream fetch (redirect-only) per row
  // click; 30/min mirrors the downloaderAddon ceiling.
  downloaderOneClickResolve: { limit: 30, windowMs: 60_000 },
  // FINAL TASK (unified Mavero Downloader): the merged source-list endpoint.
  // Same cost profile as the two tabs endpoints it composes; SEPARATE bucket
  // so the unified panel can never lock out the standalone panels (the
  // additive-only convention).
  downloaderUnifiedSources: { limit: 30, windowMs: 60_000 },
  search: { limit: 30, windowMs: 60_000 },
  // Public TMDB-backed browse endpoints (discover/batch, providers, upcoming,
  // explorer feed, content discover) — each call fans out to TMDB. 60/min per
  // identity covers fast browsing while bounding upstream quota burn.
  contentBrowse: { limit: 60, windowMs: 60_000 },
  stremioSession: { limit: 20, windowMs: 60_000 },
  pairingCreate: { limit: 10, windowMs: 60_000 },
  pairingPoll: { limit: 60, windowMs: 60_000 },
  pairingApprove: { limit: 20, windowMs: 60_000 },
  pairingExchange: { limit: 10, windowMs: 60_000 },
  pairingInfo: { limit: 30, windowMs: 60_000 },
  pairingCancel: { limit: 20, windowMs: 60_000 },
  pairingCodeLookupUser: { limit: 10, windowMs: 60_000 },
  pairingCodeLookupIp: { limit: 30, windowMs: 60_000 },
  // Live TV HLS stream proxy — one request per manifest + one per segment/key.
  // A live stream is ~30-60 segment requests/min per viewer, so the ceiling is
  // generous (it is a safety valve, not a per-viewer throttle); the real abuse
  // control is the origin ALLOWLIST in the proxy itself.
  livetvStreamProxy: { limit: 1500, windowMs: 60_000 },
  // Live TV chunked ingestion (admin) — one call per ~50-channel chunk; a
  // 648-channel playlist is ~13 calls. Generous but bounded.
  livetvIngestChunk: { limit: 120, windowMs: 60_000 },
  // Unified Live TV Phase 2 — admin source refresh. Each call drives one
  // bounded upstream fetch + ingestion per source (≤25 sources for "all").
  // Admin-only endpoints, but rate-limited anyway: a refresh spends an
  // upstream budget and DB writes, so a stuck admin loop must stay bounded.
  livetvAdminRefresh: { limit: 6, windowMs: 60_000 },
  // Dry-run preview: one bounded upstream fetch, zero writes. Slightly
  // looser than refresh (it is the adapter validation surface) but bounded.
  livetvAdminPreview: { limit: 12, windowMs: 60_000 },
  // Admin server-side playlist download ("Fetch & Save" front half,
  // 2026-12-23): one bounded upstream fetch per call, zero writes — the
  // client then uploads the returned chunks through livetvIngestChunk.
  // Same budget class as preview (slightly tighter than refresh since a
  // retry storm against a hostile playlist host must stay bounded).
  livetvAdminFetchPlaylist: { limit: 10, windowMs: 60_000 },
  // Unified Live TV Phase 3 — admin EPG guide refresh. A guide refresh
  // fetches a (potentially large, gzip) XMLTV document and writes bounded
  // programme batches — a heavier upstream+DB budget than a playlist
  // refresh, so it gets its own additive rule.
  livetvAdminEpgRefresh: { limit: 6, windowMs: 60_000 },
  // Dry-run guide preview: one bounded fetch + parse, zero writes.
  livetvAdminEpgPreview: { limit: 12, windowMs: 60_000 },
  // Unified Live TV Phase 5 — public playback config probe. ONE call per
  // page session (the unified/legacy switch); 30/min per identity is far
  // above any real UX while keeping the endpoint bounded.
  livetvPlaybackConfig: { limit: 30, windowMs: 60_000 },
  // Unified Live TV Phase 5 — public playback candidate resolution. One
  // call per channel selection/retry; each call is a handful of scoped DB
  // reads. 30/min per identity comfortably covers fast channel switching.
  livetvPlaybackResolve: { limit: 30, windowMs: 60_000 },
  // Unified Live TV Phase 6 — public unified catalogue. One call per page
  // load / manual reload (the result is client-cached 5 minutes like the
  // legacy catalogue); each call is a handful of scoped DB reads. 30/min
  // per identity mirrors the Phase 5 public probe budget.
  livetvCatalogue: { limit: 30, windowMs: 60_000 },
  // Unified Live TV R-2 — public availability probe. Called by the navbar
  // (every page load, when the consumer AppShell renders) and by the
  // /live-tv SSR guard. ONE bounded DB read per call (sources table only).
  // 60/min per identity covers a typical browsing session without caching
  // a stale answer (the owner may toggle a source at any time).
  livetvAvailability: { limit: 60, windowMs: 60_000 },
  // Unified Live TV Phase 6 — public unified guide (Phase 3 mapping
  // contract). One call per channel selection (client-cached 30 seconds
  // like the legacy guide); bounded current+upcoming reads per call.
  // 60/min per identity covers fast channel switching without caching a
  // "now" answer beyond the established guide freshness window.
  livetvGuide: { limit: 60, windowMs: 60_000 },
  // Unified Live TV Phase 7 — the authenticated scheduler tick endpoint.
  // A scheduled function or external scheduler calls this at most once per
  // minute by design (each call is a bounded 8s tick); 4/min per identity
  // absorbs retry bursts while keeping a leaked secret's blast radius
  // bounded. Manual admin refresh keeps its own separate rule.
  livetvSchedulerTick: { limit: 4, windowMs: 60_000 },
  // DirectStream VOD scraper (2026-10 round 13) — public scrape endpoint.
  // One call per source selection; each call is 3 upstream HTTP hops with
  // a 15-min in-memory cache. 20/min per identity covers rapid source
  // switching while bounding the upstream load (the cache absorbs repeats).
  vodScrape: { limit: 20, windowMs: 60_000 },
  // ANDROID PHASE 1 — native app stream resolution (GET /api/android/streams).
  // Same cost profile as the downloader batch (each call fans out to every
  // enabled addon with a 30s-per-attempt budget), so the same 10/min ceiling.
  // SEPARATE bucket (additive-only convention) so the native app can never
  // lock out the web downloader panels.
  androidStreams: { limit: 10, windowMs: 60_000 },
  // ANDROID PHASE 3 — native app embed fallback (GET /api/android/embeds).
  // Cheap per call (one DB read + one content lookup, NO upstream fan-out),
  // but it fires automatically when the addon candidates run out — 20/min
  // covers retries + manual re-picks without locking out the app.
  androidEmbeds: { limit: 20, windowMs: 60_000 },
} as const satisfies Record<string, RateLimitRule>;

export type RateLimitBucketName = keyof typeof RATE_LIMIT_RULES;

/** Hard cap on tracked buckets (bounded memory regardless of traffic). */
export const MAX_TRACKED_BUCKETS = 10_000;

const buckets = new Map<string, { count: number; windowStart: number; windowMs: number }>();

/** Test seam — clears every bucket. */
export function resetRateLimitsForTests(): void {
  buckets.clear();
}

function evictExpired(now: number): void {
  // Window-aware sweep: each entry carries its OWN rule window (all legacy
  // rules are 60s; downloaderOneClick is 600s), so a longer-window rule's
  // bucket is never evicted before its window actually expires.
  for (const [key, entry] of buckets) {
    if (now - entry.windowStart >= entry.windowMs) buckets.delete(key);
  }
}

/**
 * Checks (and counts) one request against a rule. Fixed-window counting;
 * lazily resets on first hit of a new window.
 */
export function checkRateLimit(bucket: RateLimitBucketName, identity: string, now = Date.now()): RateLimitVerdict {
  const rule = RATE_LIMIT_RULES[bucket];
  const key = `${bucket}:${identity}`;

  if (buckets.size >= MAX_TRACKED_BUCKETS) {
    evictExpired(now);
    if (buckets.size >= MAX_TRACKED_BUCKETS) {
      // Still full: drop the OLDEST inserted entries (Map preserves
      // insertion order) until there is room — bounded by construction.
      for (const keyToDelete of buckets.keys()) {
        buckets.delete(keyToDelete);
        if (buckets.size < MAX_TRACKED_BUCKETS) break;
      }
    }
  }

  const entry = buckets.get(key);
  if (!entry || now - entry.windowStart >= rule.windowMs) {
    buckets.set(key, { count: 1, windowStart: now, windowMs: rule.windowMs });
    return { allowed: true, retryAfterSeconds: 0, remaining: rule.limit - 1 };
  }

  entry.count += 1;
  const retryAfterSeconds = Math.max(1, Math.ceil((entry.windowStart + rule.windowMs - now) / 1000));
  if (entry.count > rule.limit) {
    return { allowed: false, retryAfterSeconds, remaining: 0 };
  }
  return { allowed: true, retryAfterSeconds: 0, remaining: rule.limit - entry.count };
}

/**
 * Extracts the caller identity: the authenticated user id when the endpoint
 * already resolved a session, otherwise the proxy IP (Netlify sets
 * x-forwarded-for). Falls back to 'unknown' when neither is available —
 * such callers share one conservative bucket instead of bypassing the limit.
 */
/**
 * SHARED (cross-instance) variant of `checkRateLimit` — Phase 1 hardening,
 * finding F-06. When Upstash Redis is configured the counter lives there, so the
 * limit holds across every Netlify instance; otherwise it degrades to the exact
 * in-process behaviour above (never fails closed on a Redis hiccup).
 *
 * Async on purpose: only the expensive routes (resolve / stream-proxy) await it.
 */
export async function checkRateLimitShared(
  bucket: RateLimitBucketName,
  identity: string,
  now = Date.now()
): Promise<RateLimitVerdict> {
  if (!redisConfigured()) return checkRateLimit(bucket, identity, now);
  const rule = RATE_LIMIT_RULES[bucket];
  const windowSeconds = Math.max(1, Math.ceil(rule.windowMs / 1000));
  const key = `mavero:rl:${bucket}:${identity}`;
  const count = await incrWithTtl(key, windowSeconds);
  if (count === null) return checkRateLimit(bucket, identity, now); // Redis down → local gate
  const remaining = Math.max(0, rule.limit - count);
  return {
    allowed: count <= rule.limit,
    retryAfterSeconds: count > rule.limit ? windowSeconds : 0,
    remaining,
  };
}

export function clientIdentity(headers: Headers, userId?: string | null): string {
  if (userId) return `u:${userId}`;
  const forwarded = headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return `ip:${first}`;
  }
  const realIp = headers.get('x-nf-client-connection-ip');
  if (realIp) return `ip:${realIp.trim()}`;
  return 'ip:unknown';
}
