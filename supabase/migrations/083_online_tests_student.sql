-- Online tests, stage 2: what an enrolled student may see BEFORE the exam starts.
-- A student sees only published tests of courses they are enrolled in, and only the facts shown on the
-- instructions page (course, time, marks, marks division, COs). Question text, options and answers are
-- never returned here; the exam itself (stage 3) is a separate set of functions.
-- Needs 019 (my_student_in_course) and 082.

create or replace function public.ot_minutes(p_test uuid) returns integer language sql stable security definer set search_path = public as $$
  select case when t.timing = 'total' then coalesce(t.duration_min, 0)
    else ceil(coalesce((select sum(coalesce(q.time_sec, t.per_question_sec, 0)) from public.online_test_questions q where q.test_id = t.id), 0) / 60.0)::integer end
  from public.online_tests t where t.id = p_test
$$;
revoke all on function public.ot_minutes(uuid) from public, anon, authenticated;

create or replace function public.ot_student_status(p_test uuid) returns text language sql stable security definer set search_path = public as $$
  select case when t.state <> 'published' then 'closed'
    when t.start_at is not null and now() < t.start_at then 'upcoming'
    when t.end_at is not null and now() >= t.end_at then 'ended'
    else 'open' end
  from public.online_tests t where t.id = p_test
$$;
revoke all on function public.ot_student_status(uuid) from public, anon, authenticated;

create or replace function public.ot_student_list(p_course uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null or public.my_student_in_course(p_course) is null then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  return jsonb_build_object('ok', true, 'now', now(), 'tests', coalesce((
    select jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'startAt', t.start_at, 'endAt', t.end_at,
      'minutes', public.ot_minutes(t.id), 'questionCount', (select count(*) from public.online_test_questions q where q.test_id = t.id),
      'totalMarks', coalesce((select sum(q.marks) from public.online_test_questions q where q.test_id = t.id), 0),
      'status', public.ot_student_status(t.id)) order by t.start_at, t.created_at)
    from public.online_tests t where t.course_id = p_course and t.state = 'published' and (t.end_at is null or t.end_at > now() - interval '1 day')), '[]'::jsonb));
end $$;

create or replace function public.ot_student_info(p_test uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare t public.online_tests; c public.courses;
begin
  select * into t from public.online_tests where id = p_test and state = 'published';
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if auth.uid() is null or public.my_student_in_course(t.course_id) is null then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  select * into c from public.courses where id = t.course_id;
  return jsonb_build_object('ok', true, 'now', now(), 'test', jsonb_build_object(
    'id', t.id, 'title', t.title, 'instructions', t.instructions, 'courseName', c.name, 'courseCode', c.code,
    'timing', t.timing, 'minutes', public.ot_minutes(t.id), 'perQuestionSec', t.per_question_sec,
    'startAt', t.start_at, 'endAt', t.end_at, 'status', public.ot_student_status(t.id),
    'questionCount', (select count(*) from public.online_test_questions q where q.test_id = t.id),
    'totalMarks', coalesce((select sum(q.marks) from public.online_test_questions q where q.test_id = t.id), 0),
    'division', coalesce((select jsonb_agg(jsonb_build_object('kind', k.kind, 'count', k.n, 'marks', k.m) order by k.kind desc)
      from (select q.kind, count(*) n, sum(q.marks) m from public.online_test_questions q where q.test_id = t.id group by q.kind) k), '[]'::jsonb),
    'cos', coalesce((select jsonb_agg(jsonb_build_object('code', x.code, 'count', x.n, 'marks', x.m) order by x.code)
      from (select co.code, count(*) n, sum(q.marks) m from public.online_test_questions q join public.course_outcomes co on co.id = q.co_id where q.test_id = t.id group by co.code) x), '[]'::jsonb)));
end $$;

revoke all on function public.ot_student_list(uuid), public.ot_student_info(uuid) from public, anon;
grant execute on function public.ot_student_list(uuid), public.ot_student_info(uuid) to authenticated;
