-- 042: three things for assignments.
--  1. After the due date nobody can submit. Late answers are no longer a thing: the deadline is final.
--  2. Who gets an assignment: all enrolled students (default), selected students, and optionally k of the n questions
--     picked at random for each student (DPR AS-10, AS-11). A row per targeted student in assignment_targets; an
--     assignment with no rows goes to everyone.
--  3. A mark changed after results are published is logged with its reason (AS-31).

-- ---------------------------------------------------------------- targets
create table if not exists public.assignment_targets (
  assignment_id uuid not null references public.assignments(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  question_ids text[],                       -- null = every question; otherwise the questions this student gets
  primary key (assignment_id, student_id)
);
alter table public.assignment_targets enable row level security;
drop policy if exists assignment_targets_teacher on public.assignment_targets;
create policy assignment_targets_teacher on public.assignment_targets for all to authenticated
  using (exists (select 1 from public.assignments a where a.id = assignment_id and (public.is_course_teacher(a.course_id) or public.is_admin())))
  with check (exists (select 1 from public.assignments a where a.id = assignment_id and public.is_course_teacher(a.course_id)));
revoke all on public.assignment_targets from anon;
grant select, insert, update, delete on public.assignment_targets to authenticated;

-- may this student take the assignment at all (no target rows = everyone)
create or replace function public.assignment_targets_student(p_assignment uuid, p_student uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select not exists (select 1 from public.assignment_targets where assignment_id = p_assignment)
      or exists (select 1 from public.assignment_targets where assignment_id = p_assignment and student_id = p_student);
$$;
-- may this student answer this question
create or replace function public.assignment_targets_question(p_assignment uuid, p_student uuid, p_question text)
returns boolean language sql stable security definer set search_path = public as $$
  select not exists (select 1 from public.assignment_targets where assignment_id = p_assignment)
      or exists (select 1 from public.assignment_targets t where t.assignment_id = p_assignment and t.student_id = p_student
                   and (t.question_ids is null or p_question = any (t.question_ids)));
$$;
revoke all on function public.assignment_targets_student(uuid, uuid) from public, anon, authenticated;
revoke all on function public.assignment_targets_question(uuid, uuid, text) from public, anon, authenticated;

-- ---------------------------------------------------------------- the student's view
create or replace function public.my_assignment(p_assignment uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  a public.assignments;
  v_student uuid;
  v_pct numeric;
begin
  select * into a from public.assignments where id = p_assignment;
  if not found or a.state = 'draft' then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  v_student := public.my_student_id_for_course(a.course_id);
  if v_student is null then
    return jsonb_build_object('ok', false, 'error', 'not_enrolled');
  end if;
  if not public.assignment_targets_student(a.id, v_student) then
    return jsonb_build_object('ok', false, 'error', 'not_targeted');
  end if;
  v_pct := public.student_attendance_pct(a.course_id, v_student);
  if not public.attendance_allows(a.min_attendance_pct, a.course_id, v_student) then
    return jsonb_build_object('ok', true, 'eligible', false, 'studentId', v_student,
      'minAttendancePct', a.min_attendance_pct, 'attendancePct', v_pct,
      'assignment', jsonb_build_object('id', a.id, 'courseId', a.course_id, 'title', a.title, 'dueAt', a.due_at, 'state', a.state,
        'instructions', '', 'questions', '[]'::jsonb));
  end if;
  return jsonb_build_object(
    'ok', true, 'eligible', true, 'studentId', v_student,
    'minAttendancePct', a.min_attendance_pct, 'attendancePct', v_pct,
    'assignment', jsonb_build_object(
      'id', a.id, 'courseId', a.course_id, 'title', a.title, 'mode', a.mode,
      'instructions', a.instructions, 'releaseAt', a.release_at, 'dueAt', a.due_at,
      'allowLate', false, 'lateUntil', null, 'latePenaltyPct', 0,
      'state', a.state,
      'questions', coalesce((
        select jsonb_agg(q - 'modelAnswer') from jsonb_array_elements(a.questions_json) q
        where public.assignment_targets_question(a.id, v_student, q ->> 'id')
      ), '[]'::jsonb)
    )
  );
end;
$$;
revoke all on function public.my_assignment(uuid) from public, anon;
grant execute on function public.my_assignment(uuid) to authenticated;

create or replace function public.my_assignments()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', a.id, 'courseId', a.course_id, 'title', a.title, 'dueAt', a.due_at, 'state', a.state,
    'minAttendancePct', a.min_attendance_pct,
    'attendancePct', public.student_attendance_pct(a.course_id, public.my_student_id_for_course(a.course_id)),
    'eligible', public.attendance_allows(a.min_attendance_pct, a.course_id, public.my_student_id_for_course(a.course_id)))
    order by a.due_at), '[]'::jsonb)
  from public.assignments a
  where a.state <> 'draft' and public.my_student_id_for_course(a.course_id) is not null
    and public.assignment_targets_student(a.id, public.my_student_id_for_course(a.course_id));
$$;
revoke all on function public.my_assignments() from public, anon;
grant execute on function public.my_assignments() to authenticated;

-- ---------------------------------------------------------------- what a student may write
-- The deadline is final: no late answers. Only the student's own questions may be answered.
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
  if a.due_at is not null and v_now > a.due_at then
    raise exception 'The deadline has passed.' using errcode = '42501';
  end if;
  if not exists (select 1 from jsonb_array_elements(a.questions_json) q where q ->> 'id' = new.question_id) then
    raise exception 'Unknown question.' using errcode = '42501';
  end if;
  if not public.assignment_targets_question(a.id, new.student_id, new.question_id) then
    raise exception 'This assignment was not given to you.' using errcode = '42501';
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
  if new.status not in ('draft', 'submitted') then
    new.status := 'draft';
  end if;
  new.saved_at := v_now;
  if new.status = 'submitted' then
    new.submitted_at := v_now;
  else
    new.submitted_at := null;
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------- closing at the deadline
create or replace function public.finalize_assignment(p_assignment uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  a public.assignments;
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
  if a.due_at is null or now() <= a.due_at then
    return jsonb_build_object('ok', true, 'closed', false);
  end if;

  perform set_config('wingfold.finalizing', 'on', true);
  update public.assignment_submissions set status = 'submitted', submitted_at = coalesce(submitted_at, a.due_at)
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
    and public.assignment_targets_question(a.id, ce.student_id, q ->> 'id')
  on conflict (assignment_id, question_id, student_id) do nothing;
  get diagnostics v_missing = row_count;
  perform set_config('wingfold.finalizing', 'off', true);

  return jsonb_build_object('ok', true, 'closed', true, 'submittedDrafts', v_sub, 'emptyDrafts', v_empty, 'recordedNotSubmitted', v_missing);
end;
$$;

-- ---------------------------------------------------------------- marks changed after publishing
alter table public.assignment_evaluations add column if not exists change_reason text;

create table if not exists public.assignment_mark_log (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.assignment_submissions(id) on delete cascade,
  old_marks numeric(6,2) not null,
  new_marks numeric(6,2) not null,
  reason text not null,
  changed_by uuid references public.profiles(id),
  at timestamptz not null default now()
);
alter table public.assignment_mark_log enable row level security;
drop policy if exists assignment_mark_log_teacher on public.assignment_mark_log;
create policy assignment_mark_log_teacher on public.assignment_mark_log for select to authenticated
  using (exists (select 1 from public.assignment_submissions s join public.assignments a on a.id = s.assignment_id
                 where s.id = submission_id and (public.is_course_teacher(a.course_id) or public.is_admin())));
revoke all on public.assignment_mark_log from anon, authenticated;
grant select on public.assignment_mark_log to authenticated;

create or replace function public.log_mark_change()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_state text;
begin
  if old.accepted_at is null or new.marks is not distinct from old.marks then return new; end if;
  select a.state into v_state from public.assignment_submissions s join public.assignments a on a.id = s.assignment_id where s.id = new.submission_id;
  if v_state = 'results_published' then
    if btrim(coalesce(new.change_reason, '')) = '' then
      raise exception 'Results are published: say why this mark is changed.' using errcode = '42501';
    end if;
    insert into public.assignment_mark_log (submission_id, old_marks, new_marks, reason, changed_by)
    values (new.submission_id, old.marks, new.marks, btrim(new.change_reason), auth.uid());
  end if;
  return new;
end;
$$;
drop trigger if exists assignment_evaluations_log on public.assignment_evaluations;
create trigger assignment_evaluations_log before update on public.assignment_evaluations
  for each row execute function public.log_mark_change();
