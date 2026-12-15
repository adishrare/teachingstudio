-- 061: gap analysis (DPR GA-9, GA-11 to GA-20): published course PO attainment, programme-level attainment with the survey (indirect)
-- part, targets per year, candidate gaps with evidence, the register with actions and impact, teacher proposals, and the University
-- suggestions log. Everything programme-level; no student is named (an action keeps only the roll numbers present, to count them).
-- The course attainment is computed in the teacher's app, so the teacher publishes the PO levels of a course to the programme (one call).

create table if not exists public.gap_rules (
  department text primary key,
  survey_threshold numeric(3, 2) not null default 2.0 check (survey_threshold between 1 and 3),
  w_direct integer not null default 70 check (w_direct between 0 and 100),
  w_exit integer not null default 10 check (w_exit between 0 and 100),
  w_alumni integer not null default 10 check (w_alumni between 0 and 100),
  w_employer integer not null default 10 check (w_employer between 0 and 100),
  updated_by uuid, updated_at timestamptz not null default now(),
  check (w_direct + w_exit + w_alumni + w_employer > 0)
);
create table if not exists public.course_po_attainment (
  course_id uuid not null references public.courses(id) on delete cascade,
  po_code text not null check (length(po_code) <= 12),
  level numeric(4, 2) not null check (level between 0 and 3),
  mapped_cos integer not null default 0 check (mapped_cos >= 0),
  published_at timestamptz not null default now(),
  primary key (course_id, po_code)
);
create table if not exists public.gap_targets (
  programme_id uuid not null references public.programmes(id) on delete cascade,
  academic_year text not null check (academic_year ~ '^\d{4}-\d{4}$'),
  rule text not null default 'direct' check (rule in ('direct', 'mean_cap')),
  cap numeric(3, 2) not null default 2.0 check (cap between 0 and 3),
  targets jsonb not null default '{}'::jsonb,
  updated_by uuid, updated_at timestamptz not null default now(),
  primary key (programme_id, academic_year)
);
create table if not exists public.gaps (
  id uuid primary key default gen_random_uuid(),
  programme_id uuid not null references public.programmes(id) on delete cascade,
  seq integer not null,
  academic_year text not null check (academic_year ~ '^\d{4}-\d{4}$'),
  statement text not null default '' check (length(statement) <= 2000),
  gap_type text check (gap_type in ('curricular', 'delivery')),
  po_codes text[] not null default '{}',
  evidence jsonb not null default '{}'::jsonb,
  source text not null check (source in ('attainment', 'coverage', 'survey', 'feedback', 'teacher', 'manual')),
  source_key text,
  decision text not null default 'candidate' check (decision in ('candidate', 'confirmed', 'rejected')),
  decision_reason text not null default '' check (length(decision_reason) <= 600),
  decided_by uuid, decided_at timestamptz,
  status text not null default 'open' check (status in ('open', 'in_progress', 'closed', 'carried_forward')),
  owner text not null default '' check (length(owner) <= 200),
  target_date date,
  proposed_by uuid, created_by uuid, created_at timestamptz not null default now(),
  unique (programme_id, seq)
);
create unique index if not exists gaps_source_key_uq on public.gaps (programme_id, academic_year, source_key) where source_key is not null;
create table if not exists public.gap_actions (
  id uuid primary key default gen_random_uuid(),
  gap_id uuid not null references public.gaps(id) on delete cascade,
  kind text not null check (kind in ('content', 'addon', 'lab', 'workshop', 'guest_lecture', 'visit', 'mooc', 'other')),
  description text not null check (length(btrim(description)) between 1 and 1500),
  on_date date,
  resource_person text not null default '' check (length(resource_person) <= 160),
  designation text not null default '' check (length(designation) <= 160),
  po_codes text[] not null default '{}',
  semester_no integer check (semester_no is null or semester_no between 1 and 12),
  attendee_rolls text[] not null default '{}' check (cardinality(attendee_rolls) <= 1500),
  created_by uuid, created_at timestamptz not null default now()
);
create index if not exists gap_actions_gap_idx on public.gap_actions (gap_id);
create table if not exists public.university_suggestions (
  id uuid primary key default gen_random_uuid(),
  programme_id uuid not null references public.programmes(id) on delete cascade,
  sent_on date not null,
  kind text not null check (kind in ('letter', 'email', 'bos')),
  reference_no text not null default '' check (length(reference_no) <= 80),
  summary text not null check (length(btrim(summary)) between 1 and 2000),
  attachment_note text not null default '' check (length(attachment_note) <= 300),
  response text not null default '' check (length(response) <= 2000),
  response_on date,
  created_by uuid, created_at timestamptz not null default now()
);
alter table public.gap_rules enable row level security;
revoke all on public.gap_rules from anon, authenticated;
alter table public.course_po_attainment enable row level security;
revoke all on public.course_po_attainment from anon, authenticated;
alter table public.gap_targets enable row level security;
revoke all on public.gap_targets from anon, authenticated;
alter table public.gaps enable row level security;
revoke all on public.gaps from anon, authenticated;
alter table public.gap_actions enable row level security;
revoke all on public.gap_actions from anon, authenticated;
alter table public.university_suggestions enable row level security;
revoke all on public.university_suggestions from anon, authenticated;

create or replace function public.gap_rules_of(p_dept text) returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select jsonb_build_object('surveyThreshold', r.survey_threshold, 'wDirect', r.w_direct, 'wExit', r.w_exit, 'wAlumni', r.w_alumni, 'wEmployer', r.w_employer)
                     from public.gap_rules r where lower(r.department) = lower(btrim(p_dept))),
                  jsonb_build_object('surveyThreshold', 2.0, 'wDirect', 70, 'wExit', 10, 'wAlumni', 10, 'wEmployer', 10));
$$;
create or replace function public.gap_programme_dept(p_programme uuid) returns text language sql stable security definer set search_path = public as $$
  select department from public.programmes where id = p_programme;
$$;
-- 'YYYY-YYYY' to the next year
create or replace function public.gap_next_year(p text) returns text language sql immutable as $$
  select (left(p, 4)::integer + 1) || '-' || (right(p, 4)::integer + 1);
$$;
create or replace function public.gap_prev_year(p text) returns text language sql immutable as $$
  select (left(p, 4)::integer - 1) || '-' || (right(p, 4)::integer - 1);
$$;

-- A teacher publishes the PO/PSO levels of one of their courses to the programme (rows: [{code, level, mapped}]).
create or replace function public.publish_course_attainment(p_course uuid, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c public.courses; x jsonb; v_n integer := 0;
begin
  select * into c from public.courses where id = p_course;
  if c.id is null or c.teacher_id is distinct from auth.uid() then return jsonb_build_object('ok', false, 'error', 'not_yours'); end if;
  if c.offering_id is null then return jsonb_build_object('ok', false, 'error', 'unlinked'); end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 40 then return jsonb_build_object('ok', false, 'error', 'invalid'); end if;
  delete from public.course_po_attainment where course_id = p_course;
  for x in select * from jsonb_array_elements(p_rows) loop
    if jsonb_typeof(x -> 'level') = 'number' and (x ->> 'level')::numeric between 0 and 3 and coalesce(x ->> 'code', '') <> '' then
      insert into public.course_po_attainment (course_id, po_code, level, mapped_cos) values (p_course, left(x ->> 'code', 12), round((x ->> 'level')::numeric, 2), coalesce((x ->> 'mapped')::integer, 0))
        on conflict (course_id, po_code) do update set level = excluded.level, mapped_cos = excluded.mapped_cos, published_at = now();
      v_n := v_n + 1;
    end if;
  end loop;
  return jsonb_build_object('ok', true, 'published', v_n);
exception when others then return jsonb_build_object('ok', false, 'error', 'invalid');
end $$;

-- Programme attainment of one year per PO/PSO: the direct part (mean of the published course levels, a course counted once),
-- survey means by kind, and a combined value weighted by the department (surveys with a low response are shown but not combined).
create or replace function public.gap_programme_attainment(p_programme uuid, p_year text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare g public.programmes; w jsonb; v_low integer; o record; d record; k text; v_res jsonb := '{}'::jsonb; e jsonb; sv record;
  v_num numeric; v_den numeric; wt numeric;
begin
  select * into g from public.programmes where id = p_programme;
  w := public.gap_rules_of(g.department);
  v_low := (public.gap_settings_of(g.department) ->> 'lowResponse')::integer;
  for o in select code, kind from public.programme_outcomes where programme_id = p_programme order by kind, sort_order, code loop
    select avg(a.level) m, count(*) n into d from public.course_po_attainment a where a.course_id in (
      select distinct on (lower(c.code)) c.id from public.courses c join public.course_offerings f on f.id = c.offering_id
       where f.programme_id = p_programme and f.academic_year = p_year order by lower(c.code), (select count(*) from public.course_po_attainment z where z.course_id = c.id) desc)
      and a.po_code = o.code;
    e := jsonb_build_object('kind', o.kind, 'direct', case when d.n > 0 then round(d.m, 2) end, 'courses', d.n);
    v_num := 0; v_den := 0;
    if d.n > 0 then v_num := d.m * (w ->> 'wDirect')::numeric; v_den := (w ->> 'wDirect')::numeric; end if;
    foreach k in array array['exit', 'alumni', 'employer'] loop
      select count(distinct r.id) total, count(*) filter (where r.ratings ? o.code) n, avg((r.ratings ->> o.code)::numeric) filter (where r.ratings ? o.code) m into sv
        from public.surveys s join public.survey_responses r on r.survey_id = s.id where s.programme_id = p_programme and s.academic_year = p_year and s.kind = k;
      e := e || jsonb_build_object(k, case when sv.total > 0 then jsonb_build_object('mean', case when sv.n > 0 then round(sv.m, 2) end, 'n', sv.n, 'responses', sv.total, 'low', sv.total < v_low) end);
      if sv.n > 0 and sv.total >= v_low then
        wt := (w ->> case k when 'exit' then 'wExit' when 'alumni' then 'wAlumni' else 'wEmployer' end)::numeric;
        v_num := v_num + sv.m * wt; v_den := v_den + wt;
      end if;
    end loop;
    e := e || jsonb_build_object('combined', case when v_den > 0 then round(v_num / v_den, 2) end);
    v_res := v_res || jsonb_build_object(o.code, e);
  end loop;
  return v_res;
end $$;

-- Target for every PO/PSO of a year, by the stated rule (GA-11).
create or replace function public.gap_target_values(p_programme uuid, p_year text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare t public.gap_targets; v_att jsonb; v_mean numeric; v_out jsonb := '{}'::jsonb; o record;
begin
  select * into t from public.gap_targets where programme_id = p_programme and academic_year = p_year;
  if t.programme_id is null then return '{}'::jsonb; end if;
  if t.rule = 'mean_cap' then
    v_att := public.gap_programme_attainment(p_programme, p_year);
    select avg((e.value ->> 'combined')::numeric) into v_mean from jsonb_each(v_att) e where e.value ->> 'combined' is not null;
    if v_mean is null then return '{}'::jsonb; end if;
    for o in select code from public.programme_outcomes where programme_id = p_programme loop v_out := v_out || jsonb_build_object(o.code, round(least(v_mean, t.cap), 2)); end loop;
    return v_out;
  end if;
  return t.targets;
end $$;

create or replace function public.adm_gap_rules(p_dept text) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_r text := public.gap_access(p_dept);
begin
  if v_r is not null then return public.adm_refuse(v_r, 'gap_rules', p_dept); end if;
  return public.gap_rules_of(p_dept);
end $$;
create or replace function public.adm_gap_rules_save(p_dept text, p_threshold numeric, p_w_direct integer, p_w_exit integer, p_w_alumni integer, p_w_employer integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_r text := public.adm_check(p_dept);
begin
  if v_r is not null then return public.adm_refuse(v_r, 'gap_rules', p_dept); end if;
  if not public.gap_can_write(p_dept) then return public.adm_refuse('not_allowed', 'gap_rules', p_dept); end if;
  insert into public.gap_rules (department, survey_threshold, w_direct, w_exit, w_alumni, w_employer, updated_by) values (btrim(p_dept), p_threshold, p_w_direct, p_w_exit, p_w_alumni, p_w_employer, auth.uid())
    on conflict (department) do update set survey_threshold = excluded.survey_threshold, w_direct = excluded.w_direct, w_exit = excluded.w_exit, w_alumni = excluded.w_alumni, w_employer = excluded.w_employer, updated_by = excluded.updated_by, updated_at = now();
  perform public.adm_log('gap_rules', 'department', btrim(p_dept), p_dept, jsonb_build_object('threshold', p_threshold, 'weights', jsonb_build_array(p_w_direct, p_w_exit, p_w_alumni, p_w_employer)));
  return jsonb_build_object('ok', true);
exception when check_violation or numeric_value_out_of_range then return jsonb_build_object('ok', false, 'error', 'range');
end $$;

-- Attainment against targets for a year (GA-9, GA-11, GA-21)
create or replace function public.adm_attainment(p_programme uuid, p_year text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare g public.programmes; v_r text; t public.gap_targets; v_att jsonb; v_tg jsonb;
begin
  select * into g from public.programmes where id = p_programme;
  if g.id is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  v_r := public.gap_access(g.department);
  if v_r is not null then return public.adm_refuse(v_r, 'attainment', g.department); end if;
  if p_year is null or p_year !~ '^\d{4}-\d{4}$' then return jsonb_build_object('ok', false, 'error', 'year'); end if;
  v_att := public.gap_programme_attainment(p_programme, p_year);
  v_tg := public.gap_target_values(p_programme, p_year);
  select * into t from public.gap_targets where programme_id = p_programme and academic_year = p_year;
  return jsonb_build_object('ok', true, 'year', p_year, 'rule', coalesce(t.rule, 'direct'), 'cap', coalesce(t.cap, 2.0), 'rules', public.gap_rules_of(g.department),
    'outcomes', coalesce((select jsonb_agg(jsonb_build_object('code', o.code, 'kind', o.kind, 'statement', o.statement) || (v_att -> o.code)
        || jsonb_build_object('target', v_tg -> o.code, 'below', (v_tg ->> o.code) is not null and (v_att -> o.code ->> 'combined') is not null and (v_att -> o.code ->> 'combined')::numeric < (v_tg ->> o.code)::numeric)
        order by o.kind, o.sort_order, o.code) from public.programme_outcomes o where o.programme_id = p_programme), '[]'::jsonb));
end $$;

create or replace function public.adm_targets_save(p_programme uuid, p_year text, p_rule text, p_cap numeric, p_targets jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare g public.programmes; v_r text; k text; v jsonb; v_clean jsonb := '{}'::jsonb;
begin
  select * into g from public.programmes where id = p_programme;
  if g.id is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  v_r := public.adm_check(g.department);
  if v_r is not null then return public.adm_refuse(v_r, 'targets', g.department); end if;
  if not public.gap_can_write(g.department) then return public.adm_refuse('not_allowed', 'targets', g.department); end if;
  if p_year is null or p_year !~ '^\d{4}-\d{4}$' or p_rule not in ('direct', 'mean_cap') then return jsonb_build_object('ok', false, 'error', 'invalid'); end if;
  if p_targets is not null and jsonb_typeof(p_targets) = 'object' then
    for k, v in select * from jsonb_each(p_targets) loop
      if jsonb_typeof(v) = 'number' and (v #>> '{}')::numeric between 0 and 3 and exists (select 1 from public.programme_outcomes o where o.programme_id = p_programme and o.code = k) then v_clean := v_clean || jsonb_build_object(k, v); end if;
    end loop;
  end if;
  insert into public.gap_targets (programme_id, academic_year, rule, cap, targets, updated_by) values (p_programme, p_year, p_rule, p_cap, v_clean, auth.uid())
    on conflict (programme_id, academic_year) do update set rule = excluded.rule, cap = excluded.cap, targets = excluded.targets, updated_by = excluded.updated_by, updated_at = now();
  perform public.adm_log('targets', 'programme', g.code, g.department, jsonb_build_object('year', p_year, 'rule', p_rule, 'cap', p_cap));
  return jsonb_build_object('ok', true);
exception when check_violation or numeric_value_out_of_range then return jsonb_build_object('ok', false, 'error', 'invalid');
end $$;

create or replace function public.gap_next_seq(p_programme uuid) returns integer language sql stable security definer set search_path = public as $$
  select coalesce(max(seq), 0) + 1 from public.gaps where programme_id = p_programme;
$$;

-- Candidate gaps for a year, each with its evidence (GA-12). A rejected candidate is not proposed again.
create or replace function public.adm_gaps_refresh(p_programme uuid, p_year text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare g public.programmes; v_r text; v_att jsonb; v_tg jsonb; v_cov jsonb; o record; c jsonb; f record; v_rules jsonb; v_made integer := 0; v_ev jsonb; v_low boolean; v_start date; k text; s jsonb;
begin
  select * into g from public.programmes where id = p_programme;
  if g.id is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  v_r := public.adm_check(g.department);
  if v_r is not null then return public.adm_refuse(v_r, 'gaps', g.department); end if;
  if not public.gap_can_write(g.department) then return public.adm_refuse('not_allowed', 'gaps', g.department); end if;
  if p_year is null or p_year !~ '^\d{4}-\d{4}$' then return jsonb_build_object('ok', false, 'error', 'year'); end if;
  v_rules := public.gap_rules_of(g.department);
  v_att := public.gap_programme_attainment(p_programme, p_year);
  v_tg := public.gap_target_values(p_programme, p_year);
  v_cov := public.gap_matrix_build(p_programme, p_year) -> 'coverage';
  for o in select code, kind from public.programme_outcomes where programme_id = p_programme order by kind, sort_order, code loop
    -- below target
    if (v_tg ->> o.code) is not null and (v_att -> o.code ->> 'combined') is not null and (v_att -> o.code ->> 'combined')::numeric < (v_tg ->> o.code)::numeric then
      insert into public.gaps (programme_id, seq, academic_year, statement, po_codes, evidence, source, source_key, created_by)
        values (p_programme, public.gap_next_seq(p_programme), p_year, o.code || ' is attained below its target in ' || p_year || '.', array[o.code],
          jsonb_build_object('attainment', v_att -> o.code, 'target', v_tg -> o.code), 'attainment', 'attain:' || o.code, auth.uid()) on conflict do nothing;
      if found then v_made := v_made + 1; end if;
    end if;
    -- weak coverage in the matrix
    select x into c from jsonb_array_elements(v_cov) x where x ->> 'code' = o.code;
    if c is not null and (c ->> 'weak')::boolean then
      insert into public.gaps (programme_id, seq, academic_year, statement, po_codes, evidence, source, source_key, created_by)
        values (p_programme, public.gap_next_seq(p_programme), p_year, o.code || ' is weakly covered by the courses of the programme.', array[o.code], jsonb_build_object('coverage', c), 'coverage', 'cover:' || o.code, auth.uid()) on conflict do nothing;
      if found then v_made := v_made + 1; end if;
    end if;
    -- survey rating below the threshold
    v_ev := '{}'::jsonb;
    foreach k in array array['exit', 'alumni', 'employer'] loop
      s := v_att -> o.code -> k;
      if s is not null and jsonb_typeof(s) = 'object' and (s ->> 'mean') is not null and (s ->> 'mean')::numeric < (v_rules ->> 'surveyThreshold')::numeric then v_ev := v_ev || jsonb_build_object(k, s); end if;
    end loop;
    if v_ev <> '{}'::jsonb then
      insert into public.gaps (programme_id, seq, academic_year, statement, po_codes, evidence, source, source_key, created_by)
        values (p_programme, public.gap_next_seq(p_programme), p_year, 'Survey ratings for ' || o.code || ' are below ' || (v_rules ->> 'surveyThreshold') || '.', array[o.code], jsonb_build_object('surveys', v_ev, 'threshold', v_rules -> 'surveyThreshold'), 'survey', 'survey:' || o.code, auth.uid()) on conflict do nothing;
      if found then v_made := v_made + 1; end if;
    end if;
  end loop;
  v_start := make_date(left(p_year, 4)::integer, 7, 1);
  for f in select * from public.curriculum_feedback where programme_id = p_programme and held_on >= v_start and held_on < v_start + interval '1 year' loop
    insert into public.gaps (programme_id, seq, academic_year, statement, po_codes, evidence, source, source_key, created_by)
      values (p_programme, public.gap_next_seq(p_programme), p_year, left(f.points, 600), f.po_codes, jsonb_build_object('feedback', jsonb_build_object('forum', f.forum, 'heldOn', f.held_on, 'participants', f.participants, 'points', f.points)), 'feedback', 'feedback:' || f.id, auth.uid()) on conflict do nothing;
    if found then v_made := v_made + 1; end if;
  end loop;
  perform public.adm_log('gaps_refresh', 'programme', g.code, g.department, jsonb_build_object('year', p_year, 'new', v_made));
  return jsonb_build_object('ok', true, 'new', v_made);
end $$;

-- Percent present of an action, from the roll numbers linked to it and the roster of the programme (never typed in).
create or replace function public.gap_action_present(a public.gap_actions, g public.programmes) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('present', p.n, 'total', t.n, 'percent', case when t.n > 0 then round(100.0 * p.n / t.n, 1) end)
    from (select count(*) n from public.student_roster r where lower(r.department) = lower(g.department) and lower(r.programme_code) = lower(g.code)
            and lower(btrim(r.institute_roll_no)) = any (select lower(btrim(x)) from unnest(a.attendee_rolls) x) and (a.semester_no is null or r.semester_no = a.semester_no)) p,
         (select count(*) n from public.student_roster r where lower(r.department) = lower(g.department) and lower(r.programme_code) = lower(g.code) and (a.semester_no is null or r.semester_no = a.semester_no)) t;
$$;

-- The register: gaps with actions and, beside each, the following year's attainment and survey ratings (GA-16 to GA-18).
create or replace function public.adm_gaps(p_programme uuid, p_year text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare g public.programmes; v_r text; v_out jsonb := '[]'::jsonb; x public.gaps; v_next text; v_natt jsonb; v_ntg jsonb; v_imp jsonb; k text; v_met boolean; v_has boolean; v_acts jsonb;
begin
  select * into g from public.programmes where id = p_programme;
  if g.id is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  v_r := public.gap_access(g.department);
  if v_r is not null then return public.adm_refuse(v_r, 'gaps', g.department); end if;
  for x in select * from public.gaps where programme_id = p_programme and (p_year is null or academic_year = p_year) order by seq loop
    v_next := public.gap_next_year(x.academic_year);
    v_natt := public.gap_programme_attainment(p_programme, v_next);
    v_ntg := public.gap_target_values(p_programme, v_next);
    v_imp := '[]'::jsonb; v_met := true; v_has := false;
    foreach k in array x.po_codes loop
      v_imp := v_imp || jsonb_build_array(jsonb_build_object('code', k, 'next', v_natt -> k, 'target', v_ntg -> k));
      if (v_natt -> k ->> 'combined') is not null and (v_ntg ->> k) is not null then v_has := true; if (v_natt -> k ->> 'combined')::numeric < (v_ntg ->> k)::numeric then v_met := false; end if; else v_met := false; end if;
    end loop;
    select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'kind', a.kind, 'description', a.description, 'onDate', a.on_date, 'resourcePerson', a.resource_person, 'designation', a.designation,
        'poCodes', a.po_codes, 'semester', a.semester_no, 'attendees', cardinality(a.attendee_rolls), 'attendance', public.gap_action_present(a, g)) order by a.on_date nulls last, a.created_at), '[]'::jsonb) into v_acts
      from public.gap_actions a where a.gap_id = x.id;
    v_out := v_out || jsonb_build_array(jsonb_build_object('id', x.id, 'seq', x.seq, 'year', x.academic_year, 'statement', x.statement, 'type', x.gap_type, 'poCodes', x.po_codes, 'evidence', x.evidence,
      'source', x.source, 'decision', x.decision, 'reason', x.decision_reason, 'status', x.status, 'owner', x.owner, 'targetDate', x.target_date, 'actions', v_acts,
      'impact', jsonb_build_object('year', v_next, 'outcomes', v_imp, 'targetMet', case when v_has then v_met end)));
  end loop;
  return v_out;
end $$;

-- Confirm (with its class: curricular or delivery) or reject a candidate, with a short reason (GA-12, GA-13).
create or replace function public.adm_gap_decide(p_gap uuid, p_decision text, p_reason text, p_type text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare x public.gaps; v_dept text; v_r text;
begin
  select * into x from public.gaps where id = p_gap;
  if x.id is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  v_dept := public.gap_programme_dept(x.programme_id);
  v_r := public.adm_check(v_dept);
  if v_r is not null then return public.adm_refuse(v_r, 'gap', v_dept); end if;
  if not public.gap_can_write(v_dept) then return public.adm_refuse('not_allowed', 'gap', v_dept); end if;
  if p_decision not in ('confirm', 'reject') or btrim(coalesce(p_reason, '')) = '' then return jsonb_build_object('ok', false, 'error', 'reason'); end if;
  if p_decision = 'confirm' and coalesce(p_type, '') not in ('curricular', 'delivery') then return jsonb_build_object('ok', false, 'error', 'type'); end if;
  update public.gaps set decision = case p_decision when 'confirm' then 'confirmed' else 'rejected' end, decision_reason = left(btrim(p_reason), 600), gap_type = case when p_decision = 'confirm' then p_type else gap_type end, decided_by = auth.uid(), decided_at = now() where id = p_gap;
  perform public.adm_log('gap_decision', 'gap', p_gap::text, v_dept, jsonb_build_object('decision', p_decision));
  return jsonb_build_object('ok', true);
end $$;

-- Add or change a gap's register fields (statement, class, POs, owner, target date, status). id null adds a confirmed gap of the admin's own.
create or replace function public.adm_gap_save(p_programme uuid, p_id uuid, p_year text, p_statement text, p_type text, p_po_codes text[], p_owner text, p_target_date date, p_status text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare g public.programmes; v_r text; v_codes text[]; v_id uuid;
begin
  select * into g from public.programmes where id = p_programme;
  if g.id is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  v_r := public.adm_check(g.department);
  if v_r is not null then return public.adm_refuse(v_r, 'gap', g.department); end if;
  if not public.gap_can_write(g.department) then return public.adm_refuse('not_allowed', 'gap', g.department); end if;
  select coalesce(array_agg(o.code order by o.code), '{}') into v_codes from public.programme_outcomes o where o.programme_id = p_programme and o.code = any (coalesce(p_po_codes, '{}'));
  if btrim(coalesce(p_statement, '')) = '' or (p_type is not null and p_type not in ('curricular', 'delivery')) or p_status not in ('open', 'in_progress', 'closed', 'carried_forward') then return jsonb_build_object('ok', false, 'error', 'invalid'); end if;
  if p_id is null then
    if p_year is null or p_year !~ '^\d{4}-\d{4}$' then return jsonb_build_object('ok', false, 'error', 'year'); end if;
    insert into public.gaps (programme_id, seq, academic_year, statement, gap_type, po_codes, source, decision, decision_reason, decided_by, decided_at, status, owner, target_date, created_by)
      values (p_programme, public.gap_next_seq(p_programme), p_year, left(btrim(p_statement), 2000), p_type, v_codes, 'manual', 'confirmed', 'Added by the administrator', auth.uid(), now(), p_status, left(coalesce(p_owner, ''), 200), p_target_date, auth.uid()) returning id into v_id;
  else
    update public.gaps set statement = left(btrim(p_statement), 2000), gap_type = p_type, po_codes = v_codes, owner = left(coalesce(p_owner, ''), 200), target_date = p_target_date, status = p_status where id = p_id and programme_id = p_programme returning id into v_id;
    if v_id is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  end if;
  perform public.adm_log('gap_save', 'gap', v_id::text, g.department, jsonb_build_object('status', p_status));
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

create or replace function public.adm_gap_delete(p_gap uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare x public.gaps; v_dept text; v_r text;
begin
  select * into x from public.gaps where id = p_gap;
  if x.id is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  v_dept := public.gap_programme_dept(x.programme_id);
  v_r := public.adm_check(v_dept);
  if v_r is not null then return public.adm_refuse(v_r, 'gap', v_dept); end if;
  if not public.gap_can_write(v_dept) then return public.adm_refuse('not_allowed', 'gap', v_dept); end if;
  if x.decision = 'confirmed' and x.status <> 'open' then return jsonb_build_object('ok', false, 'error', 'in_use'); end if;
  delete from public.gaps where id = p_gap;
  perform public.adm_log('gap_delete', 'gap', p_gap::text, v_dept, '{}'::jsonb);
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.adm_gap_action_save(p_gap uuid, p_id uuid, p_kind text, p_description text, p_on_date date, p_resource_person text, p_designation text, p_po_codes text[], p_semester integer, p_rolls text[])
returns jsonb language plpgsql security definer set search_path = public as $$
declare x public.gaps; v_dept text; v_r text; v_id uuid; v_codes text[]; v_rolls text[];
begin
  select * into x from public.gaps where id = p_gap;
  if x.id is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  v_dept := public.gap_programme_dept(x.programme_id);
  v_r := public.adm_check(v_dept);
  if v_r is not null then return public.adm_refuse(v_r, 'gap_action', v_dept); end if;
  if not public.gap_can_write(v_dept) then return public.adm_refuse('not_allowed', 'gap_action', v_dept); end if;
  select coalesce(array_agg(o.code order by o.code), '{}') into v_codes from public.programme_outcomes o where o.programme_id = x.programme_id and o.code = any (coalesce(p_po_codes, '{}'));
  select coalesce(array_agg(distinct lower(btrim(r))) filter (where btrim(r) <> ''), '{}') into v_rolls from unnest(coalesce(p_rolls, '{}')) r;
  if p_id is null then
    insert into public.gap_actions (gap_id, kind, description, on_date, resource_person, designation, po_codes, semester_no, attendee_rolls, created_by)
      values (p_gap, p_kind, btrim(p_description), p_on_date, btrim(coalesce(p_resource_person, '')), btrim(coalesce(p_designation, '')), v_codes, p_semester, v_rolls, auth.uid()) returning id into v_id;
  else
    update public.gap_actions set kind = p_kind, description = btrim(p_description), on_date = p_on_date, resource_person = btrim(coalesce(p_resource_person, '')), designation = btrim(coalesce(p_designation, '')), po_codes = v_codes, semester_no = p_semester, attendee_rolls = v_rolls
     where id = p_id and gap_id = p_gap returning id into v_id;
    if v_id is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  end if;
  perform public.adm_log('gap_action', 'gap', p_gap::text, v_dept, jsonb_build_object('kind', p_kind));
  return jsonb_build_object('ok', true, 'id', v_id);
exception when check_violation or not_null_violation then return jsonb_build_object('ok', false, 'error', 'invalid');
end $$;
create or replace function public.adm_gap_action_delete(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a public.gap_actions; v_dept text; v_r text;
begin
  select * into a from public.gap_actions where id = p_id;
  if a.id is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  v_dept := public.gap_programme_dept((select programme_id from public.gaps where id = a.gap_id));
  v_r := public.adm_check(v_dept);
  if v_r is not null then return public.adm_refuse(v_r, 'gap_action', v_dept); end if;
  if not public.gap_can_write(v_dept) then return public.adm_refuse('not_allowed', 'gap_action', v_dept); end if;
  delete from public.gap_actions where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

-- A teacher proposes a gap from one of their courses; it waits in the register as a candidate (GA-15).
create or replace function public.gap_propose(p_course uuid, p_statement text, p_po_codes text[])
returns jsonb language plpgsql security definer set search_path = public as $$
declare c public.courses; o public.course_offerings; v_codes text[]; v_n integer;
begin
  select * into c from public.courses where id = p_course;
  if c.id is null or c.teacher_id is distinct from auth.uid() then return jsonb_build_object('ok', false, 'error', 'not_yours'); end if;
  select * into o from public.course_offerings where id = c.offering_id;
  if o.id is null or o.programme_id is null then return jsonb_build_object('ok', false, 'error', 'unlinked'); end if;
  if btrim(coalesce(p_statement, '')) = '' or length(p_statement) > 2000 then return jsonb_build_object('ok', false, 'error', 'invalid'); end if;
  select count(*) into v_n from public.gaps where programme_id = o.programme_id and proposed_by = auth.uid() and created_at > now() - interval '1 day';
  if v_n >= 20 then return jsonb_build_object('ok', false, 'error', 'limit'); end if;
  select coalesce(array_agg(x.code order by x.code), '{}') into v_codes from public.programme_outcomes x where x.programme_id = o.programme_id and x.code = any (coalesce(p_po_codes, '{}'));
  insert into public.gaps (programme_id, seq, academic_year, statement, po_codes, evidence, source, proposed_by, created_by)
    values (o.programme_id, public.gap_next_seq(o.programme_id), o.academic_year, btrim(p_statement), v_codes, jsonb_build_object('course', jsonb_build_object('code', c.code, 'name', c.name)), 'teacher', auth.uid(), auth.uid());
  return jsonb_build_object('ok', true);
end $$;

-- University suggestions log (GA-19)
create or replace function public.adm_univ(p_programme uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare g public.programmes; v_r text;
begin
  select * into g from public.programmes where id = p_programme;
  if g.id is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  v_r := public.gap_access(g.department);
  if v_r is not null then return public.adm_refuse(v_r, 'university', g.department); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', u.id, 'sentOn', u.sent_on, 'kind', u.kind, 'referenceNo', u.reference_no, 'summary', u.summary, 'attachment', u.attachment_note, 'response', u.response, 'responseOn', u.response_on) order by u.sent_on desc, u.created_at desc)
    from public.university_suggestions u where u.programme_id = p_programme), '[]'::jsonb);
end $$;
create or replace function public.adm_univ_save(p_programme uuid, p_id uuid, p_sent_on date, p_kind text, p_reference text, p_summary text, p_attachment text, p_response text, p_response_on date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare g public.programmes; v_r text; v_id uuid;
begin
  select * into g from public.programmes where id = p_programme;
  if g.id is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  v_r := public.adm_check(g.department);
  if v_r is not null then return public.adm_refuse(v_r, 'university', g.department); end if;
  if not public.gap_can_write(g.department) then return public.adm_refuse('not_allowed', 'university', g.department); end if;
  if p_id is null then
    insert into public.university_suggestions (programme_id, sent_on, kind, reference_no, summary, attachment_note, response, response_on, created_by)
      values (p_programme, p_sent_on, p_kind, btrim(coalesce(p_reference, '')), btrim(p_summary), btrim(coalesce(p_attachment, '')), btrim(coalesce(p_response, '')), p_response_on, auth.uid()) returning id into v_id;
  else
    update public.university_suggestions set sent_on = p_sent_on, kind = p_kind, reference_no = btrim(coalesce(p_reference, '')), summary = btrim(p_summary), attachment_note = btrim(coalesce(p_attachment, '')), response = btrim(coalesce(p_response, '')), response_on = p_response_on
     where id = p_id and programme_id = p_programme returning id into v_id;
    if v_id is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  end if;
  perform public.adm_log('university_suggestion', 'programme', g.code, g.department, jsonb_build_object('kind', p_kind));
  return jsonb_build_object('ok', true, 'id', v_id);
exception when check_violation or not_null_violation then return jsonb_build_object('ok', false, 'error', 'invalid');
end $$;
create or replace function public.adm_univ_delete(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u public.university_suggestions; v_dept text; v_r text;
begin
  select * into u from public.university_suggestions where id = p_id;
  if u.id is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  v_dept := public.gap_programme_dept(u.programme_id);
  v_r := public.adm_check(v_dept);
  if v_r is not null then return public.adm_refuse(v_r, 'university', v_dept); end if;
  if not public.gap_can_write(v_dept) then return public.adm_refuse('not_allowed', 'university', v_dept); end if;
  delete from public.university_suggestions where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.gap_rules_of(text), public.gap_programme_dept(uuid), public.gap_next_year(text), public.gap_prev_year(text), public.gap_programme_attainment(uuid, text), public.gap_target_values(uuid, text),
  public.gap_next_seq(uuid), public.gap_action_present(public.gap_actions, public.programmes) from public, anon, authenticated;
revoke all on function public.publish_course_attainment(uuid, jsonb), public.gap_propose(uuid, text, text[]), public.adm_gap_rules(text), public.adm_gap_rules_save(text, numeric, integer, integer, integer, integer),
  public.adm_attainment(uuid, text), public.adm_targets_save(uuid, text, text, numeric, jsonb), public.adm_gaps_refresh(uuid, text), public.adm_gaps(uuid, text), public.adm_gap_decide(uuid, text, text, text),
  public.adm_gap_save(uuid, uuid, text, text, text, text[], text, date, text), public.adm_gap_delete(uuid), public.adm_gap_action_save(uuid, uuid, text, text, date, text, text, text[], integer, text[]),
  public.adm_gap_action_delete(uuid), public.adm_univ(uuid), public.adm_univ_save(uuid, uuid, date, text, text, text, text, text, date), public.adm_univ_delete(uuid) from public, anon;
grant execute on function public.publish_course_attainment(uuid, jsonb), public.gap_propose(uuid, text, text[]), public.adm_gap_rules(text), public.adm_gap_rules_save(text, numeric, integer, integer, integer, integer),
  public.adm_attainment(uuid, text), public.adm_targets_save(uuid, text, text, numeric, jsonb), public.adm_gaps_refresh(uuid, text), public.adm_gaps(uuid, text), public.adm_gap_decide(uuid, text, text, text),
  public.adm_gap_save(uuid, uuid, text, text, text, text[], text, date, text), public.adm_gap_delete(uuid), public.adm_gap_action_save(uuid, uuid, text, text, date, text, text, text[], integer, text[]),
  public.adm_gap_action_delete(uuid), public.adm_univ(uuid), public.adm_univ_save(uuid, uuid, date, text, text, text, text, text, date), public.adm_univ_delete(uuid) to authenticated;
