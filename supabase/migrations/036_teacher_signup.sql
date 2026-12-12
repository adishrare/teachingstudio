-- Migration 036: teachers anywhere can register with their own email; optional two-step sign-in is enforced by the database.
--
-- 1. app_settings 'open_teacher_signup' (default off). While it is off, EduLoom behaves as before: sign-up is limited to the
--    institute domains in 'allowed_email_domains'. When the operator switches it on, any email address can make an account.
-- 2. register_as_teacher(): the one way a self-registered account becomes a teacher. It refuses accounts that belong to a
--    student, a guest collaborator, or when open sign-up is off. Role changes by anyone else stay blocked as before.
-- 3. teacher_signup_open(): lets the registration page ask, before sending a code, whether registration is open.
-- 4. mfa_ok() + a restrictive policy on the teaching tables: a person who has set up an authenticator app can read or change
--    teaching data only in a session that passed the code step (aal2). People without one are not affected.
--
-- Run once in the Supabase SQL Editor, after 035.

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Setting
insert into public.app_settings (key, value) values ('open_teacher_signup', 'false'::jsonb) on conflict (key) do nothing;

create or replace function public.teacher_signup_open()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select (value #>> '{}')::boolean from public.app_settings where key = 'open_teacher_signup'), false);
$$;
revoke all on function public.teacher_signup_open() from public;
grant execute on function public.teacher_signup_open() to anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- Who registered themselves, and from where (for the operator; clients never read it)
create table if not exists public.teacher_registrations (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  full_name text not null,
  institution text not null,
  country text not null,
  designation text not null default '',
  registered_at timestamptz not null default now(),
  verified_at timestamptz
);
alter table public.teacher_registrations enable row level security;
revoke all on public.teacher_registrations from anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Sign-up trigger: the institute-domain limit is lifted only while open sign-up is on
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_domains jsonb;
  v_domain text := lower(split_part(new.email, '@', 2));
  v_role public.app_role;
begin
  select value into v_domains from public.app_settings where key = 'allowed_email_domains';
  if v_domains is not null and jsonb_array_length(v_domains) > 0
     and not public.teacher_signup_open()
     and not exists (select 1 from public.role_grants g where g.email = lower(new.email) and g.role::text = 'collaborator')
     and not exists (select 1 from jsonb_array_elements_text(v_domains) d where lower(d) = v_domain) then
    raise exception 'Sign-up is limited to institute email addresses.' using errcode = '42501';
  end if;

  select role into v_role from public.role_grants where email = lower(new.email);

  insert into public.profiles (id, email, role, full_name)
  values (
    new.id,
    lower(new.email),
    coalesce(v_role, 'student'),
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', '')
  )
  on conflict (id) do nothing;

  update public.students set user_id = new.id
  where lower(email) = lower(new.email) and user_id is null;

  update public.course_collaborators set user_id = new.id, status = 'active'
  where lower(email) = lower(new.email) and user_id is null and status <> 'removed';

  return new;
end;
$$;

-- The role-change guard now lets register_as_teacher() through (and only it: it switches a transaction-local flag on and off).
create or replace function public.protect_profile_columns()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if not public.is_institute_admin() then
      new.role := coalesce((select role from public.role_grants where email = lower(new.email)), 'student');
    end if;
    return new;
  end if;
  if new.role is distinct from old.role and not public.is_institute_admin()
     and coalesce(current_setting('ts.teacher_signup', true), '') <> 'on' then
    raise exception 'Only an institute admin can change roles.' using errcode = '42501';
  end if;
  if new.email is distinct from old.email and not public.is_institute_admin() then
    raise exception 'Email cannot be changed here.' using errcode = '42501';
  end if;
  if new.id is distinct from old.id then
    raise exception 'Profile id cannot be changed.' using errcode = '42501';
  end if;
  return new;
end;
$$;

create or replace function public.register_as_teacher(p_name text, p_institution text, p_country text, p_designation text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_role public.app_role;
  v_name text := left(btrim(coalesce(p_name, '')), 120);
  v_inst text := left(btrim(coalesce(p_institution, '')), 200);
  v_country text := left(btrim(coalesce(p_country, '')), 80);
  v_desig text := left(btrim(coalesce(p_designation, '')), 120);
begin
  if v_uid is null then return jsonb_build_object('ok', false, 'reason', 'signin'); end if;
  select role into v_role from public.profiles where id = v_uid;
  if v_role is null then return jsonb_build_object('ok', false, 'reason', 'signin'); end if;

  -- Already a teacher (an institute teacher, or registered before): nothing to do.
  if v_role in ('teacher', 'dept_admin', 'nba_coordinator', 'institute_admin') then
    return jsonb_build_object('ok', true, 'already', true);
  end if;
  if v_role::text = 'collaborator'
     or exists (select 1 from public.course_collaborators c where c.user_id = v_uid and c.status <> 'removed') then
    return jsonb_build_object('ok', false, 'reason', 'collaborator');
  end if;
  if exists (select 1 from public.students s where s.user_id = v_uid) then
    return jsonb_build_object('ok', false, 'reason', 'student_account');
  end if;
  if not public.teacher_signup_open() then return jsonb_build_object('ok', false, 'reason', 'closed'); end if;
  if length(v_name) < 2 or length(v_inst) < 2 or length(v_country) < 2 then
    return jsonb_build_object('ok', false, 'reason', 'details');
  end if;

  perform set_config('ts.teacher_signup', 'on', true);
  update public.profiles set role = 'teacher', full_name = v_name where id = v_uid;
  perform set_config('ts.teacher_signup', '', true);

  insert into public.teacher_registrations (user_id, full_name, institution, country, designation)
  values (v_uid, v_name, v_inst, v_country, v_desig)
  on conflict (user_id) do update set full_name = excluded.full_name, institution = excluded.institution,
    country = excluded.country, designation = excluded.designation;
  return jsonb_build_object('ok', true, 'already', false);
end;
$$;
revoke all on function public.register_as_teacher(text, text, text, text) from public, anon;
grant execute on function public.register_as_teacher(text, text, text, text) to authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- 4. Two-step sign-in, enforced by the database
create or replace function public.mfa_ok()
returns boolean language plpgsql stable security definer set search_path = public as $$
declare
  v_has boolean := false;
begin
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'aal', '') = 'aal2' then return true; end if;
  if auth.uid() is null then return true; end if;
  if to_regclass('auth.mfa_factors') is null then return true; end if;
  execute 'select exists (select 1 from auth.mfa_factors where user_id = $1 and status = ''verified'')' into v_has using auth.uid();
  return not v_has;
end;
$$;

do $$
declare
  t text;
begin
  foreach t in array array[
    'academic_years', 'semesters', 'courses', 'students', 'course_enrollments', 'test_marks', 'attendance_entries',
    'attendance_sessions', 'tests', 'assignments', 'assignment_submissions', 'assignment_evaluations', 'materials',
    'topics', 'questions', 'student_profiles', 'class_notes', 'student_groups', 'mastery_sets'
  ] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop policy if exists mfa_if_enrolled on public.%I', t);
      execute format(
        'create policy mfa_if_enrolled on public.%I as restrictive for all to authenticated using ((select public.mfa_ok())) with check ((select public.mfa_ok()))',
        t);
    end if;
  end loop;
end $$;
