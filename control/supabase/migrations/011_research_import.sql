-- 011: research import (decided 2026-12-22). Student marks imported from Wingfold Edu for research and development, category by category.
-- Run in the Wingfold Control project, after 010. Only the owner can import, read or download. What arrives carries NO name, e-mail, roll number or
-- student id: only an automatic pseudonym, the institute name, year, semester, subject, CO, Bloom level and marks. The rule is enforced here too:
-- a row with any other field is refused whole.
create table if not exists public.research_rows (
  category text not null check (category in ('assignment', 'ca', 'test', 'rubric', 'lab', 'attainment')),
  row_key text not null check (length(row_key) = 64),
  institute text not null default '',
  data jsonb not null,
  imported_at timestamptz not null default now(),
  primary key (category, row_key)
);
create index if not exists research_rows_institute_idx on public.research_rows (category, institute);
create table if not exists public.research_imports (
  id uuid primary key default gen_random_uuid(),
  category text not null,
  rows_received integer not null,
  rows_new integer not null,
  by_email text not null default '',
  at timestamptz not null default now()
);
alter table public.research_rows enable row level security;
alter table public.research_imports enable row level security;
revoke all on public.research_rows from anon, authenticated;
revoke all on public.research_imports from anon, authenticated;

create or replace function public.cmd_research_save(p_category text, p_rows jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  allowed text[] := array['key', 'category', 'student', 'institute', 'academic_year', 'semester', 'year_of_study', 'subject_type', 'subject_code', 'subject', 'co', 'bloom', 'marks', 'max_marks', 'extra'];
  extra_ok text[] := array['mode', 'lab_stage', 'band', 'correct', 'no_response', 'response_ms', 'test_month', 'item', 'kind', 'rubric', 'items', 'percent', 'from'];
  r jsonb; n_new integer; n_all integer;
begin
  perform public.control_require(array['owner']);
  if p_category not in ('assignment', 'ca', 'test', 'rubric', 'lab', 'attainment') then return jsonb_build_object('ok', false, 'error', 'category'); end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 1000 then return jsonb_build_object('ok', false, 'error', 'rows'); end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    if exists (select 1 from jsonb_object_keys(r) k where k <> all (allowed))
       or exists (select 1 from jsonb_object_keys(coalesce(r -> 'extra', '{}'::jsonb)) k where k <> all (extra_ok))
       or coalesce(r ->> 'key', '') !~ '^[0-9a-f]{64}$'
       or coalesce(r ->> 'student', '') !~ '^S-[0-9A-F]{12}$'
       or coalesce(r ->> 'category', '') <> p_category then
      return jsonb_build_object('ok', false, 'error', 'unexpected_field');
    end if;
  end loop;
  n_all := jsonb_array_length(p_rows);
  with ins as (
    insert into public.research_rows (category, row_key, institute, data)
    select p_category, x ->> 'key', coalesce(x ->> 'institute', ''), x - 'key' from jsonb_array_elements(p_rows) x
    on conflict (category, row_key) do update set data = excluded.data, institute = excluded.institute, imported_at = now()
    returning (xmax = 0) as is_new)
  select count(*) filter (where is_new) into n_new from ins;
  insert into public.research_imports (category, rows_received, rows_new, by_email) values (p_category, n_all, coalesce(n_new, 0), coalesce((select email from public.control_staff where user_id = auth.uid()), ''));
  return jsonb_build_object('ok', true, 'received', n_all, 'added', coalesce(n_new, 0));
end $$;

create or replace function public.cmd_research_summary() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v jsonb;
begin
  perform public.control_require(array['owner']);
  select jsonb_build_object(
    'categories', coalesce((select jsonb_object_agg(category, n) from (select category, count(*) n from public.research_rows group by 1) a), '{}'::jsonb),
    'institutes', coalesce((select jsonb_agg(jsonb_build_object('institute', institute, 'category', category, 'rows', n, 'students', s) order by institute, category)
                              from (select institute, category, count(*) n, count(distinct data ->> 'student') s from public.research_rows group by 1, 2) b), '[]'::jsonb),
    'lastImports', coalesce((select jsonb_agg(jsonb_build_object('category', category, 'received', rows_received, 'added', rows_new, 'at', at) order by at desc)
                              from (select * from public.research_imports order by at desc limit 12) c), '[]'::jsonb))
  into v;
  return v;
end $$;

-- A page of imported rows for download. p_after is the last row_key of the previous page.
create or replace function public.cmd_research_page(p_category text, p_after text default '', p_limit integer default 1000) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v jsonb;
begin
  perform public.control_require(array['owner']);
  select coalesce(jsonb_agg(data || jsonb_build_object('key', row_key) order by row_key), '[]'::jsonb) into v
    from (select row_key, data from public.research_rows where category = p_category and row_key > coalesce(p_after, '') order by row_key limit least(greatest(coalesce(p_limit, 1000), 1), 2000)) t;
  return v;
end $$;

revoke all on function public.cmd_research_save(text, jsonb) from public, anon;
revoke all on function public.cmd_research_summary() from public, anon;
revoke all on function public.cmd_research_page(text, text, integer) from public, anon;
grant execute on function public.cmd_research_save(text, jsonb) to authenticated;
grant execute on function public.cmd_research_summary() to authenticated;
grant execute on function public.cmd_research_page(text, text, integer) to authenticated;
