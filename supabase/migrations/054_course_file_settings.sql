-- 054: Course file order and cover pages set by the department admin (DPR CF-2).
-- Teachers read them through dept_settings_me(); only the head of department (or the institute admin) writes them.

alter table public.admin_settings add column if not exists course_file_order text[] check (course_file_order is null or cardinality(course_file_order) <= 20);
alter table public.admin_settings add column if not exists course_file_covers jsonb check (course_file_covers is null or pg_column_size(course_file_covers) <= 12000);

create or replace function public.adm_settings_of(p_dept text)
returns public.admin_settings language sql stable security definer set search_path = public as $$
  select coalesce((select s from public.admin_settings s where lower(s.department) = lower(btrim(p_dept))),
                  row(btrim(p_dept), 25, 80, 2, null, now(), true, null, null, null, null)::public.admin_settings);
$$;

create or replace function public.course_file_valid(p_order text[], p_covers jsonb) returns boolean
language plpgsql immutable as $$
declare x jsonb;
begin
  if p_order is not null then
    if exists (select 1 from unnest(p_order) o where o <> all (array['details','syllabus','cos','copo','lesson-plan','timetable','attendance','papers','assignments','rubrics','marks','attainment','gaps','remedial','scripts'])) then return false; end if;
    if (select count(distinct o) from unnest(p_order) o) <> cardinality(p_order) then return false; end if;
  end if;
  if p_covers is not null then
    if jsonb_typeof(p_covers) <> 'array' or jsonb_array_length(p_covers) > 5 then return false; end if;
    for x in select * from jsonb_array_elements(p_covers) loop
      if jsonb_typeof(x) <> 'object' or jsonb_typeof(x -> 'title') <> 'string' or jsonb_typeof(x -> 'text') <> 'string'
         or length(x ->> 'title') not between 1 and 120 or length(x ->> 'text') > 2000 then return false; end if;
    end loop;
  end if;
  return true;
exception when others then
  return false;
end $$;

create or replace function public.adm_course_file_save(p_dept text, p_order text[], p_covers jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_r text := public.adm_check(p_dept);
begin
  if v_r is not null then return public.adm_refuse(v_r, 'course_file', p_dept); end if;
  if not public.adm_is_institute_admin() and not exists (select 1 from public.admin_assignments x where x.user_id = auth.uid() and x.role = 'dept_admin'
        and lower(x.department) = lower(btrim(p_dept)) and x.revoked_at is null and x.valid_from <= current_date and (x.valid_to is null or x.valid_to >= current_date)) then
    return public.adm_refuse('not_allowed', 'course_file', p_dept);
  end if;
  if not public.course_file_valid(p_order, p_covers) then return jsonb_build_object('ok', false, 'error', 'range'); end if;
  insert into public.admin_settings (department, course_file_order, course_file_covers, updated_by, updated_at)
    values (btrim(p_dept), p_order, p_covers, auth.uid(), now())
    on conflict (department) do update set course_file_order = excluded.course_file_order, course_file_covers = excluded.course_file_covers,
      updated_by = excluded.updated_by, updated_at = now();
  perform public.adm_log('course_file', 'department', btrim(p_dept), p_dept,
    jsonb_build_object('ownOrder', p_order is not null, 'covers', coalesce(jsonb_array_length(p_covers), 0)));
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.dept_settings_me() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce((
    select jsonb_build_object('speedProfilesVisible', s.speed_profiles_visible, 'verbBank', s.verb_bank, 'bandNorms', s.band_norms,
                              'courseFileOrder', to_jsonb(s.course_file_order), 'courseFileCovers', s.course_file_covers)
      from public.profiles p join public.admin_settings s on lower(s.department) = lower(btrim(p.department))
     where p.id = auth.uid() and btrim(coalesce(p.department, '')) <> ''),
    jsonb_build_object('speedProfilesVisible', true, 'verbBank', null, 'bandNorms', null, 'courseFileOrder', null, 'courseFileCovers', null));
$$;

revoke all on function public.adm_course_file_save(text, text[], jsonb), public.course_file_valid(text[], jsonb) from public, anon;
grant execute on function public.adm_course_file_save(text, text[], jsonb) to authenticated;
