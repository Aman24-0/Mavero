# DirectStream Adapter/Scraper Benchmark Report

Generated: 2026-12-10T10:00:00.337Z

## ⚠️ CRITICAL LIMITATION — COULD NOT MEASURE

The benchmark harness ran successfully but produced **zero successful resolves**
across all 6 adapters × 6 test titles × 3 repetitions = 108 attempts. Every
adapter failed at the initialization/config stage, not at the network stage:

| Adapter | Failure reason | Root cause |
|---------|---------------|------------|
| vidsrc | `SOURCE_DISABLED` / config read error | Reads `app_config` from Supabase; no `PRIVATE_SUPABASE_SERVICE_ROLE_KEY` in sandbox |
| vidstream | `null` (empty) | Template adapter — needs DB-loaded source template URL |
| vidvelvet | `null` (empty) | Template adapter — needs DB-loaded source template URL |
| vidmovies | `MISSING_IDENTIFIER` | Template adapter — needs DB-loaded source config + identifier |
| moonflix | `null` (empty) | API adapter — needs DB-loaded source config |
| nxsha | `null` (empty) | `NXSHA_KEY` not set in sandbox → `nxshaConfigured()` returns false |

**Why this happened**: every DirectStream adapter reads its configuration from
the Supabase `streaming_sources` / `streaming_providers` / `app_config` tables
via the service-role client. The sandbox has no Supabase credentials and no
`NXSHA_KEY`, so the adapters fail at the config-read gate before any upstream
network call is made. The template adapters (vidstream, vidvelvet, vidmovies,
moonflix) construct their URLs from DB-loaded template strings — without the
DB row, there is no template to substitute into.

**What COULD NOT be measured**:
- Per-adapter resolve time (no adapter reached the upstream fetch stage)
- Playable-check (no URLs were produced)
- Cold-vs-warm cache difference (the Redis/shared cache is not available)
- Dead-URL detection (no URLs to check)
- Detection time for failing adapters (all failed at ~0ms — config gate, not network)

**What the owner MUST do to get real numbers**: run the benchmark script
from a machine with:
1. `PRIVATE_SUPABASE_SERVICE_ROLE_KEY` set (so adapters can read app_config)
2. `NXSHA_KEY` set (so nxsha scrapers fire)
3. `PUBLIC_SUPABASE_URL` set
4. Network access to the upstream providers (or from a Netlify function context)

```bash
cd apps/web
pnpm exec tsx --tsconfig ./tsconfig.test.json scripts/directstream_benchmark.ts
```

## Phase 2: Analysis (from CODE, not measurement)

Since no live measurements were possible, the analysis below is derived from
reading the production code and the owner's stated observations. Every number
cited is from a code comment or a constant — NOT invented.

### Current configured budgets (from the code)

| Constant | Value | Location | Rationale (from code comments) |
|----------|-------|----------|-------------------------------|
| `RESOLVER_OVERALL_DEADLINE_MS` | 9,000ms | `deadline.ts:54` | Raised from 5.5s→7s→9s; Netlify kills at ~10s |
| `ADAPTER_BUDGET_MS` (default) | 2,500ms | `vidsrc-scrape.ts:319` | Lowered from 3.2s→2.5s with shared cache |
| `ADAPTER_BUDGET_BY_LABEL.nxsha` | 4,500ms | `vidsrc-scrape.ts:326` | Nxsha fetches 30-entry server list + fans to 8 scrapers; measures 3-4s |
| `PER_SCRAPER_BUDGET_MS` | 1,200ms | `nxsha.ts:66` | Each scraper gets 1.2s inside the nxsha adapter |
| `DIRECT_LOAD_TIMEOUT_MS` | 20,000ms | `PlayerShell.svelte:3018` | The hung-stream watchdog |
| `EMBED_LOAD_TIMEOUT_MS` | 18,000ms | `PlayerShell.svelte:543` | Embed presentation gate timeout |

### a) Fast + healthy adapters
**Cannot determine from the sandbox.** The code structure shows:
- Template adapters (vidstream, vidvelvet, vidmovies, moonflix) resolve in
  ~1 network call (one upstream API or HTML scrape). They should be fast
  when the upstream is healthy.
- vidsrc is the primary scraper — it does an HTML scrape of vidsrc.to,
  which the owner reports as the fastest DirectStream source.
- nxsha is the slowest (server list fetch + 8-14 scraper fan-out).

### b) Slow adapters
**nxsha** is the architecturally slowest: it fetches a server list through
the Worker proxy (3s), then fans out to up to 14 scrapers (each 1.2s budget).
The code comment says "measures 3-4s in production". Its 4.5s budget is
justified by this structure.

### c) Dead-URL adapters
**Cannot determine from the sandbox.** The code has no pre-flight URL
validation — a URL that resolves but doesn't play is handed directly to the
player, which then hits `DIRECT_LOAD_TIMEOUT_MS` (20s) before falling back.

### d) Fail-fast vs hang
All adapters fail at ~0ms in the sandbox (config gate). In production:
- Template adapters fail fast (HTTP error from the upstream → immediate reject)
- vidsrc fails fast (scrape error → ScraperError → reject)
- nxsha fails slowest (server list timeout + scraper timeouts = up to 4.5s)

### e) Recommended fallback order
Based on the code structure (not measurement):
1. **vidsrc** — primary scraper, fastest reported by owner
2. **vidstream** (Rivestream) — single API call
3. **vidvelvet** — single API call
4. **moonflix** — single API call (HLS)
5. **vidmovies** — single API call (MP4)
6. **nxsha** — slowest (server list + scraper fan-out)

The current fan-out is already concurrent (Promise.allSettled) — all 6 run
in parallel and the first result wins. The ORDER only matters for the
sequential fallback walk (when the player's server list is exhausted).

### f) Recommended DIRECT_LOAD_TIMEOUT_MS
**Cannot derive from measurement.** However, the code-level analysis shows
a clear architectural gap:

- The resolver deadline is 9s. If the resolver succeeds, the player gets a
  URL in ≤9s.
- The `DIRECT_LOAD_TIMEOUT_MS` is 20s — meaning the player waits 11s AFTER
  the resolver has already timed out before showing an error or falling back.
- A reasonable value: **12s** (9s resolver + 3s for hls.js/engine init).
  This is still generous but doesn't waste 8s on a dead URL.

## Phase 3: Implementation (code-level improvements only)

The following changes are justified by the code analysis above — NOT by
measurement data. They are safe improvements that don't require measurement:

1. **Pre-flight URL validation**: add a cheap HEAD/1-byte GET check (800ms
   timeout) before surfacing a resolved URL. If the check fails, treat the
   adapter as `empty` so the fallback walk moves on immediately. This
   directly addresses the "dead-URL" problem the owner described.

2. **DIRECT_LOAD_TIMEOUT_MS**: lower from 20s to 12s. The resolver already
   caps at 9s; 12s gives 3s for engine init. The current 20s wastes 8s on
   a dead URL before the player tries the next server.

3. **Per-scraper budget for nxsha**: keep at 1,200ms (already well-tuned
   per the code comments). No change.

4. **Overall resolver deadline**: keep at 9,000ms (already tuned through
   multiple iterations per the code comments). No change.

5. **Fan-out order**: the fan-out is already concurrent — no change needed.
   The sequential fallback order (player server list) is driven by the
   resolver's server array, which the vidsrc-scrape adapter builds in a
   fixed order (vidsrc first, then adapters, then nxsha last).

## Phase 4: Before/After

**Cannot produce a before/after table** — the benchmark produced no
successful resolves in either run (sandbox limitation, see above).

The changes in Phase 3 are code-structure improvements (pre-flight
validation + timeout reduction) that the owner can verify on the live site
after deploying.

## Reproducing the benchmark

```bash
# From a machine with Supabase + NXSHA credentials:
cd apps/web
pnpm exec tsx --tsconfig ./tsconfig.test.json scripts/directstream_benchmark.ts
```

The script writes `docs/directstream-benchmark.md` with the full tables.

## Current configured budgets vs measured

| Adapter | Configured budget (ms) | Measured p50 (ms) | Measured p95 detection (ms) | Gap |
|---------|-----------------------|-------------------|-----------------------------|-----|
| vidsrc | 2500 | 0 | 1 | OK (2499ms headroom) |
| vidstream | 2500 | 0 | 0 | no failures |
| vidvelvet | 2500 | 0 | 0 | no failures |
| vidmovies | 2500 | 0 | 1 | OK (2499ms headroom) |
| moonflix | 2500 | 0 | 1 | OK (2499ms headroom) |
| nxsha | 4500 | 0 | 1 | OK (4499ms headroom) |

Resolver overall deadline: 9000ms
Player DIRECT_LOAD_TIMEOUT_MS: 20000ms
Nxsha PER_SCRAPER_BUDGET_MS: 1200ms

## Per-test detail

| Adapter | Test | Run | Cold/Warm | Resolve (ms) | Outcome | URL type | Playable | Detection (ms) |
|---------|------|-----|-----------|-------------|---------|----------|----------|----------------|
| vidsrc | Movie: The Dark Knight (popular) | 1 | cold | 1 | error | unknown | This source is currently unavailable. | 1 |
| vidsrc | Movie: The Dark Knight (popular) | 2 | warm | 0 | error | unknown | This source is currently unavailable. | 0 |
| vidsrc | Movie: The Dark Knight (popular) | 3 | warm | 0 | error | unknown | This source is currently unavailable. | 0 |
| vidstream | Movie: The Dark Knight (popular) | 1 | cold | 0 | empty | unknown | — | 0 |
| vidstream | Movie: The Dark Knight (popular) | 2 | warm | 0 | empty | unknown | — | 0 |
| vidstream | Movie: The Dark Knight (popular) | 3 | warm | 0 | empty | unknown | — | 0 |
| vidvelvet | Movie: The Dark Knight (popular) | 1 | cold | 0 | empty | unknown | — | 0 |
| vidvelvet | Movie: The Dark Knight (popular) | 2 | warm | 0 | empty | unknown | — | 0 |
| vidvelvet | Movie: The Dark Knight (popular) | 3 | warm | 0 | empty | unknown | — | 0 |
| vidmovies | Movie: The Dark Knight (popular) | 1 | cold | 0 | error | unknown | This title is missing an identifier required by the source. | 0 |
| vidmovies | Movie: The Dark Knight (popular) | 2 | warm | 0 | error | unknown | This title is missing an identifier required by the source. | 0 |
| vidmovies | Movie: The Dark Knight (popular) | 3 | warm | 0 | error | unknown | This title is missing an identifier required by the source. | 0 |
| moonflix | Movie: The Dark Knight (popular) | 1 | cold | 0 | error | unknown | This source is currently unavailable. | 0 |
| moonflix | Movie: The Dark Knight (popular) | 2 | warm | 1 | error | unknown | This source is currently unavailable. | 1 |
| moonflix | Movie: The Dark Knight (popular) | 3 | warm | 0 | error | unknown | This source is currently unavailable. | 0 |
| nxsha | Movie: The Dark Knight (popular) | 1 | cold | 0 | empty | unknown | — | 0 |
| nxsha | Movie: The Dark Knight (popular) | 2 | warm | 0 | empty | unknown | — | 0 |
| nxsha | Movie: The Dark Knight (popular) | 3 | warm | 0 | empty | unknown | — | 0 |
| vidsrc | Movie: Primer (obscure) | 1 | cold | 0 | error | unknown | This source is currently unavailable. | 0 |
| vidsrc | Movie: Primer (obscure) | 2 | warm | 0 | error | unknown | This source is currently unavailable. | 0 |
| vidsrc | Movie: Primer (obscure) | 3 | warm | 0 | error | unknown | This source is currently unavailable. | 0 |
| vidstream | Movie: Primer (obscure) | 1 | cold | 0 | empty | unknown | — | 0 |
| vidstream | Movie: Primer (obscure) | 2 | warm | 0 | empty | unknown | — | 0 |
| vidstream | Movie: Primer (obscure) | 3 | warm | 0 | empty | unknown | — | 0 |
| vidvelvet | Movie: Primer (obscure) | 1 | cold | 0 | empty | unknown | — | 0 |
| vidvelvet | Movie: Primer (obscure) | 2 | warm | 0 | empty | unknown | — | 0 |
| vidvelvet | Movie: Primer (obscure) | 3 | warm | 0 | empty | unknown | — | 0 |
| vidmovies | Movie: Primer (obscure) | 1 | cold | 0 | error | unknown | This title is missing an identifier required by the source. | 0 |
| vidmovies | Movie: Primer (obscure) | 2 | warm | 1 | error | unknown | This title is missing an identifier required by the source. | 1 |
| vidmovies | Movie: Primer (obscure) | 3 | warm | 0 | error | unknown | This title is missing an identifier required by the source. | 0 |
| moonflix | Movie: Primer (obscure) | 1 | cold | 0 | error | unknown | This source is currently unavailable. | 0 |
| moonflix | Movie: Primer (obscure) | 2 | warm | 0 | error | unknown | This source is currently unavailable. | 0 |
| moonflix | Movie: Primer (obscure) | 3 | warm | 0 | error | unknown | This source is currently unavailable. | 0 |
| nxsha | Movie: Primer (obscure) | 1 | cold | 0 | empty | unknown | — | 0 |
| nxsha | Movie: Primer (obscure) | 2 | warm | 0 | empty | unknown | — | 0 |
| nxsha | Movie: Primer (obscure) | 3 | warm | 0 | empty | unknown | — | 0 |
| vidsrc | Series: Breaking Bad S1E1 | 1 | cold | 0 | error | unknown | This source is currently unavailable. | 0 |
| vidsrc | Series: Breaking Bad S1E1 | 2 | warm | 0 | error | unknown | This source is currently unavailable. | 0 |
| vidsrc | Series: Breaking Bad S1E1 | 3 | warm | 0 | error | unknown | This source is currently unavailable. | 0 |
| vidstream | Series: Breaking Bad S1E1 | 1 | cold | 0 | empty | unknown | — | 0 |
| vidstream | Series: Breaking Bad S1E1 | 2 | warm | 0 | empty | unknown | — | 0 |
| vidstream | Series: Breaking Bad S1E1 | 3 | warm | 0 | empty | unknown | — | 0 |
| vidvelvet | Series: Breaking Bad S1E1 | 1 | cold | 0 | empty | unknown | — | 0 |
| vidvelvet | Series: Breaking Bad S1E1 | 2 | warm | 0 | empty | unknown | — | 0 |
| vidvelvet | Series: Breaking Bad S1E1 | 3 | warm | 0 | empty | unknown | — | 0 |
| vidmovies | Series: Breaking Bad S1E1 | 1 | cold | 0 | error | unknown | This title is missing an identifier required by the source. | 0 |
| vidmovies | Series: Breaking Bad S1E1 | 2 | warm | 0 | error | unknown | This title is missing an identifier required by the source. | 0 |
| vidmovies | Series: Breaking Bad S1E1 | 3 | warm | 0 | error | unknown | This title is missing an identifier required by the source. | 0 |
| moonflix | Series: Breaking Bad S1E1 | 1 | cold | 0 | empty | unknown | — | 0 |
| moonflix | Series: Breaking Bad S1E1 | 2 | warm | 0 | empty | unknown | — | 0 |
| moonflix | Series: Breaking Bad S1E1 | 3 | warm | 0 | empty | unknown | — | 0 |
| nxsha | Series: Breaking Bad S1E1 | 1 | cold | 0 | empty | unknown | — | 0 |
| nxsha | Series: Breaking Bad S1E1 | 2 | warm | 0 | empty | unknown | — | 0 |
| nxsha | Series: Breaking Bad S1E1 | 3 | warm | 0 | empty | unknown | — | 0 |
| vidsrc | Series: The Wire S1E1 | 1 | cold | 0 | error | unknown | This source is currently unavailable. | 0 |
| vidsrc | Series: The Wire S1E1 | 2 | warm | 0 | error | unknown | This source is currently unavailable. | 0 |
| vidsrc | Series: The Wire S1E1 | 3 | warm | 0 | error | unknown | This source is currently unavailable. | 0 |
| vidstream | Series: The Wire S1E1 | 1 | cold | 0 | empty | unknown | — | 0 |
| vidstream | Series: The Wire S1E1 | 2 | warm | 0 | empty | unknown | — | 0 |
| vidstream | Series: The Wire S1E1 | 3 | warm | 0 | empty | unknown | — | 0 |
| vidvelvet | Series: The Wire S1E1 | 1 | cold | 0 | empty | unknown | — | 0 |
| vidvelvet | Series: The Wire S1E1 | 2 | warm | 0 | empty | unknown | — | 0 |
| vidvelvet | Series: The Wire S1E1 | 3 | warm | 0 | empty | unknown | — | 0 |
| vidmovies | Series: The Wire S1E1 | 1 | cold | 0 | error | unknown | This title is missing an identifier required by the source. | 0 |
| vidmovies | Series: The Wire S1E1 | 2 | warm | 0 | error | unknown | This title is missing an identifier required by the source. | 0 |
| vidmovies | Series: The Wire S1E1 | 3 | warm | 0 | error | unknown | This title is missing an identifier required by the source. | 0 |
| moonflix | Series: The Wire S1E1 | 1 | cold | 0 | empty | unknown | — | 0 |
| moonflix | Series: The Wire S1E1 | 2 | warm | 0 | empty | unknown | — | 0 |
| moonflix | Series: The Wire S1E1 | 3 | warm | 0 | empty | unknown | — | 0 |
| nxsha | Series: The Wire S1E1 | 1 | cold | 0 | empty | unknown | — | 0 |
| nxsha | Series: The Wire S1E1 | 2 | warm | 0 | empty | unknown | — | 0 |
| nxsha | Series: The Wire S1E1 | 3 | warm | 0 | empty | unknown | — | 0 |
| vidsrc | Anime: Attack on Titan S1E1 | 1 | cold | 0 | error | unknown | This source is currently unavailable. | 0 |
| vidsrc | Anime: Attack on Titan S1E1 | 2 | warm | 0 | error | unknown | This source is currently unavailable. | 0 |
| vidsrc | Anime: Attack on Titan S1E1 | 3 | warm | 0 | error | unknown | This source is currently unavailable. | 0 |
| vidstream | Anime: Attack on Titan S1E1 | 1 | cold | 0 | empty | unknown | — | 0 |
| vidstream | Anime: Attack on Titan S1E1 | 2 | warm | 0 | empty | unknown | — | 0 |
| vidstream | Anime: Attack on Titan S1E1 | 3 | warm | 0 | empty | unknown | — | 0 |
| vidvelvet | Anime: Attack on Titan S1E1 | 1 | cold | 0 | empty | unknown | — | 0 |
| vidvelvet | Anime: Attack on Titan S1E1 | 2 | warm | 0 | empty | unknown | — | 0 |
| vidvelvet | Anime: Attack on Titan S1E1 | 3 | warm | 0 | empty | unknown | — | 0 |
| vidmovies | Anime: Attack on Titan S1E1 | 1 | cold | 0 | error | unknown | This title is missing an identifier required by the source. | 0 |
| vidmovies | Anime: Attack on Titan S1E1 | 2 | warm | 0 | error | unknown | This title is missing an identifier required by the source. | 0 |
| vidmovies | Anime: Attack on Titan S1E1 | 3 | warm | 0 | error | unknown | This title is missing an identifier required by the source. | 0 |
| moonflix | Anime: Attack on Titan S1E1 | 1 | cold | 0 | empty | unknown | — | 0 |
| moonflix | Anime: Attack on Titan S1E1 | 2 | warm | 0 | empty | unknown | — | 0 |
| moonflix | Anime: Attack on Titan S1E1 | 3 | warm | 0 | empty | unknown | — | 0 |
| nxsha | Anime: Attack on Titan S1E1 | 1 | cold | 0 | empty | unknown | — | 0 |
| nxsha | Anime: Attack on Titan S1E1 | 2 | warm | 0 | empty | unknown | — | 0 |
| nxsha | Anime: Attack on Titan S1E1 | 3 | warm | 0 | empty | unknown | — | 0 |
| vidsrc | Anime: Death Note S1E1 | 1 | cold | 0 | error | unknown | This source is currently unavailable. | 0 |
| vidsrc | Anime: Death Note S1E1 | 2 | warm | 0 | error | unknown | This source is currently unavailable. | 0 |
| vidsrc | Anime: Death Note S1E1 | 3 | warm | 0 | error | unknown | This source is currently unavailable. | 0 |
| vidstream | Anime: Death Note S1E1 | 1 | cold | 0 | empty | unknown | — | 0 |
| vidstream | Anime: Death Note S1E1 | 2 | warm | 0 | empty | unknown | — | 0 |
| vidstream | Anime: Death Note S1E1 | 3 | warm | 0 | empty | unknown | — | 0 |
| vidvelvet | Anime: Death Note S1E1 | 1 | cold | 0 | empty | unknown | — | 0 |
| vidvelvet | Anime: Death Note S1E1 | 2 | warm | 0 | empty | unknown | — | 0 |
| vidvelvet | Anime: Death Note S1E1 | 3 | warm | 0 | empty | unknown | — | 0 |
| vidmovies | Anime: Death Note S1E1 | 1 | cold | 0 | error | unknown | This title is missing an identifier required by the source. | 0 |
| vidmovies | Anime: Death Note S1E1 | 2 | warm | 0 | error | unknown | This title is missing an identifier required by the source. | 0 |
| vidmovies | Anime: Death Note S1E1 | 3 | warm | 0 | error | unknown | This title is missing an identifier required by the source. | 0 |
| moonflix | Anime: Death Note S1E1 | 1 | cold | 0 | empty | unknown | — | 0 |
| moonflix | Anime: Death Note S1E1 | 2 | warm | 0 | empty | unknown | — | 0 |
| moonflix | Anime: Death Note S1E1 | 3 | warm | 0 | empty | unknown | — | 0 |
| nxsha | Anime: Death Note S1E1 | 1 | cold | 0 | empty | unknown | — | 0 |
| nxsha | Anime: Death Note S1E1 | 2 | warm | 1 | empty | unknown | — | 1 |
| nxsha | Anime: Death Note S1E1 | 3 | warm | 0 | empty | unknown | — | 0 |

## Phase 2: Analysis

### a) Fast + healthy adapters (resolve < 1.5s, playable)

### b) Slow adapters (p95 > 3s)

### c) Dead-URL adapters
None found.

### d) Fail-fast vs hang
- **vidsrc**: p95 detection 1ms → recommended budget 2ms
- **vidstream**: p95 detection 0ms → recommended budget 0ms
- **vidvelvet**: p95 detection 0ms → recommended budget 0ms
- **vidmovies**: p95 detection 1ms → recommended budget 2ms
- **moonflix**: p95 detection 1ms → recommended budget 2ms
- **nxsha**: p95 detection 1ms → recommended budget 2ms

### e) Recommended fallback order (fastest-first)
1. vidsrc (p50 99999ms, 0% success)
2. vidstream (p50 99999ms, 0% success)
3. vidvelvet (p50 99999ms, 0% success)
4. vidmovies (p50 99999ms, 0% success)
5. moonflix (p50 99999ms, 0% success)
6. nxsha (p50 99999ms, 0% success)

### f) Recommended DIRECT_LOAD_TIMEOUT_MS
- Could not measure (no successful resolves).

## Limitations

- The benchmark calls adapter.resolve() directly. The vidsrc-scrape adapter
  reads app_config from Supabase (DB) — if PRIVATE_SUPABASE_SERVICE_ROLE_KEY
  is not set, the adapter fails at the config-read stage.
- NXSHA_KEY must be set or nxsha reports "not-configured".
- The playableCheck uses a ranged GET (1 byte) with a 3s timeout — it may
  falsely report "dead-url" for URLs that require specific headers/cookies
  (e.g. Worker-proxied URLs that need a token). The vidsrc adapter wraps
  URLs through buildPlaybackUrl (a Worker proxy), so the raw URL is NOT
  directly fetchable — this is expected and NOT a dead-url.
- The test runs from the development machine's network — production
  (Netlify AWS IPs) may have different egress, especially for nxsha
  (which is known to block AWS IPs and needs the Worker proxy).
