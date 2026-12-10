-- EduLoom
-- Migration 019: Mastery check (part 1).
-- After each published class note, 20 objective questions (each with two spare versions) are kept
-- in this table. A student answers them in random order; with 80% right the check is passed, with
-- less only the wrong ones come back as new versions; "End now" keeps what is right so far.
-- The next topic's materials open for a student only when the check is passed or ended AND that
-- topic's class has been taken. Safe to run more than once.

-- 0. The usage meter learns the new task.
alter table public.ai_usage drop constraint if exists ai_usage_task_check;
alter table public.ai_usage add constraint ai_usage_task_check
  check (task in ('notes', 'questions', 'repair', 'transcribe', 'classnote', 'style', 'mastery'));

-- 1. Sets, questions, attempts, answers ---------------------------------------------------------
create table if not exists public.mastery_sets (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  class_note_id uuid references public.class_notes(id) on delete cascade,
  topic_ids text[] not null default '{}' check (cardinality(topic_ids) <= 30),
  title text not null default '' check (length(title) <= 300),
  -- generating: being written; ready: students can take it and it locks the next topic;
  -- failed: the AI could not write it; off: the teacher switched it off (no lock, hidden).
  status text not null default 'generating' check (status in ('generating', 'ready', 'failed', 'off')),
  pass_percent integer not null default 80 check (pass_percent between 50 and 100),
  error text check (error is null or length(error) <= 600),
  model text not null default '' check (length(model) <= 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (class_note_id)
);
create index if not exists mastery_sets_course on public.mastery_sets (course_id);

create table if not exists public.mastery_questions (
  id uuid primary key default gen_random_uuid(),
  set_id uuid not null references public.mastery_sets(id) on delete cascade,
  -- 1..20: the same idea; variant 0 is the first question, 1 and 2 are new versions for retries.
  slot integer not null check (slot between 1 and 40),
  variant integer not null default 0 check (variant between 0 and 2),
  text text not null check (length(text) between 5 and 1200),
  options jsonb not null check (jsonb_typeof(options) = 'array' and jsonb_array_length(options) = 4),
  correct_index integer not null check (correct_index between 0 and 3),
  explanation text not null default '' check (length(explanation) <= 1200),
  bloom_level integer not null default 2 check (bloom_level between 1 and 6),
  created_at timestamptz not null default now(),
  unique (set_id, slot, variant)
);

create table if not exists public.mastery_attempts (
  id uuid primary key default gen_random_uuid(),
  set_id uuid not null references public.mastery_sets(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  status text not null default 'in_progress' check (status in ('in_progress', 'passed', 'forced')),
  round integer not null default 1,
  -- [{"slot":1,"variant":0,"qid":"…","state":"open|correct|wrong","tries":0,"inRound":true}], in the
  -- student's own random order.
  slots jsonb not null default '[]'::jsonb check (octet_length(slots::text) <= 20000),
  correct_count integer not null default 0,
  first_round_pass boolean not null default false,
  started_at timestamptz not null default now(),
  last_action_at timestamptz,
  -- Time actually spent: the gap between actions, at most 2 minutes each, so leaving the page open
  -- overnight does not count.
  active_seconds integer not null default 0,
  finished_at timestamptz,
  unique (set_id, student_id)
);
create index if not exists mastery_attempts_student on public.mastery_attempts (student_id);

create table if not exists public.mastery_answers (
  attempt_id uuid not null references public.mastery_attempts(id) on delete cascade,
  question_id uuid not null references public.mastery_questions(id) on delete cascade,
  round integer not null,
  slot integer not null,
  chosen integer not null check (chosen between 0 and 3),
  correct boolean not null,
  answered_at timestamptz not null default now(),
  primary key (attempt_id, question_id, round)
);

alter table public.mastery_sets enable row level security;
alter table public.mastery_questions enable row level security;
alter table public.mastery_attempts enable row level security;
alter table public.mastery_answers enable row level security;

drop policy if exists "mastery_sets_teacher_all" on public.mastery_sets;
create policy "mastery_sets_teacher_all" on public.mastery_sets
  for all using (public.is_course_teacher(course_id)) with check (public.is_course_teacher(course_id));

drop policy if exists "mastery_questions_teacher_all" on public.mastery_questions;
create policy "mastery_questions_teacher_all" on public.mastery_questions
  for all using (exists (select 1 from public.mastery_sets s where s.id = set_id and public.is_course_teacher(s.course_id)))
  with check (exists (select 1 from public.mastery_sets s where s.id = set_id and public.is_course_teacher(s.course_id)));

drop policy if exists "mastery_attempts_teacher_select" on public.mastery_attempts;
create policy "mastery_attempts_teacher_select" on public.mastery_attempts
  for select using (exists (select 1 from public.mastery_sets s where s.id = set_id and public.is_course_teacher(s.course_id)));

drop policy if exists "mastery_answers_teacher_select" on public.mastery_answers;
create policy "mastery_answers_teacher_select" on public.mastery_answers
  for select using (exists (
    select 1 from public.mastery_attempts a join public.mastery_sets s on s.id = a.set_id
    where a.id = attempt_id and public.is_course_teacher(s.course_id)));

-- Students never read these tables directly (the questions hold the answers); they use the functions below.
grant select, insert, update, delete on public.mastery_sets, public.mastery_questions to authenticated;
grant select on public.mastery_attempts, public.mastery_answers to authenticated;
revoke all on public.mastery_sets, public.mastery_questions, public.mastery_attempts, public.mastery_answers from anon;

-- 2. Who is the signed-in student of a course -----------------------------------------------------
create or replace function public.my_student_in_course(p_course uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select s.id from public.course_enrollments ce
  join public.students s on s.id = ce.student_id and s.user_id = auth.uid()
  where ce.course_id = p_course
  limit 1;
$$;

-- 3. The lock on a topic ------------------------------------------------------------------------
-- null = open. A topic after a ready mastery check is locked for a student until that check is
-- passed or ended ('mastery'), and then until the topic's own class has been taken ('class').
-- Teachers, admins and anyone who is not an enrolled student are never locked.
create or replace function public.topic_lock_info(p_topic uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_course uuid; v_sort integer; v_taught date; v_student uuid;
  v_set uuid; v_title text;
begin
  select t.course_id, t.sort_order, t.actual_date into v_course, v_sort, v_taught from public.topics t where t.id = p_topic;
  if v_course is null then return null; end if;
  v_student := public.my_student_in_course(v_course);
  if v_student is null then return null; end if;
  select s.id, s.title into v_set, v_title
  from public.mastery_sets s
  cross join lateral (
    select max(t.sort_order) as gate from public.topics t
    where t.course_id = s.course_id and t.id::text = any(s.topic_ids)
  ) g
  where s.course_id = v_course and s.status = 'ready' and g.gate is not null and g.gate < v_sort
  order by g.gate desc, s.created_at
  limit 1;
  if v_set is null then return null; end if;
  if not exists (select 1 from public.mastery_attempts a where a.set_id = v_set and a.student_id = v_student and a.status in ('passed', 'forced')) then
    return jsonb_build_object('reason', 'mastery', 'setId', v_set, 'setTitle', v_title);
  end if;
  if v_taught is null then
    return jsonb_build_object('reason', 'class', 'setId', v_set, 'setTitle', v_title);
  end if;
  return null;
end;
$$;

create or replace function public.topic_lock(p_topic uuid)
returns text language sql stable security definer set search_path = public as $$
  select public.topic_lock_info(p_topic) ->> 'reason';
$$;

-- A material is open when it is on no syllabus topic, or on at least one topic that is open.
create or replace function public.material_unlocked(p_material uuid)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare v_topics uuid[];
begin
  select coalesce(array_agg(t.id), '{}') into v_topics
  from public.materials m
  join public.topics t on t.course_id = m.course_id and t.id::text = any(m.topic_ids)
  where m.id = p_material;
  if cardinality(v_topics) = 0 then return true; end if;
  return exists (select 1 from unnest(v_topics) tid where public.topic_lock(tid) is null);
end;
$$;

-- Students see only unlocked, visible items; the same rule for opening an item and for its file.
drop policy if exists "materials_student_visible_select" on public.materials;
create policy "materials_student_visible_select" on public.materials
  for select using (public.is_course_student(course_id) and public.material_is_visible(id) and public.material_unlocked(id));

create or replace function public.can_read_material_object(p_name text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.materials m
    where m.id = public.try_uuid(split_part(p_name, '/', 2))
      and m.course_id = public.try_uuid(split_part(p_name, '/', 1))
      and public.is_course_student(m.course_id)
      and public.material_is_visible(m.id)
      and public.material_unlocked(m.id)
      and exists (
        select 1 from jsonb_array_elements(m.versions) v
        where v->>'storagePath' = p_name and (v->>'version')::int = m.current_version
      )
  );
$$;

create or replace function public.material_open(p_material uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_student uuid;
begin
  select s.id into v_student
  from public.materials m
  join public.course_enrollments ce on ce.course_id = m.course_id
  join public.students s on s.id = ce.student_id and s.user_id = auth.uid()
  where m.id = p_material
  limit 1;
  if v_student is null or not public.material_is_visible(p_material) or not public.material_unlocked(p_material) then
    raise exception 'This material is not available to you.';
  end if;
  insert into public.material_views (material_id, student_id) values (p_material, v_student)
  on conflict (material_id, student_id)
  do update set last_opened_at = now(), open_count = public.material_views.open_count + 1;
end;
$$;

create or replace function public.my_course_materials(p_course uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_student uuid;
begin
  select s.id into v_student
  from public.course_enrollments ce
  join public.students s on s.id = ce.student_id and s.user_id = auth.uid()
  where ce.course_id = p_course
  limit 1;
  if v_student is null then
    raise exception 'You are not enrolled in this course.';
  end if;
  return jsonb_build_object(
    'course', (select jsonb_build_object('code', c.code, 'name', c.name) from public.courses c where c.id = p_course),
    'topics', coalesce((
      select jsonb_agg(jsonb_build_object('id', t.id, 'module', t.module_name, 'title', t.title, 'taughtOn', t.actual_date, 'lock', public.topic_lock_info(t.id)) order by t.sort_order)
      from public.topics t where t.course_id = p_course), '[]'::jsonb),
    'extraTopics', coalesce((
      select jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title) order by t.sort_order)
      from public.material_topics t where t.course_id = p_course), '[]'::jsonb),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.id, 'kind', m.kind, 'title', m.title, 'topicIds', m.topic_ids, 'url', m.url, 'noteText', m.note_text,
        'allowDownload', m.allow_download, 'sortOrder', m.sort_order,
        'file', (select v from jsonb_array_elements(m.versions) v where (v->>'version')::int = m.current_version limit 1),
        'opened', exists (select 1 from public.material_views w where w.material_id = m.id and w.student_id = v_student)
      ) order by m.sort_order, m.created_at)
      from public.materials m
      where m.course_id = p_course and public.material_is_visible(m.id) and public.material_unlocked(m.id)), '[]'::jsonb)
  );
end;
$$;

-- 4. Taking a check ----------------------------------------------------------------------------
-- What the student sees of an attempt: this round's questions (without the answers, except those
-- already answered) and the progress. Not callable from outside.
create or replace function public.mastery_view(p_attempt uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare a public.mastery_attempts; s public.mastery_sets;
begin
  select * into a from public.mastery_attempts where id = p_attempt;
  select * into s from public.mastery_sets where id = a.set_id;
  return jsonb_build_object(
    'attemptId', a.id, 'setId', s.id, 'title', s.title, 'status', a.status, 'round', a.round,
    'passPercent', s.pass_percent, 'total', jsonb_array_length(a.slots), 'correctCount', a.correct_count,
    'firstRoundPass', a.first_round_pass, 'activeSeconds', a.active_seconds,
    'questions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'qid', q.id, 'text', q.text, 'options', q.options,
        'answered', case when an.question_id is null then null else jsonb_build_object(
          'chosen', an.chosen, 'correct', an.correct, 'correctIndex', q.correct_index, 'explanation', q.explanation) end
      ) order by x.ord)
      from jsonb_array_elements(a.slots) with ordinality as x(e, ord)
      join public.mastery_questions q on q.id = (x.e ->> 'qid')::uuid
      left join public.mastery_answers an on an.attempt_id = a.id and an.question_id = q.id and an.round = a.round
      where (x.e ->> 'inRound')::boolean), '[]'::jsonb)
  );
end;
$$;
revoke execute on function public.mastery_view(uuid) from public, anon, authenticated;

-- Start or continue the signed-in student's attempt at a check.
create or replace function public.mastery_open(p_set uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.mastery_sets; v_student uuid; a public.mastery_attempts;
begin
  select * into s from public.mastery_sets where id = p_set;
  if s.id is null or s.status <> 'ready' then raise exception 'This check is not available.'; end if;
  v_student := public.my_student_in_course(s.course_id);
  if v_student is null then raise exception 'You are not enrolled in this course.'; end if;
  select * into a from public.mastery_attempts where set_id = p_set and student_id = v_student;
  if a.id is null then
    insert into public.mastery_attempts (set_id, student_id, slots)
    values (p_set, v_student, coalesce((
      select jsonb_agg(jsonb_build_object('slot', q.slot, 'variant', 0, 'qid', q.id, 'state', 'open', 'tries', 0, 'inRound', true) order by random())
      from public.mastery_questions q where q.set_id = p_set and q.variant = 0), '[]'::jsonb))
    returning * into a;
    if jsonb_array_length(a.slots) = 0 then
      delete from public.mastery_attempts where id = a.id;
      raise exception 'This check has no questions yet.';
    end if;
  end if;
  return public.mastery_view(a.id);
end;
$$;

-- Answer one question of the current round. The answer is shown at once, with its explanation.
create or replace function public.mastery_answer(p_attempt uuid, p_question uuid, p_choice integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  a public.mastery_attempts; s public.mastery_sets; q public.mastery_questions;
  v_ok boolean; v_gap integer; v_done boolean := false; v_total integer;
begin
  select * into a from public.mastery_attempts where id = p_attempt for update;
  if a.id is null or not exists (select 1 from public.students st where st.id = a.student_id and st.user_id = auth.uid()) then
    raise exception 'This attempt is not yours.';
  end if;
  if a.status <> 'in_progress' then raise exception 'This check has ended.'; end if;
  if p_choice is null or p_choice not between 0 and 3 then raise exception 'Choose one of the four options.'; end if;
  select * into s from public.mastery_sets where id = a.set_id;
  select * into q from public.mastery_questions where id = p_question and set_id = a.set_id;
  if q.id is null or not exists (
    select 1 from jsonb_array_elements(a.slots) e
    where (e ->> 'qid')::uuid = p_question and (e ->> 'inRound')::boolean and e ->> 'state' = 'open') then
    raise exception 'This question is not open.';
  end if;
  v_ok := (p_choice = q.correct_index);
  insert into public.mastery_answers (attempt_id, question_id, round, slot, chosen, correct) values (a.id, q.id, a.round, q.slot, p_choice, v_ok);
  v_gap := least(120, greatest(0, extract(epoch from now() - coalesce(a.last_action_at, a.started_at))::integer));
  a.slots := (
    select jsonb_agg(case when (e ->> 'qid')::uuid = p_question then jsonb_set(e, '{state}', to_jsonb(case when v_ok then 'correct' else 'wrong' end)) else e end order by ord)
    from jsonb_array_elements(a.slots) with ordinality as x(e, ord));
  a.correct_count := a.correct_count + case when v_ok then 1 else 0 end;
  v_total := jsonb_array_length(a.slots);
  if not exists (select 1 from jsonb_array_elements(a.slots) e where (e ->> 'inRound')::boolean and e ->> 'state' = 'open') then
    v_done := true;
    if a.correct_count * 100 >= s.pass_percent * v_total then
      a.status := 'passed';
      a.first_round_pass := (a.round = 1);
      a.finished_at := now();
    else
      -- The wrong ones come back as new versions, in a new order; the right ones stay right.
      a.slots := (
        select jsonb_agg(
          case when e ->> 'state' = 'wrong' then jsonb_build_object(
            'slot', (e ->> 'slot')::int,
            'variant', nv.v,
            'qid', nq.id,
            'state', 'open', 'tries', (e ->> 'tries')::int + 1, 'inRound', true)
          else jsonb_set(e, '{inRound}', 'false'::jsonb) end
          order by random())
        from jsonb_array_elements(a.slots) e
        left join lateral (
          select coalesce(
            (select min(variant) from public.mastery_questions where set_id = a.set_id and slot = (e ->> 'slot')::int and variant > (e ->> 'variant')::int),
            (select min(variant) from public.mastery_questions where set_id = a.set_id and slot = (e ->> 'slot')::int)) as v) nv on true
        left join public.mastery_questions nq on nq.set_id = a.set_id and nq.slot = (e ->> 'slot')::int and nq.variant = nv.v);
      a.round := a.round + 1;
    end if;
  end if;
  update public.mastery_attempts set
    slots = a.slots, correct_count = a.correct_count, status = a.status, round = a.round,
    first_round_pass = a.first_round_pass, finished_at = a.finished_at,
    last_action_at = now(), active_seconds = active_seconds + v_gap
  where id = a.id;
  return jsonb_build_object(
    'correct', v_ok, 'correctIndex', q.correct_index, 'explanation', q.explanation,
    'roundDone', v_done, 'status', a.status, 'view', public.mastery_view(a.id));
end;
$$;

-- "End now": what is right so far counts, and the way to the next topic opens (once its class is taken).
create or replace function public.mastery_force_end(p_attempt uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a public.mastery_attempts; v_gap integer;
begin
  select * into a from public.mastery_attempts where id = p_attempt for update;
  if a.id is null or not exists (select 1 from public.students st where st.id = a.student_id and st.user_id = auth.uid()) then
    raise exception 'This attempt is not yours.';
  end if;
  if a.status = 'in_progress' then
    v_gap := least(120, greatest(0, extract(epoch from now() - coalesce(a.last_action_at, a.started_at))::integer));
    update public.mastery_attempts set status = 'forced', finished_at = now(), last_action_at = now(), active_seconds = active_seconds + v_gap where id = a.id;
  end if;
  return public.mastery_view(a.id);
end;
$$;

-- Everything the student's course page needs about checks: each one with the student's own state,
-- and the locks on topics.
create or replace function public.mastery_course_view(p_course uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_student uuid;
begin
  v_student := public.my_student_in_course(p_course);
  if v_student is null then raise exception 'You are not enrolled in this course.'; end if;
  return jsonb_build_object(
    'sets', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id, 'title', s.title, 'topicIds', s.topic_ids, 'passPercent', s.pass_percent,
        'status', coalesce(a.status, 'not_started'), 'round', coalesce(a.round, 0),
        'total', coalesce(jsonb_array_length(a.slots), (select count(*) from public.mastery_questions q where q.set_id = s.id and q.variant = 0)),
        'correctCount', coalesce(a.correct_count, 0)
      ) order by s.created_at)
      from public.mastery_sets s
      left join public.mastery_attempts a on a.set_id = s.id and a.student_id = v_student
      where s.course_id = p_course and s.status = 'ready'), '[]'::jsonb));
end;
$$;

grant execute on function public.my_student_in_course(uuid), public.topic_lock_info(uuid), public.topic_lock(uuid), public.material_unlocked(uuid),
  public.mastery_open(uuid), public.mastery_answer(uuid, uuid, integer), public.mastery_force_end(uuid), public.mastery_course_view(uuid),
  public.my_course_materials(uuid), public.material_open(uuid) to authenticated;
revoke execute on function public.my_student_in_course(uuid), public.topic_lock_info(uuid), public.topic_lock(uuid), public.material_unlocked(uuid),
  public.mastery_open(uuid), public.mastery_answer(uuid, uuid, integer), public.mastery_force_end(uuid), public.mastery_course_view(uuid) from anon;
