# Phase 1 — Safety + Inventory

> Branch: `main`. No deletions in this phase. This document is the Phase 1
> deliverable: the full inventory, the backup plan, and the dependency graph
> that proves the survivors (Stremio add-on, DirectStream resolver, Missing
> Media page) are not deleted while still referenced.

## 1a. Inventory

### 1a.i — Provider feature files (Phase 3 targets)

The 7 providers being removed: **Abyss, Vidara, MoviesNexus, SLast, Vidy,
CineSrc, VidLink**.

#### Source code

| Provider | Path | Type |
| --- | --- | --- |
| Abyss | `apps/web/src/lib/server/hosting/abyss/adapter.ts` | hosting adapter |
| Abyss | `apps/web/src/lib/server/hosting/abyss/config.ts` | hosting config |
| Abyss | `apps/web/src/lib/server/hosting/abyss/normalize.ts` | hosting normalize |
| Abyss | `apps/web/src/lib/server/hosting/abyss/types.ts` | hosting types |
| Vidara | `apps/web/src/lib/server/hosting/vidara/adapter.ts` | hosting adapter |
| Vidara | `apps/web/src/lib/server/hosting/vidara/config.ts` | hosting config |
| Vidara | `apps/web/src/lib/server/hosting/vidara/normalize.ts` | hosting normalize |
| Vidara | `apps/web/src/lib/server/hosting/vidara/types.ts` | hosting types |
| MoviesNexus | `apps/web/src/lib/client/player/providers/moviesnexus-adapter.ts` | client player adapter |
| Vidy | `apps/web/src/lib/client/player/providers/vidy-adapter.ts` | client player adapter |
| CineSrc | `apps/web/src/lib/client/player/providers/cinesrc-adapter.ts` | client player adapter |
| VidLink | `apps/web/src/lib/client/player/providers/vidlink-adapter.ts` | client player adapter |
| VidLink | `apps/web/src/lib/server/resolver/vidlink.ts` | server resolver |

Plus shared hosting layer used ONLY by Abyss/Vidara + the Media Content page
(deleted together in Phase 3):

- `apps/web/src/lib/server/hosting/errors.ts`
- `apps/web/src/lib/server/hosting/types.ts`
- `apps/web/src/lib/server/hosting/registry.ts`
- `apps/web/src/lib/server/hosting/provider-resolver.ts`
- `apps/web/src/lib/server/hosting/http-client.ts`
- `apps/web/src/lib/server/hosting/operations/service.ts`
- `apps/web/src/lib/server/hosting/control/service.ts`
- `apps/web/src/lib/server/hosting/health/service.ts`
- `apps/web/src/lib/server/hosting/library/{service.ts,season-metadata.ts}`
- `apps/web/src/lib/server/hosting/demand/{service.ts,poster-enrichment.ts}`
- `apps/web/src/lib/server/hosting/management/service.ts`
- `apps/web/src/lib/server/hosting/sync/service.ts`
- `apps/web/src/lib/server/hosting/media/{errors.ts,index.ts,service.ts,slug.ts,canonical-key.ts,duration.ts,manual-link-contract.ts,manual-link-identity.ts,bulk-unlink-contract.ts,operation-audit.ts}`

#### Admin routes — Media Content page (`/admin/media/*`, except `/missing`)

- `apps/web/src/routes/admin/media/operations/+page.svelte` + `+page.server.ts`
- `apps/web/src/routes/admin/media/stale/+page.svelte` + `+page.server.ts`
- `apps/web/src/routes/admin/media/history/+page.svelte` + `+page.server.ts`
- `apps/web/src/routes/admin/media/library/+page.svelte` + `+page.server.ts`
- `apps/web/src/routes/admin/media/assets/+page.svelte` + `+page.server.ts`
- `apps/web/src/routes/admin/media/sync/+page.svelte` + `+page.server.ts`
- `apps/web/src/routes/admin/hosting/+page.svelte` + `+page.server.ts`

**Kept:** `apps/web/src/routes/admin/media/missing/+page.svelte` + `+page.server.ts`
(rewritten to render an empty state in Phase 3 — see §1c).

#### Admin nav entries referencing the above

- `apps/web/src/lib/components/admin2/AdminAppShell.svelte:132` — `Media Library` (`/admin/media/library`)
- `apps/web/src/lib/components/admin2/AdminAppShell.svelte:133` — `Missing Media` (KEPT)
- `apps/web/src/lib/components/admin2/AdminAppShell.svelte:196` — mobile `Media` (`/admin/media/library`)

Plus provider-list/admin edit-form references inside:
- `apps/web/src/routes/admin/system/api-sources/+page.svelte` + `+page.server.ts`
  (provider list draws from `streaming_providers`; the 7 provider rows are
  removed at the DB level in Phase 3, so they disappear from this admin page
  automatically — no UI code change required for the provider list itself).
- `apps/web/src/lib/components/admin2/AdminHostingProviders.svelte` (deleted with the hosting admin route).

#### Migrations touching the 7 providers

| Migration | What it does |
| --- | --- |
| `20260821020000_phase7e_vidlink_experimental.sql` | INSERT VidLink provider+source |
| `20260821090000_phase7e_cinesrc_experimental.sql` | INSERT CineSrc provider+source |
| `20260825020000_phase7e_vidy_experimental.sql` | INSERT Vidy provider+source |
| `20260904000000_phase7e_slast_experimental.sql` | INSERT SLast provider+source |
| `20261005000000_moviesnexus_provider.sql` | INSERT MoviesNexus provider+source |
| `20261010000000_vidara_embed_url_fix.sql` | UPDATE Vidara source template |
| `20261011000000_fix_vidara_playback_urls.sql` | UPDATE Vidara playback URLs |
| `20260928200724_phase2_hosting_database_foundation.sql` | CREATE 7 hosting/Media-Content tables (media_items, media_folders, provider_folder_mappings, media_assets, media_upload_operations, media_operations, media_availability_requests) |
| `20260928213822_phase4_register_hosting_sources.sql` | INSERT Abyss + Vidara providers+sources |
| `20260906000000_phase2_default_sources.sql` | Sets default-source slots (cleared in Phase 3 / Phase 4b) |
| `20260926150000_source_badge_icon_reorder.sql` | Touches badge ordering for sources including removed ones |
| `20260824010000_phase7e_superembed_multiembed_experimental.sql` | References provider list incl. VidLink/CineSrc (review) |
| `20260825000000_phase7e_cineverse_experimental.sql` | Same — provider list cross-ref |
| `20260904010000_phase7e_cinemaos_experimental.sql` | Same — Cinemaos stays |
| `20260905000000_phase7e_filmu_experimental.sql` | Same — Filmu stays |
| `20261113000000_vixolity_tgvid_zxcstream_providers.sql` | Same — Vixolity/Tgvid/ZXCstream stay |

Phase 3 will ADD ONE new migration that DELETEs the 7 provider rows from
`streaming_providers` + `streaming_sources` and DROPs the 7 hosting/Media-Content
tables. Historical migration files are NOT deleted (Supabase tracks applied
migrations by filename; deleting files would break fresh `supabase db reset`).
The new migration is idempotent (`where exists`/`if exists`).

#### Test scripts referencing the 7 providers

- `apps/web/scripts/abyss_inventory_link_regression_test.ts`
- `apps/web/scripts/abyss_live_read_model_check.ts`
- `apps/web/scripts/mav_focused_vidara_abyss_test.ts`
- `apps/web/scripts/mav_phase2_live_resolution_probe_abyss.mjs`
- `apps/web/scripts/phase7_abyss_upload_fix_test.ts`
- `apps/web/scripts/phase7_vidara_auth_fix_test.ts`
- `apps/web/scripts/moviesnexus_provider_test.ts`
- `apps/web/scripts/phase7e_slast_test.ts`
- `apps/web/scripts/phase7e_vidy_test.ts`
- `apps/web/scripts/phase3_cinesrc_fix_test.ts`
- `apps/web/scripts/phase7e_cinesrc_test.ts`
- `apps/web/scripts/phase7e_vidlink_test.ts`

Plus tests that reference the Media Content page / hosting subsystem (also
deleted in Phase 3 because the feature is gone):
- `apps/web/scripts/consolidation_regression_test.ts`
- `apps/web/scripts/delete_and_upload_selector_test.ts`
- `apps/web/scripts/drawer_management_ui_test.ts`
- `apps/web/scripts/hosting_lifecycle_regression_test.ts`
- `apps/web/scripts/mav_focused_behavioral_test.ts`
- `apps/web/scripts/mav_focused_manual_link_contract_test.ts`
- `apps/web/scripts/mav_phase3_missing_media_contract_test.ts` (rewrite — keeps the page contract)
- `apps/web/scripts/mav_task3_media_menu_dom_qa.mjs`
- `apps/web/scripts/mav_task3_bulk_link_behavioral_test.ts`
- `apps/web/scripts/mav_upload_removal_completion_test.ts`
- `apps/web/scripts/phase3_hosting_adapter_test.ts`
- `apps/web/scripts/phase6_admin_upload_test.ts`
- `apps/web/scripts/phase6_completion_test.ts`
- `apps/web/scripts/phase7_live_upload_fix_test.ts`
- `apps/web/scripts/phase10_11_retry_verification_test.ts`
- `apps/web/scripts/post_deploy_regression_test.ts`
- `apps/web/scripts/final3_issue_regression_test.ts`
- `apps/web/scripts/final_remediation_behavioral_test.ts` (trim hosting-only sections)

Each test deleted in Phase 3 covers a feature being deleted; the commit
message will name it.

### 1a.ii — Extension/CloudStream/Nuvio feature files (Phase 2 targets)

#### Source code — DELETED in Phase 2

- `apps/web/adapter-builder/` (whole directory — 6 files: `nuvio-compiler.ts`, `server.ts`, `sandbox.ts`, `config.ts`, `context.ts`, `cloudstream-families.ts`)
- `apps/web/src/lib/server/cloudstream/` (whole directory — 25 files: adapters, downloader, extensions, extractors, normalize, repository, resolver, runtime, security, types)
- `apps/web/src/lib/server/extensions/` (whole directory — 9 files: adapter-registry, nuvio, builder/*)
- `apps/web/src/lib/shared/cloudstream-types.ts`
- `apps/web/src/lib/shared/cloudstream-integration-manager-view.ts`
- `apps/web/src/lib/shared/cloudstream-download-view.ts`
- `apps/web/src/lib/shared/extension-adapter-types.ts`
- `apps/web/src/lib/components/MaveroCloudStreamDownload.svelte`
- `apps/web/src/lib/components/admin2/AdminCloudStreamManager.svelte`
- `apps/web/src/routes/api/admin/integrations/cloudstream/builds/+server.ts`
- `apps/web/src/routes/api/admin/integrations/cloudstream/extensions/+server.ts`
- `apps/web/src/routes/api/admin/integrations/cloudstream/preview/+server.ts`
- `apps/web/src/routes/api/admin/integrations/cloudstream/repositories/+server.ts`
- `apps/web/src/routes/api/downloader/mavero2/extension/+server.ts`

#### Admin UI — Phase 2 changes

- `apps/web/src/routes/admin/system/integrations/+page.svelte` — strip the `Extension` tab and the `cloudstream` Add Integration flow; keep ONLY the `Add-on` (Stremio) tab.
- `apps/web/src/routes/admin/system/integrations/+page.server.ts` — remove all cloudstream data loading + actions; keep only Stremio addon actions.
- `apps/web/src/lib/components/admin2/AdminAppShell.svelte:144` — rename label `Add-ons & Extensions` → `Add-ons` (route `/admin/system/integrations` stays unchanged per user instruction; only the label changes).
- `<svelte:head><title>Add-ons & Extensions …` and the `AdminPage` title at `+page.svelte:157,162` → `Add-ons`.

#### Migrations — Phase 2 adds ONE drop migration

Tables to drop (created by historical migrations, kept intact for migration
history; a new migration drops them):

| Table | Created by |
| --- | --- |
| `public.cloudstream_repositories` | `20261101000000_cloudstream_cs1.sql` |
| `public.cloudstream_extensions` | `20261101000000_cloudstream_cs1.sql` (altered by `extension_phase2`) |
| `public.cloudstream_adapter_artifacts` | `20261101000003_extension_phase3_builder.sql` |
| `public.cloudstream_adapter_build_jobs` | `20261102000000_adapter_build_lifecycle.sql` |

Plus row cleanup:
- `DELETE FROM public.download_providers WHERE slug = 'mavero-downloader-2'` (the CloudStream-driven downloader row inserted by `20261101000001_cloudstream_cs5_downloader2.sql`).
- Any `app_config` keys referencing cloudstream/extension/nuvio.

#### Test scripts — DELETED in Phase 2 (covers deleted feature)

- `apps/web/scripts/cloudstream_adapters_test.ts`
- `apps/web/scripts/cloudstream_admin_ui_test.ts`
- `apps/web/scripts/cloudstream_audit_regression_test.ts`
- `apps/web/scripts/cloudstream_cs1_live_smoke.ts`
- `apps/web/scripts/cloudstream_cs2_helpers.ts`
- `apps/web/scripts/cloudstream_cs2_live_smoke.ts`
- `apps/web/scripts/cloudstream_cs3_live_smoke.ts`
- `apps/web/scripts/cloudstream_downloader_api_test.ts`
- `apps/web/scripts/cloudstream_downloader_ui_test.ts`
- `apps/web/scripts/cloudstream_extractors_test.ts`
- `apps/web/scripts/cloudstream_phase1_reliability_test.ts`
- `apps/web/scripts/cloudstream_phase2_live_smoke.ts`
- `apps/web/scripts/cloudstream_phase2_unified_adapters_test.ts`
- `apps/web/scripts/cloudstream_phase35_deployed_builder_test.ts`
- `apps/web/scripts/cloudstream_phase3_builder_test.ts`
- `apps/web/scripts/cloudstream_phase3_live_smoke.ts`
- `apps/web/scripts/cloudstream_phase4_integration_manager_test.ts`
- `apps/web/scripts/cloudstream_registry_integration_test.ts`
- `apps/web/scripts/cloudstream_repository_parse_test.ts`
- `apps/web/scripts/cloudstream_repository_sync_test.ts`
- `apps/web/scripts/cloudstream_resolver_test.ts`
- `apps/web/scripts/cloudstream_runtime_test.ts`
- `apps/web/scripts/adapter_build_lifecycle_test.ts`
- `apps/web/scripts/adapter_build_lifecycle_migration_test.ts`
- `apps/web/scripts/url_heuristic_boundaries_test.ts` (trim cloudstream section)

The `test:cloudstream` and `test:build-lifecycle` package.json entries are
removed; the `test` aggregator script is updated to drop those two entries.
The CI workflow's `Validate git references required by regression tests` step
(checks historical commits `59634a9`, `065d153`, `434d02b` for cloudstream
regression tests) is updated to drop those refs since the tests that needed
them are deleted.

## 1b. Database backup

**Production Supabase credentials are NOT present in this sandbox** (the CI
workflow documents this explicitly: "No Supabase secrets are provided: every
suite in the chain runs offline against stubs/embedded PostgreSQL (pglite)").
`pg_dump` against production is therefore not possible from here.

The repository owner (you) must take ONE of these backups BEFORE the Phase 2
push is applied to production:

1. **Supabase Dashboard backup (recommended)** — Dashboard → Database →
   Backups → Create a new backup → name it
   `pre-large-removal-2026-12-08`. This captures the full database state.
2. **`pg_dump` from a host with prod credentials:**
   ```bash
   pg_dump \
     --host=YOUR-PROJECT-REF.supabase.co \
     --port=5432 \
     --username=postgres \
     --no-owner --no-privileges \
     --format=custom \
     --file=mavero-pre-large-removal-$(date +%Y%m%d-%H%M%S).dump \
     postgres
   ```
   Store the dump outside the repository (e.g. an internal S3 bucket or
   1Password vault). Confirm the file is non-empty (`ls -lh`).

Local tests use PGlite (in-memory Postgres); no local DB to back up. The
destructive migrations are gated behind Phase 2 / Phase 3 commits — they only
run when an operator applies them to a Supabase project.

## 1c. Dependency graph

Critical invariant: nothing the survivors import may be deleted.

### Survivors (NOT deleted in any phase)

- **Stremio add-on** — code lives in `apps/web/src/lib/server/streaming/stremio/*` and `apps/web/src/routes/api/downloader/mavero/addon/+server.ts`. NONE of these files import from `lib/server/cloudstream/`, `lib/server/extensions/`, or `lib/server/hosting/{abyss,vidara}/`. Confirmed by `rg "from '\\$lib/server/(cloudstream|extensions|hosting/(abyss|vidara))" apps/web/src/lib/server/streaming/stremio/` → 0 matches.
- **DirectStream resolver** — `apps/web/src/lib/server/resolver/{service,core,adapters,vidsrc,vidsrc-scrape,vidbox,vidmovies,rivestream,safe-url,template,deadline,fallback,ranking,negative-cache,provider-cooldown,identifiers}.ts` (list updated 2026-12-24 to the files that still exist after the dead-provider removal). NONE of these import from cloudstream/extensions/abyss/vidara. The `mavero-hosted.ts` resolver DID import from `hosting/` — it will be reviewed in Phase 3 (the resolver is kept but the hosting-backed branch is removed, since Abyss/Vidara are gone).
- **Missing Media page** — `apps/web/src/routes/admin/media/missing/{+page.svelte,+page.server.ts}`. Its server load currently queries `media_availability_requests` + `media_items` + `hosting/demand/{service,poster-enrichment}`. In Phase 3, after the hosting tables are dropped, the server load is rewritten to NOT touch those tables — it returns an empty list + a `dataSource: 'none'` flag. The Svelte page renders a clean empty state with a comment explaining the page is retained for future use. Route stays `/admin/media/missing` (does NOT 404, does NOT error).

### Phase 2 cut — reverse imports verified

Files that import from `lib/server/cloudstream` or `lib/server/extensions`:
- The cloudstream/extension feature files themselves (deleted together).
- `apps/web/src/routes/admin/system/integrations/+page.server.ts` (rewritten in Phase 2 to remove the imports).
- `apps/web/src/routes/api/downloader/mavero2/extension/+server.ts` (deleted).
- Cloudstream test scripts (deleted).
- `apps/web/scripts/executor-entry.ts` (Phase 2 trims the cloudstream executor path).
- `apps/web/src/lib/server/downloader/json-normalize.ts` + `json-service.ts` — these reference the `mavero-downloader-2` slug; Phase 2 removes the cloudstream branch from these (the JSON downloader path survives for non-cloudstream downloaders).
- `apps/web/src/routes/api/downloader/mavero/{+server.ts,addon/+server.ts,sources/+server.ts,tabs/+server.ts}` — these are the **Stremio** downloader endpoints (survive). Only the `mavero2/extension/+server.ts` route is deleted.

### Phase 3 cut — reverse imports verified

- `hosting/abyss/*` and `hosting/vidara/*` are imported only by:
  - `apps/web/src/lib/server/hosting/registry.ts` (deleted in Phase 3).
  - `apps/web/src/lib/server/hosting/provider-resolver.ts` (deleted in Phase 3).
  - `apps/web/src/lib/server/resolver/mavero-hosted.ts` — survivor; Phase 3 strips the Abyss/Vidara branch from it (the resolver still exists but its hosting-backed branch is removed; if no other hosting backend remains, it returns `null` cleanly).
- The 4 client player adapters (moviesnexus, vidy, cinesrc, vidlink) are imported by:
  - `apps/web/src/lib/client/player/adapter-registry.ts` — Phase 3 removes the 4 imports + registry entries. The remaining adapters (vidsrc, vidstuck, vidly, vidrift, vidphantom, viduki, cinemaos, zxcstream, tgvid, vidapi-qzz) survive.
- `resolver/vidlink.ts` is imported by `resolver/adapters.ts` (or equivalent registry) — Phase 3 removes the import + adapter entry.

### Phase 4 — Player fixes (no removals)

Phase 4 modifies existing files only; no deletions:

- **4a.** `apps/web/src/lib/components/player/PlayerShell.svelte` (episode sheet row layout — CSS only) + a new DOM-QA test.
- **4b.** `apps/web/src/lib/server/resolver/{service.ts,vidsrc-scrape.ts,types.ts,default-source.ts,fallback.ts,core.ts}` (first-resolved-wins + auto-fallback) + `apps/web/src/routes/admin/system/api-sources/{+page.svelte,+page.server.ts}` (remove the `dsDefaultServer` field + save path) + `apps/web/src/lib/shared/player.ts` (drop `defaultServer` field) + a new migration dropping `app_config.direct_stream_default_server` if it exists + new tests + deletion of the default-first-ordering tests.

## CI plan

Each phase ends with one push that triggers the CI workflow
(`.github/workflows/ci.yml`: `pnpm check` → `pnpm build` → `pnpm test`, all
must pass). Phases do NOT proceed until CI for the previous phase is green.

| Phase | Commit shape | Expected file count |
| --- | --- | --- |
| 1 | docs only (this file) | 1 file added |
| 2 | delete cloudstream/extensions + integrations tab trim + drop migration + test script deletion + ci.yml update | ~75 files |
| 3 | delete 7 providers + Media Content page + hosting layer + Missing page rewrite + drop migration + test script deletion | ~95 files |
| 4a | episode-row CSS + new DOM-QA test | 2 files |
| 4b | resolver rewrite + admin tab trim + drop migration + new tests + default-first test deletion | ~10 files |
