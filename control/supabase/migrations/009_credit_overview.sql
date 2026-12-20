-- 009: credits offered and used, by kind of user (decided 2026-12-20). Read-only; changes nothing. Run in the Wingfold Control project, after 008.
-- Group of a customer: Promoted (on the "promoted" plan), Institutes, otherwise by the Edu role of the linked account: Teachers, Students, or Other.
-- Offered = this month's plan allowance + all gift and purchased credits ever granted. Used = credits spent (less refunds) this month from the monthly
-- allowance + everything ever spent from gift and purchased credits. Left = offered minus used, never below zero.
create or replace function public.credit_group_of(p_customer uuid) returns text language sql stable security definer set search_path = public as $$
  select case
    when exists (select 1 from public.subscriptions_effective se join public.plans p on p.id = se.plan_id
                 where se.customer_id = p_customer and se.effective_status in ('trial', 'active', 'grace') and p.code = 'promoted') then 'promoted'
    when (select kind from public.customers where id = p_customer) = 'institute' then 'institutes'
    when exists (select 1 from public.customer_accounts a where a.customer_id = p_customer and a.edu_role = 'student') then 'students'
    when exists (select 1 from public.customer_accounts a where a.customer_id = p_customer and a.edu_role in ('teacher', 'dept_admin', 'institute_admin')) then 'teachers'
    else 'other' end
$$;
revoke all on function public.credit_group_of(uuid) from public, anon, authenticated;

create or replace function public.credit_figures(p_customer uuid) returns jsonb language sql stable security definer set search_path = public as $$
  with b as (select public.credit_balance_internal(p_customer) j),
  g as (select coalesce(sum(delta) filter (where delta > 0 and bucket in ('signup', 'purchased')), 0) as granted,
               coalesce(-sum(delta) filter (where kind in ('spend', 'refund') and (bucket in ('signup', 'purchased') or at >= public.credit_period_start())), 0) as used
        from public.credit_ledger where customer_id = p_customer)
  select jsonb_build_object('offered', (b.j ->> 'monthlyAllowance')::int + g.granted, 'used', greatest(0, g.used)) from b, g
$$;
revoke all on function public.credit_figures(uuid) from public, anon, authenticated;

create or replace function public.cmd_credit_overview() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v jsonb;
begin
  perform public.control_require(array['owner', 'developer', 'finance', 'support', 'viewer']);
  select coalesce(jsonb_agg(jsonb_build_object('group', gname, 'customers', n, 'offered', offered, 'used', used, 'left', greatest(0, offered - used)) order by ord), '[]'::jsonb) into v
  from (select g.gname, g.ord, count(c.id) as n,
          coalesce(sum((f ->> 'offered')::int), 0) as offered, coalesce(sum((f ->> 'used')::int), 0) as used
        from (values ('teachers', 1), ('students', 2), ('promoted', 3), ('institutes', 4), ('other', 5)) as g(gname, ord)
        left join (select id, public.credit_group_of(id) as grp, public.credit_figures(id) as f from public.customers where status <> 'closed') c on c.grp = g.gname
        group by g.gname, g.ord) t;
  return jsonb_build_object('groups', v, 'periodStart', public.credit_period_start());
end $$;

-- Who spent what: per action totals and the most recent entries; p_group is teachers, students, promoted, institutes, other, or null for everyone.
create or replace function public.cmd_credit_usage(p_group text default null, p_limit integer default 100) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_actions jsonb; v_recent jsonb;
begin
  perform public.control_require(array['owner', 'developer', 'finance', 'support', 'viewer']);
  p_limit := least(greatest(coalesce(p_limit, 100), 1), 500);
  select coalesce(jsonb_agg(jsonb_build_object('action', a, 'credits', s, 'calls', n) order by s desc), '[]'::jsonb) into v_actions
  from (select coalesce(l.action, 'other') a, -sum(l.delta) s, count(*) filter (where l.kind = 'spend') n
        from public.credit_ledger l
        where l.kind in ('spend', 'refund') and (p_group is null or public.credit_group_of(l.customer_id) = p_group)
        group by 1 having -sum(l.delta) <> 0) x;
  select coalesce(jsonb_agg(jsonb_build_object('at', r.at, 'customer', r.cname, 'email', r.cemail, 'group', r.grp, 'action', r.action, 'credits', -r.delta, 'kind', r.kind) order by r.at desc), '[]'::jsonb) into v_recent
  from (select l.at, c.name cname, c.email cemail, public.credit_group_of(l.customer_id) grp, l.action, l.delta, l.kind
        from public.credit_ledger l join public.customers c on c.id = l.customer_id
        where l.kind in ('spend', 'refund') and (p_group is null or public.credit_group_of(l.customer_id) = p_group)
        order by l.at desc limit p_limit) r;
  return jsonb_build_object('actions', v_actions, 'recent', v_recent);
end $$;
revoke all on function public.cmd_credit_overview() from public, anon;
revoke all on function public.cmd_credit_usage(text, integer) from public, anon;
grant execute on function public.cmd_credit_overview() to authenticated;
grant execute on function public.cmd_credit_usage(text, integer) to authenticated;
