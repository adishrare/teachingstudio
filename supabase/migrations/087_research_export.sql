-- Research export (decided 2026-12-22). The owner of Wingfold Control can import student marks, category by category, for research and development.
-- No student name, e-mail, roll number or student id ever leaves: every student gets an automatic pseudonym (alias) the first time their marks are read,
-- and the same alias is used in every category and every later import. Only the Edge Function `research-sync` (service role) can call these functions.
-- Rules: off until switched on from Wingfold Control; a course with fewer students than the minimum group (never below 5, DPR PD-5) is left out.
create table if not exists public.research_settings (
  id boolean primary key default true check (id),
  enabled boolean not null default false,
  min_group integer not null default 5 check (min_group >= 5),
  salt text not null default gen_random_uuid()::text,
  updated_at timestamptz not null default now()
);
insert into public.research_settings (id) values (true) on conflict do nothing;
create table if not exists public.research_aliases (
  student_id uuid primary key references public.students(id) on delete cascade,
  alias text not null unique default ('S-' || upper(substr(md5(gen_random_uuid()::text || clock_timestamp()::text), 1, 12))),
  created_at timestamptz not null default now()
);
alter table public.research_settings enable row level security;
alter table public.research_aliases enable row level security;
revoke all on public.research_settings from anon, authenticated;
revoke all on public.research_aliases from anon, authenticated;

-- Every mark in one shape. Never selects anything that names a person.
create or replace function public.research_base()
returns table (category text, src text, student_id uuid, course_id uuid, co_code text, bloom integer, marks numeric, max_marks numeric, extra jsonb)
language sql stable security definer set search_path = public as $$
  -- assignments: accepted marks only
  select 'assignment', s.id::text, s.student_id, a.course_id, co.code, coalesce((q->>'bloomLevel')::int, co.bloom_level), e.marks, (q->>'marks')::numeric,
         jsonb_build_object('mode', a.mode)
    from public.assignment_evaluations e
    join public.assignment_submissions s on s.id = e.submission_id
    join public.assignments a on a.id = s.assignment_id
    cross join lateral jsonb_array_elements(a.questions_json) q
    left join public.course_outcomes co on co.course_id = a.course_id and (co.id::text = q->>'coId' or co.code = q->>'coId')
   where e.accepted_at is not null and q->>'id' = s.question_id and (q->>'marks') ~ '^[0-9.]+$'
  union all
  -- continuous assessment (live questions)
  select 'ca', r.id::text, r.student_id, ss.course_id, co.code, q.bloom_level, r.marks, q.marks,
         jsonb_build_object('mode', ss.mode, 'lab_stage', ss.lab_stage, 'band', q.band, 'correct', r.is_correct, 'no_response', r.no_response, 'response_ms', r.response_time_ms)
    from public.ca_responses r
    join public.ca_sessions ss on ss.id = r.session_id
    join public.questions q on q.id = r.question_id
    join public.course_outcomes co on co.id = q.co_id
  union all
  -- tests
  select 'test', tm.id::text, tm.student_id, t.course_id, co.code, coalesce((i->>'bloomLevel')::int, co.bloom_level), tm.marks_obtained, (i->>'marks')::numeric,
         jsonb_build_object('test_month', to_char(t.test_date, 'YYYY-MM'), 'item', i->>'label')
    from public.test_marks tm
    join public.tests t on t.id = tm.test_id
    cross join lateral jsonb_array_elements(t.items_json) i
    left join public.course_outcomes co on co.course_id = t.course_id and (co.id::text = i->>'coId' or co.code = i->>'coId')
   where i->>'id' = tm.item_id and (i->>'marks') ~ '^[0-9.]+$'
  union all
  -- rubrics (theory tab) and lab rubrics (lab tab)
  select case when rb.tab = 'lab' then 'lab' else 'rubric' end, rm.id::text, rm.student_id, rb.course_id, co.code,
         coalesce((x->>'bloomLevel')::int, rb.bloom_level, co.bloom_level), rm.marks,
         case when x is not null and (x->>'marks') ~ '^[0-9.]+$' then (x->>'marks')::numeric else rb.full_marks end,
         jsonb_build_object('kind', rb.kind, 'rubric', rb.name)
    from public.rubric_marks rm
    join public.rubrics rb on rb.id = rm.rubric_id
    left join lateral (select i as x from jsonb_array_elements(rb.exam_items) i where i->>'id' = rm.item_id limit 1) it on true
    left join public.course_outcomes co on co.course_id = rb.course_id and (co.id = rb.co_id or co.id::text = x->>'coId' or co.code = x->>'coId')
$$;

create or replace function public.research_status()
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.research_settings; c jsonb; inst text;
begin
  select * into s from public.research_settings where id;
  select coalesce(nullif(name, ''), 'Institute') into inst from public.institute_profile limit 1;
  select coalesce(jsonb_object_agg(category, n), '{}'::jsonb) into c from (
    select b.category, count(*) n from public.research_base() b
     where (select count(*) from public.course_enrollments ce where ce.course_id = b.course_id) >= s.min_group group by 1) z;
  return jsonb_build_object('ok', true, 'enabled', s.enabled, 'min_group', s.min_group, 'institute', coalesce(inst, 'Institute'), 'counts', c);
end $$;

create or replace function public.research_set(p_enabled boolean, p_min_group integer default null)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if p_min_group is not null and p_min_group < 5 then return jsonb_build_object('ok', false, 'error', 'min_group'); end if;
  update public.research_settings set enabled = p_enabled, min_group = coalesce(p_min_group, min_group), updated_at = now() where id;
  return jsonb_build_object('ok', true);
end $$;

-- One page of one category. p_after is the last key of the previous page ('' for the first). Rows are ordered by an opaque salted hash.
create or replace function public.research_export(p_category text, p_after text default '', p_limit integer default 500)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.research_settings; inst text; lim integer := least(greatest(coalesce(p_limit, 500), 1), 1000); rows_ jsonb; nxt text;
begin
  if p_category not in ('assignment', 'ca', 'test', 'rubric', 'lab', 'attainment') then return jsonb_build_object('ok', false, 'error', 'category'); end if;
  select * into s from public.research_settings where id;
  if not s.enabled then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  select coalesce(nullif(name, ''), 'Institute') into inst from public.institute_profile limit 1;
  inst := coalesce(inst, 'Institute');
  -- pseudonyms for every student whose marks are about to be read (first time only)
  insert into public.research_aliases (student_id)
    select distinct b.student_id from public.research_base() b
     where (p_category = 'attainment' or b.category = p_category)
       and (select count(*) from public.course_enrollments ce where ce.course_id = b.course_id) >= s.min_group
    on conflict do nothing;
  with src as (
    select b.category, b.src, b.student_id, b.course_id, b.co_code, b.bloom, b.marks, b.max_marks, b.extra
      from public.research_base() b
     where (p_category = 'attainment' or b.category = p_category)
       and (select count(*) from public.course_enrollments ce where ce.course_id = b.course_id) >= s.min_group
  ), shaped as (
    select * from (
      select encode(sha256(convert_to(s.salt || p_category || x.src, 'UTF8')), 'hex') as key, x.student_id, x.course_id, x.co_code, x.bloom,
             x.marks, x.max_marks, x.extra, x.category
        from src x where p_category <> 'attainment'
      union all
      select encode(sha256(convert_to(s.salt || 'att' || x.student_id::text || x.course_id::text || coalesce(x.co_code, '') || coalesce(x.bloom::text, ''), 'UTF8')), 'hex'),
             x.student_id, x.course_id, x.co_code, x.bloom, sum(x.marks), sum(x.max_marks),
             jsonb_build_object('items', count(*), 'percent', case when sum(x.max_marks) > 0 then round(100 * sum(x.marks) / sum(x.max_marks), 1) end,
                                'from', jsonb_agg(distinct x.category)), 'attainment'
        from src x where p_category = 'attainment'
       group by x.student_id, x.course_id, x.co_code, x.bloom
    ) q where q.key > coalesce(p_after, '') order by q.key limit lim
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'key', h.key, 'category', h.category, 'student', al.alias, 'institute', inst,
      'academic_year', ay.label, 'semester', c.semester_number, 'year_of_study', c.year_of_study,
      'subject_type', c.course_type::text, 'subject_code', c.code, 'subject', c.name,
      'co', h.co_code, 'bloom', h.bloom, 'marks', h.marks, 'max_marks', h.max_marks, 'extra', h.extra) order by h.key), '[]'::jsonb),
    max(h.key)
    into rows_, nxt
    from shaped h
    join public.research_aliases al on al.student_id = h.student_id
    join public.courses c on c.id = h.course_id
    join public.semesters sm on sm.id = c.semester_id
    join public.academic_years ay on ay.id = sm.academic_year_id;
  return jsonb_build_object('ok', true, 'rows', rows_, 'next', nxt, 'done', jsonb_array_length(rows_) < lim);
end $$;

revoke all on function public.research_base() from public, anon, authenticated;
revoke all on function public.research_status() from public, anon, authenticated;
revoke all on function public.research_set(boolean, integer) from public, anon, authenticated;
revoke all on function public.research_export(text, text, integer) from public, anon, authenticated;
grant execute on function public.research_base() to service_role;
grant execute on function public.research_status() to service_role;
grant execute on function public.research_set(boolean, integer) to service_role;
grant execute on function public.research_export(text, text, integer) to service_role;
