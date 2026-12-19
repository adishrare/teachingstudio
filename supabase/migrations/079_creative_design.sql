-- 079: Creative Design (decided 2026-12-20): students share creative engineering ideas, form a group (also across departments),
-- and tag teachers, who become the project's supervisors by default. A project records its title, summary, field, the parts / equipment /
-- instruments it needs, who sponsors it (self, industry or institute), its members, supervisors, status and progress notes.
-- All tables are closed: everything goes through the functions below. A project is either private (only its members and supervisors)
-- or open to the institute (anyone signed in can read it; students may ask to join, teachers may offer to supervise).
-- Only names and the department each member states are shown. No marks, roll numbers or contact details are read through this feature,
-- and nothing here is sent to any AI service.
create table if not exists public.creative_projects (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(btrim(title)) between 3 and 120),
  summary text not null default '' check (length(summary) <= 400),
  description text not null default '' check (length(description) <= 3000),
  field text not null default '' check (length(field) <= 60),
  department text not null default '' check (length(department) <= 60),
  sponsor_type text not null default 'self' check (sponsor_type in ('self', 'industry', 'institute')),
  sponsor_name text not null default '' check (length(sponsor_name) <= 120),
  visibility text not null default 'private' check (visibility in ('private', 'institute')),
  status text not null default 'open' check (status in ('open', 'active', 'completed', 'closed')),
  months integer check (months is null or months between 1 and 36),
  created_by uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.creative_projects enable row level security;
revoke all on public.creative_projects from anon, authenticated;

create table if not exists public.creative_members (
  project_id uuid not null references public.creative_projects(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null default 'member' check (role in ('lead', 'member')),
  status text not null default 'joined' check (status in ('joined', 'requested')),
  department text not null default '' check (length(department) <= 60),
  message text not null default '' check (length(message) <= 300),
  created_at timestamptz not null default now(),
  primary key (project_id, user_id)
);
alter table public.creative_members enable row level security;
revoke all on public.creative_members from anon, authenticated;

create table if not exists public.creative_supervisors (
  project_id uuid not null references public.creative_projects(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  tagged_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (project_id, user_id)
);
alter table public.creative_supervisors enable row level security;
revoke all on public.creative_supervisors from anon, authenticated;

create table if not exists public.creative_needs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.creative_projects(id) on delete cascade,
  item text not null check (length(btrim(item)) between 1 and 120),
  kind text not null default 'component' check (kind in ('component', 'equipment', 'instrument', 'software', 'other')),
  qty integer not null default 1 check (qty between 1 and 10000),
  status text not null default 'needed' check (status in ('needed', 'arranged')),
  note text not null default '' check (length(note) <= 200),
  sort integer not null default 0,
  created_at timestamptz not null default now()
);
alter table public.creative_needs enable row level security;
revoke all on public.creative_needs from anon, authenticated;

create table if not exists public.creative_notes (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.creative_projects(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  body text not null check (length(btrim(body)) between 1 and 1000),
  created_at timestamptz not null default now()
);
alter table public.creative_notes enable row level security;
revoke all on public.creative_notes from anon, authenticated;
create index if not exists creative_members_user_idx on public.creative_members (user_id);
create index if not exists creative_supervisors_user_idx on public.creative_supervisors (user_id);
create index if not exists creative_notes_project_idx on public.creative_notes (project_id, created_at);

-- ---------------------------------------------------------------- helpers (not callable by clients)
create or replace function public.cd_role(p_user uuid) returns text language sql stable security definer set search_path = public as $$
  select case when p_user is null then null
    when exists (select 1 from public.students s where s.user_id = p_user) then 'student'
    when exists (select 1 from public.profiles p where p.id = p_user and p.role = 'teacher') then 'teacher'
    else null end;
$$;
create or replace function public.cd_name(p_user uuid) returns text language sql stable security definer set search_path = public as $$
  select coalesce((select s.name from public.students s where s.user_id = p_user limit 1), nullif(btrim((select p.full_name from public.profiles p where p.id = p_user)), ''), 'Unnamed');
$$;
create or replace function public.cd_my_role(p_project uuid, p_user uuid) returns text language sql stable security definer set search_path = public as $$
  select case
    when exists (select 1 from public.creative_members m where m.project_id = p_project and m.user_id = p_user and m.role = 'lead') then 'lead'
    when exists (select 1 from public.creative_supervisors s where s.project_id = p_project and s.user_id = p_user) then 'supervisor'
    when exists (select 1 from public.creative_members m where m.project_id = p_project and m.user_id = p_user and m.status = 'joined') then 'member'
    when exists (select 1 from public.creative_members m where m.project_id = p_project and m.user_id = p_user and m.status = 'requested') then 'requested'
    else null end;
$$;
create or replace function public.cd_row(p_id uuid, p_user uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', p.id, 'title', p.title, 'summary', p.summary, 'description', p.description, 'field', p.field, 'department', p.department,
    'sponsorType', p.sponsor_type, 'sponsorName', p.sponsor_name, 'visibility', p.visibility, 'status', p.status, 'months', p.months,
    'createdAt', p.created_at, 'updatedAt', p.updated_at, 'createdBy', public.cd_name(p.created_by), 'myRole', public.cd_my_role(p.id, p_user),
    'memberCount', (select count(*) from public.creative_members m where m.project_id = p.id and m.status = 'joined'),
    'supervisors', coalesce((select jsonb_agg(public.cd_name(s.user_id) order by s.created_at) from public.creative_supervisors s where s.project_id = p.id), '[]'::jsonb))
  from public.creative_projects p where p.id = p_id;
$$;

-- ---------------------------------------------------------------- who am I here
create or replace function public.creative_who() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare u uuid := auth.uid(); r text := public.cd_role(auth.uid());
begin
  if r is null then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  return jsonb_build_object('ok', true, 'role', r, 'name', public.cd_name(u),
    'department', coalesce((select p.department from public.profiles p where p.id = u), ''),
    'pendingRequests', (select count(*) from public.creative_members m where m.status = 'requested' and public.cd_my_role(m.project_id, u) in ('lead', 'supervisor')));
end $$;

-- Teachers a student can tag.
create or replace function public.creative_teachers() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if public.cd_role(auth.uid()) is null then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  return jsonb_build_object('ok', true, 'teachers', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', public.cd_name(p.id), 'department', coalesce(p.department, '')) order by lower(coalesce(p.department, '')), lower(public.cd_name(p.id)))
    from public.profiles p where p.role = 'teacher' and btrim(coalesce(p.full_name, '')) <> '' and not exists (select 1 from public.students s where s.user_id = p.id)), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------- lists and one project
-- p_scope 'mine': projects I lead, belong to, asked to join, or supervise.  'open': projects open to the institute that I am not part of.
create or replace function public.creative_list(p_scope text) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare u uuid := auth.uid();
begin
  if public.cd_role(u) is null then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  if p_scope = 'mine' then
    return jsonb_build_object('ok', true, 'projects', coalesce((select jsonb_agg(public.cd_row(p.id, u) order by p.updated_at desc)
      from public.creative_projects p where public.cd_my_role(p.id, u) is not null), '[]'::jsonb));
  elsif p_scope = 'open' then
    return jsonb_build_object('ok', true, 'projects', coalesce((select jsonb_agg(public.cd_row(p.id, u) order by p.updated_at desc)
      from (select * from public.creative_projects x where x.visibility = 'institute' and x.status in ('open', 'active') and public.cd_my_role(x.id, u) is null order by x.updated_at desc limit 200) p), '[]'::jsonb));
  end if;
  return jsonb_build_object('ok', false, 'error', 'bad_scope');
end $$;

create or replace function public.creative_get(p_id uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare u uuid := auth.uid(); p public.creative_projects; v_me text; v_part boolean; v_mgr boolean;
begin
  if public.cd_role(u) is null then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  select * into p from public.creative_projects where id = p_id;
  v_me := case when p.id is null then null else public.cd_my_role(p.id, u) end;
  if p.id is null or (p.visibility = 'private' and v_me is null) then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  v_part := coalesce(v_me in ('lead', 'member', 'supervisor'), false);
  v_mgr := coalesce(v_me in ('lead', 'supervisor'), false);
  return jsonb_build_object('ok', true, 'project', public.cd_row(p.id, u), 'me', jsonb_build_object('role', v_me, 'participant', v_part, 'manager', v_mgr, 'type', public.cd_role(u)),
    'members', coalesce((select jsonb_agg(jsonb_build_object('userId', m.user_id, 'name', public.cd_name(m.user_id), 'role', m.role, 'status', m.status, 'department', m.department,
        'message', case when v_mgr then m.message else '' end) order by (m.role = 'lead') desc, m.created_at)
      from public.creative_members m where m.project_id = p.id and (m.status = 'joined' or v_mgr or m.user_id = u)), '[]'::jsonb),
    'supervisors', coalesce((select jsonb_agg(jsonb_build_object('userId', s.user_id, 'name', public.cd_name(s.user_id), 'department', coalesce((select pr.department from public.profiles pr where pr.id = s.user_id), '')) order by s.created_at)
      from public.creative_supervisors s where s.project_id = p.id), '[]'::jsonb),
    'needs', coalesce((select jsonb_agg(jsonb_build_object('item', n.item, 'kind', n.kind, 'qty', n.qty, 'status', n.status, 'note', n.note) order by n.sort, n.created_at) from public.creative_needs n where n.project_id = p.id), '[]'::jsonb),
    'notes', case when v_part then coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'by', public.cd_name(x.user_id), 'mine', x.user_id = u, 'body', x.body, 'at', x.created_at) order by x.created_at desc)
      from (select * from public.creative_notes n where n.project_id = p.id order by n.created_at desc limit 200) x), '[]'::jsonb) else '[]'::jsonb end);
end $$;

-- ---------------------------------------------------------------- create / edit
-- A student creates a project (and is its lead); the tagged teachers are its supervisors from that moment. The lead may edit it later.
create or replace function public.creative_save(p_id uuid, p_title text, p_summary text, p_description text, p_field text, p_department text, p_sponsor_type text, p_sponsor_name text,
  p_visibility text, p_months integer, p_teachers uuid[]) returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); v_id uuid := p_id; v_t uuid[] := coalesce((select array_agg(distinct x) from unnest(coalesce(p_teachers, '{}'::uuid[])) x), '{}'::uuid[]);
  v_dept text := left(btrim(coalesce(p_department, '')), 60);
begin
  if public.cd_role(u) is distinct from 'student' then return jsonb_build_object('ok', false, 'error', 'students_only'); end if;
  if length(btrim(coalesce(p_title, ''))) < 3 then return jsonb_build_object('ok', false, 'error', 'title'); end if;
  if p_sponsor_type not in ('self', 'industry', 'institute') then return jsonb_build_object('ok', false, 'error', 'sponsor'); end if;
  if p_sponsor_type = 'industry' and length(btrim(coalesce(p_sponsor_name, ''))) < 2 then return jsonb_build_object('ok', false, 'error', 'sponsor_name'); end if;
  if p_visibility not in ('private', 'institute') then return jsonb_build_object('ok', false, 'error', 'visibility'); end if;
  if array_length(v_t, 1) > 8 then return jsonb_build_object('ok', false, 'error', 'too_many_teachers'); end if;
  if exists (select 1 from unnest(v_t) x where public.cd_role(x) is distinct from 'teacher') then return jsonb_build_object('ok', false, 'error', 'bad_teacher'); end if;
  if v_id is null then
    if (select count(*) from public.creative_projects c where c.created_by = u and c.status <> 'closed') >= 20 then return jsonb_build_object('ok', false, 'error', 'too_many_projects'); end if;
    insert into public.creative_projects (title, summary, description, field, department, sponsor_type, sponsor_name, visibility, months, created_by)
      values (btrim(p_title), left(btrim(coalesce(p_summary, '')), 400), left(btrim(coalesce(p_description, '')), 3000), left(btrim(coalesce(p_field, '')), 60), v_dept, p_sponsor_type,
        case when p_sponsor_type = 'self' then '' else left(btrim(coalesce(p_sponsor_name, '')), 120) end, p_visibility, p_months, u) returning id into v_id;
    insert into public.creative_members (project_id, user_id, role, status, department) values (v_id, u, 'lead', 'joined', v_dept);
  else
    if public.cd_my_role(v_id, u) is distinct from 'lead' then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
    update public.creative_projects set title = btrim(p_title), summary = left(btrim(coalesce(p_summary, '')), 400), description = left(btrim(coalesce(p_description, '')), 3000),
      field = left(btrim(coalesce(p_field, '')), 60), department = v_dept, sponsor_type = p_sponsor_type,
      sponsor_name = case when p_sponsor_type = 'self' then '' else left(btrim(coalesce(p_sponsor_name, '')), 120) end, visibility = p_visibility, months = p_months, updated_at = now()
      where id = v_id;
    update public.creative_members set department = v_dept where project_id = v_id and user_id = u and v_dept <> '';
    delete from public.creative_supervisors where project_id = v_id and not (user_id = any (v_t));
  end if;
  insert into public.creative_supervisors (project_id, user_id, tagged_by) select v_id, x, u from unnest(v_t) x on conflict do nothing;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

-- The parts, equipment and instruments the project needs (the whole list at once). Any participant may update it.
create or replace function public.creative_needs_save(p_id uuid, p_needs jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); r jsonb; i integer := 0;
begin
  if coalesce(public.cd_my_role(p_id, u), '') not in ('lead', 'member', 'supervisor') then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  if jsonb_typeof(coalesce(p_needs, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_needs, '[]'::jsonb)) > 60 then return jsonb_build_object('ok', false, 'error', 'too_many'); end if;
  delete from public.creative_needs where project_id = p_id;
  for r in select * from jsonb_array_elements(coalesce(p_needs, '[]'::jsonb)) loop
    if length(btrim(coalesce(r ->> 'item', ''))) = 0 then continue; end if;
    i := i + 1;
    insert into public.creative_needs (project_id, item, kind, qty, status, note, sort) values (p_id, left(btrim(r ->> 'item'), 120),
      case when (r ->> 'kind') in ('component', 'equipment', 'instrument', 'software', 'other') then r ->> 'kind' else 'component' end,
      greatest(1, least(10000, coalesce(nullif(r ->> 'qty', '')::integer, 1))),
      case when (r ->> 'status') = 'arranged' then 'arranged' else 'needed' end, left(btrim(coalesce(r ->> 'note', '')), 200), i);
  end loop;
  update public.creative_projects set updated_at = now() where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- joining, supervising, leaving
create or replace function public.creative_join(p_id uuid, p_department text, p_message text) returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); p public.creative_projects;
begin
  if public.cd_role(u) is distinct from 'student' then return jsonb_build_object('ok', false, 'error', 'students_only'); end if;
  select * into p from public.creative_projects where id = p_id;
  if p.id is null or p.visibility <> 'institute' or p.status not in ('open', 'active') then return jsonb_build_object('ok', false, 'error', 'not_open'); end if;
  if public.cd_my_role(p_id, u) is not null then return jsonb_build_object('ok', false, 'error', 'already'); end if;
  if (select count(*) from public.creative_members m where m.project_id = p_id and m.status = 'joined') >= 12 then return jsonb_build_object('ok', false, 'error', 'full'); end if;
  insert into public.creative_members (project_id, user_id, role, status, department, message) values (p_id, u, 'member', 'requested', left(btrim(coalesce(p_department, '')), 60), left(btrim(coalesce(p_message, '')), 300));
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.creative_respond(p_id uuid, p_user uuid, p_accept boolean) returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid();
begin
  if coalesce(public.cd_my_role(p_id, u), '') not in ('lead', 'supervisor') then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  if not exists (select 1 from public.creative_members m where m.project_id = p_id and m.user_id = p_user and m.role = 'member') then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if p_accept then
    if (select count(*) from public.creative_members m where m.project_id = p_id and m.status = 'joined') >= 12 then return jsonb_build_object('ok', false, 'error', 'full'); end if;
    update public.creative_members set status = 'joined' where project_id = p_id and user_id = p_user;
  else
    delete from public.creative_members where project_id = p_id and user_id = p_user and role = 'member';
  end if;
  update public.creative_projects set updated_at = now() where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

-- A teacher offers to supervise an open project (or steps down); they never leave a project they are not on.
create or replace function public.creative_supervise(p_id uuid, p_on boolean) returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); p public.creative_projects;
begin
  if public.cd_role(u) is distinct from 'teacher' then return jsonb_build_object('ok', false, 'error', 'teachers_only'); end if;
  select * into p from public.creative_projects where id = p_id;
  if p.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if p_on then
    if p.visibility <> 'institute' and public.cd_my_role(p_id, u) is null then return jsonb_build_object('ok', false, 'error', 'not_open'); end if;
    if (select count(*) from public.creative_supervisors s where s.project_id = p_id) >= 8 then return jsonb_build_object('ok', false, 'error', 'too_many_teachers'); end if;
    insert into public.creative_supervisors (project_id, user_id, tagged_by) values (p_id, u, u) on conflict do nothing;
  else
    delete from public.creative_supervisors where project_id = p_id and user_id = u;
  end if;
  update public.creative_projects set updated_at = now() where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.creative_leave(p_id uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid();
begin
  if public.cd_my_role(p_id, u) = 'lead' then return jsonb_build_object('ok', false, 'error', 'lead_cannot_leave'); end if;
  delete from public.creative_members where project_id = p_id and user_id = u and role = 'member';
  delete from public.creative_supervisors where project_id = p_id and user_id = u;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.creative_set_status(p_id uuid, p_status text) returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if p_status not in ('open', 'active', 'completed', 'closed') then return jsonb_build_object('ok', false, 'error', 'status'); end if;
  if coalesce(public.cd_my_role(p_id, auth.uid()), '') not in ('lead', 'supervisor') then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  update public.creative_projects set status = p_status, updated_at = now() where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.creative_note_add(p_id uuid, p_body text) returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid();
begin
  if coalesce(public.cd_my_role(p_id, u), '') not in ('lead', 'member', 'supervisor') then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  if length(btrim(coalesce(p_body, ''))) = 0 then return jsonb_build_object('ok', false, 'error', 'empty'); end if;
  if (select count(*) from public.creative_notes n where n.project_id = p_id) >= 500 then return jsonb_build_object('ok', false, 'error', 'too_many'); end if;
  insert into public.creative_notes (project_id, user_id, body) values (p_id, u, left(btrim(p_body), 1000));
  update public.creative_projects set updated_at = now() where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.creative_delete(p_id uuid) returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if public.cd_my_role(p_id, auth.uid()) is distinct from 'lead' then return jsonb_build_object('ok', false, 'error', 'not_allowed'); end if;
  delete from public.creative_projects where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.cd_role(uuid), public.cd_name(uuid), public.cd_my_role(uuid, uuid), public.cd_row(uuid, uuid) from public, anon, authenticated;
revoke all on function public.creative_who(), public.creative_teachers(), public.creative_list(text), public.creative_get(uuid),
  public.creative_save(uuid, text, text, text, text, text, text, text, text, integer, uuid[]), public.creative_needs_save(uuid, jsonb), public.creative_join(uuid, text, text),
  public.creative_respond(uuid, uuid, boolean), public.creative_supervise(uuid, boolean), public.creative_leave(uuid), public.creative_set_status(uuid, text),
  public.creative_note_add(uuid, text), public.creative_delete(uuid) from public, anon, authenticated;
grant execute on function public.creative_who(), public.creative_teachers(), public.creative_list(text), public.creative_get(uuid),
  public.creative_save(uuid, text, text, text, text, text, text, text, text, integer, uuid[]), public.creative_needs_save(uuid, jsonb), public.creative_join(uuid, text, text),
  public.creative_respond(uuid, uuid, boolean), public.creative_supervise(uuid, boolean), public.creative_leave(uuid), public.creative_set_status(uuid, text),
  public.creative_note_add(uuid, text), public.creative_delete(uuid) to authenticated;
