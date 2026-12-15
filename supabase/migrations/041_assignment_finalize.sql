-- 041: assignments close by themselves at the deadline (DPR AS-21, AS-14).
--
-- finalize_assignment(): once the deadline (or the late-submission date) has passed, every answer still in draft is
-- submitted as it stands (an empty draft counts as not submitted), and every question a student never touched is
-- recorded as "not_submitted" so the teacher sees it. Safe to call again and again. Anyone on the course may call it
-- (the teacher, an enrolled student, an administrator); the student page and the teacher's panel call it when they open.
-- The assignment's own state is not changed here: the app shows Closed from the dates, and the teacher moves it on
-- to Under evaluation and Results published.

create or replace function public.guard_student_submission()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  a public.assignments;
  v_is_student boolean;
  v_now timestamptz := now();
begin
  if current_setting('wingfold.finalizing', true) = 'on' then return new; end if;
  select exists (select 1 from public.students s where s.id = new.student_id and s.user_id = auth.uid())
    into v_is_student;
  if auth.uid() is null or not v_is_student then
    return new;
  end if;
  select * into a from public.assignments where id = new.assignment_id;
  if a.state <> 'open' then
    raise exception 'This assignment is not open for answers.' using errcode = '42501';
  end if;
  if a.release_at is not null and v_now < a.release_at then
    raise exception 'This assignment has not been released yet.' using errcode = '42501';
  end if;
  if a.due_at is not null and v_now > a.due_at
     and not (a.allow_late and (a.late_until is null or v_now <= a.late_until)) then
    raise exception 'The deadline has passed.' using errcode = '42501';
  end if;
  if not exists (select 1 from jsonb_array_elements(a.questions_json) q where q ->> 'id' = new.question_id) then
    raise exception 'Unknown question.' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' then
    if old.status in ('submitted', 'late') then
      raise exception 'This answer has already been submitted.' using errcode = '42501';
    end if;
    if new.student_id <> old.student_id or new.assignment_id <> old.assignment_id or new.question_id <> old.question_id then
      raise exception 'Submission identity cannot change.' using errcode = '42501';
    end if;
    new.paste_attempts := greatest(new.paste_attempts, old.paste_attempts);
  end if;
  if new.status not in ('draft', 'submitted', 'late') then
    new.status := 'draft';
  end if;
  new.saved_at := v_now;
  if new.status in ('submitted', 'late') then
    new.status := case when a.due_at is not null and v_now > a.due_at then 'late' else 'submitted' end;
    new.submitted_at := v_now;
  else
    new.submitted_at := null;
  end if;
  return new;
end;
$$;

-- Same bypass for the attendance cut-off guard, so closing an assignment can record the questions of every student.
create or replace function public.guard_assignment_attendance()
returns trigger language plpgsql security definer set search_path = public as $$
declare a public.assignments;
begin
  if current_setting('wingfold.finalizing', true) = 'on' then return new; end if;
  if auth.uid() is null or not exists (select 1 from public.students s where s.id = new.student_id and s.user_id = auth.uid()) then
    return new;
  end if;
  select * into a from public.assignments where id = new.assignment_id;
  if found and not public.attendance_allows(a.min_attendance_pct, a.course_id, new.student_id) then
    raise exception 'Your attendance is below the minimum of % percent for this assignment.', a.min_attendance_pct using errcode = '42501';
  end if;
  return new;
end;
$$;

create or replace function public.finalize_assignment(p_assignment uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  a public.assignments;
  v_end timestamptz;
  v_sub integer := 0;
  v_empty integer := 0;
  v_missing integer := 0;
begin
  select * into a from public.assignments where id = p_assignment;
  if not found or a.state = 'draft' then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if not (public.is_course_teacher(a.course_id) or public.is_admin() or public.my_student_id_for_course(a.course_id) is not null) then
    return jsonb_build_object('ok', false, 'error', 'not_allowed');
  end if;
  -- no deadline, or late answers allowed with no end date: it never closes by itself
  if a.due_at is null or (a.allow_late and a.late_until is null) then
    return jsonb_build_object('ok', true, 'closed', false);
  end if;
  v_end := case when a.allow_late then greatest(a.due_at, a.late_until) else a.due_at end;
  if now() <= v_end then
    return jsonb_build_object('ok', true, 'closed', false);
  end if;

  perform set_config('wingfold.finalizing', 'on', true);
  update public.assignment_submissions set status = 'submitted', submitted_at = coalesce(submitted_at, v_end)
   where assignment_id = a.id and status = 'draft' and btrim(answer_text) <> '';
  get diagnostics v_sub = row_count;
  update public.assignment_submissions set status = 'not_submitted', submitted_at = null
   where assignment_id = a.id and status = 'draft' and btrim(answer_text) = '';
  get diagnostics v_empty = row_count;
  insert into public.assignment_submissions (assignment_id, question_id, student_id, answer_text, status)
  select a.id, q ->> 'id', ce.student_id, '', 'not_submitted'
  from public.course_enrollments ce
  cross join jsonb_array_elements(a.questions_json) q
  where ce.course_id = a.course_id
    and public.attendance_allows(a.min_attendance_pct, a.course_id, ce.student_id)
  on conflict (assignment_id, question_id, student_id) do nothing;
  get diagnostics v_missing = row_count;
  perform set_config('wingfold.finalizing', 'off', true);

  return jsonb_build_object('ok', true, 'closed', true, 'submittedDrafts', v_sub, 'emptyDrafts', v_empty, 'recordedNotSubmitted', v_missing);
end;
$$;
revoke all on function public.finalize_assignment(uuid) from public, anon;
grant execute on function public.finalize_assignment(uuid) to authenticated;
