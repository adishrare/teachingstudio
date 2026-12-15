-- 055: Institute account and structure (DPR IA-1, IA-2, GA-23).
--  * institute_profile: the institute's name, short name, address, logo, and the affiliating University (never hard-coded).
--  * programmes of each department, and the POs and PSOs of each programme (used by every course of that programme).
-- All tables are closed to clients; everything goes through the guarded functions below. Only the institute admin writes;
-- a head of department reads their own department's programmes.

create table if not exists public.institute_profile (
  id boolean primary key default true check (id),
  name text not null default '' check (length(name) <= 200),
  short_name text not null default '' check (length(short_name) <= 30),
  address text not null default '' check (length(address) <= 600),
  logo_data text check (logo_data is null or (logo_data ~ '^data:image/(png|jpeg);base64,' and length(logo_data) <= 200000)),
  university_name text not null default '' check (length(university_name) <= 200),
  university_short text not null default '' check (length(university_short) <= 30),
  university_address text not null default '' check (length(university_address) <= 600),
  regulation_codes text[] not null default '{}' check (cardinality(regulation_codes) <= 20),
  autonomous boolean not null default false,
  updated_by uuid,
  updated_at timestamptz not null default now()
);
insert into public.institute_profile (id) values (true) on conflict do nothing;

create table if not exists public.programmes (
  id uuid primary key default gen_random_uuid(),
  department text not null check (length(btrim(department)) between 1 and 80),
  name text not null check (length(btrim(name)) between 1 and 120),
  code text not null check (length(btrim(code)) between 1 and 20),
  level text not null default 'UG' check (level in ('UG', 'PG', 'Diploma', 'Other')),
  regulation text not null default '' check (length(regulation) <= 40),
  created_at timestamptz not null default now()
);
create unique index if not exists programmes_code_uq on public.programmes (lower(btrim(code)));

create table if not exists public.programme_outcomes (
  id uuid primary key default gen_random_uuid(),
  programme_id uuid not null references public.programmes(id) on delete cascade,
  kind text not null check (kind in ('PO', 'PSO')),
  code text not null check (code ~ '^(PO|PSO)[0-9]{1,2}$'),
  statement text not null check (length(btrim(statement)) between 1 and 800),
  sort_order integer not null default 0,
  unique (programme_id, code)
);

alter table public.institute_profile enable row level security;
alter table public.programmes enable row level security;
alter table public.programme_outcomes enable row level security;
revoke all on public.institute_profile from anon, authenticated;
revoke all on public.programmes from anon, authenticated;
revoke all on public.programme_outcomes from anon, authenticated;

-- Anyone signed in reads the institute's name and University (exports, covers, headers).
create or replace function public.institute_get() returns jsonb
language sql stable security definer set search_path = public as $$
  select to_jsonb(i) - 'updated_by' - 'id' from public.institute_profile i where i.id;
$$;

create or replace function public.adm_institute_save(p_name text, p_short text, p_address text, p_logo text, p_uni text, p_uni_short text, p_uni_address text, p_regs text[], p_autonomous boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_r text := public.adm_check(null);
begin
  if v_r is not null then return public.adm_refuse(v_r, 'institute', null); end if;
  if not public.adm_is_institute_admin() then return public.adm_refuse('not_allowed', 'institute', null); end if;
  if p_logo is not null and p_logo <> '' and (p_logo !~ '^data:image/(png|jpeg);base64,' or length(p_logo) > 200000) then return jsonb_build_object('ok', false, 'error', 'logo'); end if;
  update public.institute_profile set name = btrim(coalesce(p_name, '')), short_name = btrim(coalesce(p_short, '')), address = btrim(coalesce(p_address, '')),
    logo_data = nullif(p_logo, ''), university_name = btrim(coalesce(p_uni, '')), university_short = btrim(coalesce(p_uni_short, '')),
    university_address = btrim(coalesce(p_uni_address, '')), regulation_codes = coalesce(p_regs, '{}'), autonomous = coalesce(p_autonomous, false),
    updated_by = auth.uid(), updated_at = now() where id;
  perform public.adm_log('institute', 'institute', 'profile', null, jsonb_build_object('name', btrim(coalesce(p_name, ''))));
  return jsonb_build_object('ok', true);
exception when check_violation then
  return jsonb_build_object('ok', false, 'error', 'range');
end $$;

-- The structure: all programmes with their outcomes. The institute admin sees every department; a head of department their own.
create or replace function public.adm_structure(p_dept text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_r text := public.adm_check(p_dept);
begin
  if v_r is not null then return public.adm_refuse(v_r, 'structure', p_dept); end if;
  return jsonb_build_object('institute', (select to_jsonb(i) - 'updated_by' - 'id' from public.institute_profile i where i.id),
    'programmes', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'department', g.department, 'name', g.name, 'code', g.code, 'level', g.level, 'regulation', g.regulation,
        'outcomes', coalesce((select jsonb_agg(jsonb_build_object('kind', o.kind, 'code', o.code, 'statement', o.statement) order by o.kind desc, o.sort_order, o.code)
                                from public.programme_outcomes o where o.programme_id = g.id), '[]'::jsonb)) order by g.department, g.code)
      from public.programmes g
     where (public.adm_is_institute_admin() and (p_dept is null or lower(g.department) = lower(btrim(p_dept))))
        or (not public.adm_is_institute_admin() and p_dept is not null and lower(g.department) = lower(btrim(p_dept)))), '[]'::jsonb));
end $$;

create or replace function public.adm_programme_save(p_id uuid, p_department text, p_name text, p_code text, p_level text, p_regulation text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_r text := public.adm_check(null); v_id uuid;
begin
  if v_r is not null then return public.adm_refuse(v_r, 'programme', null); end if;
  if not public.adm_is_institute_admin() then return public.adm_refuse('not_allowed', 'programme', null); end if;
  if p_id is null then
    insert into public.programmes (department, name, code, level, regulation) values (btrim(p_department), btrim(p_name), btrim(p_code), coalesce(p_level, 'UG'), btrim(coalesce(p_regulation, ''))) returning id into v_id;
  else
    update public.programmes set department = btrim(p_department), name = btrim(p_name), code = btrim(p_code), level = coalesce(p_level, 'UG'), regulation = btrim(coalesce(p_regulation, '')) where id = p_id returning id into v_id;
    if v_id is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  end if;
  perform public.adm_log('programme', 'programme', btrim(p_code), p_department, jsonb_build_object('name', btrim(p_name)));
  return jsonb_build_object('ok', true, 'id', v_id);
exception when unique_violation then
  return jsonb_build_object('ok', false, 'error', 'duplicate');
when check_violation then
  return jsonb_build_object('ok', false, 'error', 'range');
end $$;

create or replace function public.adm_programme_delete(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_r text := public.adm_check(null); v_code text;
begin
  if v_r is not null then return public.adm_refuse(v_r, 'programme_delete', null); end if;
  if not public.adm_is_institute_admin() then return public.adm_refuse('not_allowed', 'programme_delete', null); end if;
  delete from public.programmes where id = p_id returning code into v_code;
  if v_code is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  perform public.adm_log('programme_delete', 'programme', v_code, null, '{}'::jsonb);
  return jsonb_build_object('ok', true);
end $$;

-- Replaces all POs and PSOs of a programme. p_outcomes: [{code, statement}], code PO1..PO12 or PSO1..PSO9.
create or replace function public.adm_outcomes_save(p_programme uuid, p_outcomes jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_r text := public.adm_check(null); x jsonb; i integer := 0; v_code text;
begin
  if v_r is not null then return public.adm_refuse(v_r, 'outcomes', null); end if;
  if not public.adm_is_institute_admin() then return public.adm_refuse('not_allowed', 'outcomes', null); end if;
  if not exists (select 1 from public.programmes where id = p_programme) then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  if jsonb_typeof(p_outcomes) <> 'array' or jsonb_array_length(p_outcomes) > 30 then return jsonb_build_object('ok', false, 'error', 'range'); end if;
  delete from public.programme_outcomes where programme_id = p_programme;
  for x in select * from jsonb_array_elements(p_outcomes) loop
    i := i + 1;
    v_code := upper(btrim(x ->> 'code'));
    insert into public.programme_outcomes (programme_id, kind, code, statement, sort_order)
      values (p_programme, case when v_code like 'PSO%' then 'PSO' else 'PO' end, v_code, btrim(x ->> 'statement'), i);
  end loop;
  perform public.adm_log('outcomes', 'programme', p_programme::text, null, jsonb_build_object('count', i));
  return jsonb_build_object('ok', true, 'count', i);
exception when check_violation or unique_violation or not_null_violation then
  return jsonb_build_object('ok', false, 'error', 'range');
end $$;

revoke all on function public.institute_get(), public.adm_institute_save(text, text, text, text, text, text, text, text[], boolean),
  public.adm_structure(text), public.adm_programme_save(uuid, text, text, text, text, text), public.adm_programme_delete(uuid), public.adm_outcomes_save(uuid, jsonb) from public, anon;
grant execute on function public.institute_get(), public.adm_institute_save(text, text, text, text, text, text, text, text[], boolean),
  public.adm_structure(text), public.adm_programme_save(uuid, text, text, text, text, text), public.adm_programme_delete(uuid), public.adm_outcomes_save(uuid, jsonb) to authenticated;
