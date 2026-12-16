-- 069: "Ask my course" (DPR AK-1 to AK-6). A student asks a question; the database picks the matching passages from what the student may see
-- (visible and unlocked note materials, approved class notes, the teacher's forum replies) and the Edge Function "ask-course" gives them to
-- Groq, which may answer only from them. Nothing here names the student: the log keeps the question text only, and the daily counter keeps
-- a number per student and day. The teacher can switch it off for the course or for a test period (AK-5).
alter table public.ai_usage drop constraint if exists ai_usage_task_check;
alter table public.ai_usage add constraint ai_usage_task_check
  check (task in ('notes', 'questions', 'repair', 'transcribe', 'classnote', 'style', 'mastery',
                  'asg_generate', 'asg_model', 'asg_marks', 'asg_remedy', 'qp_template', 'qp_paper', 'ask', 'practice'));

create table if not exists public.course_ask_settings (
  course_id uuid primary key references public.courses(id) on delete cascade,
  enabled boolean not null default true,
  off_until timestamptz,
  updated_at timestamptz not null default now()
);
create table if not exists public.ask_log (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  question text not null check (length(question) between 1 and 500),
  outcome text not null default 'pending' check (outcome in ('pending', 'answered', 'not_covered', 'refused', 'failed')),
  refusal text,
  sources integer not null default 0,
  asked_at timestamptz not null default now()
);
create index if not exists ask_log_course_idx on public.ask_log (course_id, asked_at desc);
create table if not exists public.ask_usage (
  student_id uuid not null references public.students(id) on delete cascade,
  day date not null,
  n integer not null default 0,
  primary key (student_id, day)
);
alter table public.course_ask_settings enable row level security;
revoke all on public.course_ask_settings from anon, authenticated;
alter table public.ask_log enable row level security;
revoke all on public.ask_log from anon, authenticated;
alter table public.ask_usage enable row level security;
revoke all on public.ask_usage from anon, authenticated;

create or replace function public.ask_today() returns date language sql stable as $$ select (now() at time zone 'Asia/Kolkata')::date; $$;

create or replace function public.ask_my_student(p_course uuid) returns uuid language sql stable security definer set search_path = public as $$
  select s.id from public.course_enrollments ce join public.students s on s.id = ce.student_id and s.user_id = auth.uid() where ce.course_id = p_course limit 1;
$$;

-- Switch state as the student and the teacher see it.
create or replace function public.ask_course_status(p_course uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare s public.course_ask_settings;
begin
  if public.ask_my_student(p_course) is null and not public.is_course_teacher(p_course) then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  select * into s from public.course_ask_settings where course_id = p_course;
  return jsonb_build_object('ok', true, 'enabled', coalesce(s.enabled, true), 'offUntil', s.off_until,
    'available', coalesce(s.enabled, true) and (s.off_until is null or s.off_until <= now()),
    'left', greatest(0, 20 - coalesce((select u.n from public.ask_usage u where u.student_id = public.ask_my_student(p_course) and u.day = public.ask_today()), 0)));
end $$;
create or replace function public.ask_course_settings_save(p_course uuid, p_enabled boolean, p_off_until timestamptz) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_course_teacher(p_course) then return jsonb_build_object('ok', false, 'error', 'not_yours'); end if;
  insert into public.course_ask_settings (course_id, enabled, off_until) values (p_course, coalesce(p_enabled, true), p_off_until)
    on conflict (course_id) do update set enabled = excluded.enabled, off_until = excluded.off_until, updated_at = now();
  return jsonb_build_object('ok', true);
end $$;

-- The passages the answer may use, or the reason there are none (marks, an open assignment or test, switched off, daily limit).
create or replace function public.ask_course_context(p_course uuid, p_question text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_student uuid := public.ask_my_student(p_course); s public.course_ask_settings; v_q text := left(btrim(coalesce(p_question, '')), 500);
  v_words text[]; v_query tsquery; v_n integer; v_log uuid; v_open jsonb; v_ref text;
begin
  if v_student is null then return jsonb_build_object('ok', false, 'reason', 'not_allowed'); end if;
  if length(v_q) < 3 then return jsonb_build_object('ok', false, 'reason', 'short'); end if;
  select * into s from public.course_ask_settings where course_id = p_course;
  if coalesce(s.enabled, true) = false then return jsonb_build_object('ok', false, 'reason', 'off'); end if;
  if s.off_until is not null and s.off_until > now() then return jsonb_build_object('ok', false, 'reason', 'test_period'); end if;
  insert into public.ask_usage (student_id, day, n) values (v_student, public.ask_today(), 1)
    on conflict (student_id, day) do update set n = public.ask_usage.n + 1 returning n into v_n;
  if v_n > 20 then return jsonb_build_object('ok', false, 'reason', 'limit'); end if;
  -- Marks, grades and attendance are never answered here (AK-3).
  if v_q ~* '\m(marks?|grades?|scores?|results?|cgpa|sgpa|percentage|attendance|rank|pass(ed)?|fail(ed)?)\M' then v_ref := 'marks'; end if;
  -- Questions that look like an open assignment or a test held today are not answered (AK-3).
  v_words := array(select distinct lower(w) from regexp_split_to_table(regexp_replace(v_q, '[^[:alnum:]]+', ' ', 'g'), ' ') w where length(w) >= 4);
  select coalesce(jsonb_agg(a.title), '[]'::jsonb) into v_open from (
    select title from public.assignments where course_id = p_course and state = 'open'
    union all select name from public.tests where course_id = p_course and test_date = public.ask_today()) a;
  if v_ref is null and cardinality(v_words) > 0 and exists (
      select 1 from public.assignments x where x.course_id = p_course and x.state = 'open'
         and (select count(*) from unnest(v_words) w where lower(x.title || ' ' || x.instructions || ' ' || x.questions_json::text) like '%' || w || '%')::numeric / cardinality(v_words) >= 0.6) then v_ref := 'open_assignment'; end if;
  insert into public.ask_log (course_id, question, outcome, refusal) values (p_course, v_q, case when v_ref is null then 'pending' else 'refused' end, v_ref) returning id into v_log;
  if v_ref is not null then return jsonb_build_object('ok', false, 'reason', v_ref); end if;
  if cardinality(v_words) = 0 then return jsonb_build_object('ok', true, 'log', v_log, 'chunks', '[]'::jsonb, 'open', v_open); end if;
  v_query := to_tsquery('simple', array_to_string(array(select regexp_replace(w, '[^[:alnum:]]', '', 'g') from unnest(v_words) w), ' | '));
  return jsonb_build_object('ok', true, 'log', v_log, 'open', v_open, 'chunks', coalesce((
    select jsonb_agg(jsonb_build_object('type', c.src, 'title', c.title, 'text', c.txt) order by c.rank desc)
      from (
        select * from (
          select src, title, txt, ts_rank(to_tsvector('simple', txt), v_query) as rank from (
            select 'note'::text as src, m.title, left(p, 1400) as txt
              from public.materials m, regexp_split_to_table(coalesce(m.note_text, ''), E'\n{2,}') p
             where m.course_id = p_course and m.kind = 'note' and public.material_is_visible(m.id) and public.material_unlocked(m.id) and length(btrim(p)) > 20
            union all
            select 'class note', 'Class notes ' || to_char(n.approved_at, 'DD Mon YYYY'), left(p, 1400)
              from public.class_notes n, regexp_split_to_table(coalesce(n.approved_md, ''), E'\n{2,}') p
             where n.course_id = p_course and n.status = 'approved' and length(btrim(p)) > 20
            union all
            select 'forum', 'Teacher answer: ' || left(fp.title, 80), left(r.content, 1400)
              from public.forum_replies r join public.forum_posts fp on fp.id = r.post_id
             where fp.course_id = p_course and fp.channel = 'COURSE' and fp.scope = 'COURSE_ALL' and r.author_role = 'teacher' and length(btrim(r.content)) > 20
          ) u
        ) ranked where to_tsvector('simple', txt) @@ v_query order by rank desc limit 6
      ) c), '[]'::jsonb));
end $$;

-- The Edge Function reports how the question ended; the use is counted against the teacher's daily AI share (AI-5).
create or replace function public.ask_finish(p_log uuid, p_outcome text, p_sources integer, p_provider text, p_model text, p_in integer, p_out integer) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l public.ask_log; v_teacher uuid;
begin
  select * into l from public.ask_log where id = p_log and outcome = 'pending';
  if l.id is null or public.ask_my_student(l.course_id) is null then return jsonb_build_object('ok', false); end if;
  if p_outcome not in ('answered', 'not_covered', 'failed') then return jsonb_build_object('ok', false); end if;
  update public.ask_log set outcome = p_outcome, sources = greatest(0, coalesce(p_sources, 0)) where id = p_log;
  if p_provider in ('groq', 'gemini') then
    select teacher_id into v_teacher from public.courses where id = l.course_id;
    insert into public.ai_usage (user_id, course_id, task, provider, model, input_tokens, output_tokens) values (v_teacher, l.course_id, 'ask', p_provider, left(coalesce(p_model, ''), 80), greatest(0, coalesce(p_in, 0)), greatest(0, coalesce(p_out, 0)));
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- The teacher's weekly view (AK-4): the most frequent questions, the words that come up most, and how many could not be answered.
create or replace function public.ask_top_questions(p_course uuid, p_days integer default 7) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_since timestamptz := now() - make_interval(days => least(greatest(coalesce(p_days, 7), 1), 90));
begin
  if not public.is_course_teacher(p_course) then return jsonb_build_object('ok', false, 'error', 'not_yours'); end if;
  return jsonb_build_object('ok', true,
    'total', (select count(*) from public.ask_log where course_id = p_course and asked_at >= v_since and outcome <> 'refused'),
    'notCovered', (select count(*) from public.ask_log where course_id = p_course and asked_at >= v_since and outcome = 'not_covered'),
    'refused', (select count(*) from public.ask_log where course_id = p_course and asked_at >= v_since and outcome = 'refused'),
    'questions', coalesce((select jsonb_agg(jsonb_build_object('question', q.question, 'count', q.n, 'covered', q.covered) order by q.n desc, q.question)
        from (select min(question) as question, count(*)::int as n, bool_and(outcome = 'answered') as covered from public.ask_log
               where course_id = p_course and asked_at >= v_since and outcome in ('answered', 'not_covered') group by lower(btrim(question)) order by count(*) desc limit 15) q), '[]'::jsonb),
    'words', coalesce((select jsonb_agg(jsonb_build_object('word', w.word, 'count', w.n) order by w.n desc, w.word)
        from (select lower(x) as word, count(*)::int as n from public.ask_log l, regexp_split_to_table(regexp_replace(l.question, '[^[:alnum:]]+', ' ', 'g'), ' ') x
               where l.course_id = p_course and l.asked_at >= v_since and l.outcome in ('answered', 'not_covered') and length(x) >= 5
                 and lower(x) not in ('which','about','there','their','these','those','where','would','could','should','explain','define','difference','between','what','meaning','example','examples','please','tell')
               group by lower(x) order by count(*) desc limit 12) w), '[]'::jsonb));
end $$;

revoke all on function public.ask_course_status(uuid), public.ask_course_settings_save(uuid, boolean, timestamptz), public.ask_course_context(uuid, text),
  public.ask_finish(uuid, text, integer, text, text, integer, integer), public.ask_top_questions(uuid, integer), public.ask_my_student(uuid), public.ask_today() from public, anon;
grant execute on function public.ask_course_status(uuid), public.ask_course_settings_save(uuid, boolean, timestamptz), public.ask_course_context(uuid, text),
  public.ask_finish(uuid, text, integer, text, text, integer, integer), public.ask_top_questions(uuid, integer) to authenticated;
