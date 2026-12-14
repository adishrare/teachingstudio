-- Wingfold Control, part 2: AI credits and the calls Wingfold Edu makes.
--  * Credits live in an append-only ledger. A spend that fails is refunded by a new row, never by editing.
--  * Three buckets: 'signup' (one-time gift), 'monthly' (a plan's allowance, resets each month in India time,
--    does not roll over) and 'purchased' (top-ups). Spending uses monthly first, then signup, then purchased.
--  * Wingfold Edu talks to Control only through edu_check / edu_spend / edu_refund, which only the
--    service role can call. The secret key sits in Edu's server functions, never in the app.

alter table public.plans
  add column monthly_credits integer not null default 0 check (monthly_credits >= 0),
  add column signup_credits integer not null default 0 check (signup_credits >= 0);

update public.plans set signup_credits = 100 where code = 'free_trial';
update public.plans set monthly_credits = 300 where code = 'basic';
update public.plans set monthly_credits = 1000 where code = 'pro';

-- Founding plan: everything on, no limits, for the owner and the HITK pilot. Conditions can be added later by editing it.
insert into public.plans (code, name, description, audience, billing, trial_days, limits, features, monthly_credits, is_draft, sort)
select 'founding', 'Founding', 'Everything on, no limits. For the owner and the pilot institute while conditions are decided.', 'any', 'free', 0,
  coalesce((select jsonb_object_agg(key, null) from public.entitlement_keys where kind = 'limit'), '{}'::jsonb),
  coalesce((select jsonb_object_agg(key, true) from public.entitlement_keys where kind = 'feature'), '{}'::jsonb),
  1000, false, 5;

-- ---------------------------------------------------------------- ledger
create table public.credit_ledger (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  customer_id uuid not null references public.customers(id),
  bucket text not null check (bucket in ('signup', 'monthly', 'purchased')),
  delta integer not null check (delta <> 0),
  kind text not null check (kind in ('grant', 'spend', 'refund', 'adjust')),
  action text,                          -- what the credits were spent on, e.g. syllabus_ai, questions_ai
  reason text,
  idem_key text,
  actor_user_id uuid
);
create unique index credit_ledger_idem_uq on public.credit_ledger (customer_id, idem_key) where idem_key is not null;
create index credit_ledger_customer_idx on public.credit_ledger (customer_id, at desc);

create or replace function public.credit_ledger_immutable() returns trigger language plpgsql as $$
begin raise exception 'The credit ledger cannot be edited or deleted. Add a correcting entry instead.'; end $$;
create trigger credit_ledger_immutable before update or delete on public.credit_ledger
  for each row execute function public.credit_ledger_immutable();

alter table public.credit_ledger enable row level security;
create policy staff_read on public.credit_ledger for select to authenticated using (public.control_role() is not null);
revoke all on public.credit_ledger from anon, authenticated;
grant select on public.credit_ledger to authenticated;

-- ---------------------------------------------------------------- balance
create or replace function public.credit_period_start() returns timestamptz language sql stable as $$
  select date_trunc('month', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata'
$$;

create or replace function public.credit_balance_internal(p_customer uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_allow integer := 0; v_used integer; v_signup integer; v_bought integer; v_monthly integer;
begin
  select coalesce(p.monthly_credits, 0) into v_allow
  from public.subscriptions_effective se join public.plans p on p.id = se.plan_id
  where se.customer_id = p_customer and se.effective_status in ('trial', 'active', 'grace')
  order by case se.effective_status when 'active' then 1 when 'trial' then 2 else 3 end, se.ends_on desc nulls first
  limit 1;
  v_allow := coalesce(v_allow, 0);
  select coalesce(-sum(delta), 0) into v_used from public.credit_ledger
   where customer_id = p_customer and bucket = 'monthly' and at >= public.credit_period_start();
  select coalesce(sum(delta), 0) into v_signup from public.credit_ledger where customer_id = p_customer and bucket = 'signup';
  select coalesce(sum(delta), 0) into v_bought from public.credit_ledger where customer_id = p_customer and bucket = 'purchased';
  v_monthly := greatest(0, v_allow - v_used);
  return jsonb_build_object('monthly', v_monthly, 'monthlyAllowance', v_allow, 'signup', greatest(0, v_signup), 'purchased', greatest(0, v_bought),
    'total', v_monthly + greatest(0, v_signup) + greatest(0, v_bought));
end $$;
revoke all on function public.credit_balance_internal(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------- staff commands
create or replace function public.customer_credits(p_customer uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.control_require(array['owner', 'developer', 'finance', 'support', 'viewer']);
  return public.credit_balance_internal(p_customer);
end $$;

create or replace function public.cmd_credit_grant(p_customer uuid, p_amount integer, p_bucket text, p_reason text, p_idem text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r text := public.control_require(array['owner', 'developer', 'finance']); n integer;
begin
  if p_amount is null or p_amount = 0 then raise exception 'Enter a number of credits.'; end if;
  if p_bucket not in ('signup', 'purchased') then raise exception 'Credits can be added to the gift or purchased balance.'; end if;
  if length(trim(coalesce(p_reason, ''))) = 0 then raise exception 'Say why, so the ledger is clear.'; end if;
  if not exists (select 1 from public.customers where id = p_customer) then raise exception 'Customer not found.'; end if;
  if p_amount < 0 and (public.credit_balance_internal(p_customer) ->> (case p_bucket when 'signup' then 'signup' else 'purchased' end))::integer < -p_amount then
    raise exception 'That balance does not hold that many credits.'; end if;
  insert into public.credit_ledger (customer_id, bucket, delta, kind, reason, idem_key, actor_user_id)
  values (p_customer, p_bucket, p_amount, case when p_amount > 0 then 'grant' else 'adjust' end, trim(p_reason), nullif(p_idem, ''), auth.uid())
  on conflict (customer_id, idem_key) where idem_key is not null do nothing;
  get diagnostics n = row_count;
  if n > 0 then
    perform public.control_audit('credits.' || case when p_amount > 0 then 'grant' else 'adjust' end, 'customer', p_customer::text, null,
      jsonb_build_object('amount', p_amount, 'bucket', p_bucket), trim(p_reason));
  end if;
  return jsonb_build_object('duplicate', n = 0, 'balance', public.credit_balance_internal(p_customer));
end $$;

create or replace function public.cmd_plan_credits(p_plan uuid, p_monthly integer, p_signup integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r text := public.control_require(array['owner', 'developer']); old_row public.plans; new_row public.plans;
begin
  if p_monthly is null or p_monthly < 0 or p_signup is null or p_signup < 0 then raise exception 'Credits must be zero or more.'; end if;
  select * into old_row from public.plans where id = p_plan;
  if not found then raise exception 'Plan not found.'; end if;
  update public.plans set monthly_credits = p_monthly, signup_credits = p_signup, updated_at = now() where id = p_plan returning * into new_row;
  perform public.control_audit('plan.credits', 'plan', p_plan::text,
    jsonb_build_object('monthly', old_row.monthly_credits, 'signup', old_row.signup_credits),
    jsonb_build_object('monthly', new_row.monthly_credits, 'signup', new_row.signup_credits));
  return to_jsonb(new_row);
end $$;

-- ---------------------------------------------------------------- what Wingfold Edu calls (service role only)
-- Answers "may this account do things, and with what limits and credits?". With p_create it also opens a Free customer
-- for a teacher Control has never seen, and gives the one-time gift credits the first time the customer is entitled.
create or replace function public.edu_check(p_email text, p_name text default null, p_create boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v uuid; v_email text := lower(trim(coalesce(p_email, ''))); e jsonb; v_plan uuid; v_gift integer;
begin
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'That email address does not look right.'; end if;
  v := public.control_customer_for_email_internal(v_email);
  if v is null then
    if not coalesce(p_create, false) then return jsonb_build_object('known', false); end if;
    perform set_config('control.actor_kind', 'system', true);
    insert into public.customers (kind, name, email) values ('person', coalesce(nullif(trim(coalesce(p_name, '')), ''), v_email), v_email) returning id into v;
    select id into v_plan from public.plans where code = 'free_trial';
    insert into public.subscriptions (customer_id, plan_id, status, channel, note) values (v, v_plan, 'active', 'manual', 'Opened automatically when the teacher first signed in.');
    perform public.control_audit('customer.auto_create', 'customer', v::text, null, jsonb_build_object('email', v_email));
  end if;
  e := public.control_entitlements_internal(v);
  if (e ->> 'entitled')::boolean then
    select p.signup_credits into v_gift from public.subscriptions_effective se join public.plans p on p.id = se.plan_id
      where se.customer_id = v and se.effective_status in ('trial', 'active', 'grace') order by case se.effective_status when 'active' then 1 when 'trial' then 2 else 3 end limit 1;
    if coalesce(v_gift, 0) > 0 then
      insert into public.credit_ledger (customer_id, bucket, delta, kind, reason, idem_key)
      values (v, 'signup', v_gift, 'grant', 'One-time gift credits', 'signup') on conflict (customer_id, idem_key) where idem_key is not null do nothing;
    end if;
  end if;
  return jsonb_build_object('known', true) || e || jsonb_build_object('credits', public.credit_balance_internal(v));
end $$;

-- Spends credits for one AI action. The same p_idem never charges twice.
create or replace function public.edu_spend(p_email text, p_amount integer, p_action text, p_idem text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v uuid; e jsonb; b jsonb; left_ integer := p_amount; take integer; k text; bk text[] := array['monthly', 'signup', 'purchased'];
begin
  if p_amount is null or p_amount <= 0 then raise exception 'The amount must be above zero.'; end if;
  if length(coalesce(p_idem, '')) < 8 then raise exception 'An idempotency key is needed.'; end if;
  v := public.control_customer_for_email_internal(lower(trim(p_email)));
  if v is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  perform 1 from public.customers where id = v for update;   -- one spend at a time per customer
  if exists (select 1 from public.credit_ledger where customer_id = v and starts_with(idem_key, p_idem || ':')) then
    return jsonb_build_object('ok', true, 'duplicate', true, 'balance', public.credit_balance_internal(v));
  end if;
  e := public.control_entitlements_internal(v);
  if not (e ->> 'entitled')::boolean then return jsonb_build_object('ok', false, 'error', 'not_entitled', 'status', e ->> 'status'); end if;
  b := public.credit_balance_internal(v);
  if (b ->> 'total')::integer < p_amount then return jsonb_build_object('ok', false, 'error', 'insufficient', 'balance', b); end if;
  foreach k in array bk loop
    exit when left_ = 0;
    take := least(left_, (b ->> k)::integer);
    if take > 0 then
      insert into public.credit_ledger (customer_id, bucket, delta, kind, action, idem_key)
      values (v, k, -take, 'spend', p_action, p_idem || ':' || k);
      left_ := left_ - take;
    end if;
  end loop;
  return jsonb_build_object('ok', true, 'spent', p_amount, 'balance', public.credit_balance_internal(v));
end $$;

-- Gives back what a failed AI call took. Safe to call twice.
create or replace function public.edu_refund(p_email text, p_idem text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v uuid; r record;
begin
  v := public.control_customer_for_email_internal(lower(trim(p_email)));
  if v is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  perform 1 from public.customers where id = v for update;
  for r in select * from public.credit_ledger where customer_id = v and kind = 'spend' and starts_with(idem_key, p_idem || ':') loop
    insert into public.credit_ledger (customer_id, bucket, delta, kind, action, reason, idem_key)
    values (v, r.bucket, -r.delta, 'refund', r.action, 'The action failed, credits returned.', 'refund:' || r.idem_key)
    on conflict (customer_id, idem_key) where idem_key is not null do nothing;
  end loop;
  return jsonb_build_object('ok', true, 'balance', public.credit_balance_internal(v));
end $$;

-- ---------------------------------------------------------------- who may call what
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('customer_credits', 'cmd_credit_grant', 'cmd_plan_credits')
  loop
    execute format('revoke all on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('edu_check', 'edu_spend', 'edu_refund')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
  end loop;
end $$;
revoke all on function public.credit_period_start() from public, anon, authenticated;
