-- 068: AI allowance and free-limit dashboard (DPR IA-7, IA-11, AI-5, FL-9) and faculty forum administration (IA-8). Institute admin only.
--  * ai_allowance: each teacher's daily share of AI calls. A teacher can ask ai_share_check() whether they are within it.
--  * free_limits: each free service with its limit; the database size and the AI call counts are read automatically, the rest is entered by hand.
create table if not exists public.ai_allowance (
  id integer primary key default 1 check (id = 1),
  daily_calls integer not null default 40 check (daily_calls between 1 and 100000),
  updated_by uuid, updated_at timestamptz not null default now()
);
insert into public.ai_allowance (id) values (1) on conflict do nothing;
create table if not exists public.free_limits (
  service text primary key check (service ~ '^[a-z_]{3,40}$'),
  label text not null,
  unit text not null default '',
  limit_value numeric check (limit_value is null or limit_value > 0),
  auto boolean not null default false,
  manual_used numeric check (manual_used is null or manual_used >= 0),
  manual_at timestamptz
);
insert into public.free_limits (service, label, unit, limit_value, auto) values
  ('supabase_db', 'Supabase database size', 'MB', 500, true),
  ('realtime', 'Supabase Realtime connections', 'connections', 200, false),
  ('groq_audio', 'Groq audio per day', 'seconds', 28800, false),
  ('groq_calls', 'Groq AI calls per day', 'calls', null, true),
  ('gemini_calls', 'Gemini AI calls per day', 'calls', null, true),
  ('vercel_transfer', 'Vercel data transfer this month', 'GB', null, false)
  on conflict do nothing;
alter table public.ai_allowance enable row level security;
revoke all on public.ai_allowance from anon, authenticated;
alter table public.free_limits enable row level security;
revoke all on public.free_limits from anon, authenticated;

create or replace function public.inst_check() returns text language sql stable security definer set search_path = public as $$
  select case when auth.uid() is null then 'signin' when not public.adm_is_institute_admin() then 'not_admin' when not public.adm_two_step_ok() then 'two_step' end;
$$;
create or replace function public.ai_day_start() returns timestamptz language sql stable as $$
  select (date_trunc('day', now() at time zone 'Asia/Kolkata')) at time zone 'Asia/Kolkata';
$$;

create or replace function public.ai_share_check() returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('share', a.daily_calls, 'used', u.n, 'allowed', u.n < a.daily_calls)
    from public.ai_allowance a, lateral (select count(*)::int as n from public.ai_usage x where x.user_id = auth.uid() and x.provider <> 'cache' and x.created_at >= public.ai_day_start()) u
   where a.id = 1;
$$;

create or replace function public.adm_ai_overview() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_r text := public.inst_check(); v_share integer;
begin
  if v_r is not null then return public.adm_refuse(v_r, 'ai_overview', null); end if;
  select daily_calls into v_share from public.ai_allowance where id = 1;
  return jsonb_build_object('ok', true, 'share', v_share,
    'teachers', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', coalesce(nullif(p.full_name, ''), p.email), 'department', p.department, 'today', coalesce(t.n, 0), 'week', coalesce(w.n, 0), 'over', coalesce(t.n, 0) >= v_share)
        order by coalesce(t.n, 0) desc, coalesce(nullif(p.full_name, ''), p.email))
      from public.profiles p
      left join (select user_id, count(*)::int as n from public.ai_usage where provider <> 'cache' and created_at >= public.ai_day_start() group by user_id) t on t.user_id = p.id
      left join (select user_id, count(*)::int as n from public.ai_usage where provider <> 'cache' and created_at >= now() - interval '7 days' group by user_id) w on w.user_id = p.id
     where p.role::text not in ('student', 'collaborator') and (t.n is not null or w.n is not null)), '[]'::jsonb),
    'providersToday', coalesce((select jsonb_object_agg(provider, n) from (select provider, count(*)::int as n from public.ai_usage where created_at >= public.ai_day_start() group by provider) q), '{}'::jsonb));
end $$;
create or replace function public.adm_ai_allowance_save(p_calls integer) returns jsonb language plpgsql security definer set search_path = public as $$
declare v_r text := public.inst_check();
begin
  if v_r is not null then return public.adm_refuse(v_r, 'ai_allowance', null); end if;
  if p_calls is null or p_calls < 1 or p_calls > 100000 then return jsonb_build_object('ok', false, 'error', 'range'); end if;
  update public.ai_allowance set daily_calls = p_calls, updated_by = auth.uid(), updated_at = now() where id = 1;
  perform public.adm_log('ai_allowance', 'institute', 'ai', null, jsonb_build_object('daily_calls', p_calls));
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.adm_free_limits() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_r text := public.inst_check();
begin
  if v_r is not null then return public.adm_refuse(v_r, 'free_limits', null); end if;
  return jsonb_build_object('ok', true, 'items', coalesce((select jsonb_agg(jsonb_build_object('service', f.service, 'label', f.label, 'unit', f.unit, 'limit', f.limit_value, 'auto', f.auto,
      'used', case f.service when 'supabase_db' then round(pg_database_size(current_database()) / 1048576.0, 1)
                             when 'groq_calls' then (select count(*) from public.ai_usage where provider = 'groq' and created_at >= public.ai_day_start())
                             when 'gemini_calls' then (select count(*) from public.ai_usage where provider = 'gemini' and created_at >= public.ai_day_start())
                             else f.manual_used end, 'enteredAt', case when f.auto then null else f.manual_at end) order by f.label) from public.free_limits f), '[]'::jsonb));
end $$;
create or replace function public.adm_free_limit_save(p_service text, p_limit numeric, p_used numeric) returns jsonb language plpgsql security definer set search_path = public as $$
declare v_r text := public.inst_check();
begin
  if v_r is not null then return public.adm_refuse(v_r, 'free_limits', null); end if;
  if not exists (select 1 from public.free_limits where service = p_service) then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  if (p_limit is not null and p_limit <= 0) or (p_used is not null and p_used < 0) then return jsonb_build_object('ok', false, 'error', 'range'); end if;
  update public.free_limits set limit_value = p_limit, manual_used = case when auto then manual_used else p_used end, manual_at = case when auto then manual_at when p_used is null then manual_at else now() end where service = p_service;
  perform public.adm_log('free_limit', 'institute', p_service, null, jsonb_build_object('limit', p_limit, 'used', p_used));
  return jsonb_build_object('ok', true);
end $$;

-- Faculty channel administration (IA-8): only the posts sent to all faculty; private and targeted messages are never listed.
create or replace function public.adm_forum_faculty() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_r text := public.inst_check();
begin
  if v_r is not null then return public.adm_refuse(v_r, 'forum_faculty', null); end if;
  return jsonb_build_object('ok', true, 'posts', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'title', p.title, 'author', p.author_name, 'createdAt', p.created_at, 'lastActivity', p.last_activity_at,
      'pinned', p.pinned, 'locked', p.locked, 'replies', (select count(*) from public.forum_replies r where r.post_id = p.id), 'reports', (select count(*) from public.forum_reports fr where fr.post_id = p.id))
      order by p.pinned desc, p.last_activity_at desc)
    from public.forum_posts p where p.channel = 'FACULTY' and p.scope = 'BROADCAST_FACULTY'), '[]'::jsonb));
end $$;
create or replace function public.adm_forum_faculty_act(p_post uuid, p_action text) returns jsonb language plpgsql security definer set search_path = public as $$
declare v_r text := public.inst_check(); p public.forum_posts;
begin
  if v_r is not null then return public.adm_refuse(v_r, 'forum_faculty', null); end if;
  select * into p from public.forum_posts where id = p_post and channel = 'FACULTY' and scope = 'BROADCAST_FACULTY';
  if p.id is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  if p_action = 'pin' then update public.forum_posts set pinned = true where id = p_post;
  elsif p_action = 'unpin' then update public.forum_posts set pinned = false where id = p_post;
  elsif p_action = 'lock' then update public.forum_posts set locked = true where id = p_post;
  elsif p_action = 'unlock' then update public.forum_posts set locked = false where id = p_post;
  elsif p_action = 'delete' then
    insert into public.forum_deletions (item_type, item_id, post_id, course_id, deleted_by, author_id, excerpt) values ('post', p.id, p.id, null, auth.uid(), p.author_id, left(p.title, 200));
    delete from public.forum_posts where id = p_post;
  else return jsonb_build_object('ok', false, 'error', 'action'); end if;
  perform public.adm_log('forum_faculty_' || p_action, 'forum_post', p_post::text, null, '{}'::jsonb);
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.ai_share_check(), public.adm_ai_overview(), public.adm_ai_allowance_save(integer), public.adm_free_limits(), public.adm_free_limit_save(text, numeric, numeric),
  public.adm_forum_faculty(), public.adm_forum_faculty_act(uuid, text), public.inst_check() from public, anon;
grant execute on function public.ai_share_check(), public.adm_ai_overview(), public.adm_ai_allowance_save(integer), public.adm_free_limits(), public.adm_free_limit_save(text, numeric, numeric),
  public.adm_forum_faculty(), public.adm_forum_faculty_act(uuid, text) to authenticated;
