-- EduLoom
-- Migration 017: Google Drive storage (SM-5, FL-3). One row per teacher who has connected their own
-- Google Drive. The refresh token is readable only by the Edge Functions (service role): browsers
-- have no access to this table at all. Safe to run again.

create table if not exists public.drive_connections (
  user_id uuid primary key references auth.users(id) on delete cascade,
  google_email text not null default '' check (length(google_email) <= 200),
  refresh_token text not null check (length(refresh_token) between 10 and 2048),
  connected_at timestamptz not null default now()
);

alter table public.drive_connections enable row level security;
-- An explicit deny for browsers: signed-in users and anonymous visitors can do nothing with this table.
-- Only the Edge Functions (service role, which bypasses RLS) read and write it.
drop policy if exists "drive_connections_no_client_access" on public.drive_connections;
create policy "drive_connections_no_client_access" on public.drive_connections
  for all to anon, authenticated using (false) with check (false);
revoke all on public.drive_connections from anon, authenticated;
