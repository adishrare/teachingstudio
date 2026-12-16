-- 064: gap and clash flags for the allocation view (DA-10, DA-11) and the lab group of a student (DA-8).
--  * offeringsWithoutCourse: an offering of the year that no teacher has linked a course to.
--  * rosterNotEnrolled: a student on the imported roster (semester and section known) who is in no course of the department this year.
--  * missingFromSubject: a student who is in some courses of a semester and section but not in another course of the same semester and section
--    (a lab or elective may differ on purpose, so this is a "check", not an error).
create or replace function public.adm_allocation_checks(p_dept text, p_year text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_r text := public.adm_check(p_dept);
begin
  if v_r is not null then return public.adm_refuse(v_r, 'allocation', p_dept); end if;
  return jsonb_build_object(
    'offeringsWithoutCourse', coalesce((select jsonb_agg(jsonb_build_object('code', o.course_code, 'name', o.course_name, 'semester', o.semester_no, 'section', o.section) order by o.semester_no, o.course_code)
        from public.course_offerings o
       where lower(o.department) = lower(btrim(p_dept)) and (p_year is null or o.academic_year = p_year)
         and not exists (select 1 from public.courses c where c.offering_id = o.id)), '[]'::jsonb),
    'rosterNotEnrolled', coalesce((select jsonb_agg(jsonb_build_object('roll', lower(btrim(s.institute_roll_no)), 'name', s.name, 'semester', s.semester_no, 'section', s.section) order by s.semester_no, s.name)
        from public.student_roster s
       where lower(s.department) = lower(btrim(p_dept)) and s.semester_no is not null
         and not exists (select 1 from public.adm_rows(p_dept, p_year) r where r.roll = lower(btrim(s.institute_roll_no)))), '[]'::jsonb),
    'missingFromSubject', coalesce((select jsonb_agg(jsonb_build_object('roll', m.roll, 'name', m.name, 'semester', m.sem, 'section', m.section, 'missing', m.missing) order by m.sem, m.name)
        from (
          with cs as (select distinct r.course_id, r.course_code, r.semester_number as sem, coalesce(r.section, '') as section from public.adm_rows(p_dept, p_year) r),
          st as (select r.roll, min(r.student_name) as name, r.semester_number as sem, coalesce(r.section, '') as section, array_agg(distinct r.course_id) as has
                   from public.adm_rows(p_dept, p_year) r group by r.roll, r.semester_number, coalesce(r.section, ''))
          select st.roll, st.name, st.sem, st.section, array_agg(cs.course_code order by cs.course_code) as missing
            from st join cs on cs.sem = st.sem and cs.section = st.section and not (cs.course_id = any (st.has))
           group by st.roll, st.name, st.sem, st.section) m), '[]'::jsonb));
end $$;

-- Lab and team groups a student belongs to in the department's courses (the teacher's own groups; names, day, time and room only).
create or replace function public.adm_student_groups(p_dept text, p_year text, p_roll text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_r text := public.adm_check(p_dept);
begin
  if v_r is not null then return public.adm_refuse(v_r, 'student', p_dept); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('courseId', g.course_id, 'code', co.code, 'group', g.name, 'kind', g.kind, 'day', g.lab_day, 'time', g.lab_time, 'room', g.room) order by co.code, g.name)
    from public.student_groups g
    join public.courses co on co.id = g.course_id
    join public.profiles t on t.id = co.teacher_id
    join public.semesters sm on sm.id = co.semester_id join public.academic_years ay on ay.id = sm.academic_year_id
   where not g.archived and lower(btrim(coalesce(t.department, ''))) = lower(btrim(p_dept)) and (p_year is null or ay.label = p_year)
     and exists (select 1 from public.students s where s.id = any (g.student_ids) and lower(btrim(s.institute_roll_no)) = lower(btrim(coalesce(p_roll, ''))))), '[]'::jsonb);
end $$;

revoke all on function public.adm_allocation_checks(text, text), public.adm_student_groups(text, text, text) from public, anon;
grant execute on function public.adm_allocation_checks(text, text), public.adm_student_groups(text, text, text) to authenticated;
