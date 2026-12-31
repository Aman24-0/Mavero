-- VidBang (BigBang / vidrift.net) — DirectStream third server group.
--
-- The VidBang adapter is called in-adapter from vidsrc-scrape (same pattern
-- as the Vidstream / VidMovies merge); the adapter resolves from the shared
-- DirectStream source, so NO streaming_sources INSERT is needed.
--
-- direct_stream_vidbang_enabled: per-source toggle for VidBang.
--   When true, the vidsrc-scrape adapter calls the vidbang adapter and appends
--   its HLS entries to the server list. When false, VidBang is omitted
--   entirely (never blocks the other groups).

ALTER TABLE app_config
  ADD COLUMN IF NOT EXISTS direct_stream_vidbang_enabled boolean DEFAULT true;

UPDATE app_config
  SET direct_stream_vidbang_enabled = coalesce(direct_stream_vidbang_enabled, true),
      updated_at = now()
  WHERE id = 1;
