-- FIX 4: master on/off switch + live ad-slot status reporting.
-- The owner flips ONE switch in /admin/ads to kill every ad app-wide; the
-- /api/ads/slots endpoint stops returning slots when it is OFF. The
-- ad_slot_status table receives fire-and-forget outcome reports from AdSlot
-- so the admin can see which units actually filled (green/red/grey dots).

-- ===========================================================================
-- ad_settings — singleton (id=1). ads_enabled = the master switch.
-- ===========================================================================
create table if not exists public.ad_settings (
  id int primary key default 1 check (id = 1),
  ads_enabled boolean not null default true,
  updated_at timestamptz default now()
);

-- RLS: anon/authenticated SELECT (the client needs the flag); writes service-role.
alter table public.ad_settings enable row level security;
drop policy if exists ad_settings_select on public.ad_settings;
create policy ad_settings_select on public.ad_settings
  for select to anon, authenticated using (true);

-- Seed the singleton row (ON by default).
insert into public.ad_settings (id, ads_enabled) values (1, true)
  on conflict (id) do nothing;

-- ===========================================================================
-- ad_slot_status — the latest fill outcome per placement.
-- ===========================================================================
create table if not exists public.ad_slot_status (
  placement text primary key,
  status text not null,           -- filled | empty | error
  detail text,                    -- human-readable detail (blocked URI, etc.)
  updated_at timestamptz default now()
);

-- RLS: anon/authenticated SELECT (the admin reads it); writes service-role
-- (the /api/ads/report endpoint uses the service-role client so a public
-- POST can't spoof arbitrary rows — placement is validated against ad_slots).
alter table public.ad_slot_status enable row level security;
drop policy if exists ad_slot_status_select on public.ad_slot_status;
create policy ad_slot_status_select on public.ad_slot_status
  for select to anon, authenticated using (true);
