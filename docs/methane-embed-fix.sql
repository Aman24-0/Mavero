-- Methane Embed Fix + Verification of Last Admin/Source Changes
-- Run against the Mavero Supabase database (service-role / psql / admin SQL editor).
--
-- PART 1: vidmeth.pro JS-redirects to zxcstream.com (losing the embed path +
-- TMDB ID). The correct embed URLs are on zxcstream.com:
--   /watch/movie/{tmdb_id}        (verified: HTTP 200, no x-frame-options, no CSP)
--   /watch/tv/{tmdb_id}/{season}/{episode}  (verified: HTTP 200, same)
-- The vidmeth.pro embed URLs (/embed/movie/{id}) return 200 but the Next.js SPA
-- immediately redirects to https://zxcstream.com/ (the HOMEPAGE) — the video
-- never plays.

-- ===========================================================================
-- PART 1 FIX: update the Methane source templates + provider embed origins
-- ===========================================================================

-- 1a) Update the Methane SOURCE templates (movie + series + anime).
UPDATE streaming_sources
SET
  movie_template  = 'https://zxcstream.com/watch/movie/{tmdb_id}',
  series_template = 'https://zxcstream.com/watch/tv/{tmdb_id}/{season}/{episode}',
  anime_template  = 'https://zxcstream.com/watch/tv/{tmdb_id}/{season}/{episode}',
  updated_at = now()
WHERE slug = 'methane';

-- 1b) Update the Methane PROVIDER capabilities: replace vidmeth.pro with
--     zxcstream.com in allowed_embed_origins. The resolver's
--     validatePlaybackUrl() checks the URL origin against this list — without
--     the update, https://zxcstream.com would be rejected as INVALID_SOURCE_URL.
UPDATE streaming_providers
SET
  capabilities = jsonb_set(
    capabilities::jsonb,
    '{allowed_embed_origins}',
    '["https://zxcstream.com"]'::jsonb
  ),
  updated_at = now()
WHERE slug = 'methane';

-- 1c) Verify the templates were updated (should show zxcstream.com/watch/...).
SELECT slug, movie_template, series_template, anime_template
FROM streaming_sources
WHERE slug = 'methane';

-- 1d) Verify the provider origins were updated (should show ["https://zxcstream.com"]).
SELECT slug, capabilities->'allowed_embed_origins' AS origins
FROM streaming_providers
WHERE slug = 'methane';

-- ===========================================================================
-- PART 2 VERIFICATION (items 6-9 — the DB-side checks)
-- ===========================================================================

-- Item 6: Vibranium icon = https://img.icons8.com/clouds/100/v.png
SELECT slug, icon FROM streaming_sources WHERE slug = 'vibranium';
-- Expected: icon = https://img.icons8.com/clouds/100/v.png

-- Item 7: Methane ordering = 1 in BOTH streaming_sources and
-- streaming_public_sources, and it sits directly after Plutonium in the same
-- category (streaming_source_categories ordering = Plutonium + 1).
SELECT slug, ordering FROM streaming_sources WHERE slug = 'methane';
-- Expected: ordering = 1

SELECT slug, ordering FROM streaming_public_sources WHERE slug = 'methane';
-- Expected: ordering = 1

-- Methane's category assignment + ordering within the category:
SELECT sc.source_id, s.slug, sc.category_id, c.slug AS category_slug, sc.ordering
FROM streaming_source_categories sc
JOIN streaming_sources s ON s.id = sc.source_id
JOIN streaming_categories c ON c.id = sc.category_id
WHERE s.slug IN ('methane', 'plutonium')
ORDER BY sc.category_id, sc.ordering;
-- Expected: Methane's ordering = Plutonium's ordering + 1 (same category).

-- Item 8: Vanadium, Zirconium, Viltrumites (slug vidly-embed), Pandora
-- (slug vidzee-embed-source) are enabled = false.
SELECT slug, enabled FROM streaming_sources
WHERE slug IN ('vanadium', 'zirconium', 'vidly-embed', 'vidzee-embed-source');
-- Expected: all four rows show enabled = false.

-- Item 9: Rebuild the public mirror, then confirm all 8 expected sources are
-- present and Methane is NOT dropped (this failed once because the Methane
-- PROVIDER row had enabled = false — the refresh joins on provider.enabled = true).
SELECT public.refresh_streaming_public_config();

-- After the refresh, confirm Methane is present in the public mirror:
SELECT slug, enabled, ordering FROM streaming_public_sources WHERE slug = 'methane';
-- Expected: enabled = true, ordering = 1.

-- Confirm the expected 8 sources are all present:
SELECT slug, enabled, ordering FROM streaming_public_sources
ORDER BY ordering, slug;
-- Expected: 8 rows including methane (enabled = true).
