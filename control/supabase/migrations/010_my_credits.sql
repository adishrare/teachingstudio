-- 010: what a signed-in Wingfold Edu person sees about their own AI credits (decided 2026-12-20). Read-only. Run in the Wingfold Control project, after 009.
-- Called only by the Edu Edge Function "my-credits" with the service key, for the e-mail of the person who is signed in. Nobody can ask for another person's credits.
create or replace function public.edu_my_credits(p_email text, p_limit integer default 50)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v uuid := public.control_customer_for_email_internal(lower(trim(coalesce(p_email, ''))));
        v_start timestamptz := public.credit_period_start(); v_plan text; v_actions jsonb; v_recent jsonb; v_used integer;
begin
  if v is null then return jsonb_build_object('known', false); end if;
  p_limit := least(greatest(coalesce(p_limit, 50), 1), 200);
  select p.name into v_plan from public.subscriptions_effective se join public.plans p on p.id = se.plan_id
    where se.customer_id = v and se.effective_status in ('trial', 'active', 'grace')
    order by case se.effective_status when 'active' then 1 when 'trial' then 2 else 3 end limit 1;
  select coalesce(-sum(delta), 0) into v_used from public.credit_ledger where customer_id = v and kind in ('spend', 'refund') and at >= v_start;
  select coalesce(jsonb_agg(jsonb_build_object('action', a, 'credits', s, 'times', n) order by s desc), '[]'::jsonb) into v_actions
    from (select coalesce(action, 'other') a, -sum(delta) s, count(*) filter (where kind = 'spend') n from public.credit_ledger
          where customer_id = v and kind in ('spend', 'refund') and at >= v_start group by 1 having -sum(delta) <> 0) x;
  select coalesce(jsonb_agg(jsonb_build_object('at', at, 'action', coalesce(action, 'other'), 'credits', -delta, 'kind', kind) order by at desc), '[]'::jsonb) into v_recent
    from (select at, action, delta, kind from public.credit_ledger where customer_id = v and kind in ('spend', 'refund', 'grant') order by at desc limit p_limit) r;
  return jsonb_build_object('known', true, 'plan', v_plan, 'balance', public.credit_balance_internal(v), 'usedThisMonth', v_used, 'periodStart', v_start,
    'actions', v_actions, 'recent', v_recent);
end $$;
revoke all on function public.edu_my_credits(text, integer) from public, anon, authenticated;
grant execute on function public.edu_my_credits(text, integer) to service_role;
