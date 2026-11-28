-- Round 51: VidFlix (Moonflix API, direct HLS) — app_config columns only.
-- The VidFlix adapter is called in-adapter from vidsrc-scrape (same pattern
-- as the Vidstream/VidVelvet/VidBox/VidMovies merge); adapters resolve from
-- streaming_providers.adapter_id, so NO streaming_sources INSERT is needed.
--
-- direct_stream_moonflix_enabled: per-source toggle for VidFlix. When true,
-- the vidsrc-scrape adapter calls the moonflix adapter and appends its single
-- HLS server row to the server list. When false, VidFlix is omitted entirely
-- (never blocks the other groups).
--
-- direct_stream_moonflix_api_domain: the main Moonflix API domain
-- (default 'https://vidb-02at.onrender.com'). Admin-editable so domain
-- rotations don't need a redeploy.
--
-- direct_stream_moonflix_backup_api_domain: the backup Moonflix API domain
-- (default 'https://vidzy-0aej.onrender.com'). Used when the main API fails,
-- times out, returns non-2xx, or yields no usable source.
--
-- NOTE: the internal key is 'moonflix'; the display name is 'VidFlix'. The
-- 'vidflix' key belongs to the VidBox group (a round-45 display rename) and
-- is NOT touched by this migration. The direct_stream_default_server column
-- now also accepts 'moonflix' — no schema change needed for that (it's a text
-- column validated by the adapter).

ALTER TABLE app_config
  ADD COLUMN IF NOT EXISTS direct_stream_moonflix_enabled boolean DEFAULT true,
  ADD COLUMN IF NOT EXISTS direct_stream_moonflix_api_domain text DEFAULT 'https://vidb-02at.onrender.com',
  ADD COLUMN IF NOT EXISTS direct_stream_moonflix_backup_api_domain text DEFAULT 'https://vidzy-0aej.onrender.com';

-- Backfill the defaults on the existing id=1 row (the columns are nullable;
-- the adapter reads them with a safe fallback, but the admin UI shows the
-- real stored value).
UPDATE app_config
  SET direct_stream_moonflix_enabled = coalesce(direct_stream_moonflix_enabled, true),
      direct_stream_moonflix_api_domain = coalesce(direct_stream_moonflix_api_domain, 'https://vidb-02at.onrender.com'),
      direct_stream_moonflix_backup_api_domain = coalesce(direct_stream_moonflix_backup_api_domain, 'https://vidzy-0aej.onrender.com'),
      updated_at = now()
  WHERE id = 1;

-- Documentation-only note on the DirectStream provider + source rows (the
-- existing `left(coalesce(notes, '') || ' | …', 4000)` pattern). The capability
-- flags do NOT change — VidFlix rows are HLS (the source already declares
-- supports_direct).
UPDATE streaming_providers
  SET notes = left(coalesce(notes, '') || ' | Round 51: VidFlix (Moonflix API, direct HLS) group added — one HLS master per title, one server row, audio + quality from the manifest.',
  4000),
      updated_at = now()
  WHERE slug = 'directstream';

UPDATE streaming_sources
  SET notes = left(coalesce(notes, '') || ' | Round 51: VidFlix (Moonflix API, direct HLS) group — protocol hls, one server row, audio + quality from the manifest.',
  4000),
      updated_at = now()
  WHERE slug = 'direct-stream-vidsrc';
