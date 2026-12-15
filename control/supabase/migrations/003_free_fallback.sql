-- 003: when a paid plan ends (after its grace days) or is cancelled, the customer drops to the permanent Free plan
-- by itself, instead of being locked out. Suspended and closed customers are still refused.
-- What Free includes is set on the Plans page (limits, features, credits); it starts empty, so decide it there.

insert into public.plans (code, name, description, audience, billing, trial_days, is_draft, active, sort)
values ('free', 'Free', 'What a customer keeps when a paid plan ends. Set its limits and features on the Plans page.', 'any', 'free', 0, false, true, 5)
on conflict (code) do nothing;

create or replace function public.control_entitlements_internal(p_customer uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c public.customers; s record; f public.plans; v_limits jsonb; v_features jsonb;
begin
  select * into c from public.customers where id = p_customer;
  if not found then return null; end if;
  if c.status <> 'active' then
    return jsonb_build_object('customerId', c.id, 'name', c.name, 'kind', c.kind, 'customerStatus', c.status, 'entitled', false,
      'status', c.status, 'plan', null, 'validUntil', null, 'limits', '{}'::jsonb, 'features', '{}'::jsonb);
  end if;
  select se.*, p.code as plan_code, p.name as plan_name, p.limits as plan_limits, p.features as plan_features
    into s
  from public.subscriptions_effective se join public.plans p on p.id = se.plan_id
  where se.customer_id = p_customer and se.effective_status in ('trial', 'active', 'grace')
  order by case se.effective_status when 'active' then 1 when 'trial' then 2 else 3 end, se.ends_on desc nulls first
  limit 1;
  if found then
    v_limits := s.plan_limits || s.limits_override;
    v_features := s.plan_features || s.features_override;
    return jsonb_build_object('customerId', c.id, 'name', c.name, 'kind', c.kind, 'customerStatus', c.status, 'entitled', true,
      'status', s.effective_status, 'subscriptionId', s.id, 'plan', jsonb_build_object('code', s.plan_code, 'name', s.plan_name),
      'validUntil', s.ends_on, 'graceUntil', case when s.ends_on is null then null else s.ends_on + s.grace_days end,
      'limits', v_limits, 'features', v_features);
  end if;
  -- No live subscription: fall back to the Free plan.
  select * into f from public.plans where code = 'free' and active;
  if not found then
    return jsonb_build_object('customerId', c.id, 'name', c.name, 'kind', c.kind, 'customerStatus', c.status, 'entitled', false,
      'status', 'none', 'plan', null, 'validUntil', null, 'limits', '{}'::jsonb, 'features', '{}'::jsonb);
  end if;
  return jsonb_build_object('customerId', c.id, 'name', c.name, 'kind', c.kind, 'customerStatus', c.status, 'entitled', true,
    'status', 'free', 'fallback', true, 'plan', jsonb_build_object('code', f.code, 'name', f.name), 'validUntil', null,
    'limits', f.limits, 'features', f.features);
end $$;
revoke all on function public.control_entitlements_internal(uuid) from public, anon, authenticated;
