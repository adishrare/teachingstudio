-- The Teaching Studio – HITK Pilot Edition
-- Migration 005: role security, sign-up rules, missing columns and server-side Continuous Assessment.
--
-- 1. Closes a privilege-escalation hole: until now any signed-in user could change
--    profiles.role to 'institute_admin' (profiles_update_own allowed every column).
-- 2. Creates profiles automatically at sign-up, with the role taken from role_grants
--    (default: student). Only institute admins can grant roles.
-- 3. Adds the columns the app needs but the earlier migrations lacked.
-- 4. Moves Continuous Assessment trust to the server: the QR signing secret lives in a
--    table no client can read (SEC-20), and students join, read the live question and
--    answer only through SECURITY DEFINER functions that check enrolment, token, timing
--    and device (CA-25, CA-30, CA-32, CA-53, SEC-21). Answer keys never reach students.
--
-- Safe to run once on a project that already has migrations 001–004.

-- pgcrypto lives in the "extensions" schema on Supabase; include it in search paths.

-- ============================================================================
-- A. Role helpers and role grants
-- ============================================================================
create or replace function public.is_institute_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'institute_admin');
$$;

create or replace function public.can_teach()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role in ('teacher', 'dept_admin', 'nba_coordinator', 'institute_admin')
  );
$$;

create table if not exists public.role_grants (
  email text primary key check (email = lower(email)),
  role public.app_role not null,
  granted_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
alter table public.role_grants enable row level security;

drop policy if exists "role_grants_admin_all" on public.role_grants;
create policy "role_grants_admin_all" on public.role_grants
  for all using (public.is_institute_admin()) with check (public.is_institute_admin());

drop policy if exists "role_grants_self_select" on public.role_grants;
create policy "role_grants_self_select" on public.role_grants
  for select using (email = (select lower(email) from public.profiles where id = auth.uid()));

-- Institute-wide settings (allowed email domains; affiliating University, GA-23)
create table if not exists public.app_settings (
  key text primary key,
  value jsonb not null,
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.app_settings enable row level security;

drop policy if exists "app_settings_read" on public.app_settings;
create policy "app_settings_read" on public.app_settings
  for select using (auth.uid() is not null);

drop policy if exists "app_settings_admin_write" on public.app_settings;
create policy "app_settings_admin_write" on public.app_settings
  for all using (public.is_institute_admin()) with check (public.is_institute_admin());

insert into public.app_settings (key, value) values
  ('allowed_email_domains', '[]'::jsonb),
  ('university', '{"name": "", "shortName": "", "autonomous": false}'::jsonb)
on conflict (key) do nothing;

-- ============================================================================
-- B. Profiles: created at sign-up; role can only be changed by an institute admin
-- ============================================================================
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_domains jsonb;
  v_domain text := lower(split_part(new.email, '@', 2));
  v_role public.app_role;
begin
  select value into v_domains from public.app_settings where key = 'allowed_email_domains';
  if v_domains is not null and jsonb_array_length(v_domains) > 0
     and not exists (select 1 from jsonb_array_elements_text(v_domains) d where lower(d) = v_domain) then
    raise exception 'Sign-up is limited to institute email addresses.' using errcode = '42501';
  end if;

  select role into v_role from public.role_grants where email = lower(new.email);

  insert into public.profiles (id, email, role, full_name)
  values (
    new.id,
    lower(new.email),
    coalesce(v_role, 'student'),
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', '')
  )
  on conflict (id) do nothing;

  -- Link student records that teachers created with this email (3.7)
  update public.students set user_id = new.id
  where lower(email) = lower(new.email) and user_id is null;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Backfill: users who signed in before this migration and have no profile become students;
-- an institute admin can then grant roles (see docs/SUPABASE_SETUP.md).
insert into public.profiles (id, email, role)
select u.id, lower(u.email), coalesce(g.role, 'student')
from auth.users u
left join public.role_grants g on g.email = lower(u.email)
where not exists (select 1 from public.profiles p where p.id = u.id);

create or replace function public.protect_profile_columns()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- Calls without a signed-in user (sign-up trigger, migrations, service role) are trusted.
  if auth.uid() is null then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if not public.is_institute_admin() then
      new.role := coalesce((select role from public.role_grants where email = lower(new.email)), 'student');
    end if;
    return new;
  end if;
  if new.role is distinct from old.role and not public.is_institute_admin() then
    raise exception 'Only an institute admin can change roles.' using errcode = '42501';
  end if;
  if new.email is distinct from old.email and not public.is_institute_admin() then
    raise exception 'Email cannot be changed here.' using errcode = '42501';
  end if;
  if new.id is distinct from old.id then
    raise exception 'Profile id cannot be changed.' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_protect_columns on public.profiles;
create trigger profiles_protect_columns
  before insert or update on public.profiles
  for each row execute function public.protect_profile_columns();

-- Profiles are now created by the trigger, so users no longer insert their own.
drop policy if exists "profiles_insert_own" on public.profiles;

drop policy if exists "profiles_admin_update" on public.profiles;
create policy "profiles_admin_update" on public.profiles
  for update using (public.is_institute_admin()) with check (public.is_institute_admin());

-- Teaching tables may only be written by teaching roles, not by students.
drop policy if exists "academic_years_owner_all" on public.academic_years;
create policy "academic_years_owner_all" on public.academic_years
  for all using (teacher_id = auth.uid()) with check (teacher_id = auth.uid() and public.can_teach());

drop policy if exists "semesters_owner_all" on public.semesters;
create policy "semesters_owner_all" on public.semesters
  for all using (teacher_id = auth.uid()) with check (teacher_id = auth.uid() and public.can_teach());

drop policy if exists "courses_teacher_all" on public.courses;
create policy "courses_teacher_all" on public.courses
  for all using (teacher_id = auth.uid()) with check (teacher_id = auth.uid() and public.can_teach());

drop policy if exists "students_teacher_all" on public.students;
create policy "students_teacher_all" on public.students
  for all using (created_by = auth.uid()) with check (created_by = auth.uid() and public.can_teach());


-- Fix: the courses and course_enrollments policies of migration 001 referred to each other
-- ("infinite recursion detected in policy for relation courses"). These helpers run with
-- definer rights, so a policy can check ownership or enrolment without re-entering RLS.
create or replace function public.is_course_teacher(p_course uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.courses where id = p_course and teacher_id = auth.uid());
$$;

create or replace function public.is_course_student(p_course uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.course_enrollments ce
    join public.students s on s.id = ce.student_id
    where ce.course_id = p_course and s.user_id = auth.uid()
  );
$$;

drop policy if exists "courses_enrolled_student_select" on public.courses;
create policy "courses_enrolled_student_select" on public.courses
  for select using (public.is_course_student(id) or public.is_admin());

drop policy if exists "enrollments_teacher_all" on public.course_enrollments;
create policy "enrollments_teacher_all" on public.course_enrollments
  for all using (public.is_course_teacher(course_id)) with check (public.is_course_teacher(course_id));

create or replace function public.is_my_student_record(p_student uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.students where id = p_student and user_id = auth.uid());
$$;

create or replace function public.teaches_student(p_student uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.course_enrollments ce
    join public.courses c on c.id = ce.course_id
    where ce.student_id = p_student and c.teacher_id = auth.uid()
  );
$$;

drop policy if exists "enrollments_student_select" on public.course_enrollments;
create policy "enrollments_student_select" on public.course_enrollments
  for select using (public.is_my_student_record(student_id));

-- Teachers may read the students enrolled in their courses (e.g. a student first added by a colleague).
drop policy if exists "students_course_teacher_select" on public.students;
create policy "students_course_teacher_select" on public.students
  for select using (public.teaches_student(id));

-- Link a student record to an existing account when a teacher adds it (3.7)
create or replace function public.link_student_account()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.user_id is null or (tg_op = 'UPDATE' and new.email is distinct from old.email) then
    new.user_id := (select id from public.profiles where lower(email) = lower(new.email) limit 1);
  end if;
  return new;
end;
$$;

drop trigger if exists students_link_account on public.students;
create trigger students_link_account
  before insert or update of email on public.students
  for each row execute function public.link_student_account();

-- ============================================================================
-- C. Columns the app needs
-- ============================================================================
alter table public.ca_sessions add column if not exists title text not null default '';
alter table public.ca_sessions add column if not exists session_date date not null default current_date;
alter table public.ca_sessions add column if not exists current_question_index integer not null default 0;
alter table public.ca_sessions add column if not exists question_opened_at timestamptz;
alter table public.ca_sessions add column if not exists question_ends_at timestamptz;

alter table public.assignments add column if not exists allow_late boolean not null default false;
alter table public.assignments add column if not exists delivery_type text not null default 'all';
do $$ begin
  alter table public.assignments add constraint assignments_delivery_type_check
    check (delivery_type in ('all', 'selected', 'attendance_min'));
exception when duplicate_object then null;
end $$;

-- ============================================================================
-- D. Continuous Assessment on the server
-- ============================================================================
create table if not exists public.ca_secrets (
  session_id uuid primary key references public.ca_sessions(id) on delete cascade,
  secret bytea not null
);
alter table public.ca_secrets enable row level security;
-- No policies: clients can never read or write this table.
revoke all on public.ca_secrets from anon, authenticated;

create or replace function public.ca_create_secret()
returns trigger language plpgsql security definer set search_path = public, extensions as $$
begin
  insert into public.ca_secrets (session_id, secret) values (new.id, gen_random_bytes(32))
  on conflict (session_id) do nothing;
  return new;
end;
$$;

drop trigger if exists ca_sessions_secret on public.ca_sessions;
create trigger ca_sessions_secret
  after insert on public.ca_sessions
  for each row execute function public.ca_create_secret();

insert into public.ca_secrets (session_id, secret)
select id, gen_random_bytes(32) from public.ca_sessions
on conflict (session_id) do nothing;

-- Server clock for question timing (CA-53): opening a question stamps its start and end.
create or replace function public.ca_session_timing()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_qid uuid;
  v_time integer;
begin
  if new.state = 'question_open'
     and (old.state is distinct from 'question_open'
          or new.current_question_index is distinct from old.current_question_index) then
    v_qid := new.question_ids[new.current_question_index + 1];
    select time_sec into v_time from public.questions where id = v_qid;
    new.question_opened_at := now();
    new.question_ends_at := now() + make_interval(secs => coalesce(v_time, new.default_time_sec));
  elsif new.state = 'question_closed' and old.state = 'question_open' then
    new.question_ends_at := least(coalesce(new.question_ends_at, now()), now());
  end if;
  if new.state in ('lecture_running', 'waiting_room', 'question_open') and new.started_at is null then
    new.started_at := now();
  end if;
  if new.state in ('completed', 'cancelled') and new.ended_at is null then
    new.ended_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists ca_sessions_timing on public.ca_sessions;
create trigger ca_sessions_timing
  before update on public.ca_sessions
  for each row execute function public.ca_session_timing();

-- Internal helpers (not callable by clients)
create or replace function public.ca_token_for(p_session uuid, p_qidx integer, p_slot bigint)
returns text language sql stable security definer set search_path = public, extensions as $$
  select substr(encode(hmac(convert_to(p_session::text || '|' || p_qidx || '|' || p_slot, 'UTF8'), s.secret, 'sha256'), 'hex'), 1, 24)
  from public.ca_secrets s where s.session_id = p_session;
$$;
revoke all on function public.ca_token_for(uuid, integer, bigint) from public, anon, authenticated;

create or replace function public.ca_slot_now(p_rotation integer)
returns bigint language sql stable as $$
  select floor(extract(epoch from clock_timestamp()) / greatest(p_rotation, 1))::bigint;
$$;

create or replace function public.ca_token_valid(p_session uuid, p_qidx integer, p_token text, p_rotation integer)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare
  v_slot bigint := public.ca_slot_now(p_rotation);
begin
  if p_token is null or length(p_token) <> 24 then
    return false;
  end if;
  return p_token = public.ca_token_for(p_session, p_qidx, v_slot)
      or p_token = public.ca_token_for(p_session, p_qidx, v_slot - 1);
end;
$$;
revoke all on function public.ca_token_valid(uuid, integer, text, integer) from public, anon, authenticated;

-- The signed-in student's record in the session's course, or null.
create or replace function public.ca_my_student_id(p_session uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select s.id
  from public.ca_sessions cs
  join public.course_enrollments ce on ce.course_id = cs.course_id
  join public.students s on s.id = ce.student_id
  where cs.id = p_session and s.user_id = auth.uid()
  limit 1;
$$;
revoke all on function public.ca_my_student_id(uuid) from public, anon;

-- Teacher: current QR token for the projector (CA-25)
create or replace function public.ca_current_token(p_session uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v public.ca_sessions;
  v_slot bigint;
  v_now double precision := extract(epoch from clock_timestamp());
begin
  select cs.* into v from public.ca_sessions cs
  join public.courses c on c.id = cs.course_id
  where cs.id = p_session and c.teacher_id = auth.uid();
  if not found then
    raise exception 'Not your session.' using errcode = '42501';
  end if;
  v_slot := public.ca_slot_now(v.qr_rotation_sec);
  return jsonb_build_object(
    'token', public.ca_token_for(v.id, v.current_question_index, v_slot),
    'questionIndex', v.current_question_index,
    'expiresInMs', ((v_slot + 1) * v.qr_rotation_sec - v_now) * 1000
  );
end;
$$;

-- Student: join a session by scanning the projector QR (CA-30, device binding)
create or replace function public.ca_join(p_session uuid, p_token text, p_device text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v public.ca_sessions;
  v_student uuid := public.ca_my_student_id(p_session);
  v_part public.ca_participants;
begin
  if v_student is null then
    return jsonb_build_object('ok', false, 'error', 'not_enrolled');
  end if;
  select * into v from public.ca_sessions where id = p_session;
  if v.state not in ('waiting_room', 'question_open', 'question_closed', 'lecture_running', 'paused') then
    return jsonb_build_object('ok', false, 'error', 'session_not_running');
  end if;
  if not public.ca_token_valid(p_session, v.current_question_index, p_token, v.qr_rotation_sec) then
    return jsonb_build_object('ok', false, 'error', 'invalid_token');
  end if;
  if p_device is null or length(p_device) < 8 or length(p_device) > 100 then
    return jsonb_build_object('ok', false, 'error', 'invalid_device');
  end if;

  select * into v_part from public.ca_participants where session_id = p_session and student_id = v_student;
  if found then
    if v_part.device_id <> p_device then
      return jsonb_build_object('ok', false, 'error', 'other_device');
    end if;
  else
    if exists (select 1 from public.ca_participants where session_id = p_session and device_id = p_device) then
      return jsonb_build_object('ok', false, 'error', 'device_in_use');
    end if;
    insert into public.ca_participants (session_id, student_id, device_id)
    values (p_session, v_student, p_device)
    returning * into v_part;
  end if;
  return jsonb_build_object('ok', true, 'studentId', v_student,
    'locked', v_part.locked_at is not null and v_part.reinstated_by is null);
end;
$$;

-- Student: what is on screen now. Never includes the correct answer (SEC-21).
create or replace function public.ca_live_state(p_session uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v public.ca_sessions;
  v_student uuid := public.ca_my_student_id(p_session);
  v_part public.ca_participants;
  q public.questions;
  v_answered boolean := false;
begin
  if v_student is null then
    return jsonb_build_object('ok', false, 'error', 'not_enrolled');
  end if;
  select * into v from public.ca_sessions where id = p_session;
  select * into v_part from public.ca_participants where session_id = p_session and student_id = v_student;
  if v.state = 'question_open' then
    select * into q from public.questions where id = v.question_ids[v.current_question_index + 1];
    v_answered := exists (select 1 from public.ca_responses
      where session_id = p_session and question_id = q.id and student_id = v_student);
  end if;
  return jsonb_build_object(
    'ok', true,
    'state', v.state,
    'title', v.title,
    'questionIndex', v.current_question_index,
    'questionCount', coalesce(array_length(v.question_ids, 1), 0),
    'joined', v_part.id is not null,
    'locked', v_part.locked_at is not null and v_part.reinstated_by is null,
    'answered', v_answered,
    'serverNow', (extract(epoch from clock_timestamp()) * 1000)::bigint,
    'endsAt', case when v.question_ends_at is null then null else (extract(epoch from v.question_ends_at) * 1000)::bigint end,
    'question', case when v.state = 'question_open' and q.id is not null then
      jsonb_build_object('id', q.id, 'text', q.text, 'options', q.options, 'marks', q.marks, 'timeSec', q.time_sec)
      else null end
  );
end;
$$;

-- Student: submit an answer. Correctness and response time are decided here (CA-33, CA-53, SEC-21).
create or replace function public.ca_submit(
  p_session uuid, p_question uuid, p_option integer, p_token text, p_nonce text, p_response_ms integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v public.ca_sessions;
  v_student uuid := public.ca_my_student_id(p_session);
  v_part public.ca_participants;
  q public.questions;
  v_elapsed integer;
  v_time integer;
  v_source text := 'device';
  v_correct boolean;
  v_marks numeric;
begin
  if v_student is null then
    return jsonb_build_object('ok', false, 'error', 'not_enrolled');
  end if;
  select * into v from public.ca_sessions where id = p_session for update;
  select * into v_part from public.ca_participants where session_id = p_session and student_id = v_student;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_joined');
  end if;
  if v_part.locked_at is not null and v_part.reinstated_by is null then
    return jsonb_build_object('ok', false, 'error', 'locked');
  end if;
  if v.state <> 'question_open' or v.question_ids[v.current_question_index + 1] is distinct from p_question then
    return jsonb_build_object('ok', false, 'error', 'question_closed');
  end if;
  if clock_timestamp() > v.question_ends_at + interval '2 seconds' then
    return jsonb_build_object('ok', false, 'error', 'time_up');
  end if;
  if not public.ca_token_valid(p_session, v.current_question_index, p_token, v.qr_rotation_sec) then
    return jsonb_build_object('ok', false, 'error', 'invalid_token');
  end if;
  if p_option is not null and (p_option < 0 or p_option > 3) then
    return jsonb_build_object('ok', false, 'error', 'invalid_option');
  end if;
  if p_nonce is null or length(p_nonce) < 8 or length(p_nonce) > 100 then
    return jsonb_build_object('ok', false, 'error', 'invalid_nonce');
  end if;

  select * into q from public.questions where id = p_question;
  v_elapsed := greatest(0, (extract(epoch from (clock_timestamp() - v.question_opened_at)) * 1000)::integer);
  if p_response_ms is null or p_response_ms < 0 or p_response_ms > v_elapsed + 1500 then
    v_time := v_elapsed;
    v_source := 'estimated';
  else
    v_time := p_response_ms;
  end if;

  v_correct := p_option is not null and p_option = q.correct_index;
  v_marks := case when v_correct then q.marks
                  when p_option is not null and v.negative_marking then -0.25 * q.marks
                  else 0 end;

  begin
    insert into public.ca_responses (session_id, question_id, student_id, selected_option, is_correct,
      marks, no_response, response_time_ms, time_source, token_slot, nonce)
    values (p_session, p_question, v_student, p_option, v_correct, v_marks, p_option is null,
      v_time, v_source, public.ca_slot_now(v.qr_rotation_sec), p_nonce);
  exception when unique_violation then
    return jsonb_build_object('ok', false, 'error', 'already_answered');
  end;
  return jsonb_build_object('ok', true);
end;
$$;

-- Student device reports leaving the app during a question (CA-36 lock); teacher can reinstate.
create or replace function public.ca_lock_self(p_session uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_student uuid := public.ca_my_student_id(p_session);
  v_idx integer;
begin
  select current_question_index into v_idx from public.ca_sessions where id = p_session;
  update public.ca_participants
     set locked_at = coalesce(locked_at, now()), locked_at_question = coalesce(locked_at_question, v_idx),
         reinstated_by = null
   where session_id = p_session and student_id = v_student;
  return jsonb_build_object('ok', found);
end;
$$;

-- Students must not insert, update or delete participants or responses directly.
grant execute on function public.ca_current_token(uuid) to authenticated;
grant execute on function public.ca_join(uuid, text, text) to authenticated;
grant execute on function public.ca_live_state(uuid) to authenticated;
grant execute on function public.ca_submit(uuid, uuid, integer, text, text, integer) to authenticated;
grant execute on function public.ca_lock_self(uuid) to authenticated;
revoke execute on function public.ca_current_token(uuid) from anon;
revoke execute on function public.ca_join(uuid, text, text) from anon;
revoke execute on function public.ca_live_state(uuid) from anon;
revoke execute on function public.ca_submit(uuid, uuid, integer, text, text, integer) from anon;
revoke execute on function public.ca_lock_self(uuid) from anon;

-- Live updates for the teacher's screen (Supabase Realtime); polling remains the fallback (FL-4).
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin alter publication supabase_realtime add table public.ca_sessions; exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.ca_participants; exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.ca_responses; exception when duplicate_object then null; end;
  end if;
end $$;
