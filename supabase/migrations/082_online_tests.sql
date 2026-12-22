-- 082: Online tests, stage 1: the teacher builds and publishes a test (decided 2026-12-22).
-- A test belongs to one course of the teacher. Every question MUST carry a Bloom's level (1 to 6) and a Course Outcome of that same course: the database refuses
-- a question without both. A test is either open for a window (start and end time; the student has a total duration) or timed per question
-- (each question has its own seconds, or the test's default). Students reach the test only through functions added in stage 2; nothing here is readable by students.
-- Tables are closed: everything goes through the functions below. Nothing here is sent to any AI service.
create table if not exists public.online_tests (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  created_by uuid not null references public.profiles(id) on delete cascade,
  title text not null check (length(btrim(title)) between 3 and 120),
  instructions text not null default '' check (length(instructions) <= 2000),
  timing text not null default 'total' check (timing in ('total', 'per_question')),
  duration_min integer check (duration_min is null or duration_min between 1 and 600),
  per_question_sec integer check (per_question_sec is null or per_question_sec between 5 and 3600),
  start_at timestamptz,
  end_at timestamptz,
  shuffle boolean not null default false,
  state text not null default 'draft' check (state in ('draft', 'published', 'closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (start_at is null or end_at is null or end_at > start_at)
);
alter table public.online_tests enable row level security;
revoke all on public.online_tests from anon, authenticated;
create index if not exists online_tests_course_idx on public.online_tests (course_id, created_at desc);

create table if not exists public.online_test_questions (
  id uuid primary key default gen_random_uuid(),
  test_id uuid not null references public.online_tests(id) on delete cascade,
  position integer not null check (position >= 1),
  kind text not null check (kind in ('objective', 'descriptive')),
  text text not null check (length(btrim(text)) between 1 and 4000),
  options jsonb not null default '[]'::jsonb,
  correct_index integer check (correct_index is null or correct_index between 0 and 3),
  model_answer text not null default '' check (length(model_answer) <= 4000),
  marks numeric(5, 2) not null check (marks > 0 and marks <= 100),
  co_id uuid not null references public.course_outcomes(id) on delete restrict,
  bloom smallint not null check (bloom between 1 and 6),
  time_sec integer check (time_sec is null or time_sec between 5 and 7200),
  source text not null default 'typed' check (source in ('typed', 'upload', 'ai', 'bank')),
  created_at timestamptz not null default now(),
  unique (test_id, position),
  check ((kind = 'objective' and jsonb_typeof(options) = 'array' and jsonb_array_length(options) = 4 and correct_index is not null) or kind = 'descriptive')
);
alter table public.online_test_questions enable row level security;
revoke all on public.online_test_questions from anon, authenticated;

-- The teacher who teaches the course.
create or replace function public.ot_owns_course(p_course uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.courses c where c.id = p_course and c.teacher_id = auth.uid())
$$;
revoke all on function public.ot_owns_course(uuid) from public, anon;
grant execute on function public.ot_owns_course(uuid) to authenticated;

create or replace function public.ot_test_json(p_id uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', t.id, 'courseId', t.course_id, 'title', t.title, 'instructions', t.instructions, 'timing', t.timing, 'durationMin', t.duration_min,
    'perQuestionSec', t.per_question_sec, 'startAt', t.start_at, 'endAt', t.end_at, 'shuffle', t.shuffle, 'state', t.state, 'updatedAt', t.updated_at,
    'questionCount', (select count(*) from public.online_test_questions q where q.test_id = t.id),
    'totalMarks', coalesce((select sum(marks) from public.online_test_questions q where q.test_id = t.id), 0))
  from public.online_tests t where t.id = p_id
$$;
revoke all on function public.ot_test_json(uuid) from public, anon, authenticated;

create or replace function public.ot_list(p_course uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.ot_owns_course(p_course) then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  return jsonb_build_object('ok', true, 'tests', coalesce((select jsonb_agg(public.ot_test_json(t.id) order by t.created_at desc) from public.online_tests t where t.course_id = p_course), '[]'::jsonb));
end $$;

create or replace function public.ot_get(p_id uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_course uuid;
begin
  select course_id into v_course from public.online_tests where id = p_id;
  if v_course is null or not public.ot_owns_course(v_course) then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  return jsonb_build_object('ok', true, 'test', public.ot_test_json(p_id), 'questions', coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'kind', q.kind, 'text', q.text,
    'options', q.options, 'correct', q.correct_index, 'modelAnswer', q.model_answer, 'marks', q.marks, 'co', q.co_id, 'bloom', q.bloom, 'timeSec', q.time_sec, 'source', q.source) order by q.position)
    from public.online_test_questions q where q.test_id = p_id), '[]'::jsonb));
end $$;

-- Create or update a test with all its questions in one step. p_test: {title, instructions, timing, durationMin, perQuestionSec, startAt, endAt, shuffle}.
-- p_questions: [{kind, text, options[4], correct, modelAnswer, marks, co, bloom, timeSec, source}], in order. A published test cannot be changed (unpublish it first).
create or replace function public.ot_save(p_course uuid, p_id uuid, p_test jsonb, p_questions jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare v_id uuid := p_id; q jsonb; i integer := 0; v_state text; v_kind text; v_start timestamptz; v_end timestamptz;
begin
  if not public.ot_owns_course(p_course) then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  if jsonb_typeof(coalesce(p_questions, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_questions, '[]'::jsonb)) > 200 then return jsonb_build_object('ok', false, 'error', 'too_many'); end if;
  if length(btrim(coalesce(p_test ->> 'title', ''))) < 3 then return jsonb_build_object('ok', false, 'error', 'title'); end if;
  v_start := nullif(p_test ->> 'startAt', '')::timestamptz; v_end := nullif(p_test ->> 'endAt', '')::timestamptz;
  if v_start is not null and v_end is not null and v_end <= v_start then return jsonb_build_object('ok', false, 'error', 'window'); end if;
  if p_id is not null then
    select state into v_state from public.online_tests where id = p_id and course_id = p_course;
    if v_state is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
    if v_state <> 'draft' then return jsonb_build_object('ok', false, 'error', 'locked'); end if;
  elsif (select count(*) from public.online_tests where course_id = p_course and state = 'draft') >= 50 then
    return jsonb_build_object('ok', false, 'error', 'too_many_drafts');
  end if;
  -- every question needs a Bloom's level and a Course Outcome of this course
  for q in select * from jsonb_array_elements(coalesce(p_questions, '[]'::jsonb)) loop
    i := i + 1;
    v_kind := q ->> 'kind';
    if v_kind not in ('objective', 'descriptive') then return jsonb_build_object('ok', false, 'error', 'kind', 'q', i); end if;
    if length(btrim(coalesce(q ->> 'text', ''))) = 0 then return jsonb_build_object('ok', false, 'error', 'text', 'q', i); end if;
    if coalesce((q ->> 'bloom')::int, 0) not between 1 and 6 then return jsonb_build_object('ok', false, 'error', 'untagged_bloom', 'q', i); end if;
    if not exists (select 1 from public.course_outcomes o where o.id = nullif(q ->> 'co', '')::uuid and o.course_id = p_course) then return jsonb_build_object('ok', false, 'error', 'untagged_co', 'q', i); end if;
    if coalesce((q ->> 'marks')::numeric, 0) <= 0 then return jsonb_build_object('ok', false, 'error', 'marks', 'q', i); end if;
    if v_kind = 'objective' and (jsonb_typeof(q -> 'options') <> 'array' or jsonb_array_length(q -> 'options') <> 4 or coalesce((q ->> 'correct')::int, -1) not between 0 and 3
        or exists (select 1 from jsonb_array_elements_text(q -> 'options') x where length(btrim(x)) = 0)) then
      return jsonb_build_object('ok', false, 'error', 'options', 'q', i);
    end if;
  end loop;
  if v_id is null then
    insert into public.online_tests (course_id, created_by, title) values (p_course, auth.uid(), btrim(p_test ->> 'title')) returning id into v_id;
  end if;
  update public.online_tests set title = btrim(p_test ->> 'title'), instructions = coalesce(p_test ->> 'instructions', ''),
    timing = case when p_test ->> 'timing' = 'per_question' then 'per_question' else 'total' end,
    duration_min = nullif(p_test ->> 'durationMin', '')::int, per_question_sec = nullif(p_test ->> 'perQuestionSec', '')::int,
    start_at = v_start, end_at = v_end, shuffle = coalesce((p_test ->> 'shuffle')::boolean, false), updated_at = now()
    where id = v_id;
  delete from public.online_test_questions where test_id = v_id;
  i := 0;
  for q in select * from jsonb_array_elements(coalesce(p_questions, '[]'::jsonb)) loop
    i := i + 1;
    insert into public.online_test_questions (test_id, position, kind, text, options, correct_index, model_answer, marks, co_id, bloom, time_sec, source)
    values (v_id, i, q ->> 'kind', btrim(q ->> 'text'), case when q ->> 'kind' = 'objective' then q -> 'options' else '[]'::jsonb end,
      case when q ->> 'kind' = 'objective' then (q ->> 'correct')::int end, coalesce(q ->> 'modelAnswer', ''), (q ->> 'marks')::numeric,
      (q ->> 'co')::uuid, (q ->> 'bloom')::smallint, nullif(q ->> 'timeSec', '')::int, coalesce(nullif(q ->> 'source', ''), 'typed'));
  end loop;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

-- draft -> published (checked), published -> draft (take back), published -> closed, closed -> draft is not allowed.
create or replace function public.ot_set_state(p_id uuid, p_state text) returns jsonb language plpgsql security definer set search_path = public as $$
declare t public.online_tests; n integer; bad integer; v_total numeric;
begin
  select * into t from public.online_tests where id = p_id;
  if t.id is null or not public.ot_owns_course(t.course_id) then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  if p_state = 'published' then
    if t.state <> 'draft' then return jsonb_build_object('ok', false, 'error', 'state'); end if;
    select count(*), count(*) filter (where time_sec is null), coalesce(sum(marks), 0) into n, bad, v_total from public.online_test_questions where test_id = p_id;
    if n = 0 then return jsonb_build_object('ok', false, 'error', 'no_questions'); end if;
    if t.end_at is null or t.start_at is null then return jsonb_build_object('ok', false, 'error', 'no_window'); end if;
    if t.end_at <= now() then return jsonb_build_object('ok', false, 'error', 'window_past'); end if;
    if t.timing = 'total' and t.duration_min is null then return jsonb_build_object('ok', false, 'error', 'no_duration'); end if;
    if t.timing = 'per_question' and t.per_question_sec is null and bad > 0 then return jsonb_build_object('ok', false, 'error', 'no_question_time'); end if;
  elsif p_state = 'draft' then
    if t.state <> 'published' then return jsonb_build_object('ok', false, 'error', 'state'); end if;
  elsif p_state = 'closed' then
    if t.state <> 'published' then return jsonb_build_object('ok', false, 'error', 'state'); end if;
  else
    return jsonb_build_object('ok', false, 'error', 'state');
  end if;
  update public.online_tests set state = p_state, updated_at = now() where id = p_id;
  return jsonb_build_object('ok', true, 'test', public.ot_test_json(p_id));
end $$;

create or replace function public.ot_delete(p_id uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare v_course uuid; v_state text;
begin
  select course_id, state into v_course, v_state from public.online_tests where id = p_id;
  if v_course is null or not public.ot_owns_course(v_course) then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  if v_state = 'published' then return jsonb_build_object('ok', false, 'error', 'published'); end if;
  delete from public.online_tests where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.ot_list(uuid), public.ot_get(uuid), public.ot_save(uuid, uuid, jsonb, jsonb), public.ot_set_state(uuid, text), public.ot_delete(uuid) from public, anon;
grant execute on function public.ot_list(uuid), public.ot_get(uuid), public.ot_save(uuid, uuid, jsonb, jsonb), public.ot_set_state(uuid, text), public.ot_delete(uuid) to authenticated;
