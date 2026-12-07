-- MAVERO Phase 3 — Large Removal: drop the 7 providers + the Media Content page tables.
--
-- This migration is the DESTRUCTIVE companion to the source-code deletion in
-- the same phase. It:
--   1. DELETEs the 7 provider rows from streaming_providers + streaming_sources
--      (Abyss, Vidara, MoviesNexus, SLast, Vidy, CineSrc, VidLink).
--   2. DROPs the 7 hosting/Media-Content tables (media_items, media_folders,
--      provider_folder_mappings, media_assets, media_upload_operations,
--      media_operations, media_availability_requests).
--   3. Cleans up app_config keys for the removed providers + the
--      direct_stream_default_server column (the default-source concept is
--      removed in Phase 4b; the column is dropped here if it exists).
--
-- SAFETY: run AFTER taking a Supabase dashboard backup (see
-- docs/large-removal/PHASE1_INVENTORY.md §1b). All statements are idempotent
-- (IF EXISTS / WHERE EXISTS) so re-running is safe.
--
-- Historical migration files are NOT deleted — Supabase tracks applied
-- migrations by filename; deleting them would break fresh `supabase db reset`.
-- This migration supersedes their CREATE TABLE / INSERT statements.

begin;

-- ============================================================
-- 1. DELETE the 7 provider rows from streaming_providers + streaming_sources
-- ============================================================

-- The provider slugs (from the experimental migration files):
--   abyss     — registered by 20260928213822_phase4_register_hosting_sources.sql
--   vidara    — registered by 20260928213822_phase4_register_hosting_sources.sql
--   moviesnexus — registered by 20261005000000_moviesnexus_provider.sql
--   slast     — registered by 20260904000000_phase7e_slast_experimental.sql
--   vidy      — registered by 20260825020000_phase7e_vidy_experimental.sql
--   cinesrc   — registered by 20260821090000_phase7e_cinesrc_experimental.sql
--   vidlink   — registered by 20260821020000_phase7e_vidlink_experimental.sql

delete from public.streaming_sources
where provider_id in (
  select id from public.streaming_providers
  where slug in ('abyss', 'vidara', 'moviesnexus', 'slast', 'vidy', 'cinesrc', 'vidlink')
);

delete from public.streaming_providers
where slug in ('abyss', 'vidara', 'moviesnexus', 'slast', 'vidy', 'cinesrc', 'vidlink');

-- ============================================================
-- 2. DROP the 7 hosting/Media-Content tables (in dependency order)
-- ============================================================
-- Created by 20260928200724_phase2_hosting_database_foundation.sql.
-- These tables backed the /admin/media/* pages (library, assets, sync,
-- operations, stale, history) + the demand-tracking for /admin/media/missing.
-- The Missing Media page is rewritten to render an empty state.

-- media_availability_requests (the demand table — referenced by the Missing Media page)
drop table if exists public.media_availability_requests cascade;

-- media_operations (the audit log)
drop table if exists public.media_operations cascade;

-- media_upload_operations (the upload tracking)
drop table if exists public.media_upload_operations cascade;

-- media_assets (the provider-hosted asset records)
drop table if exists public.media_assets cascade;

-- provider_folder_mappings (folder ↔ provider mapping)
drop table if exists public.provider_folder_mappings cascade;

-- media_folders (the folder tree)
drop table if exists public.media_folders cascade;

-- media_items (the canonical media identity table)
drop table if exists public.media_items cascade;

-- ============================================================
-- 3. Clean up app_config: remove the direct_stream_default_server column
--    (the default-source concept is removed in Phase 4b) + any provider-specific
--    app_config keys.
-- ============================================================

-- The direct_stream_default_server column was added by direct_stream_* migrations.
-- Phase 4b removes the default-source concept entirely. Drop the column if it exists.
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'app_config'
      and column_name = 'direct_stream_default_server'
  ) then
    alter table public.app_config drop column direct_stream_default_server;
  end if;
end $$;

-- Remove app_config keys for the removed providers (if any were seeded).
delete from public.app_config
where key in (
  'abyss_enabled',
  'vidara_enabled',
  'moviesnexus_enabled',
  'slast_enabled',
  'vidy_enabled',
  'cinesrc_enabled',
  'vidlink_enabled',
  'default_source_movie',
  'default_source_series',
  'default_source_anime'
);

commit;

-- Verification (informational — does not fail the migration if empty).
select 'phase3_cleanup' as check,
  (select count(*) from public.streaming_providers where slug in ('abyss', 'vidara', 'moviesnexus', 'slast', 'vidy', 'cinesrc', 'vidlink')) as providers_remaining,
  to_regclass('public.media_items') is null as media_items_gone,
  to_regclass('public.media_assets') is null as media_assets_gone,
  to_regclass('public.media_availability_requests') is null as demand_table_gone;
