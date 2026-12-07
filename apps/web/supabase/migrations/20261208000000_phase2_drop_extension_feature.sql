-- MAVERO Phase 2 — Large Removal: drop the Extension / CloudStream / Nuvio feature.
--
-- This migration is the DESTRUCTIVE companion to the source-code deletion in
-- the same phase. It drops the four CloudStream/Extension tables and removes
-- the 'mavero-downloader-2' row from download_providers (the CloudStream-driven
-- downloader registry entry inserted by 20261101000001_cloudstream_cs5_downloader2.sql).
--
-- SAFETY: run AFTER taking a Supabase dashboard backup (see
-- docs/large-removal/PHASE1_INVENTORY.md §1b). All statements are idempotent
-- (IF EXISTS / WHERE EXISTS) so re-running is safe.
--
-- Historical migration files (20261101000000_cloudstream_cs1.sql,
-- 20261101000001_cloudstream_cs5_downloader2.sql,
-- 20261101000002_extension_phase2_unified_adapters.sql,
-- 20261101000003_extension_phase3_builder.sql,
-- 20261102000000_adapter_build_lifecycle.sql) are NOT deleted — Supabase
-- tracks applied migrations by filename; deleting them would break fresh
-- `supabase db reset`. This migration supersedes their CREATE TABLE / INSERT
-- statements by dropping the tables and rows they created.

begin;

-- Drop the four CloudStream/Extension tables in dependency order (children
-- before parents). IF EXISTS makes this safe even if a table was already
-- dropped manually.

-- cloudstream_adapter_build_jobs (referenced cloudstream_extensions via FK)
drop table if exists public.cloudstream_adapter_build_jobs cascade;

-- cloudstream_adapter_artifacts (referenced cloudstream_extensions via FK)
drop table if exists public.cloudstream_adapter_artifacts cascade;

-- cloudstream_extensions (referenced cloudstream_repositories via FK)
drop table if exists public.cloudstream_extensions cascade;

-- cloudstream_repositories (the root table)
drop table if exists public.cloudstream_repositories cascade;

-- Remove the CloudStream-driven downloader registry entry. The slug
-- 'mavero-downloader-2' was inserted by 20261101000001_cloudstream_cs5_downloader2.sql
-- and pointed at /api/downloader/mavero2 (deleted with the feature).
delete from public.download_providers
where slug = 'mavero-downloader-2';

-- Remove any app_config keys that reference the CloudStream/Extension/Nuvio
-- feature. The app_config table is a shared key-value store; only the keys
-- owned by the deleted feature are removed.
delete from public.app_config
where key in (
  'cloudstream_enabled',
  'cloudstream_default_repository',
  'extension_builder_enabled',
  'nuvio_compiler_enabled'
);

commit;

-- Verification (informational — does not fail the migration if empty).
select 'cloudstream_tables_dropped' as check,
  to_regclass('public.cloudstream_repositories') is null as repositories_gone,
  to_regclass('public.cloudstream_extensions') is null as extensions_gone,
  to_regclass('public.cloudstream_adapter_artifacts') is null as artifacts_gone,
  to_regclass('public.cloudstream_adapter_build_jobs') is null as build_jobs_gone;
