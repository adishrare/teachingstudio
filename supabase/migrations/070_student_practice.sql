-- 070: student wallet and practice (decided 2026-12-16): paid credits buy PRACTICE only, never a retry of an official test or assignment, and never
-- change marks. A student has their own wallet and ledger; a student request can only debit that wallet, never a teacher's or the institute's
-- credits. Free: 10 fresh practice questions a month (not carried over). Questions reused from the teacher's approved bank cost nothing.
-- Extra free credits are earned by handing in assignments on time. Fresh questions are made by the Groq-only Edge Function "practice-gen".
-- Online payment is not connected: an order stays pending until the institute admin confirms it (logged).
create table if not exists public.wallet_settings (
  id integer primary key default 1 check (id = 1),
  free_monthly integer not null default 10 check (free_monthly between 0 and 200),
  earn_cap integer not null default 10 check (earn_cap between 0 and 200),
  reward_assignment integer not null default 2 check (reward_assignment between 0 and 20),
  reward_remedial integer not null default 4 check (reward_remedial between 0 and 20),
  daily_generate integer not null default 30 check (daily_generate between 1 and 200),
  updated_at timestamptz not null default now()
);
insert into public.wallet_settings (id) values (1) on conflict do nothing;
create table if not exists public.student_wallet_ledger (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  delta integer not null check (delta <> 0),
  bucket text not null check (bucket in ('free', 'earned', 'purchased')),
  reason text not null default '' check (length(reason) <= 120),
  ref text,
  idem_key text,
  at timestamptz not null default now()
);
create unique index if not exists wallet_ledger_idem_uq on public.student_wallet_ledger (user_id, idem_key) where idem_key is not null;
create index if not exists wallet_ledger_user_idx on public.student_wallet_ledger (user_id, at desc);
create or replace function public.wallet_ledger_immutable() returns trigger language plpgsql as $$
begin raise exception 'The wallet ledger cannot be edited or deleted. Add a correcting entry instead.'; end $$;
drop trigger if exists wallet_ledger_immutable on public.student_wallet_ledger;
create trigger wallet_ledger_immutable before update or delete on public.student_wallet_ledger for each row execute function public.wallet_ledger_immutable();

create table if not exists public.practice_sets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  course_id uuid not null references public.courses(id) on delete cascade,
  source text not null check (source in ('bank', 'ai')),
  focus jsonb not null default '[]'::jsonb,
  questions jsonb not null check (jsonb_typeof(questions) = 'array' and jsonb_array_length(questions) between 1 and 10),
  answers jsonb,
  score integer,
  created_at timestamptz not null default now(),
  submitted_at timestamptz
);
create index if not exists practice_sets_user_idx on public.practice_sets (user_id, created_at desc);
create table if not exists public.credit_packs (
  code text primary key check (code ~ '^[a-z0-9_]{2,20}$'),
  label text not null,
  questions integer not null check (questions between 1 and 1000),
  price_inr integer not null check (price_inr between 1 and 10000),
  active boolean not null default true,
  sort integer not null default 0
);
insert into public.credit_packs (code, label, questions, price_inr, sort) values ('p25', '25 practice questions', 25, 29, 1), ('p60', '60 practice questions', 60, 59, 2), ('p150', '150 practice questions', 150, 129, 3) on conflict do nothing;
create table if not exists public.wallet_orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  pack_code text not null references public.credit_packs(code),
  questions integer not null,
  price_inr integer not null,
  status text not null default 'pending' check (status in ('pending', 'paid', 'cancelled')),
  payment_ref text not null default '' check (length(payment_ref) <= 120),
  created_at timestamptz not null default now(),
  paid_at timestamptz, confirmed_by uuid
);
create index if not exists wallet_orders_status_idx on public.wallet_orders (status, created_at desc);
alter table public.course_ask_settings add column if not exists practice_enabled boolean not null default true;

alter table public.wallet_settings enable row level security;
revoke all on public.wallet_settings from anon, authenticated;
alter table public.student_wallet_ledger enable row level security;
revoke all on public.student_wallet_ledger from anon, authenticated;
alter table public.practice_sets enable row level security;
revoke all on public.practice_sets from anon, authenticated;
alter table public.credit_packs enable row level security;
revoke all on public.credit_packs from anon, authenticated;
alter table public.wallet_orders enable row level security;
revoke all on public.wallet_orders from anon, authenticated;

alter table public.ai_usage drop constraint if exists ai_usage_task_check;
alter table public.ai_usage add constraint ai_usage_task_check
  check (task in ('notes', 'questions', 'repair', 'transcribe', 'classnote', 'style', 'mastery',
                  'asg_generate', 'asg_model', 'asg_marks', 'asg_remedy', 'qp_template', 'qp_paper', 'ask', 'practice'));

-- Balance of one wallet. Internal.
create or replace function public.wallet_balance_of(u uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'free', greatest(0, w.free_monthly - coalesce((select -sum(l.delta) from public.student_wallet_ledger l where l.user_id = u and l.bucket = 'free' and l.at >= date_trunc('month', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata'), 0)::int),
    'earned', coalesce((select sum(l.delta) from public.student_wallet_ledger l where l.user_id = u and l.bucket = 'earned'), 0)::int,
    'purchased', coalesce((select sum(l.delta) from public.student_wallet_ledger l where l.user_id = u and l.bucket = 'purchased'), 0)::int)
  from public.wallet_settings w where w.id = 1;
$$;
-- Debits a wallet: free allowance first, then earned, then purchased. Only ever the given student's own wallet. Internal.
create or replace function public.wallet_spend(u uuid, n integer, p_reason text, p_ref text) returns boolean language plpgsql security definer set search_path = public as $$
declare b jsonb; t_free integer; t_earned integer; t_buy integer; left_n integer := n;
begin
  if n is null or n < 1 then return false; end if;
  perform pg_advisory_xact_lock(hashtext('wallet' || u::text));
  b := public.wallet_balance_of(u);
  if (b ->> 'free')::int + (b ->> 'earned')::int + (b ->> 'purchased')::int < n then return false; end if;
  t_free := least(left_n, (b ->> 'free')::int); left_n := left_n - t_free;
  t_earned := least(left_n, (b ->> 'earned')::int); left_n := left_n - t_earned;
  t_buy := left_n;
  if t_free > 0 then insert into public.student_wallet_ledger (user_id, delta, bucket, reason, ref) values (u, -t_free, 'free', p_reason, p_ref); end if;
  if t_earned > 0 then insert into public.student_wallet_ledger (user_id, delta, bucket, reason, ref) values (u, -t_earned, 'earned', p_reason, p_ref); end if;
  if t_buy > 0 then insert into public.student_wallet_ledger (user_id, delta, bucket, reason, ref) values (u, -t_buy, 'purchased', p_reason, p_ref); end if;
  return true;
end $$;

-- The student's wallet. Credits earned by handing in assignments on time are added first (once per assignment, within the monthly cap).
create or replace function public.wallet_balance() returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); w public.wallet_settings; r record; v_got integer; v_month timestamptz := date_trunc('month', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata';
begin
  if u is null or not exists (select 1 from public.students s where s.user_id = u) then return jsonb_build_object('ok', false); end if;
  select * into w from public.wallet_settings where id = 1;
  perform pg_advisory_xact_lock(hashtext('wallet' || u::text));
  select coalesce(sum(delta), 0) into v_got from public.student_wallet_ledger where user_id = u and bucket = 'earned' and delta > 0 and at >= v_month;
  for r in
    select a.id, a.mode from public.assignments a
     where exists (select 1 from public.assignment_submissions s join public.students st on st.id = s.student_id
                    where s.assignment_id = a.id and st.user_id = u and s.status = 'submitted' and s.submitted_at >= now() - interval '35 days')
       and not exists (select 1 from public.student_wallet_ledger l where l.user_id = u and l.idem_key = 'asg:' || a.id::text)
     order by a.created_at loop
    exit when v_got >= w.earn_cap;
    insert into public.student_wallet_ledger (user_id, delta, bucket, reason, idem_key)
      values (u, least(case when r.mode = 'remedial' then w.reward_remedial else w.reward_assignment end, w.earn_cap - v_got), 'earned', case when r.mode = 'remedial' then 'Remedial work handed in on time' else 'Assignment handed in on time' end, 'asg:' || r.id::text)
      on conflict do nothing;
    v_got := v_got + case when r.mode = 'remedial' then w.reward_remedial else w.reward_assignment end;
  end loop;
  return jsonb_build_object('ok', true) || public.wallet_balance_of(u) || jsonb_build_object('freeMonthly', w.free_monthly, 'earnCap', w.earn_cap);
end $$;

-- Weak course outcomes of the student, from their own live-classroom answers (needs 3 answers on an outcome).
create or replace function public.practice_targets(p_course uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_student uuid := public.ask_my_student(p_course);
begin
  if v_student is null then return jsonb_build_object('ok', false); end if;
  return jsonb_build_object('ok', true, 'cos', coalesce((
    select jsonb_agg(jsonb_build_object('coId', x.co_id, 'code', x.code, 'statement', x.statement, 'answers', x.n, 'accuracy', x.acc, 'bloom', x.bloom) order by x.acc, x.code)
      from (select co.id as co_id, co.code, co.statement, co.bloom_level as bloom, count(*)::int as n, round(100.0 * avg(case when r.is_correct then 1 else 0 end))::int as acc
              from public.ca_responses r join public.questions q on q.id = r.question_id join public.course_outcomes co on co.id = q.co_id
             where r.student_id = v_student and co.course_id = p_course and not r.no_response group by co.id having count(*) >= 3) x), '[]'::jsonb),
    'allCos', coalesce((select jsonb_agg(jsonb_build_object('coId', co.id, 'code', co.code, 'statement', co.statement) order by co.code) from public.course_outcomes co where co.course_id = p_course), '[]'::jsonb),
    'practiceOn', coalesce((select practice_enabled from public.course_ask_settings where course_id = p_course), true));
end $$;

-- A set from the teacher's approved questions: free. Questions that sit in a session not yet held are left out so that nothing from a coming test is shown.
create or replace function public.practice_start_bank(p_course uuid, p_cos uuid[], p_n integer) returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); v_n integer := least(greatest(coalesce(p_n, 5), 1), 10); v_q jsonb; v_id uuid;
begin
  if public.ask_my_student(p_course) is null then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  if not coalesce((select practice_enabled from public.course_ask_settings where course_id = p_course), true) then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  if (select count(*) from public.practice_sets where user_id = u and source = 'bank' and created_at >= now() - interval '1 day') >= 5 then return jsonb_build_object('ok', false, 'error', 'limit'); end if;
  select coalesce(jsonb_agg(jsonb_build_object('text', q.text, 'options', q.options, 'correct', q.correct_index, 'explanation', q.explanation, 'co', co.code, 'bloom', q.bloom_level)), '[]'::jsonb) into v_q from (
    select * from public.questions q where q.course_id = p_course and q.status = 'approved' and (p_cos is null or cardinality(p_cos) = 0 or q.co_id = any (p_cos))
       and not exists (select 1 from public.ca_sessions s where q.id = any (s.question_ids) and s.state not in ('completed', 'cancelled'))
     order by random() limit v_n) q join public.course_outcomes co on co.id = q.co_id;
  if jsonb_array_length(v_q) = 0 then return jsonb_build_object('ok', false, 'error', 'none'); end if;
  insert into public.practice_sets (user_id, course_id, source, focus, questions) values (u, p_course, 'bank', to_jsonb(coalesce(p_cos, '{}'::uuid[])), v_q) returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

-- Before generating fresh questions: may the student, and what should the questions be about?
create or replace function public.practice_gen_context(p_course uuid, p_cos uuid[], p_n integer) returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); v_n integer := least(greatest(coalesce(p_n, 5), 1), 10); b jsonb; w public.wallet_settings; v_today integer;
begin
  if public.ask_my_student(p_course) is null then return jsonb_build_object('ok', false, 'reason', 'not_allowed'); end if;
  if not coalesce((select practice_enabled from public.course_ask_settings where course_id = p_course), true) then return jsonb_build_object('ok', false, 'reason', 'off'); end if;
  select * into w from public.wallet_settings where id = 1;
  perform public.wallet_balance();
  b := public.wallet_balance_of(u);
  if (b ->> 'free')::int + (b ->> 'earned')::int + (b ->> 'purchased')::int < v_n then return jsonb_build_object('ok', false, 'reason', 'credits', 'balance', b); end if;
  select coalesce(sum(jsonb_array_length(questions)), 0) into v_today from public.practice_sets where user_id = u and source = 'ai' and created_at >= now() - interval '1 day';
  if v_today + v_n > w.daily_generate then return jsonb_build_object('ok', false, 'reason', 'daily'); end if;
  return jsonb_build_object('ok', true, 'n', v_n,
    'cos', coalesce((select jsonb_agg(jsonb_build_object('code', co.code, 'statement', co.statement, 'bloom', co.bloom_level) order by co.code) from public.course_outcomes co
                      where co.course_id = p_course and (p_cos is null or cardinality(p_cos) = 0 or co.id = any (p_cos))), '[]'::jsonb),
    'topics', coalesce((select jsonb_agg(t.title order by t.sort_order) from (select title, sort_order from public.topics where course_id = p_course and actual_date is not null order by sort_order limit 20) t), '[]'::jsonb),
    'notes', coalesce((select jsonb_agg(left(m.note_text, 1500)) from (select note_text from public.materials m2 where m2.course_id = p_course and m2.kind = 'note' and public.material_is_visible(m2.id) and public.material_unlocked(m2.id) and m2.note_text is not null order by random() limit 2) m), '[]'::jsonb));
end $$;

-- Saves the fresh questions and takes their credits from the student's own wallet, only for the questions actually made.
create or replace function public.practice_gen_save(p_course uuid, p_cos uuid[], p_questions jsonb, p_provider text, p_model text, p_in integer, p_out integer) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); v_n integer; v_id uuid;
begin
  if public.ask_my_student(p_course) is null then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  if p_questions is null or jsonb_typeof(p_questions) <> 'array' or jsonb_array_length(p_questions) not between 1 and 10 then return jsonb_build_object('ok', false, 'error', 'invalid'); end if;
  v_n := jsonb_array_length(p_questions);
  if not public.wallet_spend(u, v_n, 'Fresh practice questions', p_course::text) then return jsonb_build_object('ok', false, 'error', 'credits'); end if;
  insert into public.practice_sets (user_id, course_id, source, focus, questions) values (u, p_course, 'ai', to_jsonb(coalesce(p_cos, '{}'::uuid[])), p_questions) returning id into v_id;
  if p_provider in ('groq', 'gemini') then
    insert into public.ai_usage (user_id, course_id, task, provider, model, input_tokens, output_tokens) values (u, p_course, 'practice', p_provider, left(coalesce(p_model, ''), 80), greatest(0, coalesce(p_in, 0)), greatest(0, coalesce(p_out, 0)));
  end if;
  return jsonb_build_object('ok', true, 'id', v_id, 'charged', v_n);
end $$;

-- A set to answer: the right answers and explanations are shown only after it is handed in.
create or replace function public.practice_get(p_set uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare s public.practice_sets;
begin
  select * into s from public.practice_sets where id = p_set and user_id = auth.uid();
  if s.id is null then return jsonb_build_object('ok', false); end if;
  return jsonb_build_object('ok', true, 'id', s.id, 'source', s.source, 'courseId', s.course_id, 'submitted', s.submitted_at is not null, 'score', s.score, 'answers', s.answers,
    'questions', (select jsonb_agg(case when s.submitted_at is null then q - 'correct' - 'explanation' else q end order by i) from jsonb_array_elements(s.questions) with ordinality as t(q, i)));
end $$;
create or replace function public.practice_submit(p_set uuid, p_answers jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.practice_sets; v_score integer := 0; q jsonb; i integer := 0;
begin
  select * into s from public.practice_sets where id = p_set and user_id = auth.uid() for update;
  if s.id is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  if s.submitted_at is not null then return jsonb_build_object('ok', false, 'error', 'done'); end if;
  if p_answers is null or jsonb_typeof(p_answers) <> 'array' then return jsonb_build_object('ok', false, 'error', 'invalid'); end if;
  for q in select * from jsonb_array_elements(s.questions) loop
    if (p_answers ->> i) is not null and (p_answers ->> i) ~ '^[0-3]$' and (p_answers ->> i)::int = (q ->> 'correct')::int then v_score := v_score + 1; end if;
    i := i + 1;
  end loop;
  update public.practice_sets set answers = p_answers, score = v_score, submitted_at = now() where id = p_set;
  return public.practice_get(p_set) || jsonb_build_object('total', jsonb_array_length(s.questions));
end $$;
create or replace function public.practice_history(p_course uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'source', s.source, 'score', s.score, 'total', jsonb_array_length(s.questions), 'submitted', s.submitted_at is not null, 'at', s.created_at) order by s.created_at desc), '[]'::jsonb)
    from (select * from public.practice_sets where user_id = auth.uid() and course_id = p_course order by created_at desc limit 20) s;
$$;
create or replace function public.practice_course_save(p_course uuid, p_enabled boolean) returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.is_course_teacher(p_course) then return jsonb_build_object('ok', false, 'error', 'not_yours'); end if;
  insert into public.course_ask_settings (course_id, practice_enabled) values (p_course, coalesce(p_enabled, true)) on conflict (course_id) do update set practice_enabled = excluded.practice_enabled, updated_at = now();
  return jsonb_build_object('ok', true);
end $$;

-- Packs and orders. Payment is confirmed by the institute admin until online payment is connected.
create or replace function public.wallet_packs() returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('code', code, 'label', label, 'questions', questions, 'price', price_inr) order by sort), '[]'::jsonb) from public.credit_packs where active;
$$;
create or replace function public.wallet_order_create(p_pack text) returns jsonb language plpgsql security definer set search_path = public as $$
declare k public.credit_packs; v_id uuid;
begin
  if auth.uid() is null or not exists (select 1 from public.students s where s.user_id = auth.uid()) then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  select * into k from public.credit_packs where code = p_pack and active;
  if k.code is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  if (select count(*) from public.wallet_orders where user_id = auth.uid() and status = 'pending') >= 3 then return jsonb_build_object('ok', false, 'error', 'pending'); end if;
  insert into public.wallet_orders (user_id, pack_code, questions, price_inr) values (auth.uid(), k.code, k.questions, k.price_inr) returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id, 'price', k.price_inr, 'questions', k.questions);
end $$;
create or replace function public.wallet_my_orders() returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'pack', o.pack_code, 'questions', o.questions, 'price', o.price_inr, 'status', o.status, 'at', o.created_at) order by o.created_at desc), '[]'::jsonb)
    from (select * from public.wallet_orders where user_id = auth.uid() order by created_at desc limit 10) o;
$$;
create or replace function public.adm_wallet_orders() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_r text := public.inst_check();
begin
  if v_r is not null then return public.adm_refuse(v_r, 'wallet_orders', null); end if;
  return jsonb_build_object('ok', true, 'orders', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'student', coalesce(nullif(p.full_name, ''), p.email), 'email', p.email, 'questions', o.questions, 'price', o.price_inr, 'status', o.status, 'ref', o.payment_ref, 'at', o.created_at) order by (o.status = 'pending') desc, o.created_at desc)
    from (select * from public.wallet_orders order by created_at desc limit 200) o join public.profiles p on p.id = o.user_id), '[]'::jsonb));
end $$;
create or replace function public.adm_wallet_mark_paid(p_order uuid, p_ref text) returns jsonb language plpgsql security definer set search_path = public as $$
declare v_r text := public.inst_check(); o public.wallet_orders;
begin
  if v_r is not null then return public.adm_refuse(v_r, 'wallet_orders', null); end if;
  select * into o from public.wallet_orders where id = p_order for update;
  if o.id is null or o.status <> 'pending' then return jsonb_build_object('ok', false, 'error', 'not_pending'); end if;
  if btrim(coalesce(p_ref, '')) = '' then return jsonb_build_object('ok', false, 'error', 'ref'); end if;
  update public.wallet_orders set status = 'paid', payment_ref = left(btrim(p_ref), 120), paid_at = now(), confirmed_by = auth.uid() where id = p_order;
  insert into public.student_wallet_ledger (user_id, delta, bucket, reason, ref, idem_key) values (o.user_id, o.questions, 'purchased', 'Pack ' || o.pack_code, p_order::text, 'order:' || p_order::text);
  perform public.adm_log('wallet_paid', 'order', p_order::text, null, jsonb_build_object('pack', o.pack_code, 'price', o.price_inr));
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.wallet_balance_of(uuid), public.wallet_spend(uuid, integer, text, text), public.wallet_balance(), public.practice_targets(uuid), public.practice_start_bank(uuid, uuid[], integer),
  public.practice_gen_context(uuid, uuid[], integer), public.practice_gen_save(uuid, uuid[], jsonb, text, text, integer, integer), public.practice_get(uuid), public.practice_submit(uuid, jsonb),
  public.practice_history(uuid), public.practice_course_save(uuid, boolean), public.wallet_packs(), public.wallet_order_create(text), public.wallet_my_orders(), public.adm_wallet_orders(), public.adm_wallet_mark_paid(uuid, text), public.wallet_ledger_immutable() from public, anon, authenticated;
grant execute on function public.wallet_balance(), public.practice_targets(uuid), public.practice_start_bank(uuid, uuid[], integer), public.practice_gen_context(uuid, uuid[], integer),
  public.practice_gen_save(uuid, uuid[], jsonb, text, text, integer, integer), public.practice_get(uuid), public.practice_submit(uuid, jsonb), public.practice_history(uuid), public.practice_course_save(uuid, boolean),
  public.wallet_packs(), public.wallet_order_create(text), public.wallet_my_orders(), public.adm_wallet_orders(), public.adm_wallet_mark_paid(uuid, text) to authenticated;
