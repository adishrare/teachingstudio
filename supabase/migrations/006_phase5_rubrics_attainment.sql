-- The Teaching Studio – HITK Pilot Edition
-- Phase 5: Evaluation Rubrics (3.17) and Attainments (3.18)
-- Random UUIDs (SEC-17); RLS on every table, deny by default (SEC-16).
-- Teachers manage their own courses; admins read; students read only their own published rubric marks.

-- 1. Programme outcomes and PSOs (3.18). Migration 001 created department-level POs for the
--    admin console (IA-2). A PO may now instead belong to one course, entered by its teacher,
--    so attainment can run before the department's list is set up.
alter table public.program_outcomes alter column department drop not null;
alter table public.program_outcomes add column if not exists course_id uuid references public.courses(id) on delete cascade;
alter table public.program_outcomes add column if not exists kind text not null default 'PO';
alter table public.program_outcomes add column if not exists sort_order integer not null default 0;
alter table public.program_outcomes add column if not exists created_at timestamptz not null default now();
alter table public.program_outcomes drop constraint if exists program_outcomes_department_code_key;
alter table public.program_outcomes drop constraint if exists program_outcomes_kind_check;
alter table public.program_outcomes add constraint program_outcomes_kind_check check (kind in ('PO', 'PSO'));
alter table public.program_outcomes drop constraint if exists program_outcomes_scope_check;
alter table public.program_outcomes add constraint program_outcomes_scope_check
  check ((course_id is null) <> (department is null));
alter table public.program_outcomes drop constraint if exists program_outcomes_text_check;
alter table public.program_outcomes add constraint program_outcomes_text_check
  check (length(code) between 1 and 20 and length(statement) <= 2000);
create unique index if not exists program_outcomes_department_code
  on public.program_outcomes (department, code) where course_id is null;
create unique index if not exists program_outcomes_course_code
  on public.program_outcomes (course_id, code) where course_id is not null;

-- 2. Course articulation matrix: CO × PO/PSO strength 1–3 (3.10.3). Migration 001's co_po_maps
--    gains course_id so a teacher's matrix loads with the course.
alter table public.co_po_maps add column if not exists course_id uuid references public.courses(id) on delete cascade;

-- 3. Rubrics (RB-1 to RB-17)
create table if not exists public.rubrics (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  tab text not null check (tab in ('theory', 'lab')),
  kind text not null check (kind in ('internal', 'external')),
  name text not null check (length(name) between 1 and 200),
  full_marks numeric(6,2) not null check (full_marks > 0),
  source text not null check (source in ('direct', 'linked', 'uploaded')),
  co_id uuid references public.course_outcomes(id) on delete set null,
  bloom_level integer check (bloom_level between 1 and 6),
  links jsonb not null default '[]'::jsonb,
  exam_items jsonb not null default '[]'::jsonb,
  excused jsonb not null default '[]'::jsonb,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  -- RB-3: internal rubrics are direct or linked; external rubrics are uploaded
  check ((kind = 'internal' and source in ('direct', 'linked')) or (kind = 'external' and source = 'uploaded'))
);

-- 4. Rubric marks: item_id is 'total' or an end-semester question id
create table if not exists public.rubric_marks (
  id uuid primary key default gen_random_uuid(),
  rubric_id uuid not null references public.rubrics(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  item_id text not null check (length(item_id) between 1 and 100),
  marks numeric(6,2) not null check (marks >= 0),
  updated_at timestamptz not null default now(),
  unique (rubric_id, student_id, item_id)
);

-- 5. Per-course rubric and attainment settings (RB-2, RB-20, 3.18.1, 3.18.2)
create table if not exists public.attainment_settings (
  course_id uuid primary key references public.courses(id) on delete cascade,
  settings jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- 6. Action register (3.18.3)
create table if not exists public.attainment_actions (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  co_id uuid references public.course_outcomes(id) on delete set null,
  finding text not null default '' check (length(finding) <= 4000),
  action text not null default '' check (length(action) <= 4000),
  owner text not null default '' check (length(owner) <= 200),
  result text not null default '' check (length(result) <= 4000),
  status text not null default 'open' check (status in ('open', 'in_progress', 'closed')),
  created_at timestamptz not null default now()
);

-- A mark can never exceed its rubric's full marks (RB-17), whatever the client sends.
create or replace function public.guard_rubric_mark()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_full numeric;
begin
  select full_marks into v_full from public.rubrics where id = new.rubric_id;
  if new.marks > v_full then
    raise exception 'Mark % is above the rubric''s full marks %', new.marks, v_full;
  end if;
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists trg_guard_rubric_mark on public.rubric_marks;
create trigger trg_guard_rubric_mark before insert or update on public.rubric_marks
  for each row execute function public.guard_rubric_mark();

-- Whether the rubric's tab has been published to students (RB-20).
create or replace function public.rubric_published(p_rubric uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.rubrics r
    join public.attainment_settings s on s.course_id = r.course_id
    where r.id = p_rubric and coalesce(s.settings -> 'publishedTabs', '[]'::jsonb) ? r.tab
  );
$$;

create or replace function public.rubric_course(p_rubric uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select course_id from public.rubrics where id = p_rubric;
$$;

alter table public.rubrics enable row level security;
alter table public.rubric_marks enable row level security;
alter table public.attainment_settings enable row level security;
alter table public.attainment_actions enable row level security;

-- Teacher of the course: full access. Admins: read.
-- Course-level POs: the course teacher writes them. (Everyone signed in can already read PO
-- statements, policy po_authenticated_select of migration 001; department POs stay admin-only.)
drop policy if exists "program_outcomes_course_teacher_all" on public.program_outcomes;
create policy "program_outcomes_course_teacher_all" on public.program_outcomes
  for all using (course_id is not null and public.is_course_teacher(course_id))
  with check (course_id is not null and public.is_course_teacher(course_id));

-- The CO-PO matrix: the teacher of the CO's course, the row's course must be that course, and
-- the PO must be the course's own or a department PO. Replaces migration 001's policy.
drop policy if exists "copo_teacher_all" on public.co_po_maps;
create policy "copo_teacher_all" on public.co_po_maps
  for all using (
    exists (select 1 from public.course_outcomes co where co.id = co_po_maps.co_id and public.is_course_teacher(co.course_id))
  )
  with check (
    exists (
      select 1 from public.course_outcomes co
      where co.id = co_po_maps.co_id and co.course_id = co_po_maps.course_id and public.is_course_teacher(co.course_id)
    )
    and exists (
      select 1 from public.program_outcomes po
      where po.id = co_po_maps.po_id and (po.course_id = co_po_maps.course_id or po.course_id is null)
    )
  );
drop policy if exists "copo_admin_select" on public.co_po_maps;
create policy "copo_admin_select" on public.co_po_maps
  for select using (public.is_admin());

drop policy if exists "rubrics_teacher_all" on public.rubrics;
create policy "rubrics_teacher_all" on public.rubrics
  for all using (public.is_course_teacher(course_id)) with check (public.is_course_teacher(course_id));
drop policy if exists "rubrics_admin_select" on public.rubrics;
create policy "rubrics_admin_select" on public.rubrics
  for select using (public.is_admin());
drop policy if exists "rubrics_student_published_select" on public.rubrics;
create policy "rubrics_student_published_select" on public.rubrics
  for select using (public.is_course_student(course_id) and public.rubric_published(id));

drop policy if exists "rubric_marks_teacher_all" on public.rubric_marks;
create policy "rubric_marks_teacher_all" on public.rubric_marks
  for all using (public.is_course_teacher(public.rubric_course(rubric_id)))
  with check (
    public.is_course_teacher(public.rubric_course(rubric_id))
    and exists (
      select 1 from public.course_enrollments ce
      where ce.course_id = public.rubric_course(rubric_id) and ce.student_id = rubric_marks.student_id
    )
  );
drop policy if exists "rubric_marks_admin_select" on public.rubric_marks;
create policy "rubric_marks_admin_select" on public.rubric_marks
  for select using (public.is_admin());
drop policy if exists "rubric_marks_student_own_published" on public.rubric_marks;
create policy "rubric_marks_student_own_published" on public.rubric_marks
  for select using (public.is_my_student_record(student_id) and public.rubric_published(rubric_id));

drop policy if exists "attainment_settings_teacher_all" on public.attainment_settings;
create policy "attainment_settings_teacher_all" on public.attainment_settings
  for all using (public.is_course_teacher(course_id)) with check (public.is_course_teacher(course_id));
drop policy if exists "attainment_settings_admin_select" on public.attainment_settings;
create policy "attainment_settings_admin_select" on public.attainment_settings
  for select using (public.is_admin());

drop policy if exists "attainment_actions_teacher_all" on public.attainment_actions;
create policy "attainment_actions_teacher_all" on public.attainment_actions
  for all using (public.is_course_teacher(course_id)) with check (public.is_course_teacher(course_id));
drop policy if exists "attainment_actions_admin_select" on public.attainment_actions;
create policy "attainment_actions_admin_select" on public.attainment_actions
  for select using (public.is_admin());

-- Supabase Data API: these tables are reached by signed-in users only, always through RLS.
grant select, insert, update, delete on
  public.program_outcomes, public.co_po_maps, public.rubrics, public.rubric_marks,
  public.attainment_settings, public.attainment_actions
to authenticated;
revoke all on
  public.program_outcomes, public.co_po_maps, public.rubrics, public.rubric_marks,
  public.attainment_settings, public.attainment_actions
from anon;
