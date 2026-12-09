-- Phase 1 — Adsterra ads + ad-free toggle scaffold (NO payment).
-- Two tables: ad_slots (the ad configuration the AdSlot component reads)
-- and ad_free_subscriptions (how the owner tests ads-off without a gateway).

-- ===========================================================================
-- ad_slots — one row per placement. The admin /admin/ads table edits these;
-- the AdSlot component reads enabled rows via the public /api/ads/slots
-- endpoint (RLS: anon/authenticated SELECT only where enabled = true).
-- ===========================================================================
create table if not exists public.ad_slots (
  id uuid primary key default gen_random_uuid(),
  placement text not null unique,
  kind text not null,                       -- native | banner
  provider text not null default 'adsterra',
  slot_key text not null,
  script_url text not null,
  container_id text,                        -- native only
  width int,                                -- banner only
  height int,                               -- banner only
  enabled boolean not null default true,
  weight int not null default 1,
  notes text,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- RLS: anon/authenticated SELECT only enabled rows. Writes: service role only.
alter table public.ad_slots enable row level security;
drop policy if exists ad_slots_select_enabled on public.ad_slots;
create policy ad_slots_select_enabled on public.ad_slots
  for select to anon, authenticated using (enabled = true);
-- service-role bypasses RLS (the admin client uses the service role key).

-- ===========================================================================
-- ad_free_subscriptions — one row per user who has an active/expired ad-free
-- subscription. The owner activates 30 days from /admin/subscriptions to test
-- ads-off WITHOUT a payment gateway. RLS: a user SELECTs only their own row.
-- ===========================================================================
create table if not exists public.ad_free_subscriptions (
  user_id uuid primary key references auth.users(id) on delete cascade,
  status text not null default 'pending',   -- pending | active | expired
  amount_paise int not null default 2900,
  started_at timestamptz,
  expires_at timestamptz,
  note text,
  updated_at timestamptz default now()
);

alter table public.ad_free_subscriptions enable row level security;
drop policy if exists ad_free_subs_select_own on public.ad_free_subscriptions;
create policy ad_free_subs_select_own on public.ad_free_subscriptions
  for select to authenticated using (user_id = auth.uid());
-- service-role bypasses RLS (admin writes use the service role key).

-- ===========================================================================
-- Seed the 5 ad slots. The native hero/discover slots share the same
-- Adsterra key/url/container; the banner slots are per-size.
-- ===========================================================================
insert into public.ad_slots (placement, kind, provider, slot_key, script_url, container_id, width, height, enabled, notes) values
  ('hero.slide', 'native', 'adsterra', 'e9071c130c589d5bddfcebaae8ab6c0a', 'https://bancadeltempoidea.org/21/e9071c130c589d5bddfcebaae8ab6c0a', 'container-e9071c130c589d5bddfcebaae8ab6c0a', null, null, true, 'Home hero carousel — one sponsored slide'),
  ('discover.between', 'native', 'adsterra', 'e9071c130c589d5bddfcebaae8ab6c0a', 'https://bancadeltempoidea.org/21/e9071c130c589d5bddfcebaae8ab6c0a', 'container-e9071c130c589d5bddfcebaae8ab6c0a', null, null, true, 'Discover — one ad after every 3rd section (max 2)'),
  ('discover.grid', 'native', 'adsterra', 'e9071c130c589d5bddfcebaae8ab6c0a', 'https://bancadeltempoidea.org/21/e9071c130c589d5bddfcebaae8ab6c0a', 'container-e9071c130c589d5bddfcebaae8ab6c0a', null, null, true, 'Discover section grid — one ad card every 12 cards'),
  ('detail.banner', 'banner', 'adsterra', '4e942281dae98ea8a6c2ead1bc0138cc', 'https://bancadeltempoidea.org/22/4e942281dae98ea8a6c2ead1bc0138cc', null, 728, 90, true, 'Detail page — 728x90 desktop banner between Cast and More like this'),
  ('detail.banner.mobile', 'banner', 'adsterra', 'ffec1f042e61dbf0fe39e655a06281ce', 'https://bancadeltempoidea.org/22/ffec1f042e61dbf0fe39e655a06281ce', null, 300, 250, true, 'Detail page — 300x250 mobile banner')
on conflict (placement) do update set
  kind = excluded.kind,
  provider = excluded.provider,
  slot_key = excluded.slot_key,
  script_url = excluded.script_url,
  container_id = excluded.container_id,
  width = excluded.width,
  height = excluded.height,
  notes = excluded.notes,
  updated_at = now();
