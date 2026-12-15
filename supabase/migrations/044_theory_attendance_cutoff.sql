-- EduLoom / Wingfold Edu
-- Migration 044: the attendance used for assignment cut-offs counts THEORY classes only; lab sessions
-- (those with a lab group) are recorded under Lab Attendance and do not change it. Safe to run more than once.
create or replace function public.student_attendance_pct(p_course uuid, p_student uuid)
returns numeric language sql stable security definer set search_path = public as $$
  select case when count(*) = 0 then null
              else round(100.0 * count(*) filter (where e.present) / count(*), 1) end
  from public.attendance_sessions s
  join public.attendance_entries e on e.session_id = s.id and e.student_id = p_student
  where s.course_id = p_course and s.lab_group_label is null;
$$;
revoke all on function public.student_attendance_pct(uuid, uuid) from public, anon, authenticated;
