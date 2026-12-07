-- The Teaching Studio – HITK Pilot Edition
-- Phase 3 Schema & Row-Level Security: Continuous Assessment (3.15) & Laboratory Groups (LG-1 to LG-12)
-- Every table uses random UUIDs (SEC-17) and has RLS enabled with deny-by-default policies (SEC-16).

-- 1. Student Groups (3.15.2 LG-2 to LG-6)
create table if not exists public.student_groups (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  name text not null,
  kind text not null default 'lab' check (kind in ('lab', 'team')),
  student_ids uuid[] not null default '{}',
  lab_day text,
  lab_time text,
  room text,
  archived boolean not null default false,
  created_at timestamptz not null default now()
);

-- 2. Course Question Bank (CA-6 to CA-15)
create table if not exists public.questions (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  topic_id uuid references public.topics(id) on delete set null,
  co_id uuid not null references public.course_outcomes(id) on delete cascade,
  text text not null,
  options jsonb not null,
  correct_index integer not null check (correct_index between 0 and 3),
  explanation text not null default '',
  bloom_level integer not null check (bloom_level between 1 and 6),
  band text not null check (band in ('LOCQ', 'IOCQ', 'HOCQ')),
  verb text not null default '',
  marks numeric(5,2) not null default 1,
  time_sec integer not null default 30 check (time_sec between 15 and 120),
  source_ref text,
  status text not null default 'draft' check (status in ('draft', 'approved', 'retired')),
  created_by text not null default 'teacher' check (created_by in ('teacher', 'ai')),
  stem_hash text,
  created_at timestamptz not null default now()
);

-- 3. Continuous Assessment Sessions (3.15.9)
create table if not exists public.ca_sessions (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  mode text not null default 'theory' check (mode in ('theory', 'lab')),
  group_id uuid references public.student_groups(id) on delete set null,
  lab_stage text check (lab_stage in ('pre', 'post')),
  topic_ids uuid[] not null default '{}',
  question_ids uuid[] not null default '{}',
  state text not null default 'draft' check (
    state in ('draft', 'approved', 'lecture_running', 'waiting_room', 'question_open', 'question_closed', 'paused', 'completed', 'cancelled')
  ),
  default_time_sec integer not null default 30,
  qr_rotation_sec integer not null default 10,
  negative_marking boolean not null default false,
  auto_attendance boolean not null default true,
  started_at timestamptz,
  ended_at timestamptz,
  created_at timestamptz not null default now()
);

-- 4. CA Participants & Device Binding (CA-29 to CA-37)
create table if not exists public.ca_participants (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.ca_sessions(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  device_id text not null,
  joined_at timestamptz not null default now(),
  locked_at timestamptz,
  locked_at_question integer,
  reinstated_by uuid references public.profiles(id),
  unique (session_id, student_id),
  unique (session_id, device_id)
);

-- 5. CA Responses & Response Time (CA-40, CA-53 to CA-55, SEC-21)
create table if not exists public.ca_responses (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.ca_sessions(id) on delete cascade,
  question_id uuid not null references public.questions(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  selected_option integer check (selected_option is null or selected_option between 0 and 3),
  is_correct boolean not null default false,
  marks numeric(5,2) not null default 0,
  no_response boolean not null default false,
  response_time_ms integer,
  time_source text not null default 'device' check (time_source in ('device', 'estimated')),
  token_slot bigint,
  nonce text not null,
  created_at timestamptz not null default now(),
  unique (session_id, question_id, student_id),
  unique (session_id, nonce)
);

-- ============================================================================
-- Enable Row-Level Security on ALL Phase 3 tables (SEC-16)
-- ============================================================================
alter table public.student_groups enable row level security;
alter table public.questions enable row level security;
alter table public.ca_sessions enable row level security;
alter table public.ca_participants enable row level security;
alter table public.ca_responses enable row level security;

-- Student groups: course teacher manages; enrolled students & admins read
create policy "student_groups_teacher_all" on public.student_groups
  for all using (
    exists (select 1 from public.courses c where c.id = student_groups.course_id and c.teacher_id = auth.uid())
  )
  with check (
    exists (select 1 from public.courses c where c.id = student_groups.course_id and c.teacher_id = auth.uid())
  );

create policy "student_groups_student_admin_select" on public.student_groups
  for select using (
    exists (
      select 1 from public.course_enrollments ce
      join public.students s on s.id = ce.student_id
      where ce.course_id = student_groups.course_id and s.user_id = auth.uid()
    )
    or public.is_admin()
  );

-- Questions: teacher manages; students can ONLY read questions from completed CA sessions (SEC-18, SEC-21)
create policy "questions_teacher_all" on public.questions
  for all using (
    exists (select 1 from public.courses c where c.id = questions.course_id and c.teacher_id = auth.uid())
  )
  with check (
    exists (select 1 from public.courses c where c.id = questions.course_id and c.teacher_id = auth.uid())
  );

create policy "questions_student_completed_select" on public.questions
  for select using (
    public.is_admin()
    or exists (
      select 1 from public.ca_sessions cs
      join public.course_enrollments ce on ce.course_id = cs.course_id
      join public.students s on s.id = ce.student_id
      where cs.course_id = questions.course_id
        and cs.state = 'completed'
        and questions.id = any(cs.question_ids)
        and s.user_id = auth.uid()
    )
  );

-- CA sessions: teacher manages; enrolled students & admins read
create policy "ca_sessions_teacher_all" on public.ca_sessions
  for all using (
    exists (select 1 from public.courses c where c.id = ca_sessions.course_id and c.teacher_id = auth.uid())
  )
  with check (
    exists (select 1 from public.courses c where c.id = ca_sessions.course_id and c.teacher_id = auth.uid())
  );

create policy "ca_sessions_student_admin_select" on public.ca_sessions
  for select using (
    exists (
      select 1 from public.course_enrollments ce
      join public.students s on s.id = ce.student_id
      where ce.course_id = ca_sessions.course_id and s.user_id = auth.uid()
    )
    or public.is_admin()
  );

-- CA participants: teacher manages; student reads/inserts own row
create policy "ca_participants_teacher_all" on public.ca_participants
  for all using (
    exists (
      select 1 from public.ca_sessions cs
      join public.courses c on c.id = cs.course_id
      where cs.id = ca_participants.session_id and c.teacher_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1 from public.ca_sessions cs
      join public.courses c on c.id = cs.course_id
      where cs.id = ca_participants.session_id and c.teacher_id = auth.uid()
    )
  );

create policy "ca_participants_student_own" on public.ca_participants
  for select using (
    exists (select 1 from public.students s where s.id = ca_participants.student_id and s.user_id = auth.uid())
    or public.is_admin()
  );

-- CA responses: teacher reads all in course; student inserts/reads ONLY own responses (SEC-18)
create policy "ca_responses_teacher_all" on public.ca_responses
  for all using (
    exists (
      select 1 from public.ca_sessions cs
      join public.courses c on c.id = cs.course_id
      where cs.id = ca_responses.session_id and c.teacher_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1 from public.ca_sessions cs
      join public.courses c on c.id = cs.course_id
      where cs.id = ca_responses.session_id and c.teacher_id = auth.uid()
    )
  );

create policy "ca_responses_student_own" on public.ca_responses
  for select using (
    exists (select 1 from public.students s where s.id = ca_responses.student_id and s.user_id = auth.uid())
    or public.is_admin()
  );
