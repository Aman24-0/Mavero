# Deploy — GitHub Actions → Netlify

Netlify's own build is **disabled** (`ignore = "exit 0"` in `apps/web/netlify.toml`).
Every push to `main` builds on GitHub Actions (free minutes) and deploys the
prebuilt output to Netlify via the CLI. Netlify receives a ready-to-serve deploy
(0 Netlify build minutes).

## Workflow

`.github/workflows/deploy.yml` runs on every push to `main` and on
`workflow_dispatch` (manual "Deploy" button).

Steps: checkout → pnpm → node 22 → install → env guard → svelte-kit sync →
build → `netlify-cli deploy --prod` → job summary.

## Secrets and variables the owner MUST add

Go to **GitHub → Settings → Secrets and variables → Actions**.

### Secrets (encrypted)

| Name | Where to get it |
|---|---|
| `NETLIFY_AUTH_TOKEN` | Netlify → User settings → Applications → Personal access tokens |
| `NETLIFY_SITE_ID` | Netlify → Site settings → Site details → Site ID |
| `WARM_SECRET` | A random string (e.g. `openssl rand -hex 32`) |
| `PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Supabase → Project settings → API → anon/public key |
| `PRIVATE_SUPABASE_SERVICE_ROLE_KEY` | Supabase → Project settings → API → service_role key |
| `NXSHA_KEY` | The Nxsha API encryption passphrase (existing) |
| `UPSTASH_REDIS_REST_TOKEN` | Upstash console → REST API → token |
| `STREAM_TOKEN_SECRET` | The shared HMAC secret (same as the Cloudflare Worker's) |
| `TMDB_READ_ACCESS_TOKEN` | TMDB → Settings → API → Read Access Token (optional) |
| `MAVERO_ADULT_COOKIE_SECRET` | `openssl rand -hex 32` (optional, for Adult Mode) |

### Variables (plaintext, build-time)

| Name | Example |
|---|---|
| `WARM_CRON` | `*/5 * * * *` (every 5 minutes) |
| `PUBLIC_SUPABASE_URL` | `https://your-project.supabase.co` |
| `PUBLIC_SUPABASE_AUTH_REDIRECT_URL` | `https://maveroweb.space/` |
| `PUBLIC_STREAM_PROXY_URL` | `https://stream.maveroweb.space` |
| `PUBLIC_POSTHOG_KEY` | `phc_...` |
| `PUBLIC_POSTHOG_HOST` | `https://eu.i.posthog.com` |
| `PUBLIC_POSTHOG_PROJECT_ID` | PostHog project ID |
| `PUBLIC_CLARITY_ID` | Microsoft Clarity project ID |
| `PUBLIC_UMAMI_WEBSITE_ID` | Umami website ID |
| `UPSTASH_REDIS_REST_URL` | `https://eu1-xxxx.upstash.io` |
| `ORIGIN` | `https://maveroweb.space` |

## ⚠️ CRITICAL: WARM_CRON

The warm scheduler (`netlify/functions/warm-scheduler.mjs`) is emitted by
`scripts/build_warm_function.mjs` **only when `WARM_CRON` is set in the build
environment**. If `WARM_CRON` is missing from the GitHub variables, the warm
scheduler silently disappears from the deploy — the Lambda goes cold again.

The workflow has a **guard step** that fails the build BEFORE it starts if
`WARM_CRON` (or any other required var) is empty.

## Manual deploy

GitHub → Actions → "Deploy" → "Run workflow". This runs the same build + deploy
on demand.

## What changed

- `apps/web/netlify.toml`: added `ignore = "exit 0"` to the `[build]` block.
  Netlify's webhook now always skips the build. CLI deploys are unaffected.
- `.github/workflows/deploy.yml`: new workflow (build + deploy).
- The existing `ci.yml` and `build-wgt.yml` are **untouched** (CI stays disabled
  per the owner's instruction).
