-- 076: App Store (decided 2026-12-16): teaching apps such as the Circuit lab, some free and some paid, for teachers and/or students.
-- The catalogue (name, price, free or paid, on or off) is kept by the owner of Wingfold Control, through the Edge Function "store-sync".
-- A paid app is bought as an ORDER; until online payment is connected the institute admin confirms payment (as for practice packs),
-- and that grants the app. A buyer can be one person (a teacher's purchase also covers the courses they teach, when they switch the app on
-- for the course) or, with the institute admin's purchase, the whole institute. Free apps need no purchase.
-- All tables are closed: everything goes through the functions below. No student's data is read by an app through the store.
create table if not exists public.store_apps (
  code text primary key check (code ~ '^[a-z0-9_]{2,30}$'),
  name text not null check (length(btrim(name)) between 2 and 60),
  tagline text not null default '' check (length(tagline) <= 140),
  description text not null default '' check (length(description) <= 1200),
  category text not null default 'tool' check (category in ('simulator', 'practice', 'tool', 'reference')),
  -- An address inside Wingfold Edu only (never another site).
  route text not null check (route ~ '^/[a-z0-9-]+(/[a-z0-9-]+)*/$' and length(route) <= 60),
  icon text not null default 'app' check (icon in ('app', 'circuit', 'calculator', 'flask', 'chart', 'book', 'pencil', 'brain')),
  audience text not null default 'both' check (audience in ('both', 'teacher', 'student')),
  price_inr integer not null default 0 check (price_inr between 0 and 100000),
  institute_price_inr integer check (institute_price_inr is null or institute_price_inr between 1 and 1000000),
  active boolean not null default true,
  sort integer not null default 0,
  updated_at timestamptz not null default now()
);
alter table public.store_apps enable row level security;
revoke all on public.store_apps from anon, authenticated;
insert into public.store_apps (code, name, tagline, description, category, route, icon, audience, price_inr, sort) values
  ('circuit_lab', 'Circuit lab', 'Draw a circuit and simulate it', 'Draw a circuit as a schematic, check it for mistakes and simulate it with ngspice: operating point, DC sweep, AC sweep and transient. It runs on your own device and your drawing stays on it.', 'simulator', '/circuit-lab/', 'circuit', 'both', 0, 1)
  on conflict do nothing;

create table if not exists public.app_orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  app_code text not null references public.store_apps(code),
  scope text not null check (scope in ('self', 'institute')),
  price_inr integer not null check (price_inr > 0),
  status text not null default 'pending' check (status in ('pending', 'paid', 'cancelled')),
  payment_ref text,
  created_at timestamptz not null default now(),
  paid_at timestamptz,
  confirmed_by uuid references auth.users(id)
);
alter table public.app_orders enable row level security;
revoke all on public.app_orders from anon, authenticated;
create index if not exists app_orders_user_idx on public.app_orders (user_id, created_at desc);

create table if not exists public.app_entitlements (
  id uuid primary key default gen_random_uuid(),
  app_code text not null references public.store_apps(code),
  holder text not null check (holder in ('user', 'institute')),
  user_id uuid references auth.users(id) on delete cascade,
  order_id uuid references public.app_orders(id),
  granted_at timestamptz not null default now(),
  check ((holder = 'user') = (user_id is not null))
);
alter table public.app_entitlements enable row level security;
revoke all on public.app_entitlements from anon, authenticated;
create unique index if not exists app_ent_user_uq on public.app_entitlements (app_code, user_id) where holder = 'user';
create unique index if not exists app_ent_inst_uq on public.app_entitlements (app_code) where holder = 'institute';

create table if not exists public.app_installs (
  user_id uuid not null references auth.users(id) on delete cascade,
  app_code text not null references public.store_apps(code) on delete cascade,
  installed_at timestamptz not null default now(),
  primary key (user_id, app_code)
);
alter table public.app_installs enable row level security;
revoke all on public.app_installs from anon, authenticated;

create table if not exists public.course_apps (
  course_id uuid not null references public.courses(id) on delete cascade,
  app_code text not null references public.store_apps(code) on delete cascade,
  enabled boolean not null,
  updated_at timestamptz not null default now(),
  primary key (course_id, app_code)
);
alter table public.course_apps enable row level security;
revoke all on public.course_apps from anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------------------------
-- Who may open an app. Internal: returns how ('free' | 'mine' | 'institute' | 'course') or null.
-- 'course' = a student of a course whose teacher owns the app and has switched it on for that course.
create or replace function public.store_role_of(p_user uuid) returns text language sql stable security definer set search_path = public as $$
  select case when exists (select 1 from public.students s where s.user_id = p_user) then 'student' else 'staff' end;
$$;
create or replace function public.app_owned(p_user uuid, p_app text, p_course uuid) returns text language plpgsql stable security definer set search_path = public as $$
declare a public.store_apps; v_role text := public.store_role_of(p_user);
begin
  select * into a from public.store_apps where code = p_app and active;
  if a.code is null or p_user is null then return null; end if;
  if a.audience <> 'both' and a.audience <> (case when v_role = 'student' then 'student' else 'teacher' end) then return null; end if;
  if a.price_inr = 0 then return 'free'; end if;
  if exists (select 1 from public.app_entitlements e where e.app_code = a.code and e.holder = 'user' and e.user_id = p_user) then return 'mine'; end if;
  if exists (select 1 from public.app_entitlements e where e.app_code = a.code and e.holder = 'institute') then return 'institute'; end if;
  if p_course is not null and v_role = 'student' and exists (
       select 1 from public.course_enrollments ce join public.students s on s.id = ce.student_id and s.user_id = p_user
         join public.courses c on c.id = ce.course_id
         join public.course_apps ca on ca.course_id = c.id and ca.app_code = a.code and ca.enabled
        where ce.course_id = p_course
          and exists (select 1 from public.app_entitlements e where e.app_code = a.code and e.holder = 'user' and e.user_id = c.teacher_id)) then return 'course'; end if;
  return null;
end $$;

-- The store, as the caller sees it.
create or replace function public.store_list() returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); v_role text; v_inst boolean;
begin
  if u is null then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  v_role := public.store_role_of(u);
  v_inst := v_role = 'staff' and public.inst_check() is null;
  return jsonb_build_object('ok', true, 'role', v_role, 'instituteAdmin', v_inst, 'apps', coalesce((
    select jsonb_agg(jsonb_build_object('code', a.code, 'name', a.name, 'tagline', a.tagline, 'description', a.description, 'category', a.category, 'route', a.route, 'icon', a.icon,
      'price', a.price_inr, 'institutePrice', a.institute_price_inr, 'how', public.app_owned(u, a.code, null),
      'installed', exists (select 1 from public.app_installs i where i.user_id = u and i.app_code = a.code),
      'pending', exists (select 1 from public.app_orders o where o.user_id = u and o.app_code = a.code and o.status = 'pending')) order by a.sort, a.name)
      from public.store_apps a where a.active and (a.audience = 'both' or a.audience = (case when v_role = 'student' then 'student' else 'teacher' end))), '[]'::jsonb));
end $$;

-- The gate an app's own page asks. p_course is given when a student opens the app from a course.
create or replace function public.store_access(p_app text, p_course uuid default null) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_how text := public.app_owned(auth.uid(), p_app, p_course);
begin
  if v_how is null then return jsonb_build_object('ok', false); end if;
  return jsonb_build_object('ok', true, 'how', v_how);
end $$;

create or replace function public.store_install(p_app text) returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if public.app_owned(auth.uid(), p_app, null) is null then return jsonb_build_object('ok', false, 'error', 'not_owned'); end if;
  insert into public.app_installs (user_id, app_code) values (auth.uid(), p_app) on conflict do nothing;
  return jsonb_build_object('ok', true);
end $$;
create or replace function public.store_uninstall(p_app text) returns jsonb language plpgsql security definer set search_path = public as $$
begin
  delete from public.app_installs where user_id = auth.uid() and app_code = p_app;
  return jsonb_build_object('ok', true);
end $$;

-- Orders --------------------------------------------------------------------------------------------------------------------------
create or replace function public.store_order_create(p_app text, p_scope text) returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); a public.store_apps; v_role text; v_price integer; v_id uuid;
begin
  if u is null then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  v_role := public.store_role_of(u);
  select * into a from public.store_apps where code = p_app and active;
  if a.code is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  if a.audience <> 'both' and a.audience <> (case when v_role = 'student' then 'student' else 'teacher' end) then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  if a.price_inr = 0 then return jsonb_build_object('ok', false, 'error', 'free'); end if;
  if p_scope = 'institute' then
    if v_role <> 'staff' or public.inst_check() is not null then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
    if a.institute_price_inr is null then return jsonb_build_object('ok', false, 'error', 'no_institute_price'); end if;
    if exists (select 1 from public.app_entitlements e where e.app_code = a.code and e.holder = 'institute') then return jsonb_build_object('ok', false, 'error', 'owned'); end if;
    v_price := a.institute_price_inr;
  elsif p_scope = 'self' then
    if public.app_owned(u, p_app, null) is not null then return jsonb_build_object('ok', false, 'error', 'owned'); end if;
    v_price := a.price_inr;
  else
    return jsonb_build_object('ok', false, 'error', 'unknown');
  end if;
  if exists (select 1 from public.app_orders o where o.user_id = u and o.app_code = a.code and o.scope = p_scope and o.status = 'pending') then return jsonb_build_object('ok', false, 'error', 'pending'); end if;
  if (select count(*) from public.app_orders where user_id = u and status = 'pending') >= 5 then return jsonb_build_object('ok', false, 'error', 'too_many'); end if;
  insert into public.app_orders (user_id, app_code, scope, price_inr) values (u, a.code, p_scope, v_price) returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id, 'price', v_price);
end $$;
create or replace function public.store_my_orders() returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'app', a.name, 'scope', o.scope, 'price', o.price_inr, 'status', o.status, 'at', o.created_at) order by o.created_at desc), '[]'::jsonb)
    from (select * from public.app_orders where user_id = auth.uid() order by created_at desc limit 20) o join public.store_apps a on a.code = o.app_code;
$$;
create or replace function public.adm_store_orders() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_r text := public.inst_check();
begin
  if v_r is not null then return public.adm_refuse(v_r, 'store_orders', null); end if;
  return jsonb_build_object('ok', true, 'orders', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'app', a.name, 'scope', o.scope, 'buyer', coalesce(nullif(p.full_name, ''), p.email), 'email', p.email, 'price', o.price_inr, 'status', o.status, 'ref', o.payment_ref, 'at', o.created_at) order by (o.status = 'pending') desc, o.created_at desc)
    from (select * from public.app_orders order by created_at desc limit 200) o join public.store_apps a on a.code = o.app_code join public.profiles p on p.id = o.user_id), '[]'::jsonb));
end $$;
create or replace function public.adm_store_mark_paid(p_order uuid, p_ref text) returns jsonb language plpgsql security definer set search_path = public as $$
declare v_r text := public.inst_check(); o public.app_orders;
begin
  if v_r is not null then return public.adm_refuse(v_r, 'store_orders', null); end if;
  select * into o from public.app_orders where id = p_order for update;
  if o.id is null or o.status <> 'pending' then return jsonb_build_object('ok', false, 'error', 'not_pending'); end if;
  if btrim(coalesce(p_ref, '')) = '' then return jsonb_build_object('ok', false, 'error', 'ref'); end if;
  update public.app_orders set status = 'paid', payment_ref = left(btrim(p_ref), 120), paid_at = now(), confirmed_by = auth.uid() where id = p_order;
  if o.scope = 'institute' then
    insert into public.app_entitlements (app_code, holder, order_id) values (o.app_code, 'institute', o.id) on conflict do nothing;
  else
    insert into public.app_entitlements (app_code, holder, user_id, order_id) values (o.app_code, 'user', o.user_id, o.id) on conflict do nothing;
    insert into public.app_installs (user_id, app_code) values (o.user_id, o.app_code) on conflict do nothing;
  end if;
  perform public.adm_log('store_paid', 'order', p_order::text, null, jsonb_build_object('app', o.app_code, 'scope', o.scope, 'price', o.price_inr));
  return jsonb_build_object('ok', true);
end $$;
create or replace function public.adm_store_cancel(p_order uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare v_r text := public.inst_check();
begin
  if v_r is not null then return public.adm_refuse(v_r, 'store_orders', null); end if;
  update public.app_orders set status = 'cancelled' where id = p_order and status = 'pending';
  if not found then return jsonb_build_object('ok', false, 'error', 'not_pending'); end if;
  perform public.adm_log('store_cancelled', 'order', p_order::text, null, '{}'::jsonb);
  return jsonb_build_object('ok', true);
end $$;

-- Apps in a course -------------------------------------------------------------------------------------------------------------------
-- Teacher: every app the course could show, with whether it is on. Student: only the apps that are on and that they may open.
-- An app is on for a course when the teacher switched it on; with no choice made, free apps are on and paid apps are off.
create or replace function public.course_apps(p_course uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare u uuid := auth.uid(); v_teacher boolean := public.is_course_teacher(p_course); v_student boolean := public.my_student_in_course(p_course) is not null;
begin
  if u is null or not (v_teacher or v_student) then return jsonb_build_object('ok', false); end if;
  return jsonb_build_object('ok', true, 'mode', case when v_teacher then 'teacher' else 'student' end, 'apps', coalesce((
    select jsonb_agg(jsonb_build_object('code', a.code, 'name', a.name, 'tagline', a.tagline, 'route', a.route, 'icon', a.icon, 'price', a.price_inr,
      'enabled', coalesce(ca.enabled, a.price_inr = 0), 'how', public.app_owned(u, a.code, p_course), 'mine', public.app_owned(u, a.code, null)) order by a.sort, a.name)
      from public.store_apps a left join public.course_apps ca on ca.course_id = p_course and ca.app_code = a.code
     where a.active and a.audience in ('both', 'student')
       and (v_teacher or (coalesce(ca.enabled, a.price_inr = 0) and public.app_owned(u, a.code, p_course) is not null))), '[]'::jsonb));
end $$;
create or replace function public.course_apps_save(p_course uuid, p_app text, p_enabled boolean) returns jsonb language plpgsql security definer set search_path = public as $$
declare a public.store_apps;
begin
  if not public.is_course_teacher(p_course) then return jsonb_build_object('ok', false, 'error', 'not_yours'); end if;
  select * into a from public.store_apps where code = p_app and active and audience in ('both', 'student');
  if a.code is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  if coalesce(p_enabled, false) and a.price_inr > 0 and coalesce(public.app_owned(auth.uid(), p_app, null), 'none') not in ('mine', 'institute') then return jsonb_build_object('ok', false, 'error', 'not_owned'); end if;
  insert into public.course_apps (course_id, app_code, enabled) values (p_course, p_app, coalesce(p_enabled, false)) on conflict (course_id, app_code) do update set enabled = excluded.enabled, updated_at = now();
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.store_role_of(uuid), public.app_owned(uuid, text, uuid), public.store_list(), public.store_access(text, uuid), public.store_install(text), public.store_uninstall(text),
  public.store_order_create(text, text), public.store_my_orders(), public.adm_store_orders(), public.adm_store_mark_paid(uuid, text), public.adm_store_cancel(uuid),
  public.course_apps(uuid), public.course_apps_save(uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.store_list(), public.store_access(text, uuid), public.store_install(text), public.store_uninstall(text), public.store_order_create(text, text), public.store_my_orders(),
  public.adm_store_orders(), public.adm_store_mark_paid(uuid, text), public.adm_store_cancel(uuid), public.course_apps(uuid), public.course_apps_save(uuid, text, boolean) to authenticated;
