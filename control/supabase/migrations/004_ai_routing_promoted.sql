-- Wingfold Control, part 4: which AI serves which operation, what each operation costs in credits, a spending cap
-- for Claude, a cost log, the real tiers, and the Promoted plan for the owner's institute.
--
--  * A plan has an AI tier: 'free' (only the free AIs: Gemini and Groq) or 'basic' / 'pro' (Claude first).
--    A free route can NEVER contain Claude (the database refuses it), so free customers cannot cost money.
--  * Credits bought by a customer on a free plan are served by Claude (unless the plan says otherwise: Promoted).
--  * Each operation (ai_tasks) costs a number of credits; a route (ai_routes) is an ordered list of AIs for it, per tier.
--  * Claude spending per month is capped: the lower of a fixed rupee ceiling and a share of this month's recorded
--    net revenue. When the cap is reached Claude is skipped and the free AIs are used.
--  * Wingfold Edu calls edu_ai_begin (charges credits, returns the route) and edu_ai_end (logs cost, refunds a failure).

-- ---------------------------------------------------------------- plans
alter table public.plans
  add column ai_tier text not null default 'free' check (ai_tier in ('free', 'basic', 'pro')),
  add column purchased_uses_claude boolean not null default true;

-- The tiers (prices in paise). They stay drafts until store products exist and you mark them final.
update public.plans set name = 'Free', description = '100 one-time AI credits, free AIs only.', price_minor = 0 where code = 'free_trial';
update public.plans set price_minor = 19900, monthly_credits = 300, ai_tier = 'basic',
  description = '300 AI credits a month, served by Claude.' where code = 'basic';
update public.plans set price_minor = 69900, monthly_credits = 1000, ai_tier = 'pro',
  description = '1,000 AI credits a month, all work served by Claude.' where code = 'pro';
update public.plans set price_minor = 249900, monthly_credits = 3000, ai_tier = 'pro', billing = 'monthly',
  description = '3,000 AI credits a month, all work served by Claude.' where code = 'institute_contract';
update public.plans set ai_tier = 'free' where code in ('founding', 'free');

-- Promoted: for the owner's own institute. Everything on by default; staff can change a plan or one person's access.
insert into public.plans (code, name, description, audience, billing, trial_days, limits, features, monthly_credits, signup_credits,
                          ai_tier, purchased_uses_claude, is_draft, sort)
select 'promoted', 'Promoted', 'For the owner''s institute. Everything on by default, 200 AI credits a month, free AIs only (never Claude).',
  'person', 'free', 0,
  coalesce((select jsonb_object_agg(key, null) from public.entitlement_keys where kind = 'limit'), '{}'::jsonb),
  coalesce((select jsonb_object_agg(key, true) from public.entitlement_keys where kind = 'feature'), '{}'::jsonb),
  200, 0, 'free', false, false, 6;

-- ---------------------------------------------------------------- operations and routes
create table public.ai_tasks (
  task text primary key check (task ~ '^[a-z][a-z0-9_]*$'),
  label text not null,
  credits integer not null check (credits between 1 and 1000),   -- per unit (see edu_ai_begin p_units)
  unit_note text not null default '',
  active boolean not null default true,
  sort integer not null default 100
);
create table public.ai_routes (
  task text not null references public.ai_tasks(task) on delete cascade,
  tier text not null check (tier in ('free', 'basic', 'pro')),
  steps jsonb not null,
  primary key (task, tier)
);
create table public.ai_prices (
  provider text not null check (provider in ('gemini', 'groq', 'claude')),
  model text not null,                      -- '*' is the provider's default row
  usd_in numeric(10, 4) not null default 0,       -- dollars per million tokens
  usd_out numeric(10, 4) not null default 0,
  usd_cache_read numeric(10, 4) not null default 0,
  long_threshold integer,                   -- a prompt longer than this (tokens) uses the long prices
  usd_in_long numeric(10, 4),
  usd_out_long numeric(10, 4),
  primary key (provider, model)
);
create table public.ai_cost_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  customer_id uuid references public.customers(id),
  task text not null,
  tier text,
  provider text not null,
  model text not null,
  input_tokens integer not null default 0,
  cached_tokens integer not null default 0,
  output_tokens integer not null default 0,
  cost_inr numeric(12, 4) not null default 0,
  ok boolean not null default true,
  idem_key text
);
create index ai_cost_log_at_idx on public.ai_cost_log (at desc);
create index ai_cost_log_customer_idx on public.ai_cost_log (customer_id, at desc);

insert into public.control_settings (key, value) values
  ('ai_usd_inr', '85'::jsonb),
  ('ai_claude_switch', 'true'::jsonb),             -- off = Claude is never used
  ('ai_claude_cap_abs_inr', '3000'::jsonb),        -- most Claude may cost in a month (0 = none)
  ('ai_claude_cap_percent', '60'::jsonb);          -- and at most this % of the month's recorded net revenue

insert into public.ai_prices (provider, model, usd_in, usd_out, usd_cache_read, long_threshold, usd_in_long, usd_out_long) values
  ('gemini', '*', 0, 0, 0, null, null, null),
  ('groq', '*', 0, 0, 0, null, null, null),
  ('claude', 'claude-haiku-5-5', 0.10, 0.50, 0.01, 100000, 0.50, 2.50),
  ('claude', 'claude-sonnet-5-5', 2, 10, 0.10, null, null, null),
  ('claude', 'claude-opus-5-5', 4, 20, 0.20, null, null, null);

-- Operations. Credits are per unit; "unit" is explained in unit_note.
insert into public.ai_tasks (task, label, credits, unit_note, sort) values
  ('asg_generate', 'Assignment questions from topics', 5, 'per request', 10),
  ('asg_model', 'Model answer for an assignment question', 6, 'per request', 20),
  ('asg_marks', 'Suggested marks for student answers', 1, 'per batch of 12 answers', 30),
  ('asg_remedy', 'Remedial suggestions for students', 1, 'per batch of 6 students', 40),
  ('qp_template', 'Read a sample question paper', 2, 'per request', 50),
  ('qp_paper', 'Draft a question paper', 12, 'per request', 60),
  ('ca_notes', 'Topic notes', 3, 'per topic', 70),
  ('ca_questions', 'Continuous-assessment questions', 3, 'per request', 80),
  ('class_note', 'Class notes from a lecture', 4, 'per request', 90),
  ('class_mastery', 'Mastery practice set', 2, 'per request', 100),
  ('class_style', 'Learn the teacher''s writing style', 1, 'per request', 110),
  ('map_articulation', 'Map articulation', 3, 'per request', 120),
  ('map_cos', 'Map course outcomes', 3, 'per request', 130);

-- Free route: Gemini then Groq. Student answers never go to Gemini, so marks use Groq only.
insert into public.ai_routes (task, tier, steps)
select task, 'free', case when task in ('asg_marks', 'asg_remedy') then '[{"provider":"groq"}]'::jsonb
                          else '[{"provider":"gemini"},{"provider":"groq"}]'::jsonb end
from public.ai_tasks;
-- Basic and Pro: Claude Haiku, with Sonnet where the answer must be right (question papers; model answers on Pro).
insert into public.ai_routes (task, tier, steps)
select task, 'basic', case when task = 'qp_paper' then '[{"provider":"claude","model":"claude-sonnet-5-5"}]'::jsonb
                           else '[{"provider":"claude","model":"claude-haiku-5-5"}]'::jsonb end
from public.ai_tasks;
insert into public.ai_routes (task, tier, steps)
select task, 'pro', case when task in ('qp_paper', 'asg_model') then '[{"provider":"claude","model":"claude-sonnet-5-5"}]'::jsonb
                         else '[{"provider":"claude","model":"claude-haiku-5-5"}]'::jsonb end
from public.ai_tasks;

do $$
declare t text;
begin
  foreach t in array array['ai_tasks', 'ai_routes', 'ai_prices', 'ai_cost_log']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy staff_read on public.%I for select to authenticated using (public.control_role() is not null)', t);
  end loop;
end $$;

-- ---------------------------------------------------------------- checks
create or replace function public.control_check_route(p_tier text, p_steps jsonb) returns void
language plpgsql immutable set search_path = public as $$
declare s jsonb;
begin
  if p_tier not in ('free', 'basic', 'pro') then raise exception 'Unknown tier.'; end if;
  if jsonb_typeof(p_steps) <> 'array' or jsonb_array_length(p_steps) < 1 or jsonb_array_length(p_steps) > 4 then
    raise exception 'A route needs one to four AIs.';
  end if;
  for s in select * from jsonb_array_elements(p_steps) loop
    if jsonb_typeof(s) <> 'object' or coalesce(s ->> 'provider', '') not in ('gemini', 'groq', 'claude') then
      raise exception 'Each step must name Gemini, Groq or Claude.';
    end if;
    if p_tier = 'free' and s ->> 'provider' = 'claude' then
      raise exception 'The free route can never use Claude, so that free customers never cost you money.';
    end if;
    if s ? 'model' and (jsonb_typeof(s -> 'model') <> 'string' or (s ->> 'model') !~ '^[A-Za-z0-9._/:-]{1,80}$') then
      raise exception 'That model name does not look right.';
    end if;
  end loop;
end $$;

create or replace function public.ai_cost_inr(p_provider text, p_model text, p_in integer, p_cached integer, p_out integer) returns numeric
language plpgsql stable security definer set search_path = public as $$
declare pr public.ai_prices; rate numeric; fx numeric; pin numeric; pout numeric; fresh integer;
begin
  select (value #>> '{}')::numeric into fx from public.control_settings where key = 'ai_usd_inr';
  fx := coalesce(fx, 85);
  select * into pr from public.ai_prices where provider = p_provider and model = p_model;
  if not found then select * into pr from public.ai_prices where provider = p_provider and model = '*'; end if;
  if not found then
    -- an unknown Claude model is priced like the dearest one we know, so cost is never understated
    if p_provider = 'claude' then select * into pr from public.ai_prices where provider = 'claude' order by usd_out desc limit 1; else return 0; end if;
  end if;
  pin := pr.usd_in; pout := pr.usd_out;
  if pr.long_threshold is not null and p_in > pr.long_threshold then pin := coalesce(pr.usd_in_long, pin); pout := coalesce(pr.usd_out_long, pout); end if;
  fresh := greatest(0, coalesce(p_in, 0) - coalesce(p_cached, 0));
  return round(((fresh * pin + coalesce(p_cached, 0) * pr.usd_cache_read + coalesce(p_out, 0) * pout) / 1000000.0) * fx, 4);
end $$;
revoke all on function public.ai_cost_inr(text, text, integer, integer, integer) from public, anon, authenticated;

-- Claude's spending this month against its cap.
create or replace function public.ai_claude_state() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_on boolean; v_abs numeric; v_pct numeric; v_rev numeric; v_spent numeric; v_cap numeric; v_start timestamptz := public.credit_period_start();
begin
  select coalesce((value #>> '{}')::boolean, true) into v_on from public.control_settings where key = 'ai_claude_switch';
  select coalesce((value #>> '{}')::numeric, 0) into v_abs from public.control_settings where key = 'ai_claude_cap_abs_inr';
  select coalesce((value #>> '{}')::numeric, 0) into v_pct from public.control_settings where key = 'ai_claude_cap_percent';
  select coalesce(sum(case when kind = 'payment' then amount_minor - tax_minor - fee_minor else -amount_minor end), 0) / 100.0 into v_rev
    from public.payments where status = 'succeeded' and currency = 'INR' and paid_at >= v_start;
  select coalesce(sum(cost_inr), 0) into v_spent from public.ai_cost_log where provider = 'claude' and at >= v_start;
  v_cap := least(coalesce(v_abs, 0), greatest(0, v_rev) * coalesce(v_pct, 0) / 100.0);
  return jsonb_build_object('on', coalesce(v_on, true), 'spentInr', v_spent, 'capInr', v_cap, 'ceilingInr', v_abs, 'percent', v_pct,
    'revenueInr', v_rev, 'blocked', not coalesce(v_on, true) or v_spent >= v_cap);
end $$;
revoke all on function public.ai_claude_state() from public, anon, authenticated;

-- ---------------------------------------------------------------- what Wingfold Edu calls (service role only)
-- Charges the credits for one operation and says which AIs to try, in order.
create or replace function public.edu_ai_begin(p_email text, p_task text, p_idem text, p_units integer default 1)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v uuid; e jsonb; b jsonb; t public.ai_tasks; pl public.plans; cost integer; paid_part integer; v_tier text;
        sp jsonb; cap jsonb; steps jsonb := '[]'::jsonb; free_steps jsonb; s jsonb; dup boolean;
begin
  if length(coalesce(p_idem, '')) < 8 then raise exception 'An idempotency key is needed.'; end if;
  select * into t from public.ai_tasks where task = p_task and active;
  if not found then return jsonb_build_object('ok', false, 'error', 'unknown_task'); end if;
  perform public.edu_check(p_email, null, true);       -- opens the customer and gives the one-time gift if needed
  v := public.control_customer_for_email_internal(lower(trim(p_email)));
  if v is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  e := public.control_entitlements_internal(v);
  if not (e ->> 'entitled')::boolean then return jsonb_build_object('ok', false, 'error', 'not_entitled', 'status', e ->> 'status'); end if;
  select * into pl from public.plans where code = e -> 'plan' ->> 'code';
  cost := t.credits * greatest(1, least(coalesce(p_units, 1), 50));
  b := public.credit_balance_internal(v);
  dup := exists (select 1 from public.credit_ledger where customer_id = v and starts_with(idem_key, p_idem || ':'));
  if not dup then
    if (b ->> 'total')::integer < cost then return jsonb_build_object('ok', false, 'error', 'insufficient', 'balance', b, 'needed', cost); end if;
    paid_part := greatest(0, cost - (b ->> 'monthly')::integer - (b ->> 'signup')::integer);
  else
    paid_part := 0;
  end if;
  v_tier := coalesce(pl.ai_tier, 'free');
  if v_tier = 'free' and paid_part > 0 and coalesce(pl.purchased_uses_claude, false) then v_tier := 'basic'; end if;
  if not dup then
    sp := public.edu_spend(p_email, cost, p_task, p_idem);
    if not (sp ->> 'ok')::boolean then return sp; end if;
    b := sp -> 'balance';
  end if;
  select r.steps into steps from public.ai_routes r where r.task = p_task and r.tier = v_tier;
  select r.steps into free_steps from public.ai_routes r where r.task = p_task and r.tier = 'free';
  steps := coalesce(steps, free_steps, '[]'::jsonb);
  cap := public.ai_claude_state();
  if (cap ->> 'blocked')::boolean then
    select coalesce(jsonb_agg(x), '[]'::jsonb) into steps from jsonb_array_elements(steps) x where x ->> 'provider' <> 'claude';
  end if;
  if v_tier <> 'free' and free_steps is not null then       -- paying customers fall back to the free AIs, never the reverse
    for s in select * from jsonb_array_elements(free_steps) loop
      if not exists (select 1 from jsonb_array_elements(steps) y where y ->> 'provider' = s ->> 'provider') then steps := steps || jsonb_build_array(s); end if;
    end loop;
  end if;
  if jsonb_array_length(steps) = 0 then
    perform public.edu_refund(p_email, p_idem);
    return jsonb_build_object('ok', false, 'error', 'no_route');
  end if;
  return jsonb_build_object('ok', true, 'duplicate', dup, 'tier', v_tier, 'steps', steps, 'cost', cost, 'balance', b, 'claudeBlocked', (cap ->> 'blocked')::boolean);
end $$;

-- Closes the operation: logs what each AI call cost; a failed operation gets its credits back.
create or replace function public.edu_ai_end(p_email text, p_task text, p_idem text, p_ok boolean, p_usage jsonb default '[]'::jsonb, p_tier text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v uuid; u jsonb; c numeric; total numeric := 0; bal jsonb;
begin
  v := public.control_customer_for_email_internal(lower(trim(p_email)));
  if v is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  if jsonb_typeof(coalesce(p_usage, '[]'::jsonb)) = 'array' and not exists (select 1 from public.ai_cost_log where idem_key = p_idem) then
    for u in select * from jsonb_array_elements(coalesce(p_usage, '[]'::jsonb)) loop
      if coalesce(u ->> 'provider', '') not in ('gemini', 'groq', 'claude') then continue; end if;
      c := public.ai_cost_inr(u ->> 'provider', coalesce(u ->> 'model', '*'), coalesce((u ->> 'input')::integer, 0), coalesce((u ->> 'cached')::integer, 0), coalesce((u ->> 'output')::integer, 0));
      insert into public.ai_cost_log (customer_id, task, tier, provider, model, input_tokens, cached_tokens, output_tokens, cost_inr, ok, idem_key)
      values (v, p_task, p_tier, u ->> 'provider', left(coalesce(u ->> 'model', '*'), 80), coalesce((u ->> 'input')::integer, 0), coalesce((u ->> 'cached')::integer, 0),
              coalesce((u ->> 'output')::integer, 0), c, coalesce(p_ok, false), p_idem);
      total := total + c;
    end loop;
  end if;
  if not coalesce(p_ok, false) then bal := (public.edu_refund(p_email, p_idem)) -> 'balance'; else bal := public.credit_balance_internal(v); end if;
  return jsonb_build_object('ok', true, 'costInr', total, 'balance', bal);
end $$;

-- ---------------------------------------------------------------- staff commands: operations, routes, prices
create or replace function public.cmd_ai_task_set(p_task text, p_credits integer, p_active boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare old_row public.ai_tasks; new_row public.ai_tasks;
begin
  perform public.control_require(array['owner', 'developer']);
  if p_credits is null or p_credits < 1 or p_credits > 1000 then raise exception 'Credits must be between 1 and 1000.'; end if;
  select * into old_row from public.ai_tasks where task = p_task;
  if not found then raise exception 'Operation not found.'; end if;
  update public.ai_tasks set credits = p_credits, active = coalesce(p_active, active) where task = p_task returning * into new_row;
  perform public.control_audit('ai.task', 'ai_task', p_task, to_jsonb(old_row), to_jsonb(new_row));
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.cmd_ai_route_set(p_task text, p_tier text, p_steps jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare old_steps jsonb;
begin
  perform public.control_require(array['owner', 'developer']);
  perform public.control_check_route(p_tier, p_steps);
  if not exists (select 1 from public.ai_tasks where task = p_task) then raise exception 'Operation not found.'; end if;
  select steps into old_steps from public.ai_routes where task = p_task and tier = p_tier;
  insert into public.ai_routes (task, tier, steps) values (p_task, p_tier, p_steps)
  on conflict (task, tier) do update set steps = excluded.steps;
  perform public.control_audit('ai.route', 'ai_task', p_task, jsonb_build_object('tier', p_tier, 'steps', old_steps), jsonb_build_object('tier', p_tier, 'steps', p_steps));
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.cmd_ai_price_set(p_provider text, p_model text, p_in numeric, p_out numeric, p_cache numeric)
returns jsonb language plpgsql security definer set search_path = public as $$
declare old_row public.ai_prices;
begin
  perform public.control_require(array['owner', 'developer']);
  if p_provider not in ('gemini', 'groq', 'claude') then raise exception 'Unknown provider.'; end if;
  if length(trim(coalesce(p_model, ''))) = 0 or p_model !~ '^[A-Za-z0-9._/:*-]{1,80}$' then raise exception 'That model name does not look right.'; end if;
  if p_in is null or p_out is null or p_in < 0 or p_out < 0 or coalesce(p_cache, 0) < 0 then raise exception 'Prices must be zero or more.'; end if;
  select * into old_row from public.ai_prices where provider = p_provider and model = p_model;
  insert into public.ai_prices (provider, model, usd_in, usd_out, usd_cache_read) values (p_provider, p_model, p_in, p_out, coalesce(p_cache, 0))
  on conflict (provider, model) do update set usd_in = excluded.usd_in, usd_out = excluded.usd_out, usd_cache_read = excluded.usd_cache_read;
  perform public.control_audit('ai.price', 'ai_price', p_provider || '/' || p_model, to_jsonb(old_row), jsonb_build_object('in', p_in, 'out', p_out, 'cache', coalesce(p_cache, 0)));
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.cmd_plan_ai(p_plan uuid, p_tier text, p_purchased_claude boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare old_row public.plans; new_row public.plans;
begin
  perform public.control_require(array['owner', 'developer']);
  if p_tier not in ('free', 'basic', 'pro') then raise exception 'Unknown AI tier.'; end if;
  select * into old_row from public.plans where id = p_plan;
  if not found then raise exception 'Plan not found.'; end if;
  update public.plans set ai_tier = p_tier, purchased_uses_claude = coalesce(p_purchased_claude, purchased_uses_claude), updated_at = now()
  where id = p_plan returning * into new_row;
  perform public.control_audit('plan.ai', 'plan', p_plan::text,
    jsonb_build_object('tier', old_row.ai_tier, 'purchasedClaude', old_row.purchased_uses_claude),
    jsonb_build_object('tier', new_row.ai_tier, 'purchasedClaude', new_row.purchased_uses_claude));
  return jsonb_build_object('ok', true);
end $$;

-- This month's AI spending, for the screen.
create or replace function public.ai_spend_summary() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_start timestamptz := public.credit_period_start();
begin
  perform public.control_require(array['owner', 'developer', 'finance', 'support', 'viewer']);
  return jsonb_build_object(
    'claude', public.ai_claude_state(),
    'byProvider', coalesce((select jsonb_agg(jsonb_build_object('provider', provider, 'calls', n, 'inTokens', i, 'outTokens', o, 'costInr', c) order by provider)
      from (select provider, count(*) n, sum(input_tokens) i, sum(output_tokens) o, sum(cost_inr) c from public.ai_cost_log where at >= v_start group by provider) x), '[]'::jsonb),
    'byTask', coalesce((select jsonb_agg(jsonb_build_object('task', task, 'provider', provider, 'calls', n, 'costInr', c) order by c desc)
      from (select task, provider, count(*) n, sum(cost_inr) c from public.ai_cost_log where at >= v_start group by task, provider) y), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------- Promoted users
-- Staff paste email addresses; each becomes a Promoted customer (one person, resolved before any institute domain).
create or replace function public.cmd_promoted_add(p_emails text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_plan uuid; e text; v uuid; sb record; added text[] := '{}'; again text[] := '{}'; skipped jsonb := '[]'::jsonb; bad text[] := '{}';
        seen text[] := '{}'; todo text[]; n integer := 0; v_name text;
begin
  perform public.control_require(array['owner', 'developer']);
  select id into v_plan from public.plans where code = 'promoted';
  if v_plan is null then raise exception 'The Promoted plan is missing.'; end if;
  select coalesce(array_agg(distinct x), '{}') into todo
  from (select lower(trim(m[1])) x from regexp_matches(coalesce(p_emails, ''), '([^\s,;<>"'']+)', 'g') m) q where x <> '';
  if coalesce(array_length(todo, 1), 0) = 0 then raise exception 'Paste at least one email address.'; end if;
  if array_length(todo, 1) > 500 then raise exception 'Add at most 500 addresses at a time.'; end if;
  perform set_config('control.actor_kind', 'staff', true);
  foreach e in array todo loop
    if e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then bad := bad || e; continue; end if;
    v := (select customer_id from public.customer_accounts where email = e);
    if v is null then v := (select id from public.customers where kind = 'person' and email = e); end if;
    if v is null then
      v_name := initcap(replace(replace(split_part(e, '@', 1), '.', ' '), '_', ' '));
      insert into public.customers (kind, name, email, created_by) values ('person', v_name, e, auth.uid()) returning id into v;
      insert into public.customer_accounts (customer_id, email, edu_role, note) values (v, e, 'teacher', 'Added as a Promoted user.');
    else
      insert into public.customer_accounts (customer_id, email, edu_role, note) values (v, e, 'teacher', 'Added as a Promoted user.') on conflict (email) do nothing;
      select p.code, p.name, p.ai_tier, p.billing into sb
        from public.subscriptions_effective se join public.plans p on p.id = se.plan_id
        where se.customer_id = v and se.effective_status in ('trial', 'active', 'grace')
        order by case se.effective_status when 'active' then 1 when 'trial' then 2 else 3 end limit 1;
      if found and sb.code = 'promoted' then again := again || e; continue; end if;
      if found and sb.code not in ('free_trial', 'free') then
        skipped := skipped || jsonb_build_array(jsonb_build_object('email', e, 'reason', 'Already on the ' || sb.name || ' plan.')); continue;
      end if;
      update public.subscriptions set status = 'cancelled', note = trim(note || ' Replaced by Promoted.')
        where customer_id = v and status in ('trial', 'active') and plan_id in (select id from public.plans where code in ('free_trial', 'free'));
    end if;
    insert into public.subscriptions (customer_id, plan_id, status, channel, note, created_by)
    values (v, v_plan, 'active', 'manual', 'Promoted user.', auth.uid());
    added := added || e;
    n := n + 1;
  end loop;
  perform public.control_audit('promoted.add', 'plan', v_plan::text, null, jsonb_build_object('added', added, 'skipped', skipped));
  return jsonb_build_object('ok', true, 'added', to_jsonb(added), 'already', to_jsonb(again), 'skipped', skipped, 'invalid', to_jsonb(bad));
end $$;

create or replace function public.cmd_promoted_remove(p_customer uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  perform public.control_require(array['owner', 'developer']);
  update public.subscriptions set status = 'cancelled', note = trim(note || ' Removed from Promoted.')
   where customer_id = p_customer and status in ('trial', 'active') and plan_id = (select id from public.plans where code = 'promoted');
  get diagnostics n = row_count;
  if n = 0 then raise exception 'That customer is not a Promoted user.'; end if;
  perform public.control_audit('promoted.remove', 'customer', p_customer::text, null, null);
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.promoted_list()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.control_require(array['owner', 'developer', 'finance', 'support', 'viewer']);
  return coalesce((select jsonb_agg(jsonb_build_object('customerId', c.id, 'name', c.name, 'email', coalesce(c.email, ''), 'status', c.status,
      'since', s.created_at, 'overrides', (s.limits_override <> '{}'::jsonb or s.features_override <> '{}'::jsonb),
      'credits', public.credit_balance_internal(c.id)) order by s.created_at desc)
    from public.subscriptions s join public.customers c on c.id = s.customer_id
    where s.status = 'active' and s.plan_id = (select id from public.plans where code = 'promoted')), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------- who may call what
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('cmd_ai_task_set', 'cmd_ai_route_set', 'cmd_ai_price_set', 'cmd_plan_ai', 'ai_spend_summary',
                                                       'cmd_promoted_add', 'cmd_promoted_remove', 'promoted_list')
  loop
    execute format('revoke all on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('edu_ai_begin', 'edu_ai_end')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
  end loop;
end $$;
revoke all on function public.control_check_route(text, jsonb) from public, anon, authenticated;
