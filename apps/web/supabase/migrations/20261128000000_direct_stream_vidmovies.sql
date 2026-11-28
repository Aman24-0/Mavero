-- Round 50: VidMovies (ski245raja MP4) — app_config columns only.
-- The VidMovies adapter is called in-adapter from vidsrc-scrape (same pattern
-- as the Vidstream/VidVelvet/VidBox merge); adapters resolve from
-- streaming_providers.adapter_id, so NO streaming_sources INSERT is needed.
--
-- direct_stream_vidmovies_enabled: per-source toggle for VidMovies.
--   When true, the vidsrc-scrape adapter calls the vidmovies adapter and
--   appends its MP4 entries (one per audio language) to the server list.
--   When false, VidMovies is omitted entirely (never blocks the other groups).
--
-- direct_stream_vidmovies_base_domain: the ski245raja page domain
--   (default 'https://ski245raja.bar'). Admin-editable so domain rotations
--   don't need a redeploy.
--
-- direct_stream_vidmovies_languages: comma-separated list of languages to
--   fetch for SERIES (one fetch per language). Default
--   'Hindi,English,Tamil,Telugu,Kannada,Malayalam'.
--
-- The direct_stream_default_server column (added by
-- 20261126000000_rivestream_source.sql) now also accepts 'vidmovies' — no
-- schema change needed for that (it's a text column validated by the adapter).

ALTER TABLE app_config
  ADD COLUMN IF NOT EXISTS direct_stream_vidmovies_enabled boolean DEFAULT true,
  ADD COLUMN IF NOT EXISTS direct_stream_vidmovies_base_domain text DEFAULT 'https://ski245raja.bar',
  ADD COLUMN IF NOT EXISTS direct_stream_vidmovies_languages text DEFAULT 'Hindi,English,Tamil,Telugu,Kannada,Malayalam';

-- Backfill the defaults on the existing id=1 row (the columns are nullable;
-- the adapter reads them with a safe fallback, but the admin UI shows the
-- real stored value).
UPDATE app_config
  SET direct_stream_vidmovies_enabled = coalesce(direct_stream_vidmovies_enabled, true),
      direct_stream_vidmovies_base_domain = coalesce(direct_stream_vidmovies_base_domain, 'https://ski245raja.bar'),
      direct_stream_vidmovies_languages = coalesce(direct_stream_vidmovies_languages, 'Hindi,English,Tamil,Telugu,Kannada,Malayalam'),
      updated_at = now()
  WHERE id = 1;

-- Documentation-only note on the DirectStream provider + source rows (the
-- existing `left(notes || ' | …', 4000)` pattern). The capability flags do
-- NOT change — VidMovies rows are MP4 (the source already declares
-- supports_direct).
UPDATE streaming_providers
  SET notes = left(coalesce(notes, '') || ' | Round 50: VidMovies (ski245raja MP4) group added — direct MP4 per audio language, native playback (no hls.js).', 4000),
      updated_at = now()
  WHERE slug = 'directstream';

UPDATE streaming_sources
  SET notes = left(coalesce(notes, '') || ' | Round 50: VidMovies (ski245raja MP4) group — protocol mp4, one row per audio language, native playback.', 4000),
      updated_at = now()
  WHERE slug = 'direct-stream-vidsrc';
