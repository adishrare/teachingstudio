-- Migration 031: after a live question closes, each student's phone shows for a few seconds what share of the class
-- chose each option, with the correct answer and the student's own choice (the same picture as the landing page).
-- Nothing is shown while the question is open, so the answer cannot be passed on to classmates still answering.
-- Percentages are given only when at least 3 students answered (ST-7); below that only the correct answer is shown.
create or replace function public.ca_question_review(p_session uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v public.ca_sessions;
  v_student uuid := public.ca_my_student_id(p_session);
  v_qid uuid;
  q public.questions;
  v_counts integer[] := array[0, 0, 0, 0];
  v_total integer;
  v_enrolled integer;
  v_mine integer;
  v_known boolean;
  i integer;
  n integer;
begin
  if v_student is null then
    return jsonb_build_object('ok', false, 'error', 'not_enrolled');
  end if;
  select * into v from public.ca_sessions where id = p_session;
  if v.state not in ('question_closed', 'completed') then
    return jsonb_build_object('ok', false, 'error', 'question_open');
  end if;
  if not exists (select 1 from public.ca_participants where session_id = p_session and student_id = v_student) then
    return jsonb_build_object('ok', false, 'error', 'not_joined');
  end if;
  v_qid := v.question_ids[v.current_question_index + 1];
  if v_qid is null then
    return jsonb_build_object('ok', false, 'error', 'no_question');
  end if;
  select * into q from public.questions where id = v_qid;
  for i in 0..3 loop
    select count(*) into n from public.ca_responses
      where session_id = p_session and question_id = v_qid and selected_option = i;
    v_counts[i + 1] := n;
  end loop;
  v_total := v_counts[1] + v_counts[2] + v_counts[3] + v_counts[4];
  select count(*) into v_enrolled from public.course_enrollments where course_id = v.course_id;
  select selected_option into v_mine from public.ca_responses
    where session_id = p_session and question_id = v_qid and student_id = v_student;
  v_known := v_total >= 3;
  return jsonb_build_object(
    'ok', true,
    'questionIndex', v.current_question_index,
    'correct', q.correct_index,
    'mine', v_mine,
    'answered', case when v_known then v_total else null end,
    'students', v_enrolled,
    'percent', case when v_known then jsonb_build_array(
      round(100.0 * v_counts[1] / v_total), round(100.0 * v_counts[2] / v_total),
      round(100.0 * v_counts[3] / v_total), round(100.0 * v_counts[4] / v_total)) else null end
  );
end;
$$;
revoke execute on function public.ca_question_review(uuid) from public, anon;
grant execute on function public.ca_question_review(uuid) to authenticated;
