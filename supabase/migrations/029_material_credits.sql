-- 029: who made a study material and when, for the line printed faintly over what students read.
-- The student sees the course teacher's name and the date each visible material was uploaded or
-- published (a class note: the day it was released). Nothing else about the teacher.
create or replace function public.my_material_credits(p_course uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_course_student(p_course) then raise exception 'You are not enrolled in this course.'; end if;
  return jsonb_build_object(
    'teacher', (select nullif(trim(p.full_name), '') from public.courses c join public.profiles p on p.id = c.teacher_id where c.id = p_course),
    'dates', coalesce((
      select jsonb_object_agg(m.id::text, to_char(m.created_at at time zone 'Asia/Kolkata', 'YYYY-MM-DD'))
      from public.materials m
      where m.course_id = p_course
        and ((public.material_is_visible(m.id) and public.material_unlocked(m.id)) or public.material_cited_by_note(m.id))), '{}'::jsonb));
end;
$$;
revoke execute on function public.my_material_credits(uuid) from public, anon;
grant execute on function public.my_material_credits(uuid) to authenticated;
