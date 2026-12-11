-- 027: (1) slides cited by a released class note can be read by the course's students.
-- A class note shows figures cut from the slides the teacher used in class. Those slide files are often
-- not released as study materials themselves, so the figures came out blank in the student's view.
-- A student may now read a file only when a released, unlocked class note of the same course cites it.

create or replace function public.material_cited_by_note(p_material uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from public.materials src
    join public.materials n on n.course_id = src.course_id and n.kind = 'note' and n.note_text is not null
    where src.id = p_material
      and src.kind = 'file'
      and public.is_course_student(src.course_id)
      and public.material_is_visible(n.id)
      and public.material_unlocked(n.id)
      and position('m' || left(regexp_replace(src.id::text, '[^0-9a-fA-F]', '', 'g'), 5) in lower(n.note_text)) > 0
  );
$$;

create or replace function public.can_read_material_object(p_name text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.materials m
    where m.id = public.try_uuid(split_part(p_name, '/', 2))
      and m.course_id = public.try_uuid(split_part(p_name, '/', 1))
      and public.is_course_student(m.course_id)
      and (
        (public.material_is_visible(m.id) and public.material_unlocked(m.id))
        or public.material_cited_by_note(m.id)
      )
      and exists (
        select 1 from jsonb_array_elements(m.versions) v
        where v->>'storagePath' = p_name and (v->>'version')::int = m.current_version
      )
  );
$$;

-- The slide files a student's released notes cite: id, title and current file, nothing else.
create or replace function public.my_note_figure_sources(p_course uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', m.id, 'title', m.title,
    'file', (select v from jsonb_array_elements(m.versions) v where (v->>'version')::int = m.current_version limit 1)
  )), '[]'::jsonb)
  from public.materials m
  where m.course_id = p_course and public.is_course_student(p_course) and public.material_cited_by_note(m.id);
$$;

revoke execute on function public.material_cited_by_note(uuid), public.my_note_figure_sources(uuid) from public, anon;
grant execute on function public.material_cited_by_note(uuid), public.my_note_figure_sources(uuid) to authenticated;

-- (2) The course cards show one bar per kind of work. Attendance is added (days present / days held),
-- and a mastery check counts as partly done while it is in progress: 100 once passed, otherwise the
-- share of its questions answered right so far. "percent" is the average over the released checks.
create or replace function public.my_course_progress()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'courseId', c.id,
    'assignments', jsonb_build_object(
      'total', (select count(*) from public.assignments a where a.course_id = c.id and a.state <> 'draft'),
      'done', (select count(*) from public.assignments a where a.course_id = c.id and a.state <> 'draft' and exists (
        select 1 from public.assignment_submissions s where s.assignment_id = a.id and s.student_id = public.my_student_in_course(c.id) and s.status in ('submitted', 'late')))),
    'mastery', jsonb_build_object(
      'total', (select count(*) from public.mastery_sets m where m.course_id = c.id and m.status = 'ready' and m.released_at is not null),
      'done', (select count(*) from public.mastery_sets m where m.course_id = c.id and m.status = 'ready' and m.released_at is not null and exists (
        select 1 from public.mastery_attempts t where t.set_id = m.id and t.student_id = public.my_student_in_course(c.id) and t.status in ('passed', 'forced'))),
      'percent', (select round(avg(case
          when t.status in ('passed', 'forced') then 100
          when t.id is null then 0
          else 100.0 * t.correct_count / greatest(1, jsonb_array_length(t.slots)) end))
        from public.mastery_sets m
        left join public.mastery_attempts t on t.set_id = m.id and t.student_id = public.my_student_in_course(c.id)
        where m.course_id = c.id and m.status = 'ready' and m.released_at is not null)),
    'quizzes', jsonb_build_object(
      'total', (select count(*) from public.ca_sessions q where q.course_id = c.id and q.state = 'completed'),
      'done', (select count(*) from public.ca_sessions q where q.course_id = c.id and q.state = 'completed' and exists (
        select 1 from public.ca_responses r where r.session_id = q.id and r.student_id = public.my_student_in_course(c.id)))),
    'tests', jsonb_build_object(
      'total', (select count(*) from public.tests t where t.course_id = c.id),
      'done', (select count(*) from public.tests t where t.course_id = c.id and exists (
        select 1 from public.test_marks m where m.test_id = t.id and m.student_id = public.my_student_in_course(c.id)))),
    'attendance', jsonb_build_object(
      'total', (select count(*) from public.attendance_sessions s
                join public.attendance_entries e on e.session_id = s.id and e.student_id = public.my_student_in_course(c.id)
                where s.course_id = c.id),
      'done', (select count(*) from public.attendance_sessions s
                join public.attendance_entries e on e.session_id = s.id and e.student_id = public.my_student_in_course(c.id)
                where s.course_id = c.id and e.present))
  ) order by c.code), '[]'::jsonb)
  from public.courses c
  where public.my_student_in_course(c.id) is not null;
$$;
revoke execute on function public.my_course_progress() from public, anon;
grant execute on function public.my_course_progress() to authenticated;
