-- Round 53: VidVelvet/VidBox internal naming cleanup.
--
-- The internal keys 'vidstart' (VidVelvet) and 'vidflix' (VidBox) have been
-- lying about their owners since the round-45 display rename. This migration
-- renames the app_config columns to match the display names, rewrites the
-- stored default-server values, and drops the two dead VidPlay columns.
--
-- RENAME COLUMN (atomic, no data copy) guarded by DO $$ … IF EXISTS … blocks
-- so a re-run is a no-op. The default-server value rewrite is idempotent
-- (UPDATE … WHERE old_value).
--
-- No new tables, no capability flag changes, no cloudstream/downloader/registry
-- surface touched.

do $$ begin
  -- VidVelvet: vidstart → vidvelvet
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'app_config'
               and column_name = 'direct_stream_vidstart_enabled') then
    alter table public.app_config rename column direct_stream_vidstart_enabled to direct_stream_vidvelvet_enabled;
  end if;
  -- VidBox: vidflix → vidbox
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'app_config'
               and column_name = 'direct_stream_vidflix_enabled') then
    alter table public.app_config rename column direct_stream_vidflix_enabled to direct_stream_vidbox_enabled;
  end if;
end $$;

-- Rewrite the stored default-server values (idempotent).
update public.app_config set direct_stream_default_server = 'vidvelvet'
  where direct_stream_default_server = 'vidstart';
update public.app_config set direct_stream_default_server = 'vidbox'
  where direct_stream_default_server = 'vidflix';

-- Drop the dead VidPlay columns (ThugTV removed in round 45, NovaHD removed in
-- round 38). IF EXISTS so a re-run is a no-op.
alter table public.app_config
  drop column if exists direct_stream_thugtv_enabled,
  drop column if exists direct_stream_vidplay_enabled;

update public.app_config set updated_at = now() where id = 1;

-- Documentation-only note on the DirectStream provider + source rows (the
-- existing left(coalesce(notes, '') || ' | …', 4000) pattern). No capability
-- flag changes.
update streaming_providers
  set notes = left(coalesce(notes, '') || ' | Round 53: VidVelvet internal key renamed vidstart → vidvelvet; VidBox internal key renamed vidflix → vidbox; dead VidPlay columns dropped.', 4000),
      updated_at = now()
  where slug = 'directstream';

update streaming_sources
  set notes = left(coalesce(notes, '') || ' | Round 53: VidVelvet internal key renamed vidstart → vidvelvet; VidBox internal key renamed vidflix → vidbox; dead VidPlay columns dropped.', 4000),
      updated_at = now()
  where slug = 'direct-stream-vidsrc';
