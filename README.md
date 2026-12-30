# Mavero — Monorepo

Mavero is a multi-platform streaming experience (movies, TV shows, anime, live TV) — built as a
web PWA, a Samsung TV widget, and (new, in progress) a native Android app. This repository is a
**pnpm workspace monorepo** managing all platform apps and shared packages from one place.

## Repository layout

```
apps/
  web/                  # SvelteKit (SSR, adapter-netlify) — the main web app + PWA
  tizen-wgt/            # Samsung Tizen TV widget build (static SPA, BUILD_TARGET=wgt)
  android/              # Native Android app (Kotlin + Jetpack Compose + Media3 ExoPlayer) — Phase 0 skeleton
packages/
  core/                 # @mavero/core — shared types/utilities
  tv-ui/                # @mavero/tv-ui — TV UI components (D-pad spatial navigation)
cloudflare-stream-proxy/  # Cloudflare Worker — stream proxy (stream.maveroweb.space)
indian-proxy/             # Live TV Indian channel proxy
docs/                     # design/audit notes
```

## Features (web app)

- **Discover** — rails, mood chips, AI Ask (vibe search), Surprise me, filters
- **Search** — query + All / Movie / TV Show
- **Upcoming** — release calendar with device-local reminders
- **Live TV** — channels (admin-gated visibility)
- **Library** — watchlist + progress, cross-device sync, type/sort/search controls, batch pagination
- **Detail** — title page with seasons/episodes, watch state, resume
- **Watch / Player** — multi-source player:
  - **DirectStream** (native resolver, HLS/DASH/MP4)
  - **embed sources** (Boron/BingeAPI, Mercury/HDPlay4u, Vibranium/VidVault, Plutonium/VidRift,
    Neon, Methane, Tungsten, Copper, Cobalt) — order comes from `streaming_sources.ordering`
    and is editable in the admin Embed page
  - source sheet, quality / audio / subtitle controls, auto-fallback, resume + progress
- **Downloader** — One Click native downloader, Neon downloader, Stremio/Nuvio addon sources
- **Auth** — Google + email login, 12+ char password policy with HIBP check, device sessions
- **Admin panel** (`/admin`) — Overview, Embed (providers + sources + reposition), DirectStream,
  Subscriptions, Live TV, Downloads, Feature Control, Add-ons
- **PWA** — installable, service worker (network-first navigation, offline page)
- **Analytics** — GA4 only (admin pages excluded)
- **Ads** — Adsterra, master switch (currently OFF)

## Backend & services

- **Supabase** (Postgres + Auth) — project data, streaming source registry, progress, library
- **Netlify** — web hosting (SSR functions)
- **Cloudflare Workers** — `cloudflare-stream-proxy` (token-gated stream proxy with HLS/DASH
  manifest rewrite, manifest cache and media-segment edge cache), `indian-proxy`
- **Telegram bot** — channel auto-post + operational alerts
- **TMDB** — metadata

## Android app (in progress)

Kotlin 2.x · Jetpack Compose (Material 3) · Media3 ExoPlayer · Hilt · Retrofit/OkHttp ·
kotlinx-serialization · Coil · DataStore · Supabase Kotlin SDK.
`minSdk 30` (Android 11), `targetSdk 36`. Dark-only theme matching the web palette.

Plan: **Stremio addon streams** as the primary source (played natively in ExoPlayer), with the
existing embed sources as the fallback; Torrent/infoHash streams are excluded. Distribution:
website + Telegram (sideload APK, in-app updater) — not Play Store.

**Phase 0 = project skeleton + navigation + theme (no player/addon logic yet).**

## Getting started

### Web

```bash
pnpm install          # from the repo root — links all workspaces
pnpm dev              # run the web app in dev mode
pnpm check            # svelte-check for apps/web (0 errors required)
pnpm build            # production build of apps/web
pnpm test             # full regression gate of apps/web
```

Workspace-root scripts delegate into `apps/web` via `pnpm --filter @mavero/web <script>`. You can
also run any app script directly from `apps/web/` (`cd apps/web && pnpm ...`) — individual scripts
such as `verify:*` and `test:*` groups live in `apps/web/package.json`.

### Android

```bash
cd apps/android
./gradlew :app:assembleDebug        # debug APK
```

The debug APK is written to `apps/android/app/build/outputs/apk/debug/`.

## Deployment

- **Web** → Netlify (base directory `apps/web`; build command and publish directory come from
  `apps/web/netlify.toml`)
- **Worker** → `wrangler deploy` (see `cloudflare-stream-proxy/README.md`)
- **Android** → GitHub Actions workflow `Android` (debug APK artifact); release APK is
  sideloaded via website/Telegram

Requirements: Node.js 22 or newer, pnpm 10.30.3 (see `packageManager` fields); Java 17 for Android.

## Conventions

- Node 22+, pnpm 10.30.3 (`packageManager`), Kotlin/Java 17 for Android.
- No pull requests — commits go straight to `main`.
- Never edit `.github/workflows/deploy.yml` or the `[build]`/`[functions]` blocks of
  `apps/web/netlify.toml`.
