-- 057: Import of faculty and students from a spreadsheet, and the NBA/NAAC coordinator role (DPR IA-3).
--  * faculty_roster: the institute admin imports faculty (name, email, department, designation). Each email also gets a "teacher"
--    role grant, so they can sign up even when their address is not on the institute's domain list; their department and name
--    are filled in when they sign up (or at once, if they already have an account).
--  * student_roster: the institute's student list (roll numbers, name, email, programme, semester, section). The institute admin
--    or the head of department imports it; it is the base for the one-identity-per-student record (DA-6, Stage 5).
--  * nba_coordinator: an institute-level admin role. Here it only exists and can be appointed; its read-only dashboards and the
--    evidence export come with Stage 6. It grants no access to any student or teacher record.

create table if not exists public.faculty_roster (
  email text primary key check (email = lower(email) and length(email) <= 200),
  name text not null default '' check (length(name) <= 160),
  department text not null check (length(btrim(department)) between 1 and 80),
  designation text not null default '' check (length(designation) <= 80),
  imported_at timestamptz not null default now()
);
create table if not exists public.student_roster (
  id uuid primary key default gen_random_uuid(),
  department text not null check (length(btrim(department)) between 1 and 80),
  institute_roll_no text not null check (length(btrim(institute_roll_no)) between 1 and 40),
  university_roll_no text not null default '' check (length(university_roll_no) <= 40),
  name text not null check (length(btrim(name)) between 1 and 160),
  email text not null default '' check (length(email) <= 200),
  programme_code text not null default '' check (length(programme_code) <= 20),
  semester_no integer check (semester_no is null or semester_no between 1 and 12),
  section text not null default '' check (length(section) <= 20),
  imported_at timestamptz not null default now()
);
create unique index if not exists student_roster_roll_uq on public.student_roster (lower(btrim(institute_roll_no)));
alter table public.faculty_roster enable row level security;
alter table public.student_roster enable row level security;
revoke all on public.faculty_roster from anon, authenticated;
revoke all on public.student_roster from anon, authenticated;

-- A faculty member who signs up later gets the imported department and name.
create or replace function public.faculty_roster_apply() returns trigger
language plpgsql security definer set search_path = public as $$
declare r public.faculty_roster;
begin
  select * into r from public.faculty_roster where email = lower(new.email);
  if r.email is not null then
    update public.profiles set department = coalesce(nullif(btrim(department), ''), r.department), full_name = coalesce(nullif(btrim(full_name), ''), nullif(r.name, ''), full_name)
     where id = new.id;
  end if;
  return null;
end $$;
drop trigger if exists faculty_roster_apply on public.profiles;
create trigger faculty_roster_apply after insert on public.profiles for each row execute function public.faculty_roster_apply();

-- p_rows: [{name, email, department, designation}], at most 500. Returns counts and the rows that were refused, with reasons.
create or replace function public.adm_import_faculty(p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_r text := public.adm_check(null); x jsonb; i integer := 0; v_added integer := 0; v_updated integer := 0; v_email text; v_dept text; v_bad jsonb := '[]'::jsonb;
begin
  if v_r is not null then return public.adm_refuse(v_r, 'import_faculty', null); end if;
  if not public.adm_is_institute_admin() then return public.adm_refuse('not_allowed', 'import_faculty', null); end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 500 then return jsonb_build_object('ok', false, 'error', 'size'); end if;
  for x in select * from jsonb_array_elements(p_rows) loop
    i := i + 1;
    v_email := lower(btrim(coalesce(x ->> 'email', '')));
    v_dept := btrim(coalesce(x ->> 'department', ''));
    if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then v_bad := v_bad || jsonb_build_object('row', i, 'reason', 'email'); continue; end if;
    if v_dept = '' or length(v_dept) > 80 then v_bad := v_bad || jsonb_build_object('row', i, 'reason', 'department'); continue; end if;
    if exists (select 1 from public.profiles p where lower(p.email) = v_email and (p.role::text in ('student', 'collaborator') or exists (select 1 from public.students s where s.user_id = p.id))) then
      v_bad := v_bad || jsonb_build_object('row', i, 'reason', 'student_account'); continue;
    end if;
    begin
      insert into public.faculty_roster (email, name, department, designation) values (v_email, left(btrim(coalesce(x ->> 'name', '')), 160), v_dept, left(btrim(coalesce(x ->> 'designation', '')), 80))
        on conflict (email) do update set name = excluded.name, department = excluded.department, designation = excluded.designation, imported_at = now();
      insert into public.role_grants (email, role, granted_by) values (v_email, 'teacher', auth.uid()) on conflict (email) do nothing;
      update public.profiles set department = v_dept, full_name = coalesce(nullif(btrim(full_name), ''), nullif(left(btrim(coalesce(x ->> 'name', '')), 160), ''), full_name) where lower(email) = v_email;
      if found then v_updated := v_updated + 1; else v_added := v_added + 1; end if;
    exception when check_violation then
      v_bad := v_bad || jsonb_build_object('row', i, 'reason', 'range');
    end;
  end loop;
  perform public.adm_log('import_faculty', 'import', 'faculty', null, jsonb_build_object('added', v_added, 'updated', v_updated, 'refused', jsonb_array_length(v_bad)));
  return jsonb_build_object('ok', true, 'added', v_added, 'updated', v_updated, 'refused', v_bad);
end $$;

-- p_rows: [{roll, universityRoll, name, email, programme, semester, section}], at most 1000, for one department.
create or replace function public.adm_import_students(p_dept text, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_r text := public.adm_check(p_dept); x jsonb; i integer := 0; v_added integer := 0; v_updated integer := 0; v_roll text; v_bad jsonb := '[]'::jsonb; v_sem integer; v_new boolean;
begin
  if v_r is not null then return public.adm_refuse(v_r, 'import_students', p_dept); end if;
  if not public.adm_is_institute_admin() and not exists (select 1 from public.admin_assignments a where a.user_id = auth.uid() and a.role = 'dept_admin'
        and lower(a.department) = lower(btrim(p_dept)) and a.revoked_at is null and a.valid_from <= current_date and (a.valid_to is null or a.valid_to >= current_date)) then
    return public.adm_refuse('not_allowed', 'import_students', p_dept);
  end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 1000 then return jsonb_build_object('ok', false, 'error', 'size'); end if;
  for x in select * from jsonb_array_elements(p_rows) loop
    i := i + 1;
    v_roll := btrim(coalesce(x ->> 'roll', ''));
    if v_roll = '' then v_bad := v_bad || jsonb_build_object('row', i, 'reason', 'roll'); continue; end if;
    if btrim(coalesce(x ->> 'name', '')) = '' then v_bad := v_bad || jsonb_build_object('row', i, 'reason', 'name'); continue; end if;
    v_sem := case when coalesce(x ->> 'semester', '') ~ '^\d{1,2}$' then (x ->> 'semester')::integer else null end;
    begin
      -- A roll number already held by another department is refused, never moved.
      if exists (select 1 from public.student_roster s where lower(btrim(s.institute_roll_no)) = lower(v_roll) and lower(s.department) <> lower(btrim(p_dept))) then
        v_bad := v_bad || jsonb_build_object('row', i, 'reason', 'other_department'); continue;
      end if;
      insert into public.student_roster (department, institute_roll_no, university_roll_no, name, email, programme_code, semester_no, section)
        values (btrim(p_dept), v_roll, left(btrim(coalesce(x ->> 'universityRoll', '')), 40), left(btrim(x ->> 'name'), 160), lower(left(btrim(coalesce(x ->> 'email', '')), 200)),
                left(upper(btrim(coalesce(x ->> 'programme', ''))), 20), v_sem, left(btrim(coalesce(x ->> 'section', '')), 20))
        on conflict (lower(btrim(institute_roll_no))) do update set university_roll_no = excluded.university_roll_no, name = excluded.name, email = excluded.email,
          programme_code = excluded.programme_code, semester_no = excluded.semester_no, section = excluded.section, imported_at = now()
        returning (xmax = 0) into v_new;
      if v_new then v_added := v_added + 1; else v_updated := v_updated + 1; end if;
    exception when check_violation then
      v_bad := v_bad || jsonb_build_object('row', i, 'reason', 'range');
    end;
  end loop;
  perform public.adm_log('import_students', 'import', 'students', p_dept, jsonb_build_object('added', v_added, 'updated', v_updated, 'refused', jsonb_array_length(v_bad)));
  return jsonb_build_object('ok', true, 'added', v_added, 'updated', v_updated, 'refused', v_bad);
end $$;

-- Counts of the imported student list, by programme, semester and section.
create or replace function public.adm_roster_summary(p_dept text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_r text := public.adm_check(p_dept);
begin
  if v_r is not null then return public.adm_refuse(v_r, 'roster', p_dept); end if;
  return jsonb_build_object('total', (select count(*) from public.student_roster where lower(department) = lower(btrim(p_dept))),
    'groups', coalesce((select jsonb_agg(jsonb_build_object('programme', programme_code, 'semester', semester_no, 'section', section, 'students', n) order by programme_code, semester_no, section)
      from (select programme_code, semester_no, section, count(*) n from public.student_roster where lower(department) = lower(btrim(p_dept)) group by 1, 2, 3) g), '[]'::jsonb),
    'faculty', (select count(*) from public.faculty_roster where lower(department) = lower(btrim(p_dept))));
end $$;

-- ---- NBA/NAAC coordinator role
do $$
declare c record;
begin
  for c in select conname from pg_constraint where conrelid = 'public.admin_assignments'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%role%' loop
    execute format('alter table public.admin_assignments drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.admin_assignments add constraint admin_assignments_role_ck check (role in ('institute_admin', 'dept_admin', 'authorised_admin', 'nba_coordinator'));
alter table public.admin_assignments add constraint admin_assignments_dept_ck check (role in ('institute_admin', 'nba_coordinator') or department is not null);
alter table public.admin_assignments add constraint admin_assignments_auth_ck check (role <> 'authorised_admin' or valid_to is not null);

create or replace function public.adm_appoint_coordinator(p_email text, p_valid_to date default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_r text := public.adm_check(null); v_u uuid; v_email text := lower(btrim(coalesce(p_email, ''))); v_id uuid;
begin
  if v_r is not null then return public.adm_refuse(v_r, 'appoint_coordinator', null); end if;
  if not public.adm_is_institute_admin() then return public.adm_refuse('not_allowed', 'appoint_coordinator', null); end if;
  if p_valid_to is not null and (p_valid_to < current_date or p_valid_to > current_date + 1460) then return jsonb_build_object('ok', false, 'error', 'dates'); end if;
  select p.id into v_u from public.profiles p where lower(p.email) = v_email and p.role::text not in ('student', 'collaborator')
     and not exists (select 1 from public.students s where s.user_id = p.id);
  if v_u is null then return jsonb_build_object('ok', false, 'error', 'no_account'); end if;
  if exists (select 1 from public.admin_assignments a where a.user_id = v_u and a.role = 'nba_coordinator' and a.revoked_at is null and (a.valid_to is null or a.valid_to >= current_date)) then
    return jsonb_build_object('ok', false, 'error', 'duplicate');
  end if;
  insert into public.admin_assignments (user_id, role, department, valid_to, appointed_by, note) values (v_u, 'nba_coordinator', null, p_valid_to, auth.uid(), 'NBA/NAAC coordinator') returning id into v_id;
  perform public.adm_log('appoint', 'admin', v_u::text, null, jsonb_build_object('email', v_email, 'role', 'nba_coordinator', 'validTo', p_valid_to));
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

revoke all on function public.adm_import_faculty(jsonb), public.adm_import_students(text, jsonb), public.adm_roster_summary(text), public.adm_appoint_coordinator(text, date), public.faculty_roster_apply() from public, anon;
grant execute on function public.adm_import_faculty(jsonb), public.adm_import_students(text, jsonb), public.adm_roster_summary(text), public.adm_appoint_coordinator(text, date) to authenticated;

create or replace function public.adm_coordinators()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_r text := public.adm_check(null);
begin
  if v_r is not null then return public.adm_refuse(v_r, 'coordinators', null); end if;
  if not public.adm_is_institute_admin() then return public.adm_refuse('not_allowed', 'coordinators', null); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'name', coalesce(nullif(p.full_name, ''), p.email), 'email', p.email, 'validTo', a.valid_to, 'revokedAt', a.revoked_at,
      'active', a.revoked_at is null and a.valid_from <= current_date and (a.valid_to is null or a.valid_to >= current_date)) order by a.created_at desc)
    from public.admin_assignments a join public.profiles p on p.id = a.user_id where a.role = 'nba_coordinator'), '[]'::jsonb);
end $$;
revoke all on function public.adm_coordinators() from public, anon;
grant execute on function public.adm_coordinators() to authenticated;
