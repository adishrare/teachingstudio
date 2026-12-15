-- Promoted credit sharing.
-- A Promoted user who has BOUGHT credits keeps those credits for themselves (they are never shared) and spends
-- them first. Their free monthly credits are then not needed by them, so the unspent part is shared with the
-- other Promoted users, who draw on it after their own free credits run out. Shared credits are free-AI only.

alter table public.plans add column if not exists pools_unused_credits boolean not null default false;
update public.plans set pools_unused_credits = true where code = 'promoted';

-- Free monthly credits that other Promoted users may use right now.
create or replace function public.promoted_pool_available(p_exclude uuid) returns integer
language sql stable security definer set search_path = public as $$
  select coalesce(sum((public.credit_balance_internal(se.customer_id) ->> 'monthly')::integer), 0)::integer
  from public.subscriptions_effective se join public.plans p on p.id = se.plan_id
  where p.pools_unused_credits and se.effective_status in ('trial', 'active', 'grace')
    and se.customer_id <> coalesce(p_exclude, '00000000-0000-0000-0000-000000000000'::uuid)
    and (public.credit_balance_internal(se.customer_id) ->> 'purchased')::integer > 0
$$;
revoke all on function public.promoted_pool_available(uuid) from public, anon, authenticated;

-- Spends for a pooling plan. Order: bought credits (if any), own monthly, one-time gift, then the shared pool.
create or replace function public.credit_spend_pooled(p_customer uuid, p_amount integer, p_action text, p_idem text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare b jsonb; left_ integer := p_amount; take integer; k text; r record; ord text[];
begin
  perform pg_advisory_xact_lock(hashtext('promoted_pool'));
  b := public.credit_balance_internal(p_customer);
  ord := case when (b ->> 'purchased')::integer > 0 then array['purchased', 'monthly', 'signup'] else array['monthly', 'signup'] end;
  foreach k in array ord loop
    exit when left_ = 0;
    take := least(left_, (b ->> k)::integer);
    if take > 0 then
      insert into public.credit_ledger (customer_id, bucket, delta, kind, action, idem_key)
      values (p_customer, k, -take, 'spend', p_action, p_idem || ':' || k);
      left_ := left_ - take;
    end if;
  end loop;
  if left_ > 0 then
    for r in
      select se.customer_id from public.subscriptions_effective se join public.plans p on p.id = se.plan_id
      where p.pools_unused_credits and se.effective_status in ('trial', 'active', 'grace') and se.customer_id <> p_customer
        and (public.credit_balance_internal(se.customer_id) ->> 'purchased')::integer > 0
      order by se.customer_id
    loop
      exit when left_ = 0;
      take := least(left_, (public.credit_balance_internal(r.customer_id) ->> 'monthly')::integer);
      if take > 0 then
        insert into public.credit_ledger (customer_id, bucket, delta, kind, action, reason, idem_key)
        values (r.customer_id, 'monthly', -take, 'spend', p_action, 'Shared with another Promoted user', p_idem || ':pool:' || p_customer);
        left_ := left_ - take;
      end if;
    end loop;
  end if;
  if left_ > 0 then raise exception 'Not enough credits.'; end if;   -- someone else used the shared credits first; nothing is kept
  return jsonb_build_object('ok', true, 'balance', public.credit_balance_internal(p_customer));
end $$;
revoke all on function public.credit_spend_pooled(uuid, integer, text, text) from public, anon, authenticated;

-- A refund must also give back what was drawn from other people's shared credits.
create or replace function public.edu_refund(p_email text, p_idem text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v uuid; r record;
begin
  v := public.control_customer_for_email_internal(lower(trim(p_email)));
  if v is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  perform 1 from public.customers where id = v for update;
  for r in select * from public.credit_ledger
           where kind = 'spend' and (starts_with(idem_key, p_idem || ':') and (customer_id = v or idem_key = p_idem || ':pool:' || v))
  loop
    insert into public.credit_ledger (customer_id, bucket, delta, kind, action, reason, idem_key)
    values (r.customer_id, r.bucket, -r.delta, 'refund', r.action, 'The action failed, credits returned.', 'refund:' || r.idem_key)
    on conflict (customer_id, idem_key) where idem_key is not null do nothing;
  end loop;
  return jsonb_build_object('ok', true, 'balance', public.credit_balance_internal(v));
end $$;

-- edu_ai_begin: same as before, but Promoted users also draw on the shared pool.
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
  dup := exists (select 1 from public.credit_ledger where starts_with(idem_key, p_idem || ':') and (customer_id = v or idem_key = p_idem || ':pool:' || v));
  if not dup then
    if (b ->> 'total')::integer + (case when coalesce(pl.pools_unused_credits, false) then public.promoted_pool_available(v) else 0 end) < cost then return jsonb_build_object('ok', false, 'error', 'insufficient', 'balance', b, 'needed', cost); end if;
    paid_part := greatest(0, cost - (b ->> 'monthly')::integer - (b ->> 'signup')::integer);
  else
    paid_part := 0;
  end if;
  v_tier := coalesce(pl.ai_tier, 'free');
  if v_tier = 'free' and paid_part > 0 and coalesce(pl.purchased_uses_claude, false) then v_tier := 'basic'; end if;
  if not dup then
    if coalesce(pl.pools_unused_credits, false) then sp := public.credit_spend_pooled(v, cost, p_task, p_idem); else sp := public.edu_spend(p_email, cost, p_task, p_idem); end if;
    if not (sp ->> 'ok')::boolean then return jsonb_build_object('ok', false, 'error', 'insufficient', 'balance', sp -> 'balance', 'needed', cost); end if;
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
