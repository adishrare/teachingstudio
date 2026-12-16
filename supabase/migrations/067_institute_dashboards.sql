-- 067: department dashboards (DPR IA-9): the state of every course of the department in a year, in one list, for the institute admin,
-- the department's admins and the NBA/NAAC coordinator (read only). Numbers come from what is stored in the database; the CO attainment
-- values themselves are computed in the teacher's workspace and arrive when the teacher publishes them (course_po_attainment).
create or replace function public.adm_dashboard(p_dept text, p_year text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_r text := public.gap_access(p_dept);
begin
  if v_r is not null then return public.adm_refuse(v_r, 'dashboard', p_dept); end if;
  return jsonb_build_object('ok', true, 'courses', coalesce((
    select jsonb_agg(x order by x ->> 'semester', x ->> 'code') from (
      select jsonb_build_object(
        'courseId', c.id, 'code', c.code, 'name', c.name, 'type', c.course_type::text, 'semester', lpad(c.semester_number::text, 2, '0'), 'section', c.section,
        'teacher', coalesce(nullif(t.full_name, ''), t.email), 'programme', (select pg.code from public.course_offerings o join public.programmes pg on pg.id = o.programme_id where o.id = c.offering_id),
        'students', (select count(*) from public.course_enrollments ce where ce.course_id = c.id),
        'cos', (select count(*) from public.course_outcomes co where co.course_id = c.id),
        'cosMapped', (select count(*) from public.course_outcomes co where co.course_id = c.id and exists (select 1 from public.co_po_maps m where m.co_id = co.id)),
        'published', (select count(*) from public.course_po_attainment a where a.course_id = c.id),
        'publishedAt', (select max(a.published_at) from public.course_po_attainment a where a.course_id = c.id),
        'topics', (select count(*) from public.topics tp where tp.course_id = c.id),
        'taught', (select count(*) from public.topics tp where tp.course_id = c.id and tp.actual_date is not null),
        'tests', (select count(*) from public.tests ts where ts.course_id = c.id),
        'assignments', (select count(*) from public.assignments a where a.course_id = c.id and a.state <> 'draft'),
        'live', (select count(*) from public.ca_sessions s where s.course_id = c.id and s.state = 'completed'),
        'rubricsInternal', (select count(*) from public.rubrics r where r.course_id = c.id and r.kind = 'internal'),
        'rubricsExternal', (select count(*) from public.rubrics r where r.course_id = c.id and r.kind = 'external'),
        'linked', c.offering_id is not null) as x
      from public.courses c
      join public.profiles t on t.id = c.teacher_id
      join public.semesters sm on sm.id = c.semester_id
      join public.academic_years ay on ay.id = sm.academic_year_id
     where lower(btrim(coalesce(t.department, ''))) = lower(btrim(p_dept)) and (p_year is null or ay.label = p_year)) q), '[]'::jsonb));
end $$;
revoke all on function public.adm_dashboard(text, text) from public, anon;
grant execute on function public.adm_dashboard(text, text) to authenticated;
