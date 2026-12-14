-- EduLoom
-- Migration 039: Faculty Development Programmes (FDP).
-- A teacher keeps a record of the FDPs they took part in (participation), were invited to speak at (speaker) or
-- organised (organized), with the certificate for each. Records belong to the teacher, not to a course, and only the
-- teacher can see or change them. Certificates go to a private bucket, one folder per teacher.
-- Run after 038. Safe to run more than once.

create table if not exists public.faculty_fdps (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('participation', 'speaker', 'organized')),
  title text not null check (length(btrim(title)) between 3 and 300),
  -- The institution or body that ran the programme.
  organised_by text not null default '' check (length(organised_by) <= 200),
  -- Who paid for or approved it: AICTE ATAL, AICTE, ISTE, NPTEL, SWAYAM, TEQIP, self-financed, institute, other.
  sponsor text not null default '' check (length(sponsor) <= 200),
  -- Where it took place: a city and institute, or the platform for an online one.
  venue text not null default '' check (length(venue) <= 200),
  mode text not null default 'offline' check (mode in ('offline', 'online', 'hybrid')),
  start_date date not null,
  end_date date not null,
  duration_days integer not null check (duration_days between 1 and 366),
  total_hours integer check (total_hours is null or total_hours between 1 and 2000),
  -- Speaker: the topic or session taken. Organized: the teacher's role (convener, coordinator, co-coordinator, member).
  topic text not null default '' check (length(topic) <= 300),
  my_role text not null default '' check (length(my_role) <= 100),
  -- Organized: how many people took part.
  participants_count integer check (participants_count is null or participants_count between 0 and 100000),
  certificate_number text not null default '' check (length(certificate_number) <= 100),
  notes text not null default '' check (length(notes) <= 1000),
  -- The certificate file in the fdp-certificates bucket: "<teacher id>/<programme id>/<file name>".
  certificate_path text check (certificate_path is null or length(certificate_path) <= 400),
  certificate_name text check (certificate_name is null or length(certificate_name) <= 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_date >= start_date)
);
create index if not exists faculty_fdps_teacher_idx on public.faculty_fdps (teacher_id, kind, start_date desc);

alter table public.faculty_fdps enable row level security;
drop policy if exists faculty_fdps_own on public.faculty_fdps;
create policy faculty_fdps_own on public.faculty_fdps
  for all to authenticated using (teacher_id = auth.uid()) with check (teacher_id = auth.uid());
revoke all on public.faculty_fdps from anon;
grant select, insert, update, delete on public.faculty_fdps to authenticated;

create or replace function public.faculty_fdps_touch() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists faculty_fdps_touch on public.faculty_fdps;
create trigger faculty_fdps_touch before update on public.faculty_fdps for each row execute function public.faculty_fdps_touch();

-- Certificates: private bucket, 5 MB per file, a folder per teacher, only that teacher can read or write it.
insert into storage.buckets (id, name, public, file_size_limit)
values ('fdp-certificates', 'fdp-certificates', false, 5242880)
on conflict (id) do update set public = false, file_size_limit = 5242880;

drop policy if exists "fdp_certificates_own" on storage.objects;
create policy "fdp_certificates_own" on storage.objects
  for all to authenticated
  using (bucket_id = 'fdp-certificates' and split_part(name, '/', 1) = auth.uid()::text)
  with check (bucket_id = 'fdp-certificates' and split_part(name, '/', 1) = auth.uid()::text);
