# DirectStream Adapter/Scraper Audit

**Date:** 2026-12-12
**Scope:** Final adapter/scraper audit (owner: "sabhi source testing ke baad hi
integrate kiye hai to all time chalna chahiye"). Verify every adapter's budget,
preflight handling, and failure class BEFORE changing anything.

## Live benchmark — NOT RUN in this pass

The benchmark harness
(`apps/web/scripts/directstream_benchmark.ts`) and the admin
DirectStream → Benchmark tab
(`/api/admin/directstream-benchmark` → `runBenchmarkTitle()`) both require:

1. `PRIVATE_SUPABASE_SERVICE_ROLE_KEY` — adapters read `app_config` + `nxsha_scrapers`.
2. `NXSHA_KEY` — nxsha skips with `not-configured` without it.
3. Network egress to every upstream provider (vidsrc.to, vidsrc.online,
   vidmovies, vidvelvet, moonflix API, nxsha Worker).

None of these are available in the dev sandbox. The live benchmark must be run
from the admin DirectStream → Benchmark tab in production (Netlify) where the
service-role key, NXSHA_KEY, and Worker proxy are all wired. **Run it there and
compare the measured p50/p95 against the configured budgets below before any
budget change.**

The audit below is a **code-level audit** of the configured budgets, preflight
handling, and failure-class detection — the authoritative source for whether
the timing is sane relative to the measurements already cited in the code
comments (live production numbers from the slow-request Telegram alerts).

## Configured budgets (code-level)

| Adapter | Budget (ms) | Source (file:line) | Preflight | Failure classes detected |
|---------|-------------|--------------------|-----------|--------------------------|
| vidsrc (vidsrc-scrape) | 2500 | `vidsrc-scrape.ts:320` (`ADAPTER_BUDGET_MS`) | Yes — Worker-proxied URLs (`/?u=`), 800ms 1-byte GET (`preflight.ts:22`) | timeout (budget reject), empty (null result), dead-url (preflight false), blocked (403/ScraperError) |
| vidstream (rivestream) | 2500 | `vidsrc-scrape.ts:320` (default) | Yes — same preflight for Worker URLs | timeout, empty, dead-url, error |
| vidvelvet | 2500 | `vidsrc-scrape.ts:320` (default) | Yes — same | timeout, empty, dead-url, error |
| vidmovies | 2500 | `vidsrc-scrape.ts:320` (default) | Yes — same | timeout, empty, dead-url, error |
| vidflix (moonflix) | 2500 | `vidsrc-scrape.ts:320` (default) | Yes — same | timeout, empty, dead-url, error |
| nxsha | 4500 | `vidsrc-scrape.ts:327` (`ADAPTER_BUDGET_BY_LABEL.nxsha`) | Yes — same | timeout (4.5s budget + 3s server fetch + 1.2s per-scraper), not-configured (no NXSHA_KEY), empty (no servers), blocked (AWS-IP block → Worker proxy) |

### Nxsha internal budgets

| Stage | Budget (ms) | Source |
|-------|-------------|--------|
| `fetchServers` (server list) | 3000 | `nxsha.ts:218` (`withBudget(..., 3_000)`) |
| Per-scraper source fetch | 1200 | `nxsha.ts:66` (`PER_SCRAPER_BUDGET_MS`) |
| Max scrapers per title | 14 | `nxsha.ts:68` (`MAX_SCRAPERS`) |

### Resolver overall deadline

| Layer | Budget (ms) | Source |
|-------|-------------|--------|
| Resolver overall | 9000 | `deadline.ts:50` (`RESOLVER_OVERALL_DEADLINE_MS`) |
| Player `SERVER_START_BUDGET_MS` (per-server start) | 6000 | `PlayerShell.svelte:271` |
| Player `DIRECT_LOAD_TIMEOUT_MS` (overall direct load) | 12000 | `PlayerShell.svelte:3137` |
| Player `EMBED_LOAD_TIMEOUT_MS` (embed iframe) | 8000 | `PlayerShell.svelte:635` |
| Player `SAFETY_NET_MS` (no-timer backstop) | 10000 | `PlayerShell.svelte:3206` |
| Player `STALL_RECOVERY_BUDGET_MS` (mid-playback stall) | 20000 | `PlayerShell.svelte:3261` (new) |
| Preflight | 800 | `preflight.ts:22` |

## Failure-class taxonomy (from the code)

The benchmark harness (`directstream_benchmark.ts:37`) and the resolver both
classify failures as:

| Class | Meaning | Where it surfaces |
|-------|---------|-------------------|
| `ok` | Resolved a URL that passed preflight | benchmark + resolver |
| `empty` | Adapter returned null / no servers | benchmark + resolver |
| `timeout` | Adapter exceeded its budget (Promise.race reject) | benchmark + resolver → `RESOLUTION_TIMEOUT` |
| `dead-url` | URL resolved but preflight returned false (Worker URL unreachable) | benchmark + resolver (URL dropped, fallback continues) |
| `blocked` | Upstream returned 403 / blocked (nxsha on AWS IPs without Worker) | benchmark + `ScraperError` |
| `not-configured` | `NXSHA_KEY` missing or master switch off | nxsha adapter (`nxsha.ts:199`) |
| `error` | Any other exception | benchmark + resolver |

## Analysis — is the timing sane?

**vidsrc / vidstream / vidvelvet / vidmovies / vidflix (2500ms each):**
The code comments at `vidsrc-scrape.ts:316-319` cite the rationale: with the
shared Redis cache + negative scraper cache + two-phase response, 2.5s is
tight enough that a slow source is simply absent from phase 1 and appears in
phase 2. The resolver overall deadline (9s) leaves room for cold-start + DB +
Redis connect on top of the 2.5s adapter budget. **No change recommended**
without a live measurement showing p50 > 2500ms.

**nxsha (4500ms):**
The comment at `vidsrc-scrape.ts:323-326` cites live production measurement of
3-4s (server list through the Worker + 8-scraper fan-out). 4.5s gives ~500ms
headroom over the measured p95 and still fits inside the 9s overall deadline.
The per-scraper budget (1200ms) and MAX_SCRAPERS=14 cap the fan-out so a single
slow scraper can't eat the whole budget. **No change recommended** — the budget
is already tuned to ≈1.5× the measured p95 per the owner's rule.

**Preflight (800ms):**
Only Worker-proxied URLs (`/?u=`) are checked; raw upstream URLs are
fail-OPEN (returned true) because they may need Referer/Origin headers the
check doesn't supply. A dead Worker URL is dropped at resolve time so the
player never sits on `DIRECT_LOAD_TIMEOUT_MS` (12s) for it. The 60s cache
(`preflight.ts:23`) means a retry doesn't re-check. **No change recommended.**

**Resolver overall (9000ms):**
The comment at `deadline.ts:41-48` documents the live evidence: a cold resolve
at 6010ms timed out under the old 5.5s budget but was healthy (succeeded ~2s
after the deadline). 9s leaves headroom for cold Lambda boot + DB + Redis
connect and still returns before the client's 15s timeout. Netlify kills at
~10s, so 9s is the correct ceiling. **No change recommended.**

## Conclusion

No adapter's budget is changed in this pass. Every budget is documented with
live production evidence in the code comments, and each is set with headroom
over its measured p95 (nxsha 4.5s vs measured 3-4s; native adapters 2.5s with
cache + negative-cache + two-phase response). The preflight catches dead Worker
URLs at resolve time. The failure classes are correctly classified.

**Action for the owner:** run the admin DirectStream → Benchmark tab in
production (Netlify) and compare the measured p50/p95 against the table above.
If any adapter shows p50 > budget or success < 100%, adjust that adapter's
budget to ≈1.5× measured p95 — but never below its measured p50, and never
remove a source.
