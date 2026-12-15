-- 051: Department settings for the assessment framework and speed profiles (DPR 3.23, IA-5, DA-18).
--  * speed_profiles_visible: when off, course teachers no longer see the FC/FW/CC/CW profiles (DA-18).
--  * verb_bank and band_norms: the department's own versions (null = the built-in defaults of 3.13.3 and 3.13.6).
-- Teachers can only READ the settings of their own department, through dept_settings_me(); only the department admin writes.

alter table public.admin_settings add column if not exists speed_profiles_visible boolean not null default true;
alter table public.admin_settings add column if not exists verb_bank jsonb check (verb_bank is null or pg_column_size(verb_bank) <= 6000);
alter table public.admin_settings add column if not exists band_norms jsonb check (band_norms is null or pg_column_size(band_norms) <= 3000);

create or replace function public.adm_settings_of(p_dept text)
returns public.admin_settings language sql stable security definer set search_path = public as $$
  select coalesce((select s from public.admin_settings s where lower(s.department) = lower(btrim(p_dept))),
                  row(btrim(p_dept), 25, 80, 2, null, now(), true, null, null)::public.admin_settings);
$$;

create or replace function public.dept_framework_valid(p_verbs jsonb, p_norms jsonb) returns boolean
language plpgsql immutable as $$
declare k text; v jsonb; x jsonb; lo numeric; hi numeric; b text; n integer;
begin
  if p_verbs is not null then
    if jsonb_typeof(p_verbs) <> 'object' then return false; end if;
    for k in select g::text from generate_series(1, 6) g loop
      v := p_verbs -> k;
      if v is null or jsonb_typeof(v) <> 'array' or jsonb_array_length(v) < 3 or jsonb_array_length(v) > 30 then return false; end if;
      for x in select * from jsonb_array_elements(v) loop
        if jsonb_typeof(x) <> 'string' or length(x #>> '{}') not between 2 and 30 or (x #>> '{}') !~ '^[a-z][a-z -]*$' then return false; end if;
      end loop;
    end loop;
  end if;
  if p_norms is not null then
    if jsonb_typeof(p_norms) <> 'object' then return false; end if;
    for k in select g::text from generate_series(1, 5) g loop
      v := p_norms -> k;
      if v is null or jsonb_typeof(v) <> 'object' then return false; end if;
      for b in select unnest(array['locq', 'iocq', 'hocq']) loop
        x := v -> b;
        if x is null or jsonb_typeof(x) <> 'array' or jsonb_array_length(x) <> 2 then return false; end if;
        lo := (x ->> 0)::numeric; hi := (x ->> 1)::numeric;
        if lo < 0 or hi > 100 or lo > hi then return false; end if;
      end loop;
    end loop;
  end if;
  return true;
exception when others then
  return false;
end $$;

create or replace function public.adm_framework_save(p_dept text, p_speed boolean, p_verbs jsonb, p_norms jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_r text := public.adm_check(p_dept);
begin
  if v_r is not null then return public.adm_refuse(v_r, 'framework', p_dept); end if;
  if not public.adm_is_institute_admin() and not exists (select 1 from public.admin_assignments x where x.user_id = auth.uid() and x.role = 'dept_admin'
        and lower(x.department) = lower(btrim(p_dept)) and x.revoked_at is null and x.valid_from <= current_date and (x.valid_to is null or x.valid_to >= current_date)) then
    return public.adm_refuse('not_allowed', 'framework', p_dept);
  end if;
  if not public.dept_framework_valid(p_verbs, p_norms) then return jsonb_build_object('ok', false, 'error', 'range'); end if;
  insert into public.admin_settings (department, speed_profiles_visible, verb_bank, band_norms, updated_by, updated_at)
    values (btrim(p_dept), coalesce(p_speed, true), p_verbs, p_norms, auth.uid(), now())
    on conflict (department) do update set speed_profiles_visible = excluded.speed_profiles_visible, verb_bank = excluded.verb_bank,
      band_norms = excluded.band_norms, updated_by = excluded.updated_by, updated_at = now();
  perform public.adm_log('framework', 'department', btrim(p_dept), p_dept,
    jsonb_build_object('speedVisible', coalesce(p_speed, true), 'ownVerbs', p_verbs is not null, 'ownNorms', p_norms is not null));
  return jsonb_build_object('ok', true);
end $$;

-- What a teacher's own department has set. Read-only; nothing about other departments or about anyone's data.
create or replace function public.dept_settings_me() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce((
    select jsonb_build_object('speedProfilesVisible', s.speed_profiles_visible, 'verbBank', s.verb_bank, 'bandNorms', s.band_norms)
      from public.profiles p join public.admin_settings s on lower(s.department) = lower(btrim(p.department))
     where p.id = auth.uid() and btrim(coalesce(p.department, '')) <> ''),
    jsonb_build_object('speedProfilesVisible', true, 'verbBank', null, 'bandNorms', null));
$$;

revoke all on function public.adm_framework_save(text, boolean, jsonb, jsonb), public.dept_settings_me(), public.dept_framework_valid(jsonb, jsonb) from public, anon;
grant execute on function public.adm_framework_save(text, boolean, jsonb, jsonb), public.dept_settings_me() to authenticated;
