-- Online tests, stage 3: taking the exam, the monitoring policy and the teacher's results.
-- The camera and microphone are analysed on the student's device; only EVENTS (a short cause and a time) reach the server.
-- No picture, video or sound is stored. The server owns the clock, the answers and the warning -> pause -> block ladder.
-- Needs 019, 082, 083.

create table if not exists public.online_test_attempts (
  id uuid primary key default gen_random_uuid(),
  test_id uuid not null references public.online_tests(id) on delete restrict,
  student_id uuid not null references public.students(id) on delete cascade,
  started_at timestamptz not null default now(),
  deadline_at timestamptz not null,
  state text not null default 'in_progress' check (state in ('in_progress', 'paused', 'submitted', 'blocked')),
  level smallint not null default 0 check (level between 0 and 3),
  pause_until timestamptz,
  counts jsonb not null default '{}'::jsonb,
  order_seed text not null default md5(random()::text),
  submitted_at timestamptz,
  objective_marks numeric not null default 0,
  descriptive_marks numeric,
  unique (test_id, student_id)
);
create table if not exists public.online_test_answers (
  attempt_id uuid not null references public.online_test_attempts(id) on delete cascade,
  question_id uuid not null references public.online_test_questions(id) on delete cascade,
  answer_index smallint check (answer_index between 0 and 3),
  answer_text text check (char_length(answer_text) <= 20000),
  answered_at timestamptz not null default now(),
  marks_awarded numeric,
  primary key (attempt_id, question_id)
);
create table if not exists public.online_test_events (
  id uuid primary key default gen_random_uuid(),
  attempt_id uuid not null references public.online_test_attempts(id) on delete cascade,
  at timestamptz not null default now(),
  kind text not null check (kind in ('head_out', 'object', 'voice', 'window_left', 'device_lost', 'gaze_away', 'paste', 'started', 'resumed', 'submitted')),
  detail text not null default '' check (char_length(detail) <= 200),
  action text not null default 'counted' check (action in ('counted', 'warn', 'pause', 'block', 'info'))
);
create index if not exists online_test_events_attempt on public.online_test_events (attempt_id, at);
alter table public.online_test_attempts enable row level security;
alter table public.online_test_answers enable row level security;
alter table public.online_test_events enable row level security;
revoke all on public.online_test_attempts from anon, authenticated;
revoke all on public.online_test_answers from anon, authenticated;
revoke all on public.online_test_events from anon, authenticated;

-- A test with attempts cannot be taken back to draft or deleted.
create or replace function public.ot_no_change_after_attempts() returns trigger language plpgsql as $$
begin
  if exists (select 1 from public.online_test_attempts where test_id = old.id) and new.state = 'draft' and old.state <> 'draft' then
    raise exception 'has_attempts';
  end if;
  return new;
end $$;
drop trigger if exists ot_no_change_after_attempts on public.online_tests;
create trigger ot_no_change_after_attempts before update of state on public.online_tests for each row execute function public.ot_no_change_after_attempts();

create or replace function public.ot_delete(p_id uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare v_course uuid; v_state text;
begin
  select course_id, state into v_course, v_state from public.online_tests where id = p_id;
  if v_course is null or not public.ot_owns_course(v_course) then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  if v_state = 'published' then return jsonb_build_object('ok', false, 'error', 'published'); end if;
  if exists (select 1 from public.online_test_attempts where test_id = p_id) then return jsonb_build_object('ok', false, 'error', 'has_attempts'); end if;
  delete from public.online_tests where id = p_id;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.ot_delete(uuid) from public, anon;
grant execute on function public.ot_delete(uuid) to authenticated;

-- ---- the policy -----------------------------------------------------------------------------------------------
-- How many events of one cause make one violation: head out of the frame 5, an object or another face 3, a second loud voice 1, looking away from the screen 6 times, pasting 3 times,
-- leaving the exam window 1, a camera or microphone that stops 1. A violation is a warning; the next is a 15-minute pause;
-- the one after the pause blocks the test and locks the marks. Counters start again after each step.
create or replace function public.ot_threshold(p_kind text) returns integer language sql immutable as $$
  select case p_kind when 'head_out' then 5 when 'object' then 3 when 'gaze_away' then 6 when 'paste' then 3 else 1 end
$$;

-- Finish an attempt: mark the objective questions and fix the state. Descriptive answers wait for the teacher.
create or replace function public.ot_finalize(p_attempt uuid, p_state text) returns void language plpgsql security definer set search_path = public as $$
declare t uuid;
begin
  select test_id into t from public.online_test_attempts where id = p_attempt;
  update public.online_test_answers a set marks_awarded = case when q.correct_index is not null and a.answer_index = q.correct_index then q.marks else 0 end
    from public.online_test_questions q where q.id = a.question_id and a.attempt_id = p_attempt and q.kind = 'objective';
  update public.online_test_attempts set state = p_state, submitted_at = now(), pause_until = null,
    objective_marks = coalesce((select sum(a.marks_awarded) from public.online_test_answers a join public.online_test_questions q on q.id = a.question_id where a.attempt_id = p_attempt and q.kind = 'objective'), 0)
    where id = p_attempt;
  insert into public.online_test_events (attempt_id, kind, detail, action) values (p_attempt, 'submitted', p_state, 'info');
end $$;
revoke all on function public.ot_finalize(uuid, text) from public, anon, authenticated;

-- Apply the clock: a pause that has run out resumes; a deadline that has passed submits.
create or replace function public.ot_tick(p_attempt uuid) returns public.online_test_attempts language plpgsql security definer set search_path = public as $$
declare a public.online_test_attempts; t public.online_tests; lost interval;
begin
  select * into a from public.online_test_attempts where id = p_attempt for update;
  if a.id is null or a.state in ('submitted', 'blocked') then return a; end if;
  select * into t from public.online_tests where id = a.test_id;
  if a.state = 'paused' and now() >= a.pause_until then
    lost := interval '15 minutes';
    update public.online_test_attempts set state = 'in_progress', pause_until = null, deadline_at = least(deadline_at + lost, coalesce(t.end_at, deadline_at + lost)) where id = p_attempt;
    insert into public.online_test_events (attempt_id, kind, detail, action) values (p_attempt, 'resumed', 'after pause', 'info');
  end if;
  select * into a from public.online_test_attempts where id = p_attempt;
  if a.state = 'in_progress' and now() >= a.deadline_at then
    perform public.ot_finalize(p_attempt, 'submitted');
    select * into a from public.online_test_attempts where id = p_attempt;
  end if;
  return a;
end $$;
revoke all on function public.ot_tick(uuid) from public, anon, authenticated;

create or replace function public.ot_view(p_attempt uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('now', now(), 'state', a.state, 'level', a.level, 'deadlineAt', a.deadline_at, 'pauseUntil', a.pause_until,
    'answered', coalesce((select jsonb_agg(x.question_id) from public.online_test_answers x where x.attempt_id = a.id), '[]'::jsonb))
  from public.online_test_attempts a where a.id = p_attempt
$$;
revoke all on function public.ot_view(uuid) from public, anon, authenticated;

-- The student's own attempt, or null.
create or replace function public.ot_mine(p_attempt uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.online_test_attempts a join public.students s on s.id = a.student_id where a.id = p_attempt and s.user_id = auth.uid())
$$;
revoke all on function public.ot_mine(uuid) from public, anon, authenticated;

-- ---- the student's exam ---------------------------------------------------------------------------------------
-- Start (or come back to) the attempt. Questions come without answers, in a fixed order for this student.
create or replace function public.ot_begin(p_test uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare t public.online_tests; v_student uuid; a public.online_test_attempts; mins integer;
begin
  select * into t from public.online_tests where id = p_test and state = 'published';
  if t.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  v_student := public.my_student_in_course(t.course_id);
  if auth.uid() is null or v_student is null then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  select * into a from public.online_test_attempts where test_id = p_test and student_id = v_student;
  if a.id is null then
    if public.ot_student_status(p_test) <> 'open' then return jsonb_build_object('ok', false, 'error', 'not_open'); end if;
    mins := public.ot_minutes(p_test);
    insert into public.online_test_attempts (test_id, student_id, deadline_at)
      values (p_test, v_student, least(now() + make_interval(mins => greatest(mins, 1)), coalesce(t.end_at, now() + make_interval(mins => greatest(mins, 1)))))
      returning * into a;
    insert into public.online_test_events (attempt_id, kind, action) values (a.id, 'started', 'info');
  else
    a := public.ot_tick(a.id);
  end if;
  return jsonb_build_object('ok', true, 'attemptId', a.id, 'title', t.title, 'view', public.ot_view(a.id),
    'questions', case when a.state in ('submitted', 'blocked') then '[]'::jsonb else coalesce((
      select jsonb_agg(jsonb_build_object('id', q.id, 'kind', q.kind, 'text', q.text, 'options', case when q.kind = 'objective' then q.options end, 'marks', q.marks,
        'timeSec', case when t.timing = 'per_question' then coalesce(q.time_sec, t.per_question_sec) end)
        order by case when t.shuffle then md5(a.order_seed || q.id::text) else lpad(q.position::text, 6, '0') end)
      from public.online_test_questions q where q.test_id = p_test), '[]'::jsonb) end);
end $$;

create or replace function public.ot_state(p_attempt uuid) returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.ot_mine(p_attempt) then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  perform public.ot_tick(p_attempt);
  return jsonb_build_object('ok', true, 'view', public.ot_view(p_attempt));
end $$;

create or replace function public.ot_answer(p_attempt uuid, p_question uuid, p_index integer, p_text text) returns jsonb language plpgsql security definer set search_path = public as $$
declare a public.online_test_attempts; q public.online_test_questions;
begin
  if not public.ot_mine(p_attempt) then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  a := public.ot_tick(p_attempt);
  if a.state <> 'in_progress' then return jsonb_build_object('ok', false, 'error', 'not_running', 'view', public.ot_view(p_attempt)); end if;
  select * into q from public.online_test_questions where id = p_question and test_id = a.test_id;
  if q.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if q.kind = 'objective' and (p_index is null or p_index not between 0 and 3) and p_index is not null then return jsonb_build_object('ok', false, 'error', 'answer'); end if;
  insert into public.online_test_answers (attempt_id, question_id, answer_index, answer_text)
    values (p_attempt, p_question, case when q.kind = 'objective' then p_index end, case when q.kind = 'descriptive' then left(coalesce(p_text, ''), 20000) end)
    on conflict (attempt_id, question_id) do nothing;
  return jsonb_build_object('ok', true, 'view', public.ot_view(p_attempt));
end $$;

create or replace function public.ot_finish(p_attempt uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare a public.online_test_attempts;
begin
  if not public.ot_mine(p_attempt) then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  a := public.ot_tick(p_attempt);
  if a.state in ('in_progress', 'paused') then perform public.ot_finalize(p_attempt, 'submitted'); end if;
  return jsonb_build_object('ok', true, 'view', public.ot_view(p_attempt));
end $$;

-- One monitoring event from the student's device. The server counts and decides.
create or replace function public.ot_event(p_attempt uuid, p_kind text, p_detail text) returns jsonb language plpgsql security definer set search_path = public as $$
declare a public.online_test_attempts; n integer; act text := 'counted';
begin
  if not public.ot_mine(p_attempt) then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  if p_kind not in ('head_out', 'object', 'voice', 'window_left', 'device_lost', 'gaze_away', 'paste') then return jsonb_build_object('ok', false, 'error', 'kind'); end if;
  a := public.ot_tick(p_attempt);
  if a.state <> 'in_progress' then return jsonb_build_object('ok', true, 'action', 'none', 'view', public.ot_view(p_attempt)); end if;
  n := coalesce((a.counts ->> p_kind)::int, 0) + 1;
  if n < public.ot_threshold(p_kind) then
    update public.online_test_attempts set counts = jsonb_set(counts, array[p_kind], to_jsonb(n)) where id = p_attempt;
  elsif a.level = 0 then
    act := 'warn';
    update public.online_test_attempts set counts = '{}', level = 1 where id = p_attempt;
  elsif a.level = 1 then
    act := 'pause';
    update public.online_test_attempts set counts = '{}', level = 2, state = 'paused', pause_until = now() + interval '15 minutes' where id = p_attempt;
  else
    act := 'block';
  end if;
  insert into public.online_test_events (attempt_id, kind, detail, action) values (p_attempt, p_kind, left(coalesce(p_detail, ''), 200), act);
  if act = 'block' then perform public.ot_finalize(p_attempt, 'blocked'); end if;
  return jsonb_build_object('ok', true, 'action', case when act = 'counted' then 'none' else act end, 'cause', p_kind, 'view', public.ot_view(p_attempt));
end $$;

revoke all on function public.ot_threshold(text) from public, anon;
revoke all on function public.ot_begin(uuid), public.ot_state(uuid), public.ot_answer(uuid, uuid, integer, text), public.ot_finish(uuid), public.ot_event(uuid, text, text) from public, anon;
grant execute on function public.ot_begin(uuid), public.ot_state(uuid), public.ot_answer(uuid, uuid, integer, text), public.ot_finish(uuid), public.ot_event(uuid, text, text) to authenticated;

-- ---- the teacher's results ------------------------------------------------------------------------------------
create or replace function public.ot_results(p_test uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare t public.online_tests;
begin
  select * into t from public.online_tests where id = p_test;
  if t.id is null or not public.ot_owns_course(t.course_id) then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  return jsonb_build_object('ok', true, 'totalMarks', coalesce((select sum(marks) from public.online_test_questions where test_id = p_test), 0),
    'rows', coalesce((select jsonb_agg(r order by r ->> 'roll') from (
      select jsonb_build_object('attemptId', a.id, 'name', s.name, 'roll', s.institute_roll_no, 'state', coalesce(a.state, 'not_started'),
        'objective', a.objective_marks, 'descriptive', a.descriptive_marks, 'level', a.level,
        'events', (select count(*) from public.online_test_events e where e.attempt_id = a.id and e.action in ('warn', 'pause', 'block')),
        'ungraded', (select count(*) from public.online_test_answers x join public.online_test_questions q on q.id = x.question_id where x.attempt_id = a.id and q.kind = 'descriptive' and x.marks_awarded is null)) as r
      from public.course_enrollments ce join public.students s on s.id = ce.student_id
      left join public.online_test_attempts a on a.student_id = s.id and a.test_id = p_test where ce.course_id = t.course_id) z), '[]'::jsonb));
end $$;

create or replace function public.ot_attempt_detail(p_attempt uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare a public.online_test_attempts; t public.online_tests;
begin
  select * into a from public.online_test_attempts where id = p_attempt;
  select * into t from public.online_tests where id = a.test_id;
  if a.id is null or not public.ot_owns_course(t.course_id) then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  return jsonb_build_object('ok', true, 'state', a.state, 'objective', a.objective_marks, 'descriptive', a.descriptive_marks,
    'answers', coalesce((select jsonb_agg(jsonb_build_object('questionId', q.id, 'position', q.position, 'kind', q.kind, 'text', q.text, 'options', q.options, 'correct', q.correct_index,
        'modelAnswer', q.model_answer, 'marks', q.marks, 'answerIndex', x.answer_index, 'answerText', x.answer_text, 'awarded', x.marks_awarded) order by q.position)
      from public.online_test_questions q left join public.online_test_answers x on x.question_id = q.id and x.attempt_id = p_attempt where q.test_id = a.test_id), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(jsonb_build_object('at', e.at, 'kind', e.kind, 'detail', e.detail, 'action', e.action) order by e.at) from public.online_test_events e where e.attempt_id = p_attempt), '[]'::jsonb));
end $$;

create or replace function public.ot_grade(p_attempt uuid, p_question uuid, p_marks numeric) returns jsonb language plpgsql security definer set search_path = public as $$
declare a public.online_test_attempts; t public.online_tests; q public.online_test_questions;
begin
  select * into a from public.online_test_attempts where id = p_attempt;
  select * into t from public.online_tests where id = a.test_id;
  if a.id is null or not public.ot_owns_course(t.course_id) then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  if a.state not in ('submitted', 'blocked') then return jsonb_build_object('ok', false, 'error', 'running'); end if;
  select * into q from public.online_test_questions where id = p_question and test_id = a.test_id and kind = 'descriptive';
  if q.id is null or p_marks is null or p_marks < 0 or p_marks > q.marks then return jsonb_build_object('ok', false, 'error', 'marks'); end if;
  update public.online_test_answers set marks_awarded = p_marks where attempt_id = p_attempt and question_id = p_question;
  if not found then return jsonb_build_object('ok', false, 'error', 'no_answer'); end if;
  update public.online_test_attempts set descriptive_marks = (select sum(x.marks_awarded) from public.online_test_answers x join public.online_test_questions z on z.id = x.question_id
    where x.attempt_id = p_attempt and z.kind = 'descriptive') where id = p_attempt;
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.ot_results(uuid), public.ot_attempt_detail(uuid), public.ot_grade(uuid, uuid, numeric) from public, anon;
grant execute on function public.ot_results(uuid), public.ot_attempt_detail(uuid), public.ot_grade(uuid, uuid, numeric) to authenticated;
