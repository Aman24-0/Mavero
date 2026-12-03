-- 2026-12-03 — User scraper credentials (Part C — Febbox cookie).
--
-- Per-user scraper credentials (currently only the Febbox cookie for the
-- showbox-online Nxsha scraper). A user may save/clear ONLY their own row;
-- the service-role admin client bypasses RLS for the resolver read.
--
-- The credential value is NEVER returned to the browser once saved — the
-- settings endpoint returns a boolean + masked preview from a dedicated action.

create table if not exists public.user_scraper_credentials (
  user_id uuid not null references auth.users (id) on delete cascade,
  scraper_id text not null,
  credential text not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, scraper_id)
);

alter table public.user_scraper_credentials enable row level security;

-- A user may select/insert/update/delete ONLY their own row.
drop policy if exists "user_scraper_credentials own" on public.user_scraper_credentials;
create policy "user_scraper_credentials own"
  on public.user_scraper_credentials
  for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

grant select, insert, update, delete on public.user_scraper_credentials to authenticated;
