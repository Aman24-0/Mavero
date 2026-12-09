-- FIX 3: remove the hero ad, add the detail.rail native slot, add a height
-- column to ad_slot_status so the admin can see real measured pixels (not ms).

-- Disable the hero carousel ad (the owner removed it from the carousel).
update public.ad_slots set enabled = false, updated_at = now()
  where placement = 'hero.slide';

-- Add the detail.rail native slot (horizontal card above "You may also like").
insert into public.ad_slots (placement, kind, provider, slot_key, script_url, container_id, width, height, enabled, notes) values
  ('detail.rail', 'native', 'adsterra', 'e9071c130c589d5bddfcebaae8ab6c0a',
   'https://bancadeltempoidea.org/21/e9071c130c589d5bddfcebaae8ab6c0a',
   'container-e9071c130c589d5bddfcebaae8ab6c0a', null, null, true,
   'Detail page — horizontal native rail above You may also like')
on conflict (placement) do update set
  kind = excluded.kind, provider = excluded.provider, slot_key = excluded.slot_key,
  script_url = excluded.script_url, container_id = excluded.container_id,
  width = excluded.width, height = excluded.height, notes = excluded.notes,
  updated_at = now();

-- Add the height column to ad_slot_status (stores measured pixels).
alter table public.ad_slot_status add column if not exists height int;
