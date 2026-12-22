-- ONE CLICK — native downloader provider (type 'native').
--
-- One Click replaces Streamrip's IFRAME flow with a SERVER-SIDE scrape of
-- streamrip.fun (lib/server/downloader/oneclick.ts + /api/downloader/oneclick).
-- Rendering an iframe of streamrip.fun shows Cloudflare's "Verify you are
-- human" wall and downloads stall; scraping server-side avoids the captcha
-- entirely. Streamrip's own row is NOT touched — it stays enabled until the
-- owner tests One Click.
--
-- This migration:
--   1. Extends the download_providers.type CHECK to include 'native'
--      ('embed' | 'json' | 'native'). Existing rows are untouched.
--   2. Seeds the One Click row:
--        name 'One Click', slug 'oneclick', type 'native',
--        enabled true, is_default false, ordering 6
--        (right after Streamrip's 5, before VidSync's 10),
--        supports_movie + supports_tv true, icon NULL
--        (the existing icon convention — NULL renders the fallback lucide
--        icon; no new asset is invented), URL templates NULL (the native
--        scraper constructs its URLs itself — templates are unused for
--        native providers and the column CHECKs allow NULL).
--
-- Idempotent: on conflict (slug) do nothing. The insert fires the existing
-- download_providers_bump_config trigger so the public config cache
-- version is bumped atomically.
--
-- MIGRATION DEPENDENCY: 20261007000000_download_provider_type.sql (idempotent).

-- ============================================================
-- 1. type CHECK: embed | json | native
-- ============================================================

alter table public.download_providers drop constraint if exists download_providers_type_check;

alter table public.download_providers
  add constraint download_providers_type_check
  check (type in ('embed', 'json', 'native'));

comment on column public.download_providers.type is 'Downloader capability: embed = provider URL rendered in an iframe; json = provider URL resolved server-side into a generic download-link list (never iframed); native = built-in server-side scraper (never iframed, no URL template — the One Click panel).';

-- ============================================================
-- 2. One Click provider row
-- ============================================================

insert into public.download_providers (
  name, slug, description, icon, enabled, is_default, ordering,
  supports_movie, supports_tv,
  movie_url_template, tv_url_template,
  type
) values (
  'One Click',
  'oneclick',
  'Direct download links scraped from streamrip.fun — no captcha, no iframe.',
  null,
  true, false, 6,
  true, true,
  null, null,
  'native'
)
on conflict (slug) do nothing;
