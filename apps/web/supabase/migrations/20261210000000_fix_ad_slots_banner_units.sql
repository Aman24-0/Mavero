-- FIX 1b: Adsterra native = ONE instance per page. The three native slots
-- (hero.slide, discover.between, discover.grid) shared the same container_id,
-- so only ONE could ever fill. hero.slide stays native (the one per page);
-- discover.between and discover.grid switch to BANNER units (iframes repeat
-- safely). No re-seed of hero.slide or detail banners — only the two rows
-- that change kind/dims/key.
--
-- discover.between → banner 728x90 (desktop) — uses the 728x90 banner key.
--   (The AdSlot CSS shows the 300x250 mobile unit via detail.banner.mobile
--    placement on narrow viewports; discover.between itself is the 728x90
--    desktop banner. A single banner placement renders at its configured
--    size and centers; on mobile it scales to the viewport width.)
-- discover.grid → banner 300x250 — uses the 300x250 banner key.

update public.ad_slots set
  kind = 'banner',
  slot_key = '4e942281dae98ea8a6c2ead1bc0138cc',
  script_url = 'https://bancadeltempoidea.org/22/4e942281dae98ea8a6c2ead1bc0138cc',
  container_id = null,
  width = 728,
  height = 90,
  notes = 'Discover — 728x90 banner after every 3rd section (max 2 per page)',
  updated_at = now()
where placement = 'discover.between';

update public.ad_slots set
  kind = 'banner',
  slot_key = 'ffec1f042e61dbf0fe39e655a06281ce',
  script_url = 'https://bancadeltempoidea.org/22/ffec1f042e61dbf0fe39e655a06281ce',
  container_id = null,
  width = 300,
  height = 250,
  notes = 'Discover grid — 300x250 banner card (max 1 per page)',
  updated_at = now()
where placement = 'discover.grid';
