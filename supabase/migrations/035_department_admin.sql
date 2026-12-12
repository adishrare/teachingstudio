-- 035: Department admin console (DPR 4.4, DA-1 to DA-23; IA-12 audit log).
-- Admin accounts are never self-service. EduLoom creates the first institute admin under the contract with
-- public.adm_provision(...) (run in the SQL Editor; no client can call it). The institute admin or the HoD
-- then appoints authorised admins for a stated period. Admin access comes ONLY from admin_assignments, so a
-- head of department keeps their teacher account and role. Every admin function needs two-step verification
-- (an aal2 session) unless the operator switches app_settings 'admin_require_2fa' off for a pilot, checks the
-- department, and writes to the audit log. Nothing here is reachable by teachers, students or collaborators.

create table if not exists public.admin_assignments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null check (role in ('institute_admin', 'dept_admin', 'authorised_admin')),
  department text,
  valid_from date not null default current_date,
  valid_to date,
  appointed_by uuid references public.profiles(id) on delete set null,
  note text not null default '' check (char_length(note) <= 300),
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  check (role = 'institute_admin' or department is not null),
  check (role <> 'authorised_admin' or valid_to is not null),
  check (valid_to is null or valid_to >= valid_from)
);
create index if not exists admin_assignments_user_idx on public.admin_assignments (user_id);
alter table public.admin_assignments enable row level security;
revoke all on public.admin_assignments from anon, authenticated;

create table if not exists public.admin_audit_log (
  id uuid primary key default gen_random_uuid(),
  at timestamptz not null default now(),
  actor uuid references public.profiles(id) on delete set null,
  actor_name text not null default '',
  action text not null,
  subject_type text not null default '',
  subject text not null default '',
  department text,
  detail jsonb not null default '{}'::jsonb
);
create index if not exists admin_audit_log_dept_idx on public.admin_audit_log (department, at desc);
alter table public.admin_audit_log enable row level security;
revoke all on public.admin_audit_log from anon, authenticated;

create table if not exists public.admin_settings (
  department text primary key,
  slow_percentile integer not null default 25 check (slow_percentile between 1 and 50),
  fast_percentile integer not null default 80 check (fast_percentile between 50 and 99),
  min_subjects integer not null default 2 check (min_subjects between 1 and 10),
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.admin_settings enable row level security;
revoke all on public.admin_settings from anon, authenticated;

insert into public.app_settings (key, value) values ('admin_require_2fa', 'true'::jsonb) on conflict (key) do nothing;

-- ---------------------------------------------------------------------------------------------------------------
-- Access helpers
create or replace function public.adm_two_step_ok()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select (value #>> '{}')::boolean from public.app_settings where key = 'admin_require_2fa'), true) is false
      or coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'aal', '') = 'aal2';
$$;

create or replace function public.adm_is_institute_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admin_assignments a
    where a.user_id = auth.uid() and a.role = 'institute_admin' and a.revoked_at is null
      and a.valid_from <= current_date and (a.valid_to is null or a.valid_to >= current_date));
$$;

create or replace function public.adm_departments()
returns text[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct d order by d), '{}') from (
    select btrim(p.department) as d from public.profiles p
     where public.adm_is_institute_admin() and btrim(coalesce(p.department, '')) <> '' and p.role::text not in ('student', 'collaborator')
    union
    select btrim(a.department) from public.admin_assignments a
     where a.user_id = auth.uid() and a.role in ('dept_admin', 'authorised_admin') and a.revoked_at is null
       and a.valid_from <= current_date and (a.valid_to is null or a.valid_to >= current_date)) q;
$$;

-- null when the caller may use this department; otherwise a short reason. A refusal is written to the audit log
-- by adm_refuse (the caller returns, it does not raise, so the log entry is kept).
create or replace function public.adm_check(p_dept text)
returns text language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then return 'signin'; end if;
  if not exists (select 1 from public.admin_assignments a where a.user_id = auth.uid() and a.revoked_at is null
                  and a.valid_from <= current_date and (a.valid_to is null or a.valid_to >= current_date)) then return 'not_admin'; end if;
  if not public.adm_two_step_ok() then return 'two_step'; end if;
  if p_dept is not null and not exists (select 1 from unnest(public.adm_departments()) d where lower(d) = lower(btrim(p_dept))) then return 'department'; end if;
  return null;
end;
$$;

create or replace function public.adm_log(p_action text, p_type text, p_subject text, p_dept text, p_detail jsonb default '{}'::jsonb)
returns void language sql security definer set search_path = public as $$
  insert into public.admin_audit_log (actor, actor_name, action, subject_type, subject, department, detail)
  select auth.uid(), coalesce(nullif(pr.full_name, ''), pr.email, ''), p_action, p_type, p_subject, nullif(btrim(coalesce(p_dept, '')), ''), p_detail
    from (select 1) x left join public.profiles pr on pr.id = auth.uid();
$$;

create or replace function public.adm_refuse(p_reason text, p_action text, p_dept text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if p_reason <> 'signin' then perform public.adm_log('refused', 'access', p_action, p_dept, jsonb_build_object('reason', p_reason)); end if;
  return jsonb_build_object('denied', p_reason);
end;
$$;

create or replace function public.adm_my_access()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'twoStep', public.adm_two_step_ok(),
    'instituteAdmin', public.adm_is_institute_admin(),
    'departments', to_jsonb(public.adm_departments()),
    'assignments', coalesce((select jsonb_agg(jsonb_build_object('role', a.role, 'department', a.department, 'validTo', a.valid_to) order by a.created_at)
        from public.admin_assignments a where a.user_id = auth.uid() and a.revoked_at is null
         and a.valid_from <= current_date and (a.valid_to is null or a.valid_to >= current_date)), '[]'::jsonb));
$$;

create or replace function public.adm_settings_of(p_dept text)
returns public.admin_settings language sql stable security definer set search_path = public as $$
  select coalesce((select s from public.admin_settings s where lower(s.department) = lower(btrim(p_dept))),
                  row(btrim(p_dept), 25, 80, 2, null, now())::public.admin_settings);
$$;

-- One row per student per course of the department's teachers, with the measures the console compares.
-- Subject score = mean test percentage; percentile is within the class and only given for 5 or more scored students (DA-13).
create or replace function public.adm_rows(p_dept text, p_year text default null)
returns table (
  roll text, student_name text, student_email text, course_id uuid, course_code text, course_name text, course_type text,
  section text, semester_number integer, ay text, teacher_id uuid, teacher_name text, class_size integer,
  att_pct numeric, test_pct numeric, asg_pct numeric, percentile numeric)
language sql stable security definer set search_path = public as $$
  with c as (
    select co.id, co.code, co.name, co.course_type::text as ctype, co.section, co.semester_number, ay.label as ay, t.id as tid,
           coalesce(nullif(t.full_name, ''), t.email) as tname
      from public.courses co
      join public.profiles t on t.id = co.teacher_id
      join public.semesters sm on sm.id = co.semester_id
      join public.academic_years ay on ay.id = sm.academic_year_id
     where lower(btrim(coalesce(t.department, ''))) = lower(btrim(p_dept)) and (p_year is null or ay.label = p_year)
  ), e as (
    select c.*, s.id as sid, lower(btrim(s.institute_roll_no)) as roll, s.name as sname, lower(btrim(s.email)) as semail,
           count(*) over (partition by c.id) as n
      from c join public.course_enrollments ce on ce.course_id = c.id join public.students s on s.id = ce.student_id
  ), att as (
    select a.course_id, en.student_id, 100.0 * count(*) filter (where en.present) / nullif(count(*), 0) as pct
      from public.attendance_entries en join public.attendance_sessions a on a.id = en.session_id
     where a.course_id in (select id from c) group by a.course_id, en.student_id
  ), tst as (
    select t.course_id, m.student_id, avg(m.total * 100.0 / t.full_marks) as pct
      from public.tests t
      join (select test_id, student_id, sum(marks_obtained) as total from public.test_marks group by test_id, student_id) m on m.test_id = t.id
     where t.course_id in (select id from c) group by t.course_id, m.student_id
  ), asg as (
    select a.course_id, s.student_id,
           100.0 * count(distinct a.id) filter (where s.status in ('submitted', 'late')) / nullif((select count(*) from public.assignments x where x.course_id = a.course_id and x.state <> 'draft'), 0) as pct
      from public.assignments a join public.assignment_submissions s on s.assignment_id = a.id
     where a.course_id in (select id from c) and a.state <> 'draft' group by a.course_id, s.student_id
  ), j as (
    select e.*, att.pct as att_pct, tst.pct as test_pct, asg.pct as asg_pct,
           count(tst.pct) over (partition by e.id) as scored
      from e left join att on att.course_id = e.id and att.student_id = e.sid
             left join tst on tst.course_id = e.id and tst.student_id = e.sid
             left join asg on asg.course_id = e.id and asg.student_id = e.sid
  ), r as (
    select j.id, j.sid, percent_rank() over (partition by j.id order by j.test_pct) as pr
      from j where j.test_pct is not null and j.scored >= 5
  )
  select j.roll, j.sname, j.semail, j.id, j.code, j.name, j.ctype, j.section, j.semester_number, j.ay, j.tid, j.tname, j.n::integer,
         round(j.att_pct, 1), round(j.test_pct, 1), round(j.asg_pct, 1), round(100 * r.pr::numeric, 0)
    from j left join r on r.id = j.id and r.sid = j.sid;
$$;

-- One row per student identity (matched by institute roll number across every teacher, DA-6): combined percentile
-- is the mean of the subject percentiles; slow / fast / none / unclassified follow the department settings (DA-14).
create or replace function public.adm_learners(p_dept text, p_year text)
returns table (roll text, student_name text, email text, subjects integer, scored integer, combined numeric, lowest numeric,
               slow_subjects integer, att_avg numeric, status text)
language sql stable security definer set search_path = public as $$
  with st as (select * from public.adm_settings_of(p_dept)),
  g as (
    select r.roll, min(r.student_name) as student_name, min(r.student_email) as email, count(*)::integer as subjects,
           count(r.percentile)::integer as scored, round(avg(r.percentile), 0) as combined, min(r.percentile) as lowest,
           (count(*) filter (where r.percentile < (select slow_percentile from st)))::integer as slow_subjects,
           round(avg(r.att_pct), 0) as att_avg
      from public.adm_rows(p_dept, p_year) r group by r.roll)
  select g.roll, g.student_name, g.email, g.subjects, g.scored, g.combined, g.lowest, g.slow_subjects, g.att_avg,
         case when g.scored < (select min_subjects from st) then 'unclassified'
              when g.combined < (select slow_percentile from st) or g.slow_subjects >= 2 then 'slow'
              when g.combined >= (select fast_percentile from st) and g.lowest >= 50 then 'fast'
              else 'none' end
    from g;
$$;

create or replace function public.adm_years(p_dept text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_r text := public.adm_check(p_dept);
begin
  if v_r is not null then return public.adm_refuse(v_r, 'years', p_dept); end if;
  return coalesce((select jsonb_agg(label order by label desc) from (
    select distinct ay.label from public.courses co join public.profiles t on t.id = co.teacher_id
      join public.semesters sm on sm.id = co.semester_id join public.academic_years ay on ay.id = sm.academic_year_id
     where lower(btrim(coalesce(t.department, ''))) = lower(btrim(p_dept))) q), '[]'::jsonb);
end;
$$;

create or replace function public.adm_overview(p_dept text, p_year text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_r text := public.adm_check(p_dept);
begin
  if v_r is not null then return public.adm_refuse(v_r, 'overview', p_dept); end if;
  return jsonb_build_object(
    'teachers', (select count(distinct r.teacher_id) from public.adm_rows(p_dept, p_year) r),
    'teachersInDepartment', (select count(*) from public.profiles p where lower(btrim(coalesce(p.department, ''))) = lower(btrim(p_dept)) and p.role::text not in ('student', 'collaborator')),
    'courses', (select count(distinct r.course_id) from public.adm_rows(p_dept, p_year) r),
    'students', (select count(*) from public.adm_learners(p_dept, p_year)),
    'slow', (select count(*) from public.adm_learners(p_dept, p_year) where status = 'slow'),
    'fast', (select count(*) from public.adm_learners(p_dept, p_year) where status = 'fast'),
    'unclassified', (select count(*) from public.adm_learners(p_dept, p_year) where status = 'unclassified'),
    'lowAttendance', (select count(*) from public.adm_learners(p_dept, p_year) where att_avg < 65),
    'emptyCourses', (select count(*) from public.courses co join public.profiles t on t.id = co.teacher_id
        join public.semesters sm on sm.id = co.semester_id join public.academic_years ay on ay.id = sm.academic_year_id
       where lower(btrim(coalesce(t.department, ''))) = lower(btrim(p_dept)) and (p_year is null or ay.label = p_year)
         and not exists (select 1 from public.course_enrollments ce where ce.course_id = co.id)),
    'settings', (select to_jsonb(s) - 'updated_by' from public.adm_settings_of(p_dept) s));
end;
$$;

create or replace function public.adm_students(p_dept text, p_year text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_r text := public.adm_check(p_dept);
begin
  if v_r is not null then return public.adm_refuse(v_r, 'students', p_dept); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('roll', l.roll, 'name', l.student_name, 'email', l.email, 'subjects', l.subjects,
      'combined', l.combined, 'attendance', l.att_avg, 'status', l.status, 'slowSubjects', l.slow_subjects) order by l.student_name)
    from public.adm_learners(p_dept, p_year) l), '[]'::jsonb);
end;
$$;

-- One student across all subjects (DA-8, DA-12, DA-16). The opening is logged (DA-5).
create or replace function public.adm_student(p_dept text, p_year text, p_roll text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_r text := public.adm_check(p_dept); v_l record; v_roll text := lower(btrim(coalesce(p_roll, '')));
begin
  if v_r is not null then return public.adm_refuse(v_r, 'student', p_dept); end if;
  select * into v_l from public.adm_learners(p_dept, p_year) l where l.roll = v_roll;
  if v_l.roll is null then return jsonb_build_object('denied', 'not_found'); end if;
  perform public.adm_log('view_student', 'student', v_roll, p_dept, jsonb_build_object('name', v_l.student_name, 'year', p_year));
  return jsonb_build_object('roll', v_l.roll, 'name', v_l.student_name, 'email', v_l.email, 'status', v_l.status, 'combined', v_l.combined,
    'attendance', v_l.att_avg, 'scored', v_l.scored, 'slowSubjects', v_l.slow_subjects,
    'subjects', (select jsonb_agg(jsonb_build_object('courseId', r.course_id, 'code', r.course_code, 'name', r.course_name, 'type', r.course_type,
        'section', r.section, 'semester', r.semester_number, 'year', r.ay, 'teacher', r.teacher_name, 'classSize', r.class_size,
        'attendance', r.att_pct, 'tests', r.test_pct, 'assignments', r.asg_pct, 'percentile', r.percentile) order by r.semester_number, r.course_code)
      from public.adm_rows(p_dept, p_year) r where r.roll = v_roll));
end;
$$;

create or replace function public.adm_teachers(p_dept text, p_year text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_r text := public.adm_check(p_dept);
begin
  if v_r is not null then return public.adm_refuse(v_r, 'teachers', p_dept); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', coalesce(nullif(p.full_name, ''), p.email), 'email', p.email,
      'courses', (select count(distinct r.course_id) from public.adm_rows(p_dept, p_year) r where r.teacher_id = p.id),
      'students', (select count(distinct r.roll) from public.adm_rows(p_dept, p_year) r where r.teacher_id = p.id)) order by coalesce(nullif(p.full_name, ''), p.email))
    from public.profiles p where lower(btrim(coalesce(p.department, ''))) = lower(btrim(p_dept)) and p.role::text not in ('student', 'collaborator')), '[]'::jsonb);
end;
$$;

-- One teacher's courses with their context (DA-20, DA-21). No ranking; the same subject in earlier years sits beside it.
create or replace function public.adm_teacher(p_dept text, p_year text, p_teacher uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_r text := public.adm_check(p_dept); v_t record;
begin
  if v_r is not null then return public.adm_refuse(v_r, 'teacher', p_dept); end if;
  select p.id, coalesce(nullif(p.full_name, ''), p.email) as name, p.email into v_t from public.profiles p
   where p.id = p_teacher and lower(btrim(coalesce(p.department, ''))) = lower(btrim(p_dept)) and p.role::text not in ('student', 'collaborator');
  if v_t.id is null then return jsonb_build_object('denied', 'not_found'); end if;
  perform public.adm_log('view_teacher', 'teacher', v_t.id::text, p_dept, jsonb_build_object('name', v_t.name, 'year', p_year));
  return jsonb_build_object('id', v_t.id, 'name', v_t.name, 'email', v_t.email, 'courses', coalesce((
    select jsonb_agg(jsonb_build_object(
      'courseId', c.id, 'code', c.code, 'name', c.name, 'type', c.course_type::text, 'section', c.section, 'semester', c.semester_number, 'year', ay.label,
      'classSize', (select count(*) from public.course_enrollments ce where ce.course_id = c.id),
      'syllabus', jsonb_build_object('topics', (select count(*) from public.topics t where t.course_id = c.id),
                                     'taught', (select count(*) from public.topics t where t.course_id = c.id and t.actual_date is not null)),
      'classesHeld', (select count(*) from public.attendance_sessions a where a.course_id = c.id),
      'attendance', (select round(avg(r.att_pct), 1) from public.adm_rows(p_dept, ay.label) r where r.course_id = c.id),
      'tests', (select count(*) from public.tests t where t.course_id = c.id),
      'testMean', (select round(avg(r.test_pct), 1) from public.adm_rows(p_dept, ay.label) r where r.course_id = c.id),
      'assignments', (select count(*) from public.assignments a where a.course_id = c.id and a.state <> 'draft'),
      'assignmentRate', (select round(avg(r.asg_pct), 1) from public.adm_rows(p_dept, ay.label) r where r.course_id = c.id),
      'liveSessions', (select count(*) from public.ca_sessions s where s.course_id = c.id and s.state = 'completed'),
      'earlier', coalesce((select jsonb_agg(jsonb_build_object('year', o.ay, 'classSize', o.n, 'testMean', o.m) order by o.ay desc)
         from (select r.ay, count(distinct r.roll) as n, round(avg(r.test_pct), 1) as m from public.adm_rows(p_dept, null) r
                where r.course_code = c.code and r.ay <> ay.label group by r.ay) o), '[]'::jsonb)
    ) order by ay.label desc, c.semester_number, c.code)
    from public.courses c join public.semesters sm on sm.id = c.semester_id join public.academic_years ay on ay.id = sm.academic_year_id
   where c.teacher_id = v_t.id and (p_year is null or ay.label = p_year)), '[]'::jsonb));
end;
$$;

-- Who studies what, with whom (DA-10, DA-11).
create or replace function public.adm_allocation(p_dept text, p_year text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_r text := public.adm_check(p_dept);
begin
  if v_r is not null then return public.adm_refuse(v_r, 'allocation', p_dept); end if;
  return jsonb_build_object(
    'courses', coalesce((select jsonb_agg(x order by x ->> 'semester', x ->> 'code') from (
        select distinct jsonb_build_object('courseId', r.course_id, 'code', r.course_code, 'name', r.course_name, 'type', r.course_type,
          'section', r.section, 'semester', lpad(r.semester_number::text, 2, '0'), 'teacher', r.teacher_name, 'students', r.class_size) as x
          from public.adm_rows(p_dept, p_year) r) q), '[]'::jsonb),
    'students', coalesce((select jsonb_agg(jsonb_build_object('roll', g.roll, 'name', g.name, 'courses', g.courses) order by g.name) from (
        select r.roll, min(r.student_name) as name, jsonb_agg(r.course_id) as courses from public.adm_rows(p_dept, p_year) r group by r.roll) g), '[]'::jsonb),
    'emptyCourses', coalesce((select jsonb_agg(jsonb_build_object('code', co.code, 'name', co.name, 'section', co.section, 'teacher', coalesce(nullif(t.full_name, ''), t.email)))
        from public.courses co join public.profiles t on t.id = co.teacher_id
        join public.semesters sm on sm.id = co.semester_id join public.academic_years ay on ay.id = sm.academic_year_id
       where lower(btrim(coalesce(t.department, ''))) = lower(btrim(p_dept)) and (p_year is null or ay.label = p_year)
         and not exists (select 1 from public.course_enrollments ce where ce.course_id = co.id)), '[]'::jsonb),
    'teachersWithoutCourses', coalesce((select jsonb_agg(coalesce(nullif(p.full_name, ''), p.email)) from public.profiles p
       where lower(btrim(coalesce(p.department, ''))) = lower(btrim(p_dept)) and p.role::text not in ('student', 'collaborator')
         and not exists (select 1 from public.adm_rows(p_dept, p_year) r where r.teacher_id = p.id)), '[]'::jsonb),
    'duplicates', coalesce((select jsonb_agg(jsonb_build_object('roll', d.roll, 'names', d.names, 'emails', d.emails)) from (
        select r.roll, array_agg(distinct r.student_name) as names, array_agg(distinct r.student_email) as emails
          from public.adm_rows(p_dept, p_year) r group by r.roll having count(distinct r.student_email) > 1) d), '[]'::jsonb));
end;
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- Admins: appoint, list, revoke (DA-1, DA-2). Everything is logged.
create or replace function public.adm_admins(p_dept text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_r text := public.adm_check(p_dept);
begin
  if v_r is not null then return public.adm_refuse(v_r, 'admins', p_dept); end if;
  return jsonb_build_object('canAppoint', public.adm_is_institute_admin() or exists (select 1 from public.admin_assignments a
        where a.user_id = auth.uid() and a.role = 'dept_admin' and lower(a.department) = lower(btrim(p_dept)) and a.revoked_at is null
          and a.valid_from <= current_date and (a.valid_to is null or a.valid_to >= current_date)),
    'list', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'name', coalesce(nullif(p.full_name, ''), p.email), 'email', p.email, 'role', a.role,
        'department', a.department, 'validFrom', a.valid_from, 'validTo', a.valid_to, 'note', a.note, 'revokedAt', a.revoked_at,
        'active', a.revoked_at is null and a.valid_from <= current_date and (a.valid_to is null or a.valid_to >= current_date)) order by a.created_at desc)
      from public.admin_assignments a join public.profiles p on p.id = a.user_id
     where lower(coalesce(a.department, '')) = lower(btrim(p_dept)) or (a.role = 'institute_admin' and public.adm_is_institute_admin())), '[]'::jsonb));
end;
$$;

create or replace function public.adm_appoint(p_dept text, p_email text, p_role text, p_valid_to date, p_note text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_r text := public.adm_check(p_dept); v_dept text := btrim(coalesce(p_dept, '')); v_u uuid; v_email text := lower(btrim(coalesce(p_email, ''))); v_inst boolean := public.adm_is_institute_admin(); v_id uuid;
begin
  if v_r is not null then return public.adm_refuse(v_r, 'appoint', p_dept); end if;
  if not v_inst and not exists (select 1 from public.admin_assignments a where a.user_id = auth.uid() and a.role = 'dept_admin' and lower(a.department) = lower(v_dept)
        and a.revoked_at is null and a.valid_from <= current_date and (a.valid_to is null or a.valid_to >= current_date)) then
    return public.adm_refuse('not_allowed', 'appoint', p_dept);
  end if;
  if p_role not in ('dept_admin', 'authorised_admin') then return jsonb_build_object('ok', false, 'error', 'role'); end if;
  if p_role = 'dept_admin' and not v_inst then return jsonb_build_object('ok', false, 'error', 'hod_by_institute'); end if;
  if p_role = 'authorised_admin' and (p_valid_to is null or p_valid_to < current_date or p_valid_to > current_date + 730) then return jsonb_build_object('ok', false, 'error', 'dates'); end if;
  select p.id into v_u from public.profiles p where lower(p.email) = v_email and p.role::text not in ('student', 'collaborator')
     and not exists (select 1 from public.students s where s.user_id = p.id);
  if v_u is null then return jsonb_build_object('ok', false, 'error', 'no_account'); end if;
  if exists (select 1 from public.admin_assignments a where a.user_id = v_u and a.role = p_role and lower(a.department) = lower(v_dept) and a.revoked_at is null
              and (a.valid_to is null or a.valid_to >= current_date)) then return jsonb_build_object('ok', false, 'error', 'duplicate'); end if;
  insert into public.admin_assignments (user_id, role, department, valid_to, appointed_by, note)
    values (v_u, p_role, v_dept, p_valid_to, auth.uid(), left(coalesce(p_note, ''), 300)) returning id into v_id;
  perform public.adm_log('appoint', 'admin', v_u::text, v_dept, jsonb_build_object('email', v_email, 'role', p_role, 'validTo', p_valid_to));
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;

create or replace function public.adm_revoke(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a public.admin_assignments; v_r text;
begin
  select * into a from public.admin_assignments where id = p_id;
  if a.id is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  v_r := public.adm_check(a.department);
  if v_r is not null then return public.adm_refuse(v_r, 'revoke', a.department); end if;
  if a.role = 'institute_admin' then return jsonb_build_object('ok', false, 'error', 'contract'); end if;
  if not public.adm_is_institute_admin() and not exists (select 1 from public.admin_assignments x where x.user_id = auth.uid() and x.role = 'dept_admin'
        and lower(x.department) = lower(a.department) and x.revoked_at is null and x.valid_from <= current_date and (x.valid_to is null or x.valid_to >= current_date)) then
    return public.adm_refuse('not_allowed', 'revoke', a.department);
  end if;
  update public.admin_assignments set revoked_at = now() where id = p_id and revoked_at is null;
  perform public.adm_log('revoke', 'admin', a.user_id::text, a.department, jsonb_build_object('role', a.role));
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.adm_settings_save(p_dept text, p_slow integer, p_fast integer, p_min integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_r text := public.adm_check(p_dept);
begin
  if v_r is not null then return public.adm_refuse(v_r, 'settings', p_dept); end if;
  if not public.adm_is_institute_admin() and not exists (select 1 from public.admin_assignments x where x.user_id = auth.uid() and x.role = 'dept_admin'
        and lower(x.department) = lower(btrim(p_dept)) and x.revoked_at is null and x.valid_from <= current_date and (x.valid_to is null or x.valid_to >= current_date)) then
    return public.adm_refuse('not_allowed', 'settings', p_dept);
  end if;
  if p_slow not between 1 and 50 or p_fast not between 50 and 99 or p_min not between 1 and 10 then return jsonb_build_object('ok', false, 'error', 'range'); end if;
  insert into public.admin_settings (department, slow_percentile, fast_percentile, min_subjects, updated_by, updated_at)
    values (btrim(p_dept), p_slow, p_fast, p_min, auth.uid(), now())
    on conflict (department) do update set slow_percentile = excluded.slow_percentile, fast_percentile = excluded.fast_percentile,
      min_subjects = excluded.min_subjects, updated_by = excluded.updated_by, updated_at = now();
  perform public.adm_log('settings', 'department', btrim(p_dept), p_dept, jsonb_build_object('slow', p_slow, 'fast', p_fast, 'min', p_min));
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.adm_audit(p_dept text, p_limit integer default 200)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_r text := public.adm_check(p_dept);
begin
  if v_r is not null then return public.adm_refuse(v_r, 'audit', p_dept); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('at', l.at, 'actor', l.actor_name, 'action', l.action, 'subjectType', l.subject_type,
      'subject', l.subject, 'detail', l.detail) order by l.at desc)
    from (select * from public.admin_audit_log where lower(coalesce(department, '')) = lower(btrim(p_dept)) order by at desc limit least(greatest(p_limit, 1), 500)) l), '[]'::jsonb);
end;
$$;

-- EduLoom only: creates the first institute admin (or a department admin) for a customer, from the SQL Editor.
-- The person must already have an EduLoom account (invite them from Supabase Authentication first).
create or replace function public.adm_provision(p_email text, p_role text, p_dept text default null, p_note text default 'Provisioned under contract')
returns text language plpgsql security definer set search_path = public as $$
declare v_u uuid;
begin
  if p_role not in ('institute_admin', 'dept_admin') then raise exception 'role must be institute_admin or dept_admin'; end if;
  if p_role = 'dept_admin' and btrim(coalesce(p_dept, '')) = '' then raise exception 'a department is needed'; end if;
  select id into v_u from public.profiles where lower(email) = lower(btrim(p_email));
  if v_u is null then raise exception 'No account for %. Invite the person in Supabase Authentication first.', p_email; end if;
  insert into public.admin_assignments (user_id, role, department, note) values (v_u, p_role, nullif(btrim(coalesce(p_dept, '')), ''), p_note);
  insert into public.admin_audit_log (actor_name, action, subject_type, subject, department, detail)
    values ('EduLoom', 'provision', 'admin', v_u::text, nullif(btrim(coalesce(p_dept, '')), ''), jsonb_build_object('email', p_email, 'role', p_role));
  return 'ok';
end;
$$;

-- Grants: the console functions to signed-in users (each checks its own access); internals and provisioning to nobody.
do $$
declare f text;
begin
  for f in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and (p.proname like 'adm\_%') loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  for f in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname in ('adm_my_access', 'adm_years', 'adm_overview', 'adm_students', 'adm_student', 'adm_teachers', 'adm_teacher',
              'adm_allocation', 'adm_admins', 'adm_appoint', 'adm_revoke', 'adm_settings_save', 'adm_audit') loop
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
