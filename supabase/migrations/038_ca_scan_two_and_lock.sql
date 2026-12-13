-- 038: continuous assessment rules from the DPR.
--  * The QR is scanned for the first two questions only; later questions are answered without scanning.
--  * A student who leaves the app once questions have started is locked out, and scanning the QR again
--    does not let them back in (only the teacher's Reinstate does).
--  * The student's course page learns whether they have joined or been locked (to show Return / Removed).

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
    if v_part.locked_at is not null and v_part.reinstated_by is null then
      -- Left the app during the assessment: out, and scanning again does not bring them back.
      return jsonb_build_object('ok', false, 'error', 'locked');
    end if;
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
  -- Scanning the projector QR marks the student present for the question on screen (CA-30, CA-32).
  update public.ca_participants
     set verified_question_index = v.current_question_index,
         verified_at = now(),
         verified_slot = public.ca_slot_now(v.qr_rotation_sec)
   where id = v_part.id
  returning * into v_part;
  return jsonb_build_object('ok', true, 'studentId', v_student, 'questionIndex', v.current_question_index,
    'locked', v_part.locked_at is not null and v_part.reinstated_by is null);
end;
$$;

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
    'verified', v_part.id is not null and (v.current_question_index >= 2 or v_part.verified_question_index is not distinct from v.current_question_index),
    'serverNow', (extract(epoch from clock_timestamp()) * 1000)::bigint,
    'endsAt', case when v.question_ends_at is null then null else (extract(epoch from v.question_ends_at) * 1000)::bigint end,
    'question', case when v.state = 'question_open' and q.id is not null then
      jsonb_build_object('id', q.id, 'optionCount', jsonb_array_length(q.options), 'marks', q.marks, 'timeSec', q.time_sec)
      else null end
  );
end;
$$;

create or replace function public.ca_submit(
  p_session uuid, p_question uuid, p_option integer, p_nonce text, p_response_ms integer)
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
  -- The QR is scanned for the first two questions only; after that a joined student answers without scanning.
  if v.current_question_index < 2 and v_part.verified_question_index is distinct from v.current_question_index then
    return jsonb_build_object('ok', false, 'error', 'scan_required');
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
      v_time, v_source, v_part.verified_slot, p_nonce);
  exception when unique_violation then
    return jsonb_build_object('ok', false, 'error', 'already_answered');
  end;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.ca_lock_self(p_session uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_student uuid := public.ca_my_student_id(p_session);
  v_idx integer;
begin
  select current_question_index into v_idx from public.ca_sessions
   where id = p_session and state in ('question_open', 'question_closed', 'paused');
  if not found then
    return jsonb_build_object('ok', false); -- waiting room, lecture, or already finished: nothing to lock
  end if;
  update public.ca_participants
     set locked_at = coalesce(locked_at, now()), locked_at_question = coalesce(locked_at_question, v_idx),
         reinstated_by = null
   where session_id = p_session and student_id = v_student;
  return jsonb_build_object('ok', found);
end;
$$;

create or replace function public.ca_live_for_course(p_course uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('sessionId', cs.id, 'title', cs.title, 'state', cs.state,
                            'questionIndex', cs.current_question_index,
                            'questionCount', coalesce(array_length(cs.question_ids, 1), 0),
                            'joined', p.id is not null,
                            'locked', p.locked_at is not null and p.reinstated_by is null)
  from public.ca_sessions cs
  join public.course_enrollments ce on ce.course_id = cs.course_id
  join public.students s on s.id = ce.student_id
  left join public.ca_participants p on p.session_id = cs.id and p.student_id = s.id
  where cs.course_id = p_course
    and s.user_id = auth.uid()
    and cs.state in ('waiting_room', 'question_open', 'question_closed', 'lecture_running', 'paused')
  order by cs.session_date desc, cs.created_at desc
  limit 1;
$$;
