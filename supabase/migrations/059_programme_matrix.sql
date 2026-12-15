-- 059: Programme Articulation Matrix (DPR GA-1 to GA-4). Built from the CO–PO/PSO mapping of every course linked to the programme
-- (through its department offering), with coverage analysis per PO/PSO, weak-coverage flags, doubtful-matrix list, and saved versions
-- per regulation and academic year. Read by the institute admin, the head of the department and the NBA/NAAC coordinator.
-- A cell is the mean strength (1 to 3) of the course's COs that map the PO. A course taught in several sections counts once.

create table if not exists public.gap_settings (
  department text primary key,
  min_courses integer not null default 3 check (min_courses between 1 and 20),
  min_mean numeric(3, 2) not null default 1.5 check (min_mean between 0 and 3),
  low_bloom_max integer not null default 2 check (low_bloom_max between 1 and 6),
  decimals integer not null default 1 check (decimals between 0 and 3),
  updated_by uuid,
  updated_at timestamptz not null default now()
);
create table if not exists public.matrix_versions (
  id uuid primary key default gen_random_uuid(),
  programme_id uuid not null references public.programmes(id) on delete cascade,
  regulation text not null default '' check (length(regulation) <= 40),
  academic_year text not null check (academic_year ~ '^\d{4}-\d{4}$'),
  note text not null default '' check (length(note) <= 300),
  snapshot jsonb not null,
  created_by uuid,
  created_at timestamptz not null default now()
);
create index if not exists matrix_versions_programme_idx on public.matrix_versions (programme_id, created_at desc);
alter table public.gap_settings enable row level security;
alter table public.matrix_versions enable row level security;
revoke all on public.gap_settings from anon, authenticated;
revoke all on public.matrix_versions from anon, authenticated;

-- Access: any admin of the department, or the NBA/NAAC coordinator (read only).
create or replace function public.gap_access(p_dept text) returns text
language plpgsql stable security definer set search_path = public as $$
declare v text := public.adm_check(p_dept);
begin
  if v is null then return null; end if;
  if v = 'department' and public.adm_check(null) is null and exists (select 1 from public.admin_assignments a where a.user_id = auth.uid() and a.role = 'nba_coordinator'
       and a.revoked_at is null and a.valid_from <= current_date and (a.valid_to is null or a.valid_to >= current_date)) then return null; end if;
  return v;
end $$;
create or replace function public.gap_can_write(p_dept text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.adm_is_institute_admin() or exists (select 1 from public.admin_assignments x where x.user_id = auth.uid() and x.role = 'dept_admin'
    and lower(x.department) = lower(btrim(p_dept)) and x.revoked_at is null and x.valid_from <= current_date and (x.valid_to is null or x.valid_to >= current_date));
$$;

create or replace function public.gap_settings_of(p_dept text) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce((select jsonb_build_object('minCourses', s.min_courses, 'minMean', s.min_mean, 'lowBloomMax', s.low_bloom_max, 'decimals', s.decimals)
                     from public.gap_settings s where lower(s.department) = lower(btrim(p_dept))),
                  jsonb_build_object('minCourses', 3, 'minMean', 1.5, 'lowBloomMax', 2, 'decimals', 1));
$$;

-- The matrix itself, with no access check (callers check). p_year null = every year, the latest version of each course.
create or replace function public.gap_matrix_build(p_programme uuid, p_year text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  g public.programmes; st jsonb; v_dec integer; v_min_courses integer; v_min_mean numeric; v_low integer;
  v_outcomes jsonb; v_rows jsonb; v_cov jsonb; v_doubt jsonb;
begin
  select * into g from public.programmes where id = p_programme;
  st := public.gap_settings_of(g.department);
  v_dec := (st ->> 'decimals')::integer; v_min_courses := (st ->> 'minCourses')::integer; v_min_mean := (st ->> 'minMean')::numeric; v_low := (st ->> 'lowBloomMax')::integer;

  select coalesce(jsonb_agg(jsonb_build_object('code', o.code, 'kind', o.kind, 'statement', o.statement) order by o.kind, o.sort_order, o.code), '[]'::jsonb) into v_outcomes
    from public.programme_outcomes o where o.programme_id = p_programme;

  create temp table if not exists _gm_chosen (course_id uuid, code text, name text, section text, semester integer, academic_year text, teacher text) on commit drop;
  truncate _gm_chosen;
  insert into _gm_chosen
    select distinct on (lower(c.code)) c.id, c.code, c.name, coalesce(c.section, ''), c.semester_number, o.academic_year, coalesce(nullif(pr.full_name, ''), pr.email)
      from public.courses c join public.course_offerings o on o.id = c.offering_id left join public.profiles pr on pr.id = c.teacher_id
     where o.programme_id = p_programme and (p_year is null or o.academic_year = p_year)
     order by lower(c.code), (select count(*) from public.co_po_maps m where m.course_id = c.id) desc, o.academic_year desc;

  create temp table if not exists _gm_cells (course_id uuid, po text, mean numeric, strong integer, blooms integer[]) on commit drop;
  truncate _gm_cells;
  insert into _gm_cells
    select ch.course_id, po.code, avg(m.strength), count(*) filter (where m.strength = 3)::integer, array_agg(distinct co.bloom_level)
      from _gm_chosen ch join public.program_outcomes po on po.course_id = ch.course_id
      join public.co_po_maps m on m.po_id = po.id join public.course_outcomes co on co.id = m.co_id
     where exists (select 1 from public.programme_outcomes x where x.programme_id = p_programme and x.code = po.code)
     group by ch.course_id, po.code;

  select coalesce(jsonb_agg(jsonb_build_object('id', ch.course_id, 'code', ch.code, 'name', ch.name, 'section', ch.section, 'semester', ch.semester, 'year', ch.academic_year, 'teacher', ch.teacher,
      'cos', (select count(*) from public.course_outcomes co where co.course_id = ch.course_id),
      'cells', coalesce((select jsonb_object_agg(c.po, round(c.mean, v_dec)) from _gm_cells c where c.course_id = ch.course_id), '{}'::jsonb)) order by ch.semester, ch.code), '[]'::jsonb) into v_rows
    from _gm_chosen ch;

  select coalesce(jsonb_agg(x.j order by x.k, x.sort_order, x.code), '[]'::jsonb) into v_cov from (
    select o.code, o.kind k, o.sort_order,
      jsonb_build_object('code', o.code, 'kind', o.kind, 'courses', coalesce(a.n, 0), 'mean', case when a.n > 0 then round(a.mean, 2) end, 'strong', coalesce(a.strong, 0),
        'blooms', coalesce(to_jsonb(a.blooms), '[]'::jsonb),
        'weak', (coalesce(a.n, 0) < v_min_courses or coalesce(a.mean, 0) < v_min_mean or (a.blooms is not null and a.blooms[array_upper(a.blooms, 1)] <= v_low)),
        'reasons', to_jsonb(array_remove(array[
          case when coalesce(a.n, 0) = 0 then 'none' when a.n < v_min_courses then 'few_courses' end,
          case when a.n > 0 and a.mean < v_min_mean then 'low_mean' end,
          case when a.blooms is not null and a.blooms[array_upper(a.blooms, 1)] <= v_low then 'low_bloom' end], null))) j
    from public.programme_outcomes o
    left join lateral (select count(*) n, avg(c.mean) mean, sum(c.strong)::integer strong,
        (select array_agg(distinct b order by b) from _gm_cells c2, unnest(c2.blooms) b where c2.po = o.code) blooms
      from _gm_cells c where c.po = o.code) a on true
    where o.programme_id = p_programme) x;

  select coalesce(jsonb_agg(d order by d ->> 'code'), '[]'::jsonb) into v_doubt from (
    select jsonb_build_object('courseId', ch.course_id, 'code', ch.code, 'name', ch.name, 'reason', 'no_cos') d from _gm_chosen ch
      where not exists (select 1 from public.course_outcomes co where co.course_id = ch.course_id)
    union all
    select jsonb_build_object('courseId', ch.course_id, 'code', ch.code, 'name', ch.name, 'reason', 'no_mapping') from _gm_chosen ch
      where exists (select 1 from public.course_outcomes co where co.course_id = ch.course_id) and not exists (select 1 from public.co_po_maps m where m.course_id = ch.course_id)
    union all
    select jsonb_build_object('courseId', ch.course_id, 'code', ch.code, 'name', ch.name, 'reason', 'co_unmapped', 'count', n) from _gm_chosen ch,
      lateral (select count(*) n from public.course_outcomes co where co.course_id = ch.course_id and not exists (select 1 from public.co_po_maps m where m.co_id = co.id)) u
      where u.n > 0 and exists (select 1 from public.co_po_maps m where m.course_id = ch.course_id)
    union all
    select jsonb_build_object('courseId', ch.course_id, 'code', ch.code, 'name', ch.name, 'reason', 'all_3') from _gm_chosen ch
      where exists (select 1 from public.co_po_maps m where m.course_id = ch.course_id)
        and not exists (select 1 from public.co_po_maps m where m.course_id = ch.course_id and m.strength <> 3)
        and (select count(distinct c.po) from _gm_cells c where c.course_id = ch.course_id) >= (select count(*) from public.programme_outcomes x where x.programme_id = p_programme and x.kind = 'PO')
  ) q;

  return jsonb_build_object('ok', true, 'programme', jsonb_build_object('id', g.id, 'code', g.code, 'name', g.name, 'department', g.department, 'regulation', g.regulation),
    'year', p_year, 'settings', st, 'outcomes', v_outcomes, 'rows', v_rows, 'coverage', v_cov, 'doubtful', v_doubt);
end $$;

create or replace function public.adm_matrix(p_programme uuid, p_year text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare g public.programmes; v_r text;
begin
  select * into g from public.programmes where id = p_programme;
  if g.id is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  v_r := public.gap_access(g.department);
  if v_r is not null then return public.adm_refuse(v_r, 'matrix', g.department); end if;
  if p_year is not null and p_year !~ '^\d{4}-\d{4}$' then return jsonb_build_object('ok', false, 'error', 'year'); end if;
  return public.gap_matrix_build(p_programme, p_year);
end $$;

create or replace function public.adm_matrix_version_save(p_programme uuid, p_regulation text, p_year text, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare g public.programmes; v_r text; v_id uuid;
begin
  select * into g from public.programmes where id = p_programme;
  if g.id is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  v_r := public.adm_check(g.department);
  if v_r is not null then return public.adm_refuse(v_r, 'matrix_version', g.department); end if;
  if not public.gap_can_write(g.department) then return public.adm_refuse('not_allowed', 'matrix_version', g.department); end if;
  if p_year is null or p_year !~ '^\d{4}-\d{4}$' then return jsonb_build_object('ok', false, 'error', 'year'); end if;
  insert into public.matrix_versions (programme_id, regulation, academic_year, note, snapshot, created_by)
    values (p_programme, left(btrim(coalesce(p_regulation, '')), 40), p_year, left(btrim(coalesce(p_note, '')), 300), public.gap_matrix_build(p_programme, p_year), auth.uid()) returning id into v_id;
  perform public.adm_log('matrix_version', 'programme', g.code, g.department, jsonb_build_object('year', p_year, 'regulation', p_regulation));
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

create or replace function public.adm_matrix_versions(p_programme uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare g public.programmes; v_r text;
begin
  select * into g from public.programmes where id = p_programme;
  if g.id is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  v_r := public.gap_access(g.department);
  if v_r is not null then return public.adm_refuse(v_r, 'matrix_versions', g.department); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'regulation', v.regulation, 'year', v.academic_year, 'note', v.note, 'createdAt', v.created_at,
      'by', coalesce(nullif(p.full_name, ''), p.email)) order by v.created_at desc)
    from public.matrix_versions v left join public.profiles p on p.id = v.created_by where v.programme_id = p_programme), '[]'::jsonb);
end $$;

create or replace function public.adm_matrix_version_get(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v public.matrix_versions; g public.programmes; v_r text;
begin
  select * into v from public.matrix_versions where id = p_id;
  if v.id is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  select * into g from public.programmes where id = v.programme_id;
  v_r := public.gap_access(g.department);
  if v_r is not null then return public.adm_refuse(v_r, 'matrix_version', g.department); end if;
  return v.snapshot || jsonb_build_object('version', jsonb_build_object('id', v.id, 'regulation', v.regulation, 'year', v.academic_year, 'note', v.note, 'createdAt', v.created_at));
end $$;

create or replace function public.adm_gap_settings(p_dept text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_r text := public.gap_access(p_dept);
begin
  if v_r is not null then return public.adm_refuse(v_r, 'gap_settings', p_dept); end if;
  return public.gap_settings_of(p_dept);
end $$;

create or replace function public.adm_gap_settings_save(p_dept text, p_min_courses integer, p_min_mean numeric, p_low_bloom integer, p_decimals integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_r text := public.adm_check(p_dept);
begin
  if v_r is not null then return public.adm_refuse(v_r, 'gap_settings', p_dept); end if;
  if not public.gap_can_write(p_dept) then return public.adm_refuse('not_allowed', 'gap_settings', p_dept); end if;
  insert into public.gap_settings (department, min_courses, min_mean, low_bloom_max, decimals, updated_by) values (btrim(p_dept), p_min_courses, p_min_mean, p_low_bloom, p_decimals, auth.uid())
    on conflict (department) do update set min_courses = excluded.min_courses, min_mean = excluded.min_mean, low_bloom_max = excluded.low_bloom_max, decimals = excluded.decimals, updated_by = excluded.updated_by, updated_at = now();
  perform public.adm_log('gap_settings', 'department', btrim(p_dept), p_dept, jsonb_build_object('minCourses', p_min_courses, 'minMean', p_min_mean, 'lowBloomMax', p_low_bloom, 'decimals', p_decimals));
  return jsonb_build_object('ok', true);
exception when check_violation or numeric_value_out_of_range then
  return jsonb_build_object('ok', false, 'error', 'range');
end $$;

revoke all on function public.gap_access(text), public.gap_can_write(text), public.gap_settings_of(text), public.gap_matrix_build(uuid, text) from public, anon, authenticated;
revoke all on function public.adm_matrix(uuid, text), public.adm_matrix_version_save(uuid, text, text, text), public.adm_matrix_versions(uuid), public.adm_matrix_version_get(uuid),
  public.adm_gap_settings(text), public.adm_gap_settings_save(text, integer, numeric, integer, integer) from public, anon;
grant execute on function public.adm_matrix(uuid, text), public.adm_matrix_version_save(uuid, text, text, text), public.adm_matrix_versions(uuid), public.adm_matrix_version_get(uuid),
  public.adm_gap_settings(text), public.adm_gap_settings_save(text, integer, numeric, integer, integer) to authenticated;
