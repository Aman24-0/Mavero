-- Round 60 — the VidBox group (stream.hls.lol DASH) is REMOVED.
--
-- Every playback attempt answered 403 at the CDN, so the group is deleted from
-- the codebase: its adapter (resolver/vidbox.ts), its SRT→VTT subtitle proxy
-- (server/subtitles/vidbox.ts + /api/content/subtitles/vtt/proxy), its merge
-- member, its admin toggle, its default-server option, its subtitle origin and
-- its Worker allowlist entries (stream.hls.lol, sacdn/cacdn.hakunaymatata.com,
-- schooling.cfd).
--
-- This migration removes the last server-side state:
--   * the per-source toggle column,
--   * any stored 'vidbox' default-server value (falls back to vidstream, the
--     next group in the clamp order),
--   * documentation-only notes on the DirectStream provider/source rows.
--
-- Idempotent: IF EXISTS + a WHERE-guarded UPDATE.

alter table public.app_config
  drop column if exists direct_stream_vidbox_enabled;

update public.app_config
  set direct_stream_default_server = 'vidstream'
  where direct_stream_default_server = 'vidbox';

update public.app_config set updated_at = now() where id = 1;

update streaming_providers
  set notes = left(coalesce(notes, '') || ' | Round 60: VidBox (stream.hls.lol DASH) removed — CDN answered 403; column, adapter and subtitle proxy dropped.', 4000),
      updated_at = now()
  where slug = 'directstream';

update streaming_sources
  set notes = left(coalesce(notes, '') || ' | Round 60: VidBox (stream.hls.lol DASH) removed — CDN answered 403; column, adapter and subtitle proxy dropped.', 4000),
      updated_at = now()
  where slug = 'direct-stream-vidsrc';
