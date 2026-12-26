import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { readJsonBody } from '$lib/server/http/body';
import { asResolverError } from '$lib/server/resolver/errors';
import { resolveSource } from '$lib/server/resolver/service';
import { maskSourceUrls } from '$lib/server/stream/mask-source';
import { RATE_LIMITED_ERROR_CODE, RATE_LIMITED_MESSAGE, checkRateLimitShared, clientIdentity } from '$lib/server/http/rate-limit';
import { alertFailure, alertSlowRequest } from '$lib/server/alerts/telegram';
import { RESOLVER_OVERALL_DEADLINE_MS } from '$lib/server/resolver/deadline';
import { maybeAlertFailureRate, recordResolveOutcome, recordResolveExcluded } from '$lib/server/alerts/metrics';
import { resolveEmbedFast } from '$lib/server/resolver/service';
import type { ResolverRequest } from '$lib/server/resolver/types';
import { lastAdapterTimings } from '$lib/server/resolver/vidsrc-scrape';

export const POST: RequestHandler = async ({ request, locals }) => {
  // Part A — prefetch/warm requests carry a header so the resolve route can
  // skip counting them as user-play outcomes (they pollute the failure-rate
  // alert). Behaviour is unchanged — only the metric recording is skipped.
  const isPrefetch = request.headers.get('x-mavero-prefetch') === '1';
  const isWarm = request.headers.get('x-mavero-warm') === '1';
  const isInternalProbe = isPrefetch || isWarm;
  const parsed = await readJsonBody<unknown>(request);
  if (!parsed.ok) return json({ ok: false, error: { code: parsed.status === 413 ? 'PAYLOAD_TOO_LARGE' : 'INVALID_REQUEST', message: parsed.status === 413 ? parsed.message : 'The playback request is invalid.' } }, { status: parsed.status });
  const body = parsed.value;

  const startedAt = Date.now();
  const verdict = await checkRateLimitShared('resolve', clientIdentity(request.headers, locals.user?.id));
  if (!verdict.allowed) {
    return json({ ok: false, error: { code: RATE_LIMITED_ERROR_CODE, message: RATE_LIMITED_MESSAGE } }, { status: 429, headers: { 'cache-control': 'no-store', 'retry-after': String(verdict.retryAfterSeconds) } });
  }

  try {
    // 2026-12-26 — EMBED-FIRST FAST PHASE (Part A). `phase: 'embed'` asks for
    // the ZERO-NETWORK template resolution of the REQUESTED source only — no
    // DirectStream fan-out, no fallback walk, 4s bounded deadline. The player
    // fires this call IN PARALLEL with the full resolve below and mounts the
    // embed iframe the moment this lands (< ~1s from pressing Play, instant
    // on switching to another embed source). A response with `pending: true`
    // and no source means the fast phase does not apply (non-template source
    // — e.g. the forced `ds` DirectStream code — ineligible source, cached
    // negative outcome, deadline) and the player simply waits for the full
    // resolve, which stays authoritative and backward compatible: a request
    // without `phase` (or with `phase: 'direct'`) behaves EXACTLY as before.
    // Metrics: the fast phase is EXCLUDED from the resolve outcome counters —
    // the full resolve remains the single authoritative outcome per play, so
    // the failure-rate alert keeps today's semantics.
    const phase = typeof body === 'object' && body !== null && typeof (body as { phase?: unknown }).phase === 'string' ? (body as { phase?: string }).phase : '';
    if (phase === 'embed') {
      void recordResolveExcluded();
      try {
        const fast = await resolveEmbedFast(locals.supabase, body, {
          requesterIdentity: clientIdentity(request.headers, locals.user?.id),
        });
        if (fast) {
          console.info('[resolve-timing]', JSON.stringify({ totalMs: Date.now() - startedAt, phase: 'embed', ok: true }));
          return json({ ok: true, phase: 'embed', source: maskSourceUrls(fast) }, { headers: { 'cache-control': 'no-store' } });
        }
        console.info('[resolve-timing]', JSON.stringify({ totalMs: Date.now() - startedAt, phase: 'embed', pending: true }));
        return json({ ok: true, phase: 'embed', pending: true }, { headers: { 'cache-control': 'no-store' } });
      } catch {
        // The fast phase must never error the player: degrade to pending and
        // let the full resolve produce the authoritative outcome.
        return json({ ok: true, phase: 'embed', pending: true }, { headers: { 'cache-control': 'no-store' } });
      }
    }

    // 2026-12-02 — PROGRESSIVE PLAYBACK hook. `fast: true` asks for the DEFAULT
    // source only, on a 5.5s budget (Bug 2: raised from 4.5s; a cold resolve at
    // 6010ms timed out with 4.5s but was healthy). The full list (all sources)
    // is fetched in a second call via the two-phase enrich (Part 4). Opt-in: a
    // request without the flag behaves exactly as before.
    // `phase: 'direct'` is an explicit alias for this full resolve (documented
    // in the embed-first contract — the slow phase IS the DirectStream/fan-out
    // phase); behaviour is identical to no phase at all.
    const wantsFast = typeof body === 'object' && body !== null && (body as { fast?: unknown }).fast === true;
    // Part D (2026-12-22): thread the caller identity into the resolver so the
    // per-user upstream rate limiting keys on the real user (u:<id>) or guest
    // IP (ip:<x>) — exactly the identity the shared resolve limiter uses.
    const source = await resolveSource(locals.supabase, body, {
      ...(wantsFast ? { deadlineMs: 5_500 } : {}),
      requesterIdentity: clientIdentity(request.headers, locals.user?.id),
    });

    // Phase 3 (2026-12-08, large-removal): the missing-media demand tracking
    // was removed with the hosting layer.
    // The Missing Media admin page now renders an empty state.

    // Phase 2 (security) — the client only ever receives opaque stream ids,
    // never an upstream CDN host. No-op unless STREAM_MASKING is armed.
    // Phase 1 alerting: the >9s invocation is the "player stuck / signal
    // dropped" smell, so it reports itself instead of waiting for a screenshot.
    // 2026-12-02 — the fuel gauge: one structured line per resolve so a slow
    // source is visible in the Netlify function logs instead of guessed at.
    const totalMs = Date.now() - startedAt;
    console.info('[resolve-timing]', JSON.stringify({ totalMs, fast: wantsFast, ok: true }));
    // 2026-12-25 — the alert threshold FOLLOWS the resolver deadline (one
    // constant) instead of an independent 9s default, so a healthy resolve
    // that legitimately runs to the deadline never alerts.
    alertSlowRequest('POST /api/playback/resolve', totalMs, RESOLVER_OVERALL_DEADLINE_MS);
    // Part A — skip counting for prefetch/warm probes.
    if (isInternalProbe) void recordResolveExcluded();
    else void recordResolveOutcome('ok');
    return json({ ok: true, source: maskSourceUrls(source) }, { headers: { 'cache-control': 'no-store' } });
  } catch (error) {
    alertSlowRequest('POST /api/playback/resolve', Date.now() - startedAt, RESOLVER_OVERALL_DEADLINE_MS);
    const resolverError = asResolverError(error);
    // 2026-12-01 — the alert now says WHO hit it and on WHICH source, because a
    // bare 'Request failed' is impossible to act on (the operator cannot tell a
    // real outage from one slow source for one guest).
    {
      const b = body as { sourceId?: unknown; mediaType?: unknown; tmdbId?: unknown; contentId?: unknown; season?: unknown; episode?: unknown };
      // The body carries the OPAQUE (encrypted) source id, which is useless in an
      // alert. Map it to the human name from the trusted config, falling back to
      // the raw id only when the lookup fails.
      let sourceLabel = typeof b?.sourceId === 'string' ? b.sourceId : 'default';
      if (typeof b?.sourceId === 'string') {
        try {
          const { loadTrustedConfigForAlert } = await import('$lib/server/resolver/service');
          sourceLabel = (await loadTrustedConfigForAlert(locals.supabase, body)) ?? sourceLabel;
        } catch {
          /* keep the id */
        }
      }
      const typeLabel = typeof b?.mediaType === 'string' ? b.mediaType : 'unknown';
      // tmdbId arrives as a NUMBER from the player, and the human title is a
      // separate field — the alert used to read "tmdb ? S2E8" with no name.
      // 2026-12-04 — the player sends the TMDB id as `contentId` (see
      // ResolverRequest), so reading only `tmdbId` always produced "tmdb ?".
      const tmdbRaw = (b?.tmdbId ?? b?.contentId) as unknown;
      const tmdbLabel = typeof tmdbRaw === 'number' || (typeof tmdbRaw === 'string' && tmdbRaw.length > 0) ? `tmdb ${tmdbRaw}` : 'tmdb ?';
      const nameRaw = (b as { title?: unknown })?.title;
      const titleName = typeof nameRaw === 'string' && nameRaw.trim().length > 0 ? nameRaw.trim().slice(0, 80) : null;
      // contentId arrives as 'movie-1368337' — show the bare number.
      const tmdbClean = tmdbLabel.replace(/^(movie|series|tv)-/, 'tmdb ');
      const titleLabel = titleName ? `“${titleName}” · ${tmdbClean}` : tmdbClean;
      const epLabel = typeof b?.season === 'number' && typeof b?.episode === 'number' ? ` S${b.season}E${b.episode}` : '';
      const user = locals.user;
      // Guests get a stable, non-PII label: the same rate-limit identity the rest
      // of the backend uses (ip:<x-forwarded-for>), so repeat reports from one
      // visitor group together without naming anybody.
      const who = user ? `${user.email || user.id}` : `guest (${clientIdentity(request.headers, null)})`;
      // 2026-12-04 — name the SLOW adapters. A timeout used to read only
      // "source: DirectStream", which never said which of the nine sources ate
      // the seconds. The fan-out publishes its per-adapter timings; the slowest
      // three are appended here (they are the only ones worth reading).
      const slow = Object.entries(lastAdapterTimings)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([name, ms]) => `${name} ${ms}ms`)
        .join(' · ');
      const detail = [
        `source: \`${sourceLabel}\``,
        `title: ${typeLabel} · ${titleLabel}${epLabel}`,
        `user: ${who}`,
        `took: ${Date.now() - startedAt} ms`,
        slow ? `slowest: ${slow}` : '',
        resolverError.message,
      ].filter(Boolean).join('\n');
      // OWNER RULE: a per-request RESOLUTION_TIMEOUT is NOT an incident. The
      // resolver deadline can fire while an adapter was still about to answer,
      // and the client retries (PlaybackManager treats RESOLUTION_TIMEOUT as
      // retryable) — the user often ends up watching fine. Alerting on every
      // one of those filled Telegram with false failures ("took: 6640 ms"
      // while playback worked). Genuine outage detection stays on the aggregate
      // failure-rate alert (maybeAlertFailureRate, MIN_SAMPLES 20).
      const isSelfTimeout = resolverError.code === 'RESOLUTION_TIMEOUT';
      if (resolverError.status >= 500 && !isSelfTimeout) alertFailure('POST /api/playback/resolve', resolverError.code, detail);
    }
    // Part A — skip counting for prefetch/warm probes, aborted requests, and
    // 4xx outcomes (400/401/403/429 are NOT "sources are down").
    const isAborted = (request as Request & { signal?: AbortSignal }).signal?.aborted === true;
    const isClientError = resolverError.status >= 400 && resolverError.status < 500;
    if (isInternalProbe || isAborted || isClientError) {
      void recordResolveExcluded();
    } else {
      void recordResolveOutcome('fail').then(() => maybeAlertFailureRate());
    }
    // 2026-12-26 — the third-party server-side event capture was removed with
    // the analytics offload; the structured [resolve-timing] log line + the
    // Telegram alerts remain the observability surface for resolve failures.
    if (resolverError.code === 'INTERNAL_RESOLUTION_ERROR') console.error('[Playback] Resolution failed', { code: resolverError.code });

    return json({ ok: false, error: { code: resolverError.code, message: resolverError.message } }, { status: resolverError.status, headers: { 'cache-control': 'no-store' } });
  }
};

// Phase 3 (2026-12-08, large-removal): the `recordDemandIfNeeded` function
// was deleted with the hosting layer. The Mavero-hosted providers,
// the DemandService, and the media_availability_requests table are
// all gone. The Missing Media admin page now renders an empty state.
