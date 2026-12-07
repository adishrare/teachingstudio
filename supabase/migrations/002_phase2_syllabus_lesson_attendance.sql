-- The Teaching Studio – HITK Pilot Edition
-- Phase 2 Schema & Row-Level Security: Syllabus (3.10), Lesson Plan (3.11), Attendance (3.12)
-- Every table uses random UUIDs (SEC-17) and has RLS enabled with deny-by-default policies (SEC-16).

-- 1. Syllabus Documents (3.10.1)
create table if not exists public.syllabus_documents (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  file_name text not null,
  file_type text not null check (file_type in ('pdf', 'docx', 'text')),
  raw_text text not null default '',
  is_scanned_warning boolean not null default false,
  co_not_applicable boolean not null default false,
  created_by uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now()
);

-- 2. Syllabus Topics & Lesson Plan rows (3.10.2 & 3.11)
create table if not exists public.topics (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  module_name text not null,
  title text not null,
  lecture_hours integer not null default 1 check (lecture_hours >= 0),
  sort_order integer not null default 0,
  co_ids uuid[] not null default '{}',
  planned_date date,
  actual_date date,
  assessment_given boolean not null default false,
  created_at timestamptz not null default now()
);

-- 3. Attendance Sessions (3.12)
create table if not exists public.attendance_sessions (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  session_date date not null,
  session_time text not null default '10:00',
  lab_group_label text,
  created_by uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now()
);

-- 4. Attendance Entries & Remarks (3.12)
create table if not exists public.attendance_entries (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.attendance_sessions(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  present boolean not null default false,
  remark text not null default '',
  remark_visible_to_student boolean not null default false,
  remark_source text not null default 'user' check (remark_source in ('user', 'system')),
  unique (session_id, student_id)
);

-- ============================================================================
-- Enable Row-Level Security on ALL Phase 2 tables (SEC-16)
-- ============================================================================
alter table public.syllabus_documents enable row level security;
alter table public.topics enable row level security;
alter table public.attendance_sessions enable row level security;
alter table public.attendance_entries enable row level security;

-- Syllabus documents: course teacher manages; enrolled students & admins read
create policy "syllabus_teacher_all" on public.syllabus_documents
  for all using (
    exists (select 1 from public.courses c where c.id = syllabus_documents.course_id and c.teacher_id = auth.uid())
  )
  with check (
    exists (select 1 from public.courses c where c.id = syllabus_documents.course_id and c.teacher_id = auth.uid())
  );

create policy "syllabus_student_admin_select" on public.syllabus_documents
  for select using (
    exists (
      select 1 from public.course_enrollments ce
      join public.students s on s.id = ce.student_id
      where ce.course_id = syllabus_documents.course_id and s.user_id = auth.uid()
    )
    or public.is_admin()
  );

-- Topics / Lesson Plan: course teacher manages; enrolled students & admins read
create policy "topics_teacher_all" on public.topics
  for all using (
    exists (select 1 from public.courses c where c.id = topics.course_id and c.teacher_id = auth.uid())
  )
  with check (
    exists (select 1 from public.courses c where c.id = topics.course_id and c.teacher_id = auth.uid())
  );

create policy "topics_student_admin_select" on public.topics
  for select using (
    exists (
      select 1 from public.course_enrollments ce
      join public.students s on s.id = ce.student_id
      where ce.course_id = topics.course_id and s.user_id = auth.uid()
    )
    or public.is_admin()
  );

-- Attendance sessions: course teacher manages; enrolled students & admins read
create policy "attendance_sessions_teacher_all" on public.attendance_sessions
  for all using (
    exists (select 1 from public.courses c where c.id = attendance_sessions.course_id and c.teacher_id = auth.uid())
  )
  with check (
    exists (select 1 from public.courses c where c.id = attendance_sessions.course_id and c.teacher_id = auth.uid())
  );

create policy "attendance_sessions_student_admin_select" on public.attendance_sessions
  for select using (
    exists (
      select 1 from public.course_enrollments ce
      join public.students s on s.id = ce.student_id
      where ce.course_id = attendance_sessions.course_id and s.user_id = auth.uid()
    )
    or public.is_admin()
  );

-- Attendance entries: course teacher manages; student sees ONLY their own row; admins read
create policy "attendance_entries_teacher_all" on public.attendance_entries
  for all using (
    exists (
      select 1 from public.attendance_sessions ats
      join public.courses c on c.id = ats.course_id
      where ats.id = attendance_entries.session_id and c.teacher_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1 from public.attendance_sessions ats
      join public.courses c on c.id = ats.course_id
      where ats.id = attendance_entries.session_id and c.teacher_id = auth.uid()
    )
  );

create policy "attendance_entries_student_self_select" on public.attendance_entries
  for select using (
    exists (
      select 1 from public.students s
      where s.id = attendance_entries.student_id and s.user_id = auth.uid()
    )
    or public.is_admin()
  );
