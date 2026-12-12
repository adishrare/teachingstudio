-- Migration 031: the student's phone gets no question at all, only the answer buttons A, B, C, D.
-- Continuous assessment is held in the classroom: the question and its options are shown on the teacher's
-- projector, so a student at home cannot take part by reading them on the phone. The phone is told how many
-- options this question has (optionCount) and nothing more.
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
    'verified', v_part.verified_question_index is not distinct from v.current_question_index and v_part.id is not null,
    'serverNow', (extract(epoch from clock_timestamp()) * 1000)::bigint,
    'endsAt', case when v.question_ends_at is null then null else (extract(epoch from v.question_ends_at) * 1000)::bigint end,
    'question', case when v.state = 'question_open' and q.id is not null then
      jsonb_build_object('id', q.id, 'optionCount', jsonb_array_length(q.options), 'marks', q.marks, 'timeSec', q.time_sec)
      else null end
  );
end;
$$;
