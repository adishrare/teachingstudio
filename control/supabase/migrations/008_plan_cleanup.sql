-- 008: tidy the plan list. The plans are Founding (the owner), Promoted (given by hand), and Free (a trial), Basic, Pro and Institute contract.
-- 1. The permanent "Free, for anyone" plan is removed: nobody is on a plan without a trial or a subscription. When a trial or subscription ends, the customer
--    has no plan (not entitled) until they subscribe. Edu then refuses only the AI actions, with a plain message.
-- 2. Free, Basic, Pro and Institute contract can no longer be given by hand: a trial, or a subscription paid through a store, the gateway or a contract.
-- 3. A teacher's first sign-in now opens a real 30-day trial (it used to be open-ended). Trials already open are left as they are.

delete from public.plans p where p.code = 'free' and not exists (select 1 from public.subscriptions s where s.plan_id = p.id);
update public.plans set active = false, is_draft = false where code = 'free';

create or replace function public.cmd_subscription_save(p_id uuid, p_customer uuid, p_plan uuid, p_status text, p_channel text,
  p_starts_on date, p_ends_on date, p_grace_days integer, p_limits_override jsonb, p_features_override jsonb,
  p_contract_ref text, p_auto_renew boolean, p_external_ref text, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare old_row public.subscriptions; new_row public.subscriptions;
begin
  perform public.control_require(array['owner', 'developer', 'finance']);
  perform public.control_check_entitlements(p_limits_override, p_features_override);
  if not exists (select 1 from public.customers where id = p_customer) then raise exception 'Customer not found.'; end if;
  if not exists (select 1 from public.plans where id = p_plan) then raise exception 'Plan not found.'; end if;
  -- Only Founding and Promoted may be handed out by hand. Every other plan comes from a trial or from a subscription (store, gateway or contract).
  if coalesce(p_channel, 'manual') = 'manual' and coalesce(p_status, 'active') <> 'trial'
     and not exists (select 1 from public.plans where id = p_plan and code in ('founding', 'promoted')) then
    raise exception 'Only the Founding and Promoted plans can be given by hand. Free, Basic, Pro and Institute contract come from a trial or a subscription: choose how it was paid (Play Store, App Store, Razorpay or Contract), or set the status to Trial.';
  end if;
  if p_ends_on is not null and p_ends_on < coalesce(p_starts_on, current_date) then raise exception 'The end date is before the start date.'; end if;
  if p_id is null then
    insert into public.subscriptions (customer_id, plan_id, status, channel, starts_on, ends_on, grace_days, limits_override,
      features_override, contract_ref, auto_renew, external_ref, note, created_by)
    values (p_customer, p_plan, coalesce(p_status, 'active'), coalesce(p_channel, 'manual'), coalesce(p_starts_on, current_date), p_ends_on,
            coalesce(p_grace_days, (select (value #>> '{}')::int from public.control_settings where key = 'default_grace_days')),
            coalesce(p_limits_override, '{}'), coalesce(p_features_override, '{}'), nullif(trim(coalesce(p_contract_ref, '')), ''),
            coalesce(p_auto_renew, false), nullif(trim(coalesce(p_external_ref, '')), ''), coalesce(p_note, ''), auth.uid())
    returning * into new_row;
    perform public.control_audit('subscription.create', 'customer', p_customer::text, null, to_jsonb(new_row));
  else
    select * into old_row from public.subscriptions where id = p_id for update;
    if not found then raise exception 'Subscription not found.'; end if;
    update public.subscriptions set plan_id = p_plan, status = coalesce(p_status, status), channel = coalesce(p_channel, channel),
      starts_on = coalesce(p_starts_on, starts_on), ends_on = p_ends_on, grace_days = coalesce(p_grace_days, grace_days),
      limits_override = coalesce(p_limits_override, '{}'), features_override = coalesce(p_features_override, '{}'),
      contract_ref = nullif(trim(coalesce(p_contract_ref, '')), ''), auto_renew = coalesce(p_auto_renew, auto_renew),
      external_ref = nullif(trim(coalesce(p_external_ref, '')), ''), note = coalesce(p_note, '')
    where id = p_id returning * into new_row;
    perform public.control_audit('subscription.update', 'customer', new_row.customer_id::text, to_jsonb(old_row), to_jsonb(new_row));
  end if;
  return jsonb_build_object('ok', true, 'id', new_row.id);
end $$;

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
    insert into public.subscriptions (customer_id, plan_id, status, channel, starts_on, ends_on, grace_days, note)
    values (v, v_plan, 'trial', 'manual', current_date, current_date + (select trial_days from public.plans where id = v_plan), 0, 'Free trial, opened automatically when the teacher first signed in.');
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
