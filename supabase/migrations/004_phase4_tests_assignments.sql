-- The Teaching Studio – HITK Pilot Edition
-- Phase 4 Schema & Row-Level Security: Tests (3.14) & Assignments (3.16)
-- Every table uses random UUIDs (SEC-17) and has RLS enabled with deny-by-default policies (SEC-16).

-- 1. Tests (3.14)
create table if not exists public.tests (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  name text not null,
  test_date date not null,
  full_marks numeric(6,2) not null check (full_marks > 0),
  tagged boolean not null default true,
  items_json jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

-- 2. Question-wise Test Marks (AF-7, 3.14)
create table if not exists public.test_marks (
  id uuid primary key default gen_random_uuid(),
  test_id uuid not null references public.tests(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  item_id text not null,
  marks_obtained numeric(6,2) not null default 0 check (marks_obtained >= 0),
  unique (test_id, student_id, item_id)
);

-- 3. Assignments (3.16, AS-1 to AS-14)
create table if not exists public.assignments (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  title text not null,
  mode text not null default 'written' check (mode in ('pdf', 'written', 'ai', 'remedial')),
  instructions text not null default '',
  release_at timestamptz,
  due_at timestamptz,
  late_until timestamptz,
  late_penalty_pct numeric(5,2) not null default 0,
  delivery_rule jsonb not null default '{"type":"all"}'::jsonb,
  shuffle_k integer,
  state text not null default 'draft' check (
    state in ('draft', 'scheduled', 'open', 'closed', 'under_evaluation', 'results_published')
  ),
  questions_json jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

-- 4. Assignment Submissions (AS-15 to AS-23)
create table if not exists public.assignment_submissions (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.assignments(id) on delete cascade,
  question_id text not null,
  student_id uuid not null references public.students(id) on delete cascade,
  answer_text text not null default '',
  status text not null default 'draft' check (status in ('draft', 'submitted', 'late', 'not_submitted')),
  paste_attempts integer not null default 0,
  saved_at timestamptz not null default now(),
  submitted_at timestamptz,
  unique (assignment_id, question_id, student_id)
);

-- 5. Assignment Evaluations (AS-24 to AS-31)
create table if not exists public.assignment_evaluations (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.assignment_submissions(id) on delete cascade,
  marks numeric(6,2) not null default 0 check (marks >= 0),
  comment text not null default '',
  proposed_by text not null default 'teacher' check (proposed_by in ('teacher', 'ai')),
  accepted_by uuid references public.profiles(id),
  accepted_at timestamptz,
  unique (submission_id)
);

-- ============================================================================
-- Enable Row-Level Security on ALL Phase 4 tables (SEC-16)
-- ============================================================================
alter table public.tests enable row level security;
alter table public.test_marks enable row level security;
alter table public.assignments enable row level security;
alter table public.assignment_submissions enable row level security;
alter table public.assignment_evaluations enable row level security;

-- Tests: course teacher manages; enrolled students & admins read
create policy "tests_teacher_all" on public.tests
  for all using (
    exists (select 1 from public.courses c where c.id = tests.course_id and c.teacher_id = auth.uid())
  )
  with check (
    exists (select 1 from public.courses c where c.id = tests.course_id and c.teacher_id = auth.uid())
  );

create policy "tests_student_admin_select" on public.tests
  for select using (
    exists (
      select 1 from public.course_enrollments ce
      join public.students s on s.id = ce.student_id
      where ce.course_id = tests.course_id and s.user_id = auth.uid()
    )
    or public.is_admin()
  );

-- Test marks: teacher manages; student sees ONLY own marks; admins read
create policy "test_marks_teacher_all" on public.test_marks
  for all using (
    exists (
      select 1 from public.tests t
      join public.courses c on c.id = t.course_id
      where t.id = test_marks.test_id and c.teacher_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1 from public.tests t
      join public.courses c on c.id = t.course_id
      where t.id = test_marks.test_id and c.teacher_id = auth.uid()
    )
  );

create policy "test_marks_student_self_select" on public.test_marks
  for select using (
    exists (select 1 from public.students s where s.id = test_marks.student_id and s.user_id = auth.uid())
    or public.is_admin()
  );

-- Assignments: teacher manages; enrolled students read non-draft assignments; admins read
create policy "assignments_teacher_all" on public.assignments
  for all using (
    exists (select 1 from public.courses c where c.id = assignments.course_id and c.teacher_id = auth.uid())
  )
  with check (
    exists (select 1 from public.courses c where c.id = assignments.course_id and c.teacher_id = auth.uid())
  );

create policy "assignments_student_admin_select" on public.assignments
  for select using (
    public.is_admin()
    or (
      assignments.state <> 'draft'
      and exists (
        select 1 from public.course_enrollments ce
        join public.students s on s.id = ce.student_id
        where ce.course_id = assignments.course_id and s.user_id = auth.uid()
      )
    )
  );

-- Assignment submissions: teacher reads all in course; student manages ONLY own submissions
create policy "submissions_teacher_select" on public.assignment_submissions
  for select using (
    exists (
      select 1 from public.assignments a
      join public.courses c on c.id = a.course_id
      where a.id = assignment_submissions.assignment_id and c.teacher_id = auth.uid()
    )
    or public.is_admin()
  );

create policy "submissions_student_own_all" on public.assignment_submissions
  for all using (
    exists (select 1 from public.students s where s.id = assignment_submissions.student_id and s.user_id = auth.uid())
  )
  with check (
    exists (select 1 from public.students s where s.id = assignment_submissions.student_id and s.user_id = auth.uid())
  );

-- Assignment evaluations: teacher manages; student sees ONLY own accepted marks AFTER results_published (SEC-18)
create policy "evaluations_teacher_all" on public.assignment_evaluations
  for all using (
    exists (
      select 1 from public.assignment_submissions sub
      join public.assignments a on a.id = sub.assignment_id
      join public.courses c on c.id = a.course_id
      where sub.id = assignment_evaluations.submission_id and c.teacher_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1 from public.assignment_submissions sub
      join public.assignments a on a.id = sub.assignment_id
      join public.courses c on c.id = a.course_id
      where sub.id = assignment_evaluations.submission_id and c.teacher_id = auth.uid()
    )
  );

create policy "evaluations_student_published_select" on public.assignment_evaluations
  for select using (
    public.is_admin()
    or (
      assignment_evaluations.accepted_at is not null
      and exists (
        select 1 from public.assignment_submissions sub
        join public.assignments a on a.id = sub.assignment_id
        join public.students s on s.id = sub.student_id
        where sub.id = assignment_evaluations.submission_id
          and a.state = 'results_published'
          and s.user_id = auth.uid()
      )
    )
  );
