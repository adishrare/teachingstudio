-- The Teaching Studio – HITK Pilot Edition
-- Phase 1 Foundation Schema & Row-Level Security (SEC-16, SEC-17, SEC-18, SEC-33)
-- Every table uses random UUIDs (SEC-17) and has RLS enabled with deny-by-default policies (SEC-16).

create extension if not exists "pgcrypto";

-- 1. User roles enum
do $$ begin
  create type public.app_role as enum (
    'teacher',
    'student',
    'dept_admin',
    'nba_coordinator',
    'institute_admin'
  );
exception
  when duplicate_object then null;
end $$;

do $$ begin
  create type public.semester_name as enum ('Odd', 'Even');
exception
  when duplicate_object then null;
end $$;

do $$ begin
  create type public.semester_status as enum ('active', 'ended', 'finalised');
exception
  when duplicate_object then null;
end $$;

do $$ begin
  create type public.course_type as enum ('theory', 'sessional', 'integrated');
exception
  when duplicate_object then null;
end $$;

-- 2. Profiles (Section 3.3 & 5.7 DPDP consent)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  role public.app_role not null default 'teacher',
  full_name text not null default '',
  avatar_url text,
  date_of_birth date,
  highest_degree text,
  department text,
  employment_history jsonb not null default '[]'::jsonb,
  research_areas text,
  publications jsonb not null default '[]'::jsonb,
  subjects_taught jsonb not null default '[]'::jsonb,
  software_knowledge text,
  phd_guidance jsonb,
  sponsored_projects jsonb,
  online_courses jsonb,
  researcher_ids jsonb not null default '{}'::jsonb,
  patents jsonb not null default '[]'::jsonb,
  books_chapters jsonb not null default '[]'::jsonb,
  awards jsonb not null default '[]'::jsonb,
  memberships jsonb not null default '[]'::jsonb,
  conferences_fdps jsonb not null default '[]'::jsonb,
  invited_talks jsonb not null default '[]'::jsonb,
  admin_responsibilities jsonb not null default '[]'::jsonb,
  consultancy text,
  reviewer_roles text,
  projects_supervised jsonb not null default '[]'::jsonb,
  cv_contact jsonb not null default '{}'::jsonb,
  dpdp_consent_at timestamptz,
  dpdp_notice_version text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 3. Academic Years (Section 3.4)
create table if not exists public.academic_years (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.profiles(id) on delete cascade,
  label text not null check (label ~ '^\d{4}-\d{4}$'),
  created_at timestamptz not null default now(),
  unique (teacher_id, label)
);

-- 4. Semesters (Section 3.5 & SE-1 to SE-4)
create table if not exists public.semesters (
  id uuid primary key default gen_random_uuid(),
  academic_year_id uuid not null references public.academic_years(id) on delete cascade,
  teacher_id uuid not null references public.profiles(id) on delete cascade,
  name public.semester_name not null,
  commencement_date date not null,
  duration_weeks integer check (duration_weeks is null or duration_weeks > 0),
  status public.semester_status not null default 'active',
  ended_at timestamptz,
  ended_by text check (ended_by in ('newSchedule', 'manual')),
  finalised_at timestamptz,
  created_at timestamptz not null default now()
);

-- 5. Courses (Section 3.6)
create table if not exists public.courses (
  id uuid primary key default gen_random_uuid(),
  semester_id uuid not null references public.semesters(id) on delete cascade,
  teacher_id uuid not null references public.profiles(id) on delete cascade,
  name text not null,
  code text not null,
  semester_number integer not null check (semester_number between 1 and 12),
  year_of_study integer not null check (year_of_study between 1 and 5),
  section text,
  course_type public.course_type not null default 'theory',
  weekly_schedule jsonb not null default '[]'::jsonb,
  internal_full_marks numeric(6,2),
  external_full_marks numeric(6,2),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 6. Students & Course Enrollments (Section 3.7)
create table if not exists public.students (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete set null,
  name text not null,
  institute_roll_no text not null,
  university_roll_no text not null,
  email text not null,
  contact_number text,
  parent_email text,
  photo_url text,
  created_by uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (institute_roll_no, created_by)
);

create table if not exists public.course_enrollments (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  enrolled_at timestamptz not null default now(),
  unique (course_id, student_id)
);

-- 7. Course Outcomes, Program Outcomes & CO-PO Mapping (Section 3.10.3 & 3.13)
create table if not exists public.course_outcomes (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  code text not null,
  statement text not null,
  bloom_level integer not null check (bloom_level between 1 and 6),
  target_level numeric(3,2) not null default 2.00 check (target_level between 0 and 3),
  unique (course_id, code)
);

create table if not exists public.program_outcomes (
  id uuid primary key default gen_random_uuid(),
  department text not null,
  code text not null,
  statement text not null,
  unique (department, code)
);

create table if not exists public.co_po_maps (
  co_id uuid not null references public.course_outcomes(id) on delete cascade,
  po_id uuid not null references public.program_outcomes(id) on delete cascade,
  strength integer not null check (strength between 1 and 3),
  primary key (co_id, po_id)
);

-- 8. Assessment Framework Configuration (Section 3.13.3 & 3.13.6)
create table if not exists public.verb_bank (
  id uuid primary key default gen_random_uuid(),
  department text not null default 'DEFAULT',
  bloom_level integer not null check (bloom_level between 1 and 6),
  verbs text[] not null,
  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default now(),
  unique (department, bloom_level)
);

create table if not exists public.band_norms (
  id uuid primary key default gen_random_uuid(),
  department text not null default 'DEFAULT',
  year_of_study integer not null check (year_of_study between 1 and 5),
  locq_min integer not null,
  locq_max integer not null,
  iocq_min integer not null,
  iocq_max integer not null,
  hocq_min integer not null,
  hocq_max integer not null,
  unique (department, year_of_study)
);

-- 9. Security: Append-only Audit Log (SEC-33) & User Sessions (SEC-13, SEC-38)
create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete set null,
  role public.app_role,
  action text not null,
  entity_type text not null,
  entity_id uuid,
  summary jsonb not null default '{}'::jsonb,
  ip_address text,
  device_info text,
  created_at timestamptz not null default now()
);

create table if not exists public.user_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  device_name text not null,
  trusted_until timestamptz,
  last_seen_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoked_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);

-- 10. Public Help / Contact form (LP-12)
create table if not exists public.help_requests (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  department text not null,
  role text not null,
  email text not null,
  message text not null,
  created_at timestamptz not null default now()
);

-- ============================================================================
-- Helper functions for RLS
-- ============================================================================
create or replace function public.current_user_role()
returns public.app_role
language sql
stable
security definer
set search_path = public
as $$
  select role from public.profiles where id = auth.uid();
$$;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid()
      and role in ('dept_admin', 'nba_coordinator', 'institute_admin')
  );
$$;

-- ============================================================================
-- Enable Row-Level Security on ALL tables (SEC-16)
-- ============================================================================
alter table public.profiles enable row level security;
alter table public.academic_years enable row level security;
alter table public.semesters enable row level security;
alter table public.courses enable row level security;
alter table public.students enable row level security;
alter table public.course_enrollments enable row level security;
alter table public.course_outcomes enable row level security;
alter table public.program_outcomes enable row level security;
alter table public.co_po_maps enable row level security;
alter table public.verb_bank enable row level security;
alter table public.band_norms enable row level security;
alter table public.audit_logs enable row level security;
alter table public.user_sessions enable row level security;
alter table public.help_requests enable row level security;

-- Profiles: users read/update only their own profile; admins can view directory
create policy "profiles_select_own_or_admin" on public.profiles
  for select using (id = auth.uid() or public.is_admin());

create policy "profiles_insert_own" on public.profiles
  for insert with check (id = auth.uid());

create policy "profiles_update_own" on public.profiles
  for update using (id = auth.uid()) with check (id = auth.uid());

-- Academic years: teacher owns their records
create policy "academic_years_owner_all" on public.academic_years
  for all using (teacher_id = auth.uid()) with check (teacher_id = auth.uid());

-- Semesters: teacher owns their records
create policy "semesters_owner_all" on public.semesters
  for all using (teacher_id = auth.uid()) with check (teacher_id = auth.uid());

-- Courses: teacher owns; enrolled students can read; admins can read
create policy "courses_teacher_all" on public.courses
  for all using (teacher_id = auth.uid()) with check (teacher_id = auth.uid());

create policy "courses_enrolled_student_select" on public.courses
  for select using (
    exists (
      select 1 from public.course_enrollments ce
      join public.students s on s.id = ce.student_id
      where ce.course_id = courses.id and s.user_id = auth.uid()
    )
    or public.is_admin()
  );

-- Students: creator teacher manages; student can read own record; admins can read
create policy "students_teacher_all" on public.students
  for all using (created_by = auth.uid()) with check (created_by = auth.uid());

create policy "students_self_select" on public.students
  for select using (user_id = auth.uid() or public.is_admin());

-- Course enrollments: course teacher manages; student can read own enrollment
create policy "enrollments_teacher_all" on public.course_enrollments
  for all using (
    exists (
      select 1 from public.courses c
      where c.id = course_enrollments.course_id and c.teacher_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1 from public.courses c
      where c.id = course_enrollments.course_id and c.teacher_id = auth.uid()
    )
  );

create policy "enrollments_student_select" on public.course_enrollments
  for select using (
    exists (
      select 1 from public.students s
      where s.id = course_enrollments.student_id and s.user_id = auth.uid()
    )
  );

-- Course outcomes & CO-PO maps: course teacher manages; enrolled students & admins read
create policy "co_teacher_all" on public.course_outcomes
  for all using (
    exists (select 1 from public.courses c where c.id = course_outcomes.course_id and c.teacher_id = auth.uid())
  )
  with check (
    exists (select 1 from public.courses c where c.id = course_outcomes.course_id and c.teacher_id = auth.uid())
  );

create policy "co_student_admin_select" on public.course_outcomes
  for select using (
    exists (
      select 1 from public.course_enrollments ce
      join public.students s on s.id = ce.student_id
      where ce.course_id = course_outcomes.course_id and s.user_id = auth.uid()
    )
    or public.is_admin()
  );

create policy "po_authenticated_select" on public.program_outcomes
  for select using (auth.uid() is not null);

create policy "po_admin_write" on public.program_outcomes
  for all using (public.is_admin()) with check (public.is_admin());

create policy "copo_teacher_all" on public.co_po_maps
  for all using (
    exists (
      select 1 from public.course_outcomes co
      join public.courses c on c.id = co.course_id
      where co.id = co_po_maps.co_id and c.teacher_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1 from public.course_outcomes co
      join public.courses c on c.id = co.course_id
      where co.id = co_po_maps.co_id and c.teacher_id = auth.uid()
    )
  );

-- Verb bank & band norms: authenticated users read; dept/institute admins edit
create policy "verb_bank_select" on public.verb_bank
  for select using (auth.uid() is not null);

create policy "verb_bank_admin_write" on public.verb_bank
  for all using (public.is_admin()) with check (public.is_admin());

create policy "band_norms_select" on public.band_norms
  for select using (auth.uid() is not null);

create policy "band_norms_admin_write" on public.band_norms
  for all using (public.is_admin()) with check (public.is_admin());

-- Audit logs: append-only (insert by authenticated user for own actions; select by admins only; no update/delete)
create policy "audit_logs_insert_own" on public.audit_logs
  for insert with check (auth.uid() is not null and (user_id is null or user_id = auth.uid()));

create policy "audit_logs_admin_select" on public.audit_logs
  for select using (public.is_admin());

-- User sessions: owner can view and revoke their own sessions; admins can view
create policy "sessions_owner_all" on public.user_sessions
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Help requests: anyone can submit; only admins can read
create policy "help_requests_insert_any" on public.help_requests
  for insert with check (true);

create policy "help_requests_admin_select" on public.help_requests
  for select using (public.is_admin());

-- ============================================================================
-- Seed default Assessment Framework verb bank (3.13.3) and band norms (3.13.6)
-- ============================================================================
insert into public.verb_bank (department, bloom_level, verbs) values
  ('DEFAULT', 1, array['define','state','list','name','recall','identify','label']),
  ('DEFAULT', 2, array['explain','describe','interpret','classify','summarise','distinguish','illustrate']),
  ('DEFAULT', 3, array['calculate','solve','determine','apply','compute','use','sketch']),
  ('DEFAULT', 4, array['analyse','compare','differentiate','examine','derive','infer','investigate']),
  ('DEFAULT', 5, array['justify','assess','evaluate','select','recommend','critique','defend']),
  ('DEFAULT', 6, array['design','develop','formulate','propose','construct','plan','synthesise'])
on conflict (department, bloom_level) do nothing;

insert into public.band_norms (department, year_of_study, locq_min, locq_max, iocq_min, iocq_max, hocq_min, hocq_max) values
  ('DEFAULT', 1, 35, 40, 45, 55, 5, 15),
  ('DEFAULT', 2, 30, 35, 50, 55, 10, 20),
  ('DEFAULT', 3, 25, 30, 45, 50, 20, 25),
  ('DEFAULT', 4, 20, 25, 45, 50, 25, 30),
  ('DEFAULT', 5, 20, 25, 45, 50, 25, 30)
on conflict (department, year_of_study) do nothing;
