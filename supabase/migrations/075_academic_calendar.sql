-- 075: academic calendar (read from an uploaded document) and course completion objectives.
--  * academic_calendars / calendar_events: closed tables, reached only through the functions below.
--    scope 'institute': made by the institute administrator (two-step sign-in), seen by every teacher, who is asked to review their lesson plans.
--    scope 'teacher':   made by one teacher and seen by that teacher only.
--  * calendar_reviews: which teacher has looked at which institute calendar (so the "please review your lesson plan" note goes once handled).
--  * course_objectives: the course teacher's completion objective (finish by a date, revision days kept free, module milestones).
-- A calendar holds dates only: no student data.
create table if not exists public.academic_calendars (
  id uuid primary key default gen_random_uuid(),
  scope text not null check (scope in ('institute', 'teacher')),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 160),
  source_name text not null default '' check (char_length(source_name) <= 200),
  read_by text not null default 'text' check (read_by in ('text', 'ocr_ai', 'ai_vision', 'by_hand')),
  status text not null default 'published' check (status in ('published', 'withdrawn')),
  created_at timestamptz not null default now(),
  withdrawn_at timestamptz
);
create index if not exists academic_calendars_owner on public.academic_calendars (owner_id, scope, status);
create table if not exists public.calendar_events (
  id uuid primary key default gen_random_uuid(),
  calendar_id uuid not null references public.academic_calendars(id) on delete cascade,
  from_date date not null,
  to_date date not null,
  kind text not null check (kind in ('holiday', 'no_class', 'exam', 'semester_start', 'last_teaching_day', 'event')),
  title text not null check (char_length(title) between 1 and 160),
  no_teaching boolean not null default true,
  check (to_date >= from_date and to_date - from_date <= 120)
);
create index if not exists calendar_events_cal on public.calendar_events (calendar_id, from_date);
create table if not exists public.calendar_reviews (
  calendar_id uuid not null references public.academic_calendars(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  at timestamptz not null default now(),
  primary key (calendar_id, user_id)
);
create table if not exists public.course_objectives (
  course_id uuid primary key references public.courses(id) on delete cascade,
  finish_by date,
  revision_days integer not null default 7 check (revision_days between 0 and 60),
  milestones jsonb not null default '[]'::jsonb,
  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default now()
);
alter table public.academic_calendars enable row level security;
alter table public.calendar_events enable row level security;
alter table public.calendar_reviews enable row level security;
alter table public.course_objectives enable row level security;
revoke all on public.academic_calendars from anon, authenticated;
revoke all on public.calendar_events from anon, authenticated;
revoke all on public.calendar_reviews from anon, authenticated;
revoke all on public.course_objectives from anon, authenticated;

-- Anyone who may use a calendar: signed in and not a student or guest collaborator.
create or replace function public.cal_is_staff() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and p.role::text not in ('student', 'collaborator'));
$$;

-- May the caller upload a calendar of this scope? (the Edge Function asks this before reading anything)
create or replace function public.cal_can_upload(p_scope text) returns boolean language sql stable security definer set search_path = public as $$
  select case when p_scope = 'institute' then public.inst_check() is null when p_scope = 'teacher' then public.cal_is_staff() else false end;
$$;

-- Saves a reviewed calendar and publishes it. Events are limited to 400, with real dates.
-- An institute calendar replaces the institute's previous one; a teacher's replaces that teacher's previous one.
create or replace function public.cal_create(p_scope text, p_title text, p_source text, p_read_by text, p_events jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); v_id uuid; v_n integer := 0; x jsonb; v_kind text; v_from date; v_to date; v_r text;
begin
  if p_scope = 'institute' then
    v_r := public.inst_check();
    if v_r is not null then return public.adm_refuse(v_r, 'calendar_create', null); end if;
  elsif p_scope = 'teacher' then
    if not public.cal_is_staff() then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  else
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;
  if coalesce(char_length(btrim(p_title)), 0) = 0 or p_events is null or jsonb_typeof(p_events) <> 'array' or jsonb_array_length(p_events) not between 1 and 400 then return jsonb_build_object('ok', false, 'error', 'invalid'); end if;
  update public.academic_calendars set status = 'withdrawn', withdrawn_at = now()
   where status = 'published' and scope = p_scope and (p_scope = 'institute' or owner_id = u);
  insert into public.academic_calendars (scope, owner_id, title, source_name, read_by) values (p_scope, u, left(btrim(p_title), 160), left(coalesce(p_source, ''), 200),
    case when p_read_by in ('text', 'ocr_ai', 'ai_vision', 'by_hand') then p_read_by else 'text' end) returning id into v_id;
  for x in select * from jsonb_array_elements(p_events) loop
    begin
      v_from := (x ->> 'from')::date; v_to := coalesce((x ->> 'to')::date, v_from);
    exception when others then continue;
    end;
    continue when v_to < v_from or v_to - v_from > 120 or coalesce(char_length(btrim(x ->> 'title')), 0) = 0;
    v_kind := case when (x ->> 'kind') in ('holiday', 'no_class', 'exam', 'semester_start', 'last_teaching_day', 'event') then x ->> 'kind' else 'event' end;
    insert into public.calendar_events (calendar_id, from_date, to_date, kind, title, no_teaching)
      values (v_id, v_from, v_to, v_kind, left(btrim(x ->> 'title'), 160), coalesce((x ->> 'noTeaching')::boolean, v_kind in ('holiday', 'no_class', 'exam')));
    v_n := v_n + 1;
  end loop;
  if v_n = 0 then delete from public.academic_calendars where id = v_id; return jsonb_build_object('ok', false, 'error', 'no_valid_events'); end if;
  if p_scope = 'institute' then perform public.adm_log('calendar_create', 'institute', v_id::text, null, jsonb_build_object('events', v_n)); end if;
  insert into public.calendar_reviews (calendar_id, user_id) values (v_id, u) on conflict do nothing;
  return jsonb_build_object('ok', true, 'id', v_id, 'events', v_n);
end $$;

-- The calendars the caller can see: the institute's current one, and their own. Institute calendars the caller has not reviewed are marked.
create or replace function public.cal_overview() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare u uuid := auth.uid();
begin
  if not public.cal_is_staff() then return jsonb_build_object('ok', false); end if;
  return jsonb_build_object('ok', true, 'calendars', coalesce((
    select jsonb_agg(jsonb_build_object('id', c.id, 'scope', c.scope, 'title', c.title, 'source', c.source_name, 'readBy', c.read_by, 'createdAt', c.created_at,
             'mine', c.owner_id = u, 'reviewed', exists (select 1 from public.calendar_reviews r where r.calendar_id = c.id and r.user_id = u),
             'events', coalesce((select jsonb_agg(jsonb_build_object('from', e.from_date, 'to', e.to_date, 'kind', e.kind, 'title', e.title, 'noTeaching', e.no_teaching) order by e.from_date, e.title)
                                   from public.calendar_events e where e.calendar_id = c.id), '[]'::jsonb)) order by c.scope, c.created_at desc)
      from public.academic_calendars c where c.status = 'published' and (c.scope = 'institute' or c.owner_id = u)), '[]'::jsonb));
end $$;

-- "I have looked at this calendar and dealt with my lesson plans."
create or replace function public.cal_review_mark(p_calendar uuid) returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.cal_is_staff() then return jsonb_build_object('ok', false); end if;
  if not exists (select 1 from public.academic_calendars c where c.id = p_calendar and c.status = 'published' and (c.scope = 'institute' or c.owner_id = auth.uid())) then return jsonb_build_object('ok', false); end if;
  insert into public.calendar_reviews (calendar_id, user_id) values (p_calendar, auth.uid()) on conflict (calendar_id, user_id) do update set at = now();
  return jsonb_build_object('ok', true);
end $$;

-- Withdraw a calendar: the owner for a teacher calendar, the institute administrator for the institute's.
create or replace function public.cal_withdraw(p_calendar uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare c public.academic_calendars; v_r text;
begin
  select * into c from public.academic_calendars where id = p_calendar and status = 'published';
  if c.id is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  if c.scope = 'institute' then
    v_r := public.inst_check();
    if v_r is not null then return public.adm_refuse(v_r, 'calendar_withdraw', null); end if;
    perform public.adm_log('calendar_withdraw', 'institute', p_calendar::text, null, '{}'::jsonb);
  elsif c.owner_id <> auth.uid() then return jsonb_build_object('ok', false, 'error', 'not_allowed');
  end if;
  update public.academic_calendars set status = 'withdrawn', withdrawn_at = now() where id = p_calendar;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.objective_get(p_course uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare o public.course_objectives;
begin
  if not public.is_course_teacher(p_course) then return jsonb_build_object('ok', false); end if;
  select * into o from public.course_objectives where course_id = p_course;
  return jsonb_build_object('ok', true, 'finishBy', o.finish_by, 'revisionDays', coalesce(o.revision_days, 7), 'milestones', coalesce(o.milestones, '[]'::jsonb));
end $$;

create or replace function public.objective_save(p_course uuid, p_finish_by date, p_revision_days integer, p_milestones jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.is_course_teacher(p_course) then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  if p_revision_days is null or p_revision_days not between 0 and 60 then return jsonb_build_object('ok', false, 'error', 'range'); end if;
  if p_milestones is null or jsonb_typeof(p_milestones) <> 'array' or jsonb_array_length(p_milestones) > 12 then return jsonb_build_object('ok', false, 'error', 'invalid'); end if;
  insert into public.course_objectives (course_id, finish_by, revision_days, milestones, updated_by, updated_at)
    values (p_course, p_finish_by, p_revision_days, p_milestones, auth.uid(), now())
  on conflict (course_id) do update set finish_by = excluded.finish_by, revision_days = excluded.revision_days, milestones = excluded.milestones, updated_by = auth.uid(), updated_at = now();
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.cal_is_staff(), public.cal_can_upload(text), public.cal_create(text, text, text, text, jsonb), public.cal_overview(), public.cal_review_mark(uuid), public.cal_withdraw(uuid),
  public.objective_get(uuid), public.objective_save(uuid, date, integer, jsonb) from public, anon, authenticated;
grant execute on function public.cal_can_upload(text), public.cal_create(text, text, text, text, jsonb), public.cal_overview(), public.cal_review_mark(uuid), public.cal_withdraw(uuid),
  public.objective_get(uuid), public.objective_save(uuid, date, integer, jsonb) to authenticated;
