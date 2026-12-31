-- DirectStream is now VidMovies-only.
--
-- The DirectStream fan-out dropped its other members (Vidstream / VidBang) —
-- only the VidMovies group remains. This migration:
--   * renames the DirectStream provider's adapter_id to the new adapter id
--     ('direct-stream', the renamed resolver adapter file),
--   * drops the retired per-member toggle columns from app_config.

UPDATE streaming_providers
  SET adapter_id = 'direct-stream'
  WHERE adapter_id = 'vidsrc-scrape';

ALTER TABLE app_config DROP COLUMN IF EXISTS direct_stream_vidstream_enabled;
ALTER TABLE app_config DROP COLUMN IF EXISTS direct_stream_vidbang_enabled;
