-- 040: a teacher can open an assignment only to students whose attendance in the course is at or above a cut-off.
--
-- assignments.min_attendance_pct: null = open to every enrolled student (as before); 0 to 100 = the cut-off.
-- A student with no attendance recorded yet is not held back (there is nothing to judge). The rule is enforced here in
-- the database: the student's list and page show why it is closed, and saving an answer is refused.

alter table public.assignments add column if not exists min_attendance_pct integer
  check (min_attendance_pct is null or (min_attendance_pct between 0 and 100));

-- A student's attendance in one course, in percent (one decimal); null when no class has been recorded for them.
create or replace function public.student_attendance_pct(p_course uuid, p_student uuid)
returns numeric language sql stable security definer set search_path = public as $$
  select case when count(*) = 0 then null
              else round(100.0 * count(*) filter (where e.present) / count(*), 1) end
  from public.attendance_sessions s
  join public.attendance_entries e on e.session_id = s.id and e.student_id = p_student
  where s.course_id = p_course;
$$;
revoke all on function public.student_attendance_pct(uuid, uuid) from public, anon, authenticated;

-- true when this student may take the assignment as far as attendance goes
create or replace function public.attendance_allows(p_min integer, p_course uuid, p_student uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select p_min is null
      or coalesce(public.student_attendance_pct(p_course, p_student) >= p_min, true);
$$;
revoke all on function public.attendance_allows(integer, uuid, uuid) from public, anon, authenticated;

-- One assignment as the student may see it. Below the cut-off the questions are not sent.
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
  v_pct := public.student_attendance_pct(a.course_id, v_student);
  if not public.attendance_allows(a.min_attendance_pct, a.course_id, v_student) then
    return jsonb_build_object('ok', true, 'eligible', false, 'studentId', v_student,
      'minAttendancePct', a.min_attendance_pct, 'attendancePct', v_pct,
      'assignment', jsonb_build_object('id', a.id, 'courseId', a.course_id, 'title', a.title, 'dueAt', a.due_at, 'state', a.state,
        'instructions', '', 'questions', '[]'::jsonb));
  end if;
  return jsonb_build_object(
    'ok', true,
    'eligible', true,
    'studentId', v_student,
    'minAttendancePct', a.min_attendance_pct,
    'attendancePct', v_pct,
    'assignment', jsonb_build_object(
      'id', a.id, 'courseId', a.course_id, 'title', a.title, 'mode', a.mode,
      'instructions', a.instructions, 'releaseAt', a.release_at, 'dueAt', a.due_at,
      'allowLate', a.allow_late, 'lateUntil', a.late_until, 'latePenaltyPct', a.late_penalty_pct,
      'state', a.state,
      'questions', coalesce((
        select jsonb_agg(q - 'modelAnswer') from jsonb_array_elements(a.questions_json) q
      ), '[]'::jsonb)
    )
  );
end;
$$;
revoke all on function public.my_assignment(uuid) from public, anon;
grant execute on function public.my_assignment(uuid) to authenticated;

-- The signed-in student's assignments, with the cut-off and whether they meet it
create or replace function public.my_assignments()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', a.id, 'courseId', a.course_id, 'title', a.title, 'dueAt', a.due_at, 'state', a.state,
    'minAttendancePct', a.min_attendance_pct,
    'attendancePct', public.student_attendance_pct(a.course_id, public.my_student_id_for_course(a.course_id)),
    'eligible', public.attendance_allows(a.min_attendance_pct, a.course_id, public.my_student_id_for_course(a.course_id)))
    order by a.due_at), '[]'::jsonb)
  from public.assignments a
  where a.state <> 'draft' and public.my_student_id_for_course(a.course_id) is not null;
$$;
revoke all on function public.my_assignments() from public, anon;
grant execute on function public.my_assignments() to authenticated;

-- A student below the cut-off cannot save answers, even by calling the database directly.
create or replace function public.guard_assignment_attendance()
returns trigger language plpgsql security definer set search_path = public as $$
declare a public.assignments;
begin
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
drop trigger if exists assignment_submissions_attendance_guard on public.assignment_submissions;
create trigger assignment_submissions_attendance_guard
  before insert or update on public.assignment_submissions
  for each row execute function public.guard_assignment_attendance();
