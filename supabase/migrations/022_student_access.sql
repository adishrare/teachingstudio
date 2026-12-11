-- EduLoom
-- Migration 022: first sign-in for students. A student gives both roll numbers and an email; if they
-- match a student a teacher added, a one-time link is mailed to the email on record. These two tables
-- hold the link tokens (hashed) and the requests made (to limit them). Only the Edge Function
-- "student-access" uses them, with the service role; nobody else can read them. Safe to run more than once.

create table if not exists public.student_access_tokens (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique,
  email text not null,
  student_ids uuid[] not null check (cardinality(student_ids) between 1 and 200),
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.student_access_log (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('email', 'rolls')),
  key_hash text not null,
  created_at timestamptz not null default now()
);
create index if not exists student_access_log_key on public.student_access_log (kind, key_hash, created_at desc);

alter table public.student_access_tokens enable row level security;
alter table public.student_access_log enable row level security;
revoke all on public.student_access_tokens, public.student_access_log from anon, authenticated;
-- No policies: only the service role (which bypasses row-level security) can use them.

-- Old rows are of no use after a day; the function clears them as it goes.
create or replace function public.student_access_cleanup()
returns void language sql security definer set search_path = public as $$
  delete from public.student_access_tokens where created_at < now() - interval '1 day';
  delete from public.student_access_log where created_at < now() - interval '2 days';
$$;
revoke execute on function public.student_access_cleanup() from public, anon, authenticated;

-- Explicit "nobody" policies: only the service role (which bypasses RLS) may touch these tables.
create policy student_access_tokens_none on public.student_access_tokens
  for all to authenticated, anon using (false) with check (false);
create policy student_access_log_none on public.student_access_log
  for all to authenticated, anon using (false) with check (false);
