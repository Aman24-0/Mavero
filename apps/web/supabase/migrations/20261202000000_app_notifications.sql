-- 2026-12-02 — In-app notifications.
--
-- An admin broadcasts a message (update / announcement / alert); every signed-in
-- user sees it in the notification panel, and a first-time-seen message opens
-- automatically as a sheet. Closing the sheet marks it SEEN (it stays in the
-- panel); "clear" marks it DISMISSED (it leaves the panel for that user).
--
-- Design notes:
--   * One table for the messages, one for per-user state — a broadcast is written
--     once, never copied per user.
--   * Guests have no row here: their read state lives in localStorage, so the
--     panel still works signed-out without inventing identities.
--   * Reads are open to everyone (anon included) for ACTIVE rows only; writes are
--     admin-only via public.is_admin().

create table if not exists public.app_notifications (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(title) between 1 and 120),
  body text not null check (length(body) between 1 and 1000),
  level text not null default 'info' check (level in ('info', 'update', 'alert')),
  link_url text,
  link_label text,
  published_at timestamptz not null default now(),
  expires_at timestamptz,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists app_notifications_published_idx
  on public.app_notifications (published_at desc);

create table if not exists public.app_notification_state (
  user_id uuid not null references auth.users (id) on delete cascade,
  notification_id uuid not null references public.app_notifications (id) on delete cascade,
  seen_at timestamptz,
  dismissed_at timestamptz,
  primary key (user_id, notification_id)
);

create index if not exists app_notification_state_user_idx
  on public.app_notification_state (user_id);

alter table public.app_notifications enable row level security;
alter table public.app_notification_state enable row level security;

-- Everyone (including anonymous visitors) may read ACTIVE notifications.
drop policy if exists "app_notifications read active" on public.app_notifications;
create policy "app_notifications read active"
  on public.app_notifications
  for select
  using (published_at <= now() and (expires_at is null or expires_at > now()));

-- Only admins may publish / edit / delete.
drop policy if exists "app_notifications admin write" on public.app_notifications;
create policy "app_notifications admin write"
  on public.app_notifications
  for all
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- A user owns only their own state rows.
drop policy if exists "app_notification_state own" on public.app_notification_state;
create policy "app_notification_state own"
  on public.app_notification_state
  for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

grant select on public.app_notifications to anon, authenticated;
grant select, insert, update, delete on public.app_notification_state to authenticated;
