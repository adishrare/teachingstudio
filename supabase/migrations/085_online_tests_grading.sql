-- Online tests: correct answers, AI checking of written answers (a PROPOSAL), teacher approval, and release to the student.
-- Needs 082, 083, 084.
-- * Every question must carry its answer: the correct option (objective) or a model answer (descriptive).
-- * The teacher may ask the AI to propose marks and a comment for the written answers. Proposals are stored apart and are never shown
--   to the student. Only marks the teacher confirms count. Marks, the correct answers and the teacher's comments reach the student
--   only after the teacher releases that student's result.

alter table public.online_test_answers add column if not exists ai_marks numeric;
alter table public.online_test_answers add column if not exists ai_comment text check (char_length(ai_comment) <= 600);
alter table public.online_test_answers add column if not exists feedback text check (char_length(feedback) <= 1000);
alter table public.online_test_attempts add column if not exists released_at timestamptz;

-- The question save, now also refusing a written question without a model answer.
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
    if v_kind = 'descriptive' and length(btrim(coalesce(q ->> 'modelAnswer', ''))) = 0 then return jsonb_build_object('ok', false, 'error', 'no_answer', 'q', i); end if;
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

-- A test cannot be published with a written question that has no model answer.
create or replace function public.ot_publish_needs_answers() returns trigger language plpgsql as $$
begin
  if new.state = 'published' and old.state <> 'published' and exists (
    select 1 from public.online_test_questions q where q.test_id = new.id and q.kind = 'descriptive' and length(btrim(q.model_answer)) = 0) then
    raise exception 'no_answer';
  end if;
  return new;
end $$;
drop trigger if exists ot_publish_needs_answers on public.online_tests;
create trigger ot_publish_needs_answers before update of state on public.online_tests for each row execute function public.ot_publish_needs_answers();

-- Every written answer of a test that the teacher may want the AI to read (finished attempts only). No names go out of here.
create or replace function public.ot_written_answers(p_test uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare t public.online_tests;
begin
  select * into t from public.online_tests where id = p_test;
  if t.id is null or not public.ot_owns_course(t.course_id) then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  return jsonb_build_object('ok', true, 'answers', coalesce((
    select jsonb_agg(jsonb_build_object('attemptId', a.id, 'questionId', q.id, 'prompt', q.text, 'modelAnswer', q.model_answer, 'marks', q.marks,
      'answerText', x.answer_text, 'confirmed', x.marks_awarded is not null, 'proposed', x.ai_marks is not null) order by q.position, a.id)
    from public.online_test_attempts a join public.online_test_answers x on x.attempt_id = a.id
    join public.online_test_questions q on q.id = x.question_id and q.kind = 'descriptive'
    where a.test_id = p_test and a.state in ('submitted', 'blocked')), '[]'::jsonb));
end $$;

-- Store the AI's proposals: [{questionId, marks, comment}]. Marks are held within 0..question marks. Nothing here changes the confirmed marks.
create or replace function public.ot_ai_save(p_attempt uuid, p_items jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare a public.online_test_attempts; t public.online_tests; it jsonb; q public.online_test_questions; n integer := 0;
begin
  select * into a from public.online_test_attempts where id = p_attempt;
  select * into t from public.online_tests where id = a.test_id;
  if a.id is null or not public.ot_owns_course(t.course_id) then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  if a.state not in ('submitted', 'blocked') then return jsonb_build_object('ok', false, 'error', 'running'); end if;
  if jsonb_typeof(coalesce(p_items, '[]'::jsonb)) <> 'array' then return jsonb_build_object('ok', false, 'error', 'marks'); end if;
  for it in select * from jsonb_array_elements(p_items) loop
    select * into q from public.online_test_questions where id = nullif(it ->> 'questionId', '')::uuid and test_id = a.test_id and kind = 'descriptive';
    if q.id is null then continue; end if;
    update public.online_test_answers set ai_marks = least(q.marks, greatest(0, coalesce((it ->> 'marks')::numeric, 0))), ai_comment = left(coalesce(it ->> 'comment', ''), 600)
      where attempt_id = p_attempt and question_id = q.id;
    n := n + 1;
  end loop;
  return jsonb_build_object('ok', true, 'saved', n);
end $$;

-- The teacher confirms the marks of one written answer (typed by hand, or taken from the AI's proposal), with an optional comment.
drop function if exists public.ot_grade(uuid, uuid, numeric);
create or replace function public.ot_grade(p_attempt uuid, p_question uuid, p_marks numeric, p_feedback text) returns jsonb language plpgsql security definer set search_path = public as $$
declare a public.online_test_attempts; t public.online_tests; q public.online_test_questions;
begin
  select * into a from public.online_test_attempts where id = p_attempt;
  select * into t from public.online_tests where id = a.test_id;
  if a.id is null or not public.ot_owns_course(t.course_id) then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  if a.state not in ('submitted', 'blocked') then return jsonb_build_object('ok', false, 'error', 'running'); end if;
  select * into q from public.online_test_questions where id = p_question and test_id = a.test_id and kind = 'descriptive';
  if q.id is null or p_marks is null or p_marks < 0 or p_marks > q.marks then return jsonb_build_object('ok', false, 'error', 'marks'); end if;
  update public.online_test_answers set marks_awarded = p_marks, feedback = left(coalesce(p_feedback, ''), 1000) where attempt_id = p_attempt and question_id = p_question;
  if not found then return jsonb_build_object('ok', false, 'error', 'no_answer'); end if;
  update public.online_test_attempts set descriptive_marks = (select sum(x.marks_awarded) from public.online_test_answers x join public.online_test_questions z on z.id = x.question_id
    where x.attempt_id = p_attempt and z.kind = 'descriptive') where id = p_attempt;
  return jsonb_build_object('ok', true);
end $$;

-- Release (or take back) one student's result. Every written answer must have confirmed marks first.
create or replace function public.ot_release(p_attempt uuid, p_release boolean) returns jsonb language plpgsql security definer set search_path = public as $$
declare a public.online_test_attempts; t public.online_tests; open_n integer;
begin
  select * into a from public.online_test_attempts where id = p_attempt;
  select * into t from public.online_tests where id = a.test_id;
  if a.id is null or not public.ot_owns_course(t.course_id) then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  if a.state not in ('submitted', 'blocked') then return jsonb_build_object('ok', false, 'error', 'running'); end if;
  if p_release then
    select count(*) into open_n from public.online_test_answers x join public.online_test_questions q on q.id = x.question_id
      where x.attempt_id = p_attempt and q.kind = 'descriptive' and x.marks_awarded is null and length(btrim(coalesce(x.answer_text, ''))) > 0;
    if open_n > 0 then return jsonb_build_object('ok', false, 'error', 'ungraded', 'n', open_n); end if;
    -- a written question left unanswered earns nothing
    update public.online_test_answers x set marks_awarded = 0 from public.online_test_questions q where q.id = x.question_id and x.attempt_id = p_attempt and q.kind = 'descriptive' and x.marks_awarded is null;
    update public.online_test_attempts set descriptive_marks = coalesce((select sum(x.marks_awarded) from public.online_test_answers x join public.online_test_questions z on z.id = x.question_id
      where x.attempt_id = p_attempt and z.kind = 'descriptive'), 0), released_at = now() where id = p_attempt;
  else
    update public.online_test_attempts set released_at = null where id = p_attempt;
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- Results list (adds the release state) and the attempt detail (adds the AI proposal and the comment).
create or replace function public.ot_results(p_test uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare t public.online_tests;
begin
  select * into t from public.online_tests where id = p_test;
  if t.id is null or not public.ot_owns_course(t.course_id) then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  return jsonb_build_object('ok', true, 'totalMarks', coalesce((select sum(marks) from public.online_test_questions where test_id = p_test), 0),
    'rows', coalesce((select jsonb_agg(r order by r ->> 'roll') from (
      select jsonb_build_object('attemptId', a.id, 'name', s.name, 'roll', s.institute_roll_no, 'state', coalesce(a.state, 'not_started'),
        'objective', a.objective_marks, 'descriptive', a.descriptive_marks, 'level', a.level, 'released', a.released_at is not null,
        'events', (select count(*) from public.online_test_events e where e.attempt_id = a.id and e.action in ('warn', 'pause', 'block')),
        'ungraded', (select count(*) from public.online_test_answers x join public.online_test_questions q on q.id = x.question_id where x.attempt_id = a.id and q.kind = 'descriptive' and x.marks_awarded is null and length(btrim(coalesce(x.answer_text, ''))) > 0)) as r
      from public.course_enrollments ce join public.students s on s.id = ce.student_id
      left join public.online_test_attempts a on a.student_id = s.id and a.test_id = p_test where ce.course_id = t.course_id) z), '[]'::jsonb));
end $$;

create or replace function public.ot_attempt_detail(p_attempt uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare a public.online_test_attempts; t public.online_tests;
begin
  select * into a from public.online_test_attempts where id = p_attempt;
  select * into t from public.online_tests where id = a.test_id;
  if a.id is null or not public.ot_owns_course(t.course_id) then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  return jsonb_build_object('ok', true, 'state', a.state, 'objective', a.objective_marks, 'descriptive', a.descriptive_marks, 'released', a.released_at is not null,
    'answers', coalesce((select jsonb_agg(jsonb_build_object('questionId', q.id, 'position', q.position, 'kind', q.kind, 'text', q.text, 'options', q.options, 'correct', q.correct_index,
        'modelAnswer', q.model_answer, 'marks', q.marks, 'answerIndex', x.answer_index, 'answerText', x.answer_text, 'awarded', x.marks_awarded,
        'aiMarks', x.ai_marks, 'aiComment', x.ai_comment, 'feedback', x.feedback) order by q.position)
      from public.online_test_questions q left join public.online_test_answers x on x.question_id = q.id and x.attempt_id = p_attempt where q.test_id = a.test_id), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(jsonb_build_object('at', e.at, 'kind', e.kind, 'detail', e.detail, 'action', e.action) order by e.at) from public.online_test_events e where e.attempt_id = p_attempt), '[]'::jsonb));
end $$;

-- What the student may see of a finished test: nothing but its state until the teacher releases the result; then marks, corrections and comments.
create or replace function public.ot_my_result(p_test uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare t public.online_tests; a public.online_test_attempts; v_student uuid;
begin
  select * into t from public.online_tests where id = p_test;
  v_student := case when t.id is null then null else public.my_student_in_course(t.course_id) end;
  if v_student is null then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  select * into a from public.online_test_attempts where test_id = p_test and student_id = v_student;
  if a.id is null then return jsonb_build_object('ok', true, 'released', false, 'state', 'not_started'); end if;
  if a.released_at is null then return jsonb_build_object('ok', true, 'released', false, 'state', a.state); end if;
  return jsonb_build_object('ok', true, 'released', true, 'state', a.state, 'title', t.title,
    'objective', a.objective_marks, 'descriptive', coalesce(a.descriptive_marks, 0), 'total', a.objective_marks + coalesce(a.descriptive_marks, 0),
    'totalMarks', (select coalesce(sum(marks), 0) from public.online_test_questions where test_id = p_test),
    'answers', coalesce((select jsonb_agg(jsonb_build_object('position', q.position, 'kind', q.kind, 'text', q.text, 'options', case when q.kind = 'objective' then q.options end,
        'correct', q.correct_index, 'modelAnswer', q.model_answer, 'marks', q.marks, 'answerIndex', x.answer_index, 'answerText', x.answer_text,
        'awarded', coalesce(x.marks_awarded, 0), 'feedback', x.feedback) order by q.position)
      from public.online_test_questions q left join public.online_test_answers x on x.question_id = q.id and x.attempt_id = a.id where q.test_id = p_test), '[]'::jsonb));
end $$;

revoke all on function public.ot_save(uuid, uuid, jsonb, jsonb), public.ot_written_answers(uuid), public.ot_ai_save(uuid, jsonb), public.ot_grade(uuid, uuid, numeric, text),
  public.ot_release(uuid, boolean), public.ot_results(uuid), public.ot_attempt_detail(uuid), public.ot_my_result(uuid) from public, anon;
grant execute on function public.ot_save(uuid, uuid, jsonb, jsonb), public.ot_written_answers(uuid), public.ot_ai_save(uuid, jsonb), public.ot_grade(uuid, uuid, numeric, text),
  public.ot_release(uuid, boolean), public.ot_results(uuid), public.ot_attempt_detail(uuid), public.ot_my_result(uuid) to authenticated;

-- The student's list now also says where their own attempt stands, and keeps tests whose result has been released.
create or replace function public.ot_student_list(p_course uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_student uuid := public.my_student_in_course(p_course);
begin
  if auth.uid() is null or v_student is null then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  return jsonb_build_object('ok', true, 'now', now(), 'tests', coalesce((
    select jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'startAt', t.start_at, 'endAt', t.end_at,
      'minutes', public.ot_minutes(t.id), 'questionCount', (select count(*) from public.online_test_questions q where q.test_id = t.id),
      'totalMarks', coalesce((select sum(q.marks) from public.online_test_questions q where q.test_id = t.id), 0),
      'status', public.ot_student_status(t.id), 'attempt', a.state, 'released', a.released_at is not null) order by t.start_at desc, t.created_at)
    from public.online_tests t left join public.online_test_attempts a on a.test_id = t.id and a.student_id = v_student
    where t.course_id = p_course and (
      (t.state = 'published' and (t.end_at is null or t.end_at > now() - interval '1 day')) or a.released_at is not null)), '[]'::jsonb));
end $$;
revoke all on function public.ot_student_list(uuid) from public, anon;
grant execute on function public.ot_student_list(uuid) to authenticated;
