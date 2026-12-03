-- 2026-12-03 — Nxsha scraper admin toggles (Part B).
--
-- Each of the 14 Nxsha scrapers can be individually enabled/disabled from the
-- DirectStream admin tab without a deploy. The resolver reads this table
-- (per-request, cached for the request only) before fetching sources, so a
-- broken scraper can be switched off in real time.
--
-- RLS: admin write (public.is_admin()), authenticated read, anon none.
-- The service-role admin client bypasses RLS for the resolver read.

create table if not exists public.nxsha_scrapers (
  scraper_id text primary key,
  enabled boolean not null default true,
  sort_order int not null default 0,
  updated_at timestamptz not null default now()
);

alter table public.nxsha_scrapers enable row level security;

-- Admin write (insert/update/delete).
drop policy if exists "nxsha_scrapers admin write" on public.nxsha_scrapers;
create policy "nxsha_scrapers admin write"
  on public.nxsha_scrapers
  for all
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- Authenticated read (the resolver runs server-side as an authenticated user
-- OR via the service-role admin client which bypasses RLS).
drop policy if exists "nxsha_scrapers authenticated read" on public.nxsha_scrapers;
create policy "nxsha_scrapers authenticated read"
  on public.nxsha_scrapers
  for select
  to authenticated
  using (true);

grant select, insert, update, delete on public.nxsha_scrapers to authenticated;

-- Seed all 14 scrapers (enabled, in NXSHA_NAMES display order).
insert into public.nxsha_scrapers (scraper_id, enabled, sort_order) values
  ('nitro', true, 1),
  ('castle', true, 2),
  ('streamflix', true, 3),
  ('purstream', true, 4),
  ('vixolity', true, 5),
  ('awsind', true, 6),
  ('bdxs', true, 7),
  ('stvv', true, 8),
  ('ophim', true, 9),
  ('zoko', true, 10),
  ('em-8', true, 11),
  ('mahalala', true, 12),
  ('watchout', true, 13),
  ('showbox-online', true, 14)
on conflict (scraper_id) do nothing;

-- NXSHA_ENABLED master switch (app_config column, toggleable from the admin UI
-- without a redeploy). The resolver checks this in addition to the NXSHA_ENABLED
-- env var — either off = Nxsha dark.
alter table public.app_config add column if not exists direct_stream_nxsha_enabled boolean default true;
