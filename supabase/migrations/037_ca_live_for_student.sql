-- 037: lets a student's own app see whether a live assessment is running in a course
-- (so "Scan QR to join" can switch on only after the teacher starts the projector).
-- Returns nothing about the questions; only the session id, title and state.
create or replace function public.ca_live_for_course(p_course uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('sessionId', cs.id, 'title', cs.title, 'state', cs.state,
                            'questionIndex', cs.current_question_index,
                            'questionCount', coalesce(array_length(cs.question_ids, 1), 0))
  from public.ca_sessions cs
  join public.course_enrollments ce on ce.course_id = cs.course_id
  join public.students s on s.id = ce.student_id
  where cs.course_id = p_course
    and s.user_id = auth.uid()
    and cs.state in ('waiting_room', 'question_open', 'question_closed', 'lecture_running', 'paused')
  order by cs.session_date desc, cs.created_at desc
  limit 1;
$$;
revoke all on function public.ca_live_for_course(uuid) from public, anon;
grant execute on function public.ca_live_for_course(uuid) to authenticated;
