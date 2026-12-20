-- 081: Creative Design, who can be tagged as a supervisor (decided 2026-12-20). Run after 080.
-- 1) Department admins, institute admins and NBA coordinators teach too: they count as teachers here (before, only the plain "teacher" role did, so an
--    institute admin's list of teachers came up empty). Collaborators from outside are not listed.
-- 2) The list a student sees starts with the teachers who teach that student this semester (through the student's courses); the rest follow, by department.
create or replace function public.cd_role(p_user uuid) returns text language sql stable security definer set search_path = public as $$
  select case when p_user is null then null
    when exists (select 1 from public.students s where s.user_id = p_user) then 'student'
    when exists (select 1 from public.profiles p where p.id = p_user and p.role in ('teacher', 'dept_admin', 'institute_admin', 'nba_coordinator')) then 'teacher'
    else null end;
$$;

create or replace function public.creative_teachers() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare u uuid := auth.uid();
begin
  if public.cd_role(u) is null then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  return jsonb_build_object('ok', true, 'teachers', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'department', t.department, 'teachesMe', t.teaches) order by (not t.teaches), lower(t.department), lower(t.name))
    from (select p.id, public.cd_name(p.id) as name, coalesce(p.department, '') as department,
        exists (select 1 from public.students s join public.course_enrollments e on e.student_id = s.id join public.courses c on c.id = e.course_id where s.user_id = u and c.teacher_id = p.id) as teaches
      from public.profiles p
      where public.cd_role(p.id) = 'teacher' and btrim(coalesce(p.full_name, '')) <> '') t), '[]'::jsonb));
end $$;
