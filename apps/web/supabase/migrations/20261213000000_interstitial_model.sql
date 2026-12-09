-- ADS MODEL CHANGE: interstitial-only (pre-play + pre-download).
-- Disable every inline slot; insert exactly TWO interstitial slots.

-- Disable every inline slot (they document what was removed — do NOT delete).
update public.ad_slots set enabled = false, updated_at = now()
  where placement in ('hero.slide','discover.between','discover.grid',
                      'detail.banner','detail.banner.mobile','detail.rail');

-- Two interstitial slots, reusing the existing 300x250 banner unit.
insert into public.ad_slots
  (placement, kind, provider, slot_key, script_url, container_id, width, height, enabled, notes)
values
  ('interstitial.play','banner','adsterra','ffec1f042e61dbf0fe39e655a06281ce',
   'https://bancadeltempoidea.org/22/ffec1f042e61dbf0fe39e655a06281ce', null, 300, 250, true,
   'Pre-play 5s interstitial'),
  ('interstitial.download','banner','adsterra','ffec1f042e61dbf0fe39e655a06281ce',
   'https://bancadeltempoidea.org/22/ffec1f042e61dbf0fe39e655a06281ce', null, 300, 250, true,
   'Pre-download 5s interstitial')
on conflict (placement) do update set
  kind=excluded.kind, slot_key=excluded.slot_key, script_url=excluded.script_url,
  width=excluded.width, height=excluded.height, enabled=true,
  notes=excluded.notes, updated_at=now();
