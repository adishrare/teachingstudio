-- 056: Academic setup (DPR IA-4, DA-7). The department's course offerings (code, semester, programme, section, academic year);
-- a teacher links each of their courses to an offering, and the admin sees the courses that are not linked yet.

create table if not exists public.course_offerings (
  id uuid primary key default gen_random_uuid(),
  department text not null check (length(btrim(department)) between 1 and 80),
  programme_id uuid references public.programmes(id) on delete set null,
  academic_year text not null check (academic_year ~ '^\d{4}-\d{4}$'),
  semester_no integer not null check (semester_no between 1 and 12),
  course_code text not null check (length(btrim(course_code)) between 1 and 30),
  course_name text not null default '' check (length(course_name) <= 160),
  section text not null default '' check (length(section) <= 20),
  created_at timestamptz not null default now()
);
create unique index if not exists course_offerings_uq on public.course_offerings (lower(btrim(department)), academic_year, lower(btrim(course_code)), lower(btrim(section)));
alter table public.course_offerings enable row level security;
revoke all on public.course_offerings from anon, authenticated;

alter table public.courses add column if not exists offering_id uuid references public.course_offerings(id) on delete set null;
create index if not exists courses_offering_idx on public.courses (offering_id) where offering_id is not null;

-- A teacher may link a course only to an offering of their own department.
create or replace function public.course_offering_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.offering_id is not null and (tg_op = 'INSERT' or new.offering_id is distinct from old.offering_id) then
    if not exists (select 1 from public.course_offerings o join public.profiles p on p.id = new.teacher_id
                    where o.id = new.offering_id and lower(o.department) = lower(btrim(coalesce(p.department, '')))) then
      raise exception 'offering_department' using errcode = 'check_violation';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists course_offering_guard on public.courses;
create trigger course_offering_guard before insert or update on public.courses for each row execute function public.course_offering_guard();

-- Offerings a teacher may pick: their own department's, for any academic year.
create or replace function public.offerings_for_me() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'academicYear', o.academic_year, 'semester', o.semester_no, 'code', o.course_code,
      'name', o.course_name, 'section', o.section, 'programme', g.code) order by o.academic_year desc, o.semester_no, o.course_code, o.section), '[]'::jsonb)
    from public.course_offerings o join public.profiles p on p.id = auth.uid() left join public.programmes g on g.id = o.programme_id
   where btrim(coalesce(p.department, '')) <> '' and lower(o.department) = lower(btrim(p.department));
$$;

-- Admin: offerings of a department with how many courses are linked, and the courses not linked yet.
create or replace function public.adm_offerings(p_dept text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_r text := public.adm_check(p_dept);
begin
  if v_r is not null then return public.adm_refuse(v_r, 'offerings', p_dept); end if;
  return jsonb_build_object(
    'offerings', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'academicYear', o.academic_year, 'semester', o.semester_no, 'code', o.course_code, 'name', o.course_name,
        'section', o.section, 'programmeId', o.programme_id, 'programme', g.code,
        'teachers', coalesce((select jsonb_agg(distinct coalesce(nullif(pr.full_name, ''), pr.email)) from public.courses c join public.profiles pr on pr.id = c.teacher_id where c.offering_id = o.id), '[]'::jsonb))
        order by o.academic_year desc, o.semester_no, o.course_code, o.section)
      from public.course_offerings o left join public.programmes g on g.id = o.programme_id where lower(o.department) = lower(btrim(p_dept))), '[]'::jsonb),
    'unlinked', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'code', c.code, 'name', c.name, 'section', coalesce(c.section, ''), 'semester', c.semester_number,
        'teacher', coalesce(nullif(pr.full_name, ''), pr.email)) order by pr.full_name, c.code)
      from public.courses c join public.profiles pr on pr.id = c.teacher_id
     where c.offering_id is null and lower(btrim(coalesce(pr.department, ''))) = lower(btrim(p_dept))), '[]'::jsonb));
end $$;

create or replace function public.adm_offering_save(p_id uuid, p_dept text, p_programme uuid, p_year text, p_semester integer, p_code text, p_name text, p_section text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_r text := public.adm_check(p_dept); v_id uuid;
begin
  if v_r is not null then return public.adm_refuse(v_r, 'offering', p_dept); end if;
  if not public.adm_is_institute_admin() and not exists (select 1 from public.admin_assignments x where x.user_id = auth.uid() and x.role = 'dept_admin'
        and lower(x.department) = lower(btrim(p_dept)) and x.revoked_at is null and x.valid_from <= current_date and (x.valid_to is null or x.valid_to >= current_date)) then
    return public.adm_refuse('not_allowed', 'offering', p_dept);
  end if;
  if p_programme is not null and not exists (select 1 from public.programmes g where g.id = p_programme and lower(g.department) = lower(btrim(p_dept))) then
    return jsonb_build_object('ok', false, 'error', 'programme');
  end if;
  if p_id is null then
    insert into public.course_offerings (department, programme_id, academic_year, semester_no, course_code, course_name, section)
      values (btrim(p_dept), p_programme, btrim(p_year), p_semester, upper(btrim(p_code)), btrim(coalesce(p_name, '')), btrim(coalesce(p_section, ''))) returning id into v_id;
  else
    update public.course_offerings set programme_id = p_programme, academic_year = btrim(p_year), semester_no = p_semester, course_code = upper(btrim(p_code)),
      course_name = btrim(coalesce(p_name, '')), section = btrim(coalesce(p_section, ''))
     where id = p_id and lower(department) = lower(btrim(p_dept)) returning id into v_id;
    if v_id is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  end if;
  perform public.adm_log('offering', 'offering', upper(btrim(p_code)), p_dept, jsonb_build_object('year', p_year, 'section', btrim(coalesce(p_section, ''))));
  return jsonb_build_object('ok', true, 'id', v_id);
exception when unique_violation then
  return jsonb_build_object('ok', false, 'error', 'duplicate');
when check_violation then
  return jsonb_build_object('ok', false, 'error', 'range');
end $$;

create or replace function public.adm_offering_delete(p_dept text, p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_r text := public.adm_check(p_dept); v_code text;
begin
  if v_r is not null then return public.adm_refuse(v_r, 'offering_delete', p_dept); end if;
  if not public.adm_is_institute_admin() and not exists (select 1 from public.admin_assignments x where x.user_id = auth.uid() and x.role = 'dept_admin'
        and lower(x.department) = lower(btrim(p_dept)) and x.revoked_at is null and x.valid_from <= current_date and (x.valid_to is null or x.valid_to >= current_date)) then
    return public.adm_refuse('not_allowed', 'offering_delete', p_dept);
  end if;
  delete from public.course_offerings where id = p_id and lower(department) = lower(btrim(p_dept)) returning course_code into v_code;
  if v_code is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  perform public.adm_log('offering_delete', 'offering', v_code, p_dept, '{}'::jsonb);
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.offerings_for_me(), public.adm_offerings(text), public.adm_offering_save(uuid, text, uuid, text, integer, text, text, text),
  public.adm_offering_delete(text, uuid), public.course_offering_guard() from public, anon;
grant execute on function public.offerings_for_me(), public.adm_offerings(text), public.adm_offering_save(uuid, text, uuid, text, integer, text, text, text),
  public.adm_offering_delete(text, uuid) to authenticated;
