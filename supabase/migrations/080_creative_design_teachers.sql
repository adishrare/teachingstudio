-- 080: Creative Design, teacher side (decided 2026-12-20). Run after 079.
-- A teacher can also start a project and add students from their own classes. Any member of a project (a student or a supervising teacher) can add
-- more students; a teacher may only add students from their own classes. Added students show only inside the project and in the teacher's
-- "Students" list under Creative design: they are NOT added to the teacher's class lists. Added students can leave the project at any time.
-- The person who starts a project (the student lead, or the teacher who created it) is its owner: only the owner edits or deletes it.

create or replace function public.cd_owner(p_id uuid, p_user uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.creative_projects p where p.id = p_id and p.created_by = p_user
    and (public.cd_role(p_user) = 'teacher' or exists (select 1 from public.creative_members m where m.project_id = p.id and m.user_id = p_user and m.role = 'lead')));
$$;

create or replace function public.cd_row(p_id uuid, p_user uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', p.id, 'title', p.title, 'summary', p.summary, 'description', p.description, 'field', p.field, 'department', p.department,
    'sponsorType', p.sponsor_type, 'sponsorName', p.sponsor_name, 'visibility', p.visibility, 'status', p.status, 'months', p.months,
    'createdAt', p.created_at, 'updatedAt', p.updated_at, 'createdBy', public.cd_name(p.created_by), 'myRole', public.cd_my_role(p.id, p_user),
    'owner', public.cd_owner(p.id, p_user),
    'memberCount', (select count(*) from public.creative_members m where m.project_id = p.id and m.status = 'joined'),
    'supervisors', coalesce((select jsonb_agg(public.cd_name(s.user_id) order by s.created_at) from public.creative_supervisors s where s.project_id = p.id), '[]'::jsonb))
  from public.creative_projects p where p.id = p_id;
$$;

-- Create or edit. Students: as before (the student becomes the lead). Teachers: the teacher becomes a supervisor and the owner.
create or replace function public.creative_save(p_id uuid, p_title text, p_summary text, p_description text, p_field text, p_department text, p_sponsor_type text, p_sponsor_name text,
  p_visibility text, p_months integer, p_teachers uuid[]) returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); r text := public.cd_role(auth.uid()); v_id uuid := p_id;
  v_t uuid[] := coalesce((select array_agg(distinct x) from unnest(coalesce(p_teachers, '{}'::uuid[])) x), '{}'::uuid[]);
  v_dept text := left(btrim(coalesce(p_department, '')), 60);
begin
  if r is null then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  if r = 'teacher' then v_t := (select array_agg(distinct x) from unnest(v_t || u) x); end if;
  if length(btrim(coalesce(p_title, ''))) < 3 then return jsonb_build_object('ok', false, 'error', 'title'); end if;
  if p_sponsor_type not in ('self', 'industry', 'institute') then return jsonb_build_object('ok', false, 'error', 'sponsor'); end if;
  if p_sponsor_type = 'industry' and length(btrim(coalesce(p_sponsor_name, ''))) < 2 then return jsonb_build_object('ok', false, 'error', 'sponsor_name'); end if;
  if p_visibility not in ('private', 'institute') then return jsonb_build_object('ok', false, 'error', 'visibility'); end if;
  if array_length(v_t, 1) > 8 then return jsonb_build_object('ok', false, 'error', 'too_many_teachers'); end if;
  if exists (select 1 from unnest(v_t) x where public.cd_role(x) is distinct from 'teacher') then return jsonb_build_object('ok', false, 'error', 'bad_teacher'); end if;
  if v_id is null then
    if (select count(*) from public.creative_projects c where c.created_by = u and c.status <> 'closed') >= 20 then return jsonb_build_object('ok', false, 'error', 'too_many_projects'); end if;
    insert into public.creative_projects (title, summary, description, field, department, sponsor_type, sponsor_name, visibility, months, created_by)
      values (btrim(p_title), left(btrim(coalesce(p_summary, '')), 400), left(btrim(coalesce(p_description, '')), 3000), left(btrim(coalesce(p_field, '')), 60), v_dept, p_sponsor_type,
        case when p_sponsor_type = 'self' then '' else left(btrim(coalesce(p_sponsor_name, '')), 120) end, p_visibility, p_months, u) returning id into v_id;
    if r = 'student' then insert into public.creative_members (project_id, user_id, role, status, department) values (v_id, u, 'lead', 'joined', v_dept); end if;
  else
    if not public.cd_owner(v_id, u) then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
    update public.creative_projects set title = btrim(p_title), summary = left(btrim(coalesce(p_summary, '')), 400), description = left(btrim(coalesce(p_description, '')), 3000),
      field = left(btrim(coalesce(p_field, '')), 60), department = v_dept, sponsor_type = p_sponsor_type,
      sponsor_name = case when p_sponsor_type = 'self' then '' else left(btrim(coalesce(p_sponsor_name, '')), 120) end, visibility = p_visibility, months = p_months, updated_at = now()
      where id = v_id;
    if r = 'student' then update public.creative_members set department = v_dept where project_id = v_id and user_id = u and v_dept <> ''; end if;
    delete from public.creative_supervisors where project_id = v_id and not (user_id = any (v_t));
  end if;
  insert into public.creative_supervisors (project_id, user_id, tagged_by) select v_id, x, u from unnest(v_t) x on conflict do nothing;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

create or replace function public.creative_delete(p_id uuid) returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.cd_owner(p_id, auth.uid()) then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  delete from public.creative_projects where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

-- The owner cannot leave or step down; they close or delete the project instead.
create or replace function public.creative_leave(p_id uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid();
begin
  if public.cd_owner(p_id, u) then return jsonb_build_object('ok', false, 'error', 'lead_cannot_leave'); end if;
  delete from public.creative_members where project_id = p_id and user_id = u and role = 'member';
  delete from public.creative_supervisors where project_id = p_id and user_id = u;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.creative_supervise(p_id uuid, p_on boolean) returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); p public.creative_projects;
begin
  if public.cd_role(u) is distinct from 'teacher' then return jsonb_build_object('ok', false, 'error', 'teachers_only'); end if;
  select * into p from public.creative_projects where id = p_id;
  if p.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if p_on then
    if p.visibility <> 'institute' and public.cd_my_role(p_id, u) is null then return jsonb_build_object('ok', false, 'error', 'not_open'); end if;
    if (select count(*) from public.creative_supervisors s where s.project_id = p_id) >= 8 then return jsonb_build_object('ok', false, 'error', 'too_many_teachers'); end if;
    insert into public.creative_supervisors (project_id, user_id, tagged_by) values (p_id, u, u) on conflict do nothing;
  else
    if public.cd_owner(p_id, u) then return jsonb_build_object('ok', false, 'error', 'lead_cannot_leave'); end if;
    delete from public.creative_supervisors where project_id = p_id and user_id = u;
  end if;
  update public.creative_projects set updated_at = now() where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

-- Find students to add. A teacher finds students of their own classes (an empty search lists them all). A student searches everyone by name (2+ letters).
-- Each result shows the name and the last four digits of the roll number, like the leaderboards do, and never contact details or marks.
create or replace function public.creative_student_search(p_id uuid, p_q text) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare u uuid := auth.uid(); r text := public.cd_role(auth.uid()); q text := lower(btrim(coalesce(p_q, '')));
begin
  if coalesce(public.cd_my_role(p_id, u), '') not in ('lead', 'member', 'supervisor') then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  if r = 'student' and length(q) < 2 then return jsonb_build_object('ok', true, 'students', '[]'::jsonb); end if;
  return jsonb_build_object('ok', true, 'students', coalesce((select jsonb_agg(x order by x ->> 'name') from (
    select distinct on (s.user_id) jsonb_build_object('userId', s.user_id, 'name', s.name, 'label', right(s.institute_roll_no, 4),
        'classes', case when r = 'teacher' then (select string_agg(distinct c.code, ', ') from public.course_enrollments e join public.courses c on c.id = e.course_id where e.student_id = s.id and c.teacher_id = u) else '' end) as x
    from public.students s
    where s.user_id is not null and s.user_id <> u
      and not exists (select 1 from public.creative_members m where m.project_id = p_id and m.user_id = s.user_id and m.status = 'joined')
      and (q = '' or lower(s.name) like '%' || replace(replace(q, '%', ''), '_', '') || '%')
      and (r = 'student' or exists (select 1 from public.course_enrollments e join public.courses c on c.id = e.course_id where e.student_id = s.id and c.teacher_id = u))
    order by s.user_id, s.name limit 60) t), '[]'::jsonb));
end $$;

-- Add students to the project. They join at once and can leave when they like.
create or replace function public.creative_add_students(p_id uuid, p_students uuid[]) returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); r text := public.cd_role(auth.uid()); v uuid[] := coalesce((select array_agg(distinct x) from unnest(coalesce(p_students, '{}'::uuid[])) x), '{}'::uuid[]); x uuid; v_by text := public.cd_name(auth.uid());
begin
  if coalesce(public.cd_my_role(p_id, u), '') not in ('lead', 'member', 'supervisor') then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  if coalesce(array_length(v, 1), 0) = 0 then return jsonb_build_object('ok', false, 'error', 'empty'); end if;
  if exists (select 1 from unnest(v) y where public.cd_role(y) is distinct from 'student') then return jsonb_build_object('ok', false, 'error', 'bad_student'); end if;
  if r = 'teacher' and exists (select 1 from unnest(v) y where not exists (select 1 from public.students s join public.course_enrollments e on e.student_id = s.id join public.courses c on c.id = e.course_id where s.user_id = y and c.teacher_id = u)) then
    return jsonb_build_object('ok', false, 'error', 'not_your_class');
  end if;
  foreach x in array v loop
    if exists (select 1 from public.creative_members m where m.project_id = p_id and m.user_id = x and m.status = 'joined') then continue; end if;
    if (select count(*) from public.creative_members m where m.project_id = p_id and m.status = 'joined') >= 12 then return jsonb_build_object('ok', false, 'error', 'full'); end if;
    insert into public.creative_members (project_id, user_id, role, status, message) values (p_id, x, 'member', 'joined', left('Added by ' || v_by, 300))
      on conflict (project_id, user_id) do update set status = 'joined';
  end loop;
  update public.creative_projects set updated_at = now() where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

-- For a teacher: every student in the projects they supervise, with the projects, and whether the student is in one of the teacher's own classes.
create or replace function public.creative_my_students() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare u uuid := auth.uid();
begin
  if public.cd_role(u) is distinct from 'teacher' then return jsonb_build_object('ok', false, 'error', 'teachers_only'); end if;
  return jsonb_build_object('ok', true, 'students', coalesce((select jsonb_agg(row order by row ->> 'name') from (
    select jsonb_build_object('userId', m.user_id, 'name', public.cd_name(m.user_id), 'label', right(coalesce(s.institute_roll_no, ''), 4), 'department', max(m.department),
      'inMyClass', bool_or(exists (select 1 from public.course_enrollments e join public.courses c on c.id = e.course_id where e.student_id = s.id and c.teacher_id = u)),
      'projects', jsonb_agg(jsonb_build_object('id', p.id, 'title', p.title) order by p.updated_at desc)) as row
    from public.creative_supervisors sv
    join public.creative_projects p on p.id = sv.project_id
    join public.creative_members m on m.project_id = p.id and m.status = 'joined'
    left join public.students s on s.user_id = m.user_id
    where sv.user_id = u group by m.user_id, s.id, s.institute_roll_no) t), '[]'::jsonb));
end $$;

revoke all on function public.cd_owner(uuid, uuid), public.cd_row(uuid, uuid) from public, anon, authenticated;
revoke all on function public.creative_student_search(uuid, text), public.creative_add_students(uuid, uuid[]), public.creative_my_students() from public, anon, authenticated;
grant execute on function public.creative_student_search(uuid, text), public.creative_add_students(uuid, uuid[]), public.creative_my_students() to authenticated;
