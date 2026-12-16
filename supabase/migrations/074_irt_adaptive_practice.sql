-- 074: question calibration (Rasch / item response theory), adaptive practice, and room for rubric-scored assignment answers.
--  * question_calibration: one difficulty per question, saved by the course teacher from the CA answers. Closed table: nobody reads it directly,
--    so students never see a question's difficulty; only the functions below use it.
--  * irt_data / irt_save: teacher only. The CA answers come out with students numbered 0, 1, 2... (no ids), the teacher's browser fits the model
--    (src/lib/irt.ts) and saves the result.
--  * practice_start_adaptive: a practice set from the teacher's approved questions, chosen near the level where the student succeeds about
--    7 times in 10. The student is shown nothing about their level (DA-28).
--  * practice_level: a plain hint (easier / matched / harder) and up to 3 example questions, used to aim AI-written practice questions.
create table if not exists public.question_calibration (
  question_id uuid primary key references public.questions(id) on delete cascade,
  course_id uuid not null references public.courses(id) on delete cascade,
  difficulty numeric(5,2) not null check (difficulty between -6 and 6),
  se numeric(5,2),
  n integer not null default 0,
  infit numeric(5,2),
  fitted_at timestamptz not null default now()
);
create index if not exists question_calibration_course on public.question_calibration (course_id);
alter table public.question_calibration enable row level security;
revoke all on public.question_calibration from anon, authenticated;

alter table public.ai_usage drop constraint if exists ai_usage_task_check;
alter table public.ai_usage add constraint ai_usage_task_check
  check (task in ('notes', 'questions', 'repair', 'transcribe', 'classnote', 'style', 'mastery',
                  'asg_generate', 'asg_model', 'asg_marks', 'asg_remedy', 'asg_rubric', 'qp_template', 'qp_paper', 'ask', 'practice'));

-- The first answer of each student to each question (a repeat is not a fresh try), students numbered without ids. Teacher only.
create or replace function public.irt_data(p_course uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_obs jsonb; v_items jsonb; v_count integer;
begin
  if not public.is_course_teacher(p_course) then return jsonb_build_object('ok', false); end if;
  with ft as (
    select distinct on (r.question_id, r.student_id) r.question_id, r.student_id, case when r.is_correct then 1 else 0 end as c
      from public.ca_responses r join public.questions q on q.id = r.question_id
     where q.course_id = p_course and not r.no_response
     order by r.question_id, r.student_id, r.created_at),
  qs as (select question_id, row_number() over (order by question_id) - 1 as qi from (select distinct question_id from ft) d),
  ss as (select student_id, row_number() over (order by student_id) - 1 as si from (select distinct student_id from ft) d)
  select (select count(*)::int from ft),
         (select coalesce(jsonb_agg(jsonb_build_array(qs.qi, ss.si, f.c)), '[]'::jsonb) from ft f join qs using (question_id) join ss using (student_id)),
         (select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'text', left(q.text, 140), 'co', co.code, 'bloom', q.bloom_level, 'saved', c.difficulty, 'savedAt', c.fitted_at) order by qs.qi), '[]'::jsonb)
            from qs join public.questions q on q.id = qs.question_id left join public.course_outcomes co on co.id = q.co_id left join public.question_calibration c on c.question_id = q.id)
    into v_count, v_obs, v_items;
  if v_count > 60000 then return jsonb_build_object('ok', false, 'error', 'too_big'); end if;
  return jsonb_build_object('ok', true, 'items', v_items, 'obs', v_obs);
end $$;

-- Saves fitted difficulties for this course's questions only. Values are limited to -6..6.
create or replace function public.irt_save(p_course uuid, p_items jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare v_n integer := 0; x jsonb;
begin
  if not public.is_course_teacher(p_course) then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 500 then return jsonb_build_object('ok', false, 'error', 'invalid'); end if;
  for x in select * from jsonb_array_elements(p_items) loop
    continue when (x ->> 'difficulty') is null or (x ->> 'id') !~ '^[0-9a-f-]{36}$';
    insert into public.question_calibration (question_id, course_id, difficulty, se, n, infit, fitted_at)
    select q.id, p_course, greatest(-6, least(6, (x ->> 'difficulty')::numeric)), (x ->> 'se')::numeric, greatest(0, coalesce((x ->> 'n')::int, 0)), (x ->> 'infit')::numeric, now()
      from public.questions q where q.id = (x ->> 'id')::uuid and q.course_id = p_course
    on conflict (question_id) do update set difficulty = excluded.difficulty, se = excluded.se, n = excluded.n, infit = excluded.infit, fitted_at = now();
    if found then v_n := v_n + 1; end if;
  end loop;
  return jsonb_build_object('ok', true, 'saved', v_n);
end $$;

-- A student's ability on the same scale, from CA answers and finished adaptive practice, using only calibrated questions. Internal.
create or replace function public.irt_ability(p_user uuid, p_student uuid, p_course uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare bs numeric[]; cs integer[]; t numeric := 0; g numeric; h numeric; p numeric; d numeric; i integer; k integer;
begin
  select array_agg(x.b), array_agg(x.c) into bs, cs from (
    select c.difficulty as b, f.c from (
        select distinct on (r.question_id) r.question_id, case when r.is_correct then 1 else 0 end as c
          from public.ca_responses r where r.student_id = p_student and not r.no_response order by r.question_id, r.created_at) f
      join public.question_calibration c on c.question_id = f.question_id and c.course_id = p_course
    union all
    select c.difficulty, case when (s.answers ->> (e.i - 1)::int) ~ '^[0-3]$' and (s.answers ->> (e.i - 1)::int)::int = (e.q ->> 'correct')::int then 1 else 0 end
      from public.practice_sets s
      cross join lateral jsonb_array_elements(s.questions) with ordinality as e(q, i)
      join public.question_calibration c on c.question_id::text = e.q ->> 'qid' and c.course_id = p_course
     where s.user_id = p_user and s.course_id = p_course and s.submitted_at is not null and s.answers is not null) x;
  if bs is null then return jsonb_build_object('theta', 0, 'n', 0); end if;
  for i in 1..12 loop
    g := -t / 2.25; h := 1 / 2.25;
    for k in 1..cardinality(bs) loop
      p := 1 / (1 + exp(-(t - bs[k])));
      g := g + cs[k] - p; h := h + p * (1 - p);
    end loop;
    d := greatest(-1, least(1, g / h)); t := t + d;
    exit when abs(d) < 0.001;
  end loop;
  return jsonb_build_object('theta', round(t, 2), 'n', cardinality(bs));
end $$;

-- A practice set near the student's level. Weak outcomes first when none are chosen; not repeating a question seen in the last 14 days.
-- Questions that have no calibration yet are used only to fill the set. Nothing about the student's level is sent back.
create or replace function public.practice_start_adaptive(p_course uuid, p_cos uuid[], p_n integer) returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); v_n integer := least(greatest(coalesce(p_n, 5), 1), 10); v_student uuid := public.ask_my_student(p_course);
        v_theta numeric; v_target numeric; v_cos uuid[] := p_cos; v_q jsonb; v_cal integer; v_id uuid; v_pass integer; v_auto boolean;
begin
  if v_student is null then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  if not coalesce((select practice_enabled from public.course_ask_settings where course_id = p_course), true) then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  if (select count(*) from public.practice_sets where user_id = u and source = 'bank' and created_at >= now() - interval '1 day') >= 5 then return jsonb_build_object('ok', false, 'error', 'limit'); end if;
  v_theta := coalesce((public.irt_ability(u, v_student, p_course) ->> 'theta')::numeric, 0);
  v_target := v_theta - ln(0.7 / 0.3);
  v_auto := v_cos is null or cardinality(v_cos) = 0;
  if v_auto then
    select array_agg(w.co_id) into v_cos from (
      select co.id as co_id from public.ca_responses r join public.questions q on q.id = r.question_id join public.course_outcomes co on co.id = q.co_id
       where r.student_id = v_student and co.course_id = p_course and not r.no_response group by co.id having count(*) >= 3 and avg(case when r.is_correct then 1 else 0 end) < 0.7
       order by avg(case when r.is_correct then 1 else 0 end) limit 3) w;
  end if;
  for v_pass in 1..2 loop
    with cand as (
      select q.id, q.text, q.options, q.correct_index, q.explanation, co.code, q.bloom_level, c.difficulty as b, q.co_id,
             case when c.difficulty is null then 99 + random() else abs(c.difficulty - v_target) + random() * 0.4 end as score
        from public.questions q join public.course_outcomes co on co.id = q.co_id left join public.question_calibration c on c.question_id = q.id
       where q.course_id = p_course and q.status = 'approved' and (v_cos is null or cardinality(v_cos) = 0 or q.co_id = any (v_cos))
         and not exists (select 1 from public.ca_sessions s where q.id = any (s.question_ids) and s.state not in ('completed', 'cancelled'))
         and not exists (select 1 from public.practice_sets ps cross join lateral jsonb_array_elements(ps.questions) e
                          where ps.user_id = u and ps.course_id = p_course and ps.created_at >= now() - interval '14 days' and e ->> 'qid' = q.id::text)),
    ranked as (select *, row_number() over (partition by co_id order by score) as rk from cand),
    pick as (select * from ranked where rk <= 3 order by score limit v_n)
    select coalesce(jsonb_agg(jsonb_build_object('text', text, 'options', options, 'correct', correct_index, 'explanation', explanation, 'co', code, 'bloom', bloom_level, 'qid', id) order by score), '[]'::jsonb),
           count(*) filter (where b is not null)::int into v_q, v_cal from pick;
    exit when v_pass = 2 or not v_auto or jsonb_array_length(v_q) >= least(v_n, 3);
    v_cos := null;
  end loop;
  if jsonb_array_length(v_q) = 0 then return jsonb_build_object('ok', false, 'error', 'none'); end if;
  insert into public.practice_sets (user_id, course_id, source, focus, questions) values (u, p_course, 'bank', to_jsonb(coalesce(v_cos, '{}'::uuid[])), v_q) returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id, 'adaptive', v_cal > 0);
end $$;

-- To aim AI-written practice questions: a coarse band and up to 3 of the teacher's own questions near the target difficulty as style examples.
create or replace function public.practice_level(p_course uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare u uuid := auth.uid(); v_student uuid := public.ask_my_student(p_course); v_ab jsonb; v_theta numeric; v_target numeric; v_band text; v_ex jsonb;
begin
  if v_student is null then return jsonb_build_object('ok', false); end if;
  v_ab := public.irt_ability(u, v_student, p_course);
  if coalesce((v_ab ->> 'n')::int, 0) < 5 then return jsonb_build_object('ok', true, 'band', 'matched', 'examples', '[]'::jsonb); end if;
  v_theta := (v_ab ->> 'theta')::numeric; v_target := v_theta - ln(0.7 / 0.3);
  v_band := case when v_theta < -0.6 then 'easier' when v_theta > 0.8 then 'harder' else 'matched' end;
  select coalesce(jsonb_agg(left(x.text, 220)), '[]'::jsonb) into v_ex from (
    select q.text from public.questions q join public.question_calibration c on c.question_id = q.id
     where q.course_id = p_course and q.status = 'approved' order by abs(c.difficulty - v_target), random() limit 3) x;
  return jsonb_build_object('ok', true, 'band', v_band, 'examples', v_ex);
end $$;

revoke all on function public.irt_data(uuid), public.irt_save(uuid, jsonb), public.irt_ability(uuid, uuid, uuid), public.practice_start_adaptive(uuid, uuid[], integer), public.practice_level(uuid) from public, anon, authenticated;
grant execute on function public.irt_data(uuid), public.irt_save(uuid, jsonb), public.practice_start_adaptive(uuid, uuid[], integer), public.practice_level(uuid) to authenticated;
