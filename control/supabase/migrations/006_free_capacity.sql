-- Free AI capacity and the Promoted plan.
--  * Promoted users get 200 credits ONCE for all their use (no monthly refill). After that they must buy credits.
--    Their bought credits are served by the free AIs, so each one RESERVES a credit of free AI capacity.
--  * The free AIs (Gemini + Groq) have a limited monthly capacity (setting ai_free_capacity, in credits).
--    Free-plan users may use  capacity - reserved - used.  When that is gone they see the "very busy" message
--    until the capacity renews at the start of next month (India time).
--  * This replaces the sharing idea of migration 005, which is removed here.

alter table public.plans add column if not exists draws_free_pool boolean not null default false;
alter table public.plans add column if not exists reserves_free_capacity boolean not null default false;
update public.plans set draws_free_pool = true where code in ('free_trial', 'free');
update public.plans set reserves_free_capacity = true, monthly_credits = 0, signup_credits = 200,
  description = 'For the owner''s institute. Everything on by default, 200 AI credits once, free AIs only (never Claude). More credits can be bought; they are kept ready for the buyer.'
 where code = 'promoted';

insert into public.control_settings (key, value) values ('ai_free_capacity', '5000'::jsonb) on conflict (key) do nothing;

create table if not exists public.ai_free_pool_use (
  idem_key text primary key, customer_id uuid not null references public.customers(id), credits integer not null check (credits > 0), at timestamptz not null default now());
create index if not exists ai_free_pool_use_at on public.ai_free_pool_use (at);
alter table public.ai_free_pool_use enable row level security;
create policy staff_read on public.ai_free_pool_use for select to authenticated using (public.control_role() is not null);
revoke all on public.ai_free_pool_use from anon, authenticated;
grant select on public.ai_free_pool_use to authenticated;

create or replace function public.ai_free_pool_state() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare cap integer; used integer; reserved integer; next_start timestamptz;
begin
  select coalesce((value #>> '{}')::numeric, 0)::integer into cap from public.control_settings where key = 'ai_free_capacity';
  select coalesce(sum(credits), 0)::integer into used from public.ai_free_pool_use where at >= public.credit_period_start();
  select coalesce(sum((public.credit_balance_internal(se.customer_id) ->> 'purchased')::integer), 0)::integer into reserved
    from public.subscriptions_effective se join public.plans p on p.id = se.plan_id
   where p.reserves_free_capacity and se.effective_status in ('trial', 'active', 'grace');
  next_start := public.credit_period_start() + interval '1 month';
  return jsonb_build_object('capacity', coalesce(cap, 0), 'used', used, 'reserved', reserved,
    'available', greatest(0, coalesce(cap, 0) - used - reserved), 'renewsAt', next_start);
end $$;
revoke all on function public.ai_free_pool_state() from public, anon, authenticated;

create or replace function public.edu_ai_begin(p_email text, p_task text, p_idem text, p_units integer default 1)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v uuid; e jsonb; b jsonb; t public.ai_tasks; pl public.plans; cost integer; paid_part integer; v_tier text;
        sp jsonb; fp jsonb; cap jsonb; steps jsonb := '[]'::jsonb; free_steps jsonb; s jsonb; dup boolean;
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
  if not dup and v_tier = 'free' and coalesce(pl.draws_free_pool, false) then
    fp := public.ai_free_pool_state();
    if (fp ->> 'available')::integer < cost then
      return jsonb_build_object('ok', false, 'error', 'free_busy', 'renewsAt', fp ->> 'renewsAt', 'available', (fp ->> 'available')::integer);
    end if;
  end if;
  if not dup then
    sp := public.edu_spend(p_email, cost, p_task, p_idem);
    if not (sp ->> 'ok')::boolean then return sp; end if;
    b := sp -> 'balance';
    if v_tier = 'free' then insert into public.ai_free_pool_use (idem_key, customer_id, credits) values (p_idem, v, cost) on conflict do nothing; end if;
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
  if not coalesce(p_ok, false) then delete from public.ai_free_pool_use where idem_key = p_idem; bal := (public.edu_refund(p_email, p_idem)) -> 'balance'; else bal := public.credit_balance_internal(v); end if;
  return jsonb_build_object('ok', true, 'costInr', total, 'balance', bal);
end $$;

create or replace function public.ai_spend_summary() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_start timestamptz := public.credit_period_start();
begin
  perform public.control_require(array['owner', 'developer', 'finance', 'support', 'viewer']);
  return jsonb_build_object(
    'claude', public.ai_claude_state(),
    'freePool', public.ai_free_pool_state(),
    'byProvider', coalesce((select jsonb_agg(jsonb_build_object('provider', provider, 'calls', n, 'inTokens', i, 'outTokens', o, 'costInr', c) order by provider)
      from (select provider, count(*) n, sum(input_tokens) i, sum(output_tokens) o, sum(cost_inr) c from public.ai_cost_log where at >= v_start group by provider) x), '[]'::jsonb),
    'byTask', coalesce((select jsonb_agg(jsonb_build_object('task', task, 'provider', provider, 'calls', n, 'costInr', c) order by c desc)
      from (select task, provider, count(*) n, sum(cost_inr) c from public.ai_cost_log where at >= v_start group by task, provider) y), '[]'::jsonb));
end $$;

-- remove the sharing of migration 005
drop function if exists public.credit_spend_pooled(uuid, integer, text, text);
drop function if exists public.promoted_pool_available(uuid);
alter table public.plans drop column if exists pools_unused_credits;
