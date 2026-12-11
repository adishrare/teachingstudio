-- EduLoom
-- Migration 026: how much of a course's released work a student has done, for the course cards on the
-- student's home page. Four kinds of work, each counted as done / released:
--   assignments   released ones (not draft) with at least one submitted or late answer
--   mastery       released checks that the student passed or ended
--   quizzes       finished Continuous Assessments the student answered at least one question in
--   tests         tests that have marks entered for the student
-- Only the signed-in student's own figures are returned.
create or replace function public.my_course_progress()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'courseId', c.id,
    'assignments', jsonb_build_object(
      'total', (select count(*) from public.assignments a where a.course_id = c.id and a.state <> 'draft'),
      'done', (select count(*) from public.assignments a where a.course_id = c.id and a.state <> 'draft' and exists (
        select 1 from public.assignment_submissions s where s.assignment_id = a.id and s.student_id = public.my_student_in_course(c.id) and s.status in ('submitted', 'late')))),
    'mastery', jsonb_build_object(
      'total', (select count(*) from public.mastery_sets m where m.course_id = c.id and m.status = 'ready' and m.released_at is not null),
      'done', (select count(*) from public.mastery_sets m where m.course_id = c.id and m.status = 'ready' and m.released_at is not null and exists (
        select 1 from public.mastery_attempts t where t.set_id = m.id and t.student_id = public.my_student_in_course(c.id) and t.status in ('passed', 'forced')))),
    'quizzes', jsonb_build_object(
      'total', (select count(*) from public.ca_sessions q where q.course_id = c.id and q.state = 'completed'),
      'done', (select count(*) from public.ca_sessions q where q.course_id = c.id and q.state = 'completed' and exists (
        select 1 from public.ca_responses r where r.session_id = q.id and r.student_id = public.my_student_in_course(c.id)))),
    'tests', jsonb_build_object(
      'total', (select count(*) from public.tests t where t.course_id = c.id),
      'done', (select count(*) from public.tests t where t.course_id = c.id and exists (
        select 1 from public.test_marks m where m.test_id = t.id and m.student_id = public.my_student_in_course(c.id))))
  ) order by c.code), '[]'::jsonb)
  from public.courses c
  where public.my_student_in_course(c.id) is not null;
$$;
revoke execute on function public.my_course_progress() from public, anon;
grant execute on function public.my_course_progress() to authenticated;
