-- 071: shared question banks (QB-1 to QB-5). A teacher publishes approved questions from their own bank, chosen by id so the server builds the
-- content from the teacher's own rows. Others search, preview and import into their own bank (re-tagging to their own COs is done in the app).
-- Author shown by name or "anonymous"; import count; author can withdraw; previous-university-paper questions are labelled and carry no author.
-- Scope "institute" is visible only to teachers whose email domain is on the institute's allowed list (all teachers if the list is empty).
create table if not exists public.shared_questions (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null references auth.users(id) on delete cascade,
  scope text not null default 'institute' check (scope in ('institute', 'all')),
  origin text not null default 'own' check (origin in ('own', 'previous_paper')),
  paper_ref text not null default '' check (length(paper_ref) <= 120),
  anonymous boolean not null default false,
  course_code text not null check (length(course_code) between 1 and 40),
  course_name text not null default '' check (length(course_name) <= 160),
  topic text not null default '' check (length(topic) <= 160),
  co_statement text not null default '' check (length(co_statement) <= 400),
  text text not null check (length(text) between 3 and 2000),
  options jsonb not null check (jsonb_typeof(options) = 'array' and jsonb_array_length(options) = 4),
  correct_index integer not null check (correct_index between 0 and 3),
  explanation text not null default '' check (length(explanation) <= 1000),
  bloom_level integer not null check (bloom_level between 1 and 6),
  verb text not null default '' check (length(verb) <= 40),
  content_hash text not null,
  withdrawn boolean not null default false,
  created_at timestamptz not null default now(),
  unique (owner, content_hash)
);
create index if not exists shared_questions_code_idx on public.shared_questions (lower(course_code)) where not withdrawn;
create table if not exists public.shared_question_imports (
  question_id uuid not null references public.shared_questions(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  at timestamptz not null default now(),
  primary key (question_id, user_id)
);
alter table public.shared_questions enable row level security;
revoke all on public.shared_questions from anon, authenticated;
alter table public.shared_question_imports enable row level security;
revoke all on public.shared_question_imports from anon, authenticated;

create or replace function public.qb_institute_member() returns boolean language sql stable security definer set search_path = public as $$
  select public.can_teach() and (
    coalesce(jsonb_array_length((select value from public.app_settings where key = 'allowed_email_domains')), 0) = 0
    or exists (select 1 from public.profiles p, jsonb_array_elements_text((select value from public.app_settings where key = 'allowed_email_domains')) d
                where p.id = auth.uid() and lower(split_part(p.email, '@', 2)) = lower(d)));
$$;

create or replace function public.qb_publish(p_ids uuid[], p_scope text, p_anonymous boolean, p_origin text, p_paper_ref text) returns jsonb language plpgsql security definer set search_path = public as $$
declare v_new integer := 0; v_dup integer := 0; r record; v_hash text; v_ins integer;
begin
  if not public.can_teach() then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  if p_scope not in ('institute', 'all') or p_origin not in ('own', 'previous_paper') then return jsonb_build_object('ok', false, 'error', 'invalid'); end if;
  if p_origin = 'previous_paper' and btrim(coalesce(p_paper_ref, '')) = '' then return jsonb_build_object('ok', false, 'error', 'paper_ref'); end if;
  if p_ids is null or cardinality(p_ids) not between 1 and 100 then return jsonb_build_object('ok', false, 'error', 'count'); end if;
  for r in
    select q.*, c.code as c_code, c.name as c_name, co.statement as co_statement, t.title as t_title
      from public.questions q join public.courses c on c.id = q.course_id and c.teacher_id = auth.uid()
      join public.course_outcomes co on co.id = q.co_id left join public.topics t on t.id = q.topic_id
     where q.id = any (p_ids) and q.status = 'approved' loop
    v_hash := md5(lower(regexp_replace(r.text, '\s+', ' ', 'g')) || '|' || lower(r.c_code));
    insert into public.shared_questions (owner, scope, origin, paper_ref, anonymous, course_code, course_name, topic, co_statement, text, options, correct_index, explanation, bloom_level, verb, content_hash)
      values (auth.uid(), p_scope, p_origin, case when p_origin = 'previous_paper' then left(btrim(p_paper_ref), 120) else '' end, case when p_origin = 'previous_paper' then true else coalesce(p_anonymous, false) end,
              left(r.c_code, 40), left(r.c_name, 160), left(coalesce(r.t_title, ''), 160), left(r.co_statement, 400), left(r.text, 2000), r.options, r.correct_index, left(r.explanation, 1000), r.bloom_level, left(r.verb, 40), v_hash)
      on conflict (owner, content_hash) do update set withdrawn = false, scope = excluded.scope, anonymous = excluded.anonymous, origin = excluded.origin, paper_ref = excluded.paper_ref
      where public.shared_questions.withdrawn;
    get diagnostics v_ins = row_count;
    if v_ins > 0 then v_new := v_new + 1; else v_dup := v_dup + 1; end if;
  end loop;
  return jsonb_build_object('ok', true, 'published', v_new, 'alreadyShared', v_dup);
end $$;

create or replace function public.qb_search(p_query text, p_code text, p_bloom integer, p_scope text, p_mine boolean) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_member boolean := public.qb_institute_member(); v_q text := nullif(btrim(coalesce(p_query, '')), ''); v_code text := nullif(btrim(coalesce(p_code, '')), '');
begin
  if not public.can_teach() then return jsonb_build_object('ok', false); end if;
  return jsonb_build_object('ok', true, 'member', v_member, 'items', coalesce((
    select jsonb_agg(x order by x.imports desc, x.created_at desc) from (
      select s.id, s.scope, s.origin, s.paper_ref as "paperRef", s.course_code as "courseCode", s.course_name as "courseName", s.topic, s.co_statement as "coStatement", s.text, s.options,
             s.correct_index as "correctIndex", s.explanation, s.bloom_level as bloom, s.verb, s.created_at, s.withdrawn,
             (s.owner = auth.uid()) as mine,
             case when s.origin = 'previous_paper' or s.anonymous then null else (select nullif(p.full_name, '') from public.profiles p where p.id = s.owner) end as author,
             (s.origin = 'previous_paper' or s.anonymous) as "anonymous",
             (select count(*) from public.shared_question_imports i where i.question_id = s.id)::int as imports,
             exists (select 1 from public.shared_question_imports i where i.question_id = s.id and i.user_id = auth.uid()) as "imported"
        from public.shared_questions s
       where (case when coalesce(p_mine, false) then s.owner = auth.uid() else not s.withdrawn and (s.scope = 'all' or v_member) end)
         and (p_scope is null or p_scope = '' or s.scope = p_scope)
         and (v_code is null or lower(s.course_code) = lower(v_code))
         and (p_bloom is null or s.bloom_level = p_bloom)
         and (v_q is null or s.text ilike '%' || replace(replace(v_q, '%', ''), '_', '') || '%' or s.topic ilike '%' || replace(replace(v_q, '%', ''), '_', '') || '%' or s.co_statement ilike '%' || replace(replace(v_q, '%', ''), '_', '') || '%' or s.course_name ilike '%' || replace(replace(v_q, '%', ''), '_', '') || '%')
       order by s.created_at desc limit 60) x), '[]'::jsonb));
end $$;

-- Taking a question into one's own bank: counted once per teacher, never for one's own question. The app then adds it to the teacher's own course as a draft.
create or replace function public.qb_import(p_id uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.shared_questions; v_member boolean := public.qb_institute_member();
begin
  if not public.can_teach() then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  select * into s from public.shared_questions where id = p_id and not withdrawn and (scope = 'all' or v_member);
  if s.id is null then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
  if s.owner <> auth.uid() then insert into public.shared_question_imports (question_id, user_id) values (s.id, auth.uid()) on conflict do nothing; end if;
  return jsonb_build_object('ok', true, 'text', s.text, 'options', s.options, 'correctIndex', s.correct_index, 'explanation', s.explanation, 'bloom', s.bloom_level, 'verb', s.verb,
    'sourceRef', case when s.origin = 'previous_paper' then 'Previous paper: ' || s.paper_ref else 'Shared bank' end);
end $$;
create or replace function public.qb_withdraw(p_id uuid) returns jsonb language plpgsql security definer set search_path = public as $$
begin
  update public.shared_questions set withdrawn = true where id = p_id and owner = auth.uid();
  return jsonb_build_object('ok', found);
end $$;

revoke all on function public.qb_institute_member(), public.qb_publish(uuid[], text, boolean, text, text), public.qb_search(text, text, integer, text, boolean), public.qb_import(uuid), public.qb_withdraw(uuid) from public, anon, authenticated;
grant execute on function public.qb_publish(uuid[], text, boolean, text, text), public.qb_search(text, text, integer, text, boolean), public.qb_import(uuid), public.qb_withdraw(uuid) to authenticated;
