-- EduLoom
-- Migration 034: collaborators.
-- A teacher adds a collaborator to a course: a guest from industry, another institution or another department
-- who helps teach the same group of students. The collaborator signs in with their own account and can
--   * read the course's metrics (totals and averages only, never a student's own marks), but change nothing;
--   * add extra study materials and extra Mastery checks, which stay hidden until the teacher releases them;
--   * write to the whole class, or to chosen people of the course (the teacher or students), in the discussion forum;
--   * give awards to students, shown beside the student's name on the leaderboard.
-- Run after 033. Safe to run more than once.

-- The new kind of account. (Only used inside functions below, so this can run in the same script.)
alter type public.app_role add value if not exists 'collaborator';

-- ============================================================================
-- A. Collaborators and what they know about themselves
-- ============================================================================
create table if not exists public.course_collaborators (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  added_by uuid not null references public.profiles(id) on delete cascade,
  user_id uuid references public.profiles(id) on delete set null,
  email text not null check (email = lower(email) and length(email) <= 254),
  name text not null check (length(btrim(name)) between 2 and 120),
  -- industry | institution (another college or university) | department (another department of this institute)
  -- | government (government body, research laboratory, NGO, professional society) | other
  partner_type text not null check (partner_type in ('industry', 'institution', 'department', 'government', 'other')),
  organisation text not null default '' check (length(organisation) <= 200),
  designation text not null default '' check (length(designation) <= 120),
  department text not null default '' check (length(department) <= 120),
  phone text not null default '' check (length(phone) <= 30),
  city text not null default '' check (length(city) <= 80),
  country text not null default '' check (length(country) <= 80),
  website text check (website is null or (website ~* '^https?://' and length(website) <= 300)),
  expertise text not null default '' check (length(expertise) <= 500),
  -- guest_lecturer, co_teacher, industry_mentor, project_guide, evaluator, content_provider, other
  contributions text[] not null default '{}' check (cardinality(contributions) <= 7),
  -- Type-specific details: sector, size, GSTIN or CIN (industry); institution type, AISHE code (institution); and so on.
  details jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object' and octet_length(details::text) <= 4000),
  agreement_ref text not null default '' check (length(agreement_ref) <= 200),
  starts_on date,
  ends_on date,
  status text not null default 'invited' check (status in ('invited', 'active', 'removed')),
  notes text not null default '' check (length(notes) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_on is null or starts_on is null or ends_on >= starts_on),
  unique (course_id, email)
);
create index if not exists course_collaborators_user on public.course_collaborators (user_id);
create index if not exists course_collaborators_email on public.course_collaborators (email);
alter table public.course_collaborators enable row level security;
revoke all on public.course_collaborators from anon, authenticated;

-- An award a collaborator gives a student; the giver's name is kept so it survives their removal.
create table if not exists public.student_awards (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  collaborator_id uuid references public.course_collaborators(id) on delete set null,
  title text not null check (length(btrim(title)) between 2 and 60),
  note text not null default '' check (length(note) <= 300),
  by_name text not null default '',
  by_org text not null default '',
  created_at timestamptz not null default now()
);
create unique index if not exists student_awards_once on public.student_awards (collaborator_id, student_id, lower(title));
create index if not exists student_awards_course on public.student_awards (course_id, student_id);
alter table public.student_awards enable row level security;
revoke all on public.student_awards from anon, authenticated;

-- Things a collaborator adds are marked, so the teacher knows where they came from.
alter table public.materials add column if not exists added_by_collab uuid references public.course_collaborators(id) on delete set null;
alter table public.materials add column if not exists added_by_label text not null default '';
alter table public.mastery_sets add column if not exists added_by_collab uuid references public.course_collaborators(id) on delete set null;
alter table public.mastery_sets add column if not exists added_by_label text not null default '';

-- The forum learns the collaborator.
alter table public.forum_posts drop constraint if exists forum_posts_scope_check;
alter table public.forum_posts add constraint forum_posts_scope_check check (scope in
  ('COURSE_ALL', 'PRIVATE_TEACHER', 'ALL_MY_COURSES', 'GROUP', 'PRIVATE_ADMIN', 'SELECTED_FACULTY', 'BROADCAST_FACULTY', 'COLLAB_ALL', 'COLLAB_DIRECT'));
alter table public.forum_posts drop constraint if exists forum_posts_author_role_check;
alter table public.forum_posts add constraint forum_posts_author_role_check check (author_role in ('student', 'teacher', 'admin', 'collaborator'));
alter table public.forum_replies drop constraint if exists forum_replies_author_role_check;
alter table public.forum_replies add constraint forum_replies_author_role_check check (author_role in ('student', 'teacher', 'admin', 'collaborator'));

-- Is the signed-in person a collaborator of this course right now?
create or replace function public.is_course_collaborator(p_course uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and exists (
    select 1 from public.course_collaborators cc
    where cc.course_id = p_course and cc.user_id = auth.uid() and cc.status <> 'removed'
      and (cc.starts_on is null or cc.starts_on <= current_date)
      and (cc.ends_on is null or cc.ends_on >= current_date));
$$;

-- The collaborator record of the signed-in person for a course (null when none).
create or replace function public.my_collab_id(p_course uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select cc.id from public.course_collaborators cc
  where cc.course_id = p_course and cc.user_id = auth.uid() and cc.status <> 'removed'
    and (cc.starts_on is null or cc.starts_on <= current_date)
    and (cc.ends_on is null or cc.ends_on >= current_date)
  limit 1;
$$;

-- ============================================================================
-- B. Existing functions that must know about collaborators
-- ============================================================================
create or replace function public.forum_can_access(p public.forum_posts)
returns boolean language sql stable security definer set search_path = public as $$
  select case
    when auth.uid() is null then false
    when p.channel = 'COURSE' then
      public.is_course_teacher(p.course_id)
      or (public.is_course_student(p.course_id)
          and (p.scope <> 'PRIVATE_TEACHER' or p.author_id = auth.uid())
          and (p.scope <> 'COLLAB_DIRECT' or p.author_id = auth.uid() or auth.uid() = any(p.target_user_ids)))
      or (public.is_course_collaborator(p.course_id)
          and p.scope in ('COURSE_ALL', 'ALL_MY_COURSES', 'COLLAB_ALL', 'COLLAB_DIRECT')
          and (p.scope <> 'COLLAB_DIRECT' or p.author_id = auth.uid() or auth.uid() = any(p.target_user_ids)))
    when p.channel = 'GROUP' then
      public.is_course_teacher(p.course_id) or public.forum_in_group(p.group_id, p.course_id)
    else
      public.is_admin()
      or (public.can_teach() and (p.author_id = auth.uid() or p.scope = 'BROADCAST_FACULTY' or auth.uid() = any(p.target_user_ids)))
  end;
$$;

create or replace function public.forum_author()
returns table (name text, role text) language sql stable security definer set search_path = public as $$
  select coalesce(nullif(full_name, ''), email), case when role::text = 'collaborator' then 'collaborator' when role in ('dept_admin', 'nba_coordinator', 'institute_admin') then 'admin' else 'teacher' end
  from public.profiles where id = auth.uid();
$$;

create or replace function public.forum_create_post(
  p_channel text, p_scope text, p_course uuid, p_group uuid, p_title text, p_content text,
  p_anonymous boolean default false, p_targets uuid[] default '{}'
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_name text; v_role text; v_student uuid; v_scope text := p_scope; v_ids uuid[] := '{}'; v_id uuid; c record;
  v_title text := btrim(coalesce(p_title, '')); v_content text := coalesce(p_content, '');
begin
  if auth.uid() is null then raise exception 'Sign in to use the forum.'; end if;
  if length(v_title) = 0 then raise exception 'A post needs a title.'; end if;
  select a.name, a.role into v_name, v_role from public.forum_author() a;

  if p_channel = 'COURSE' then
    if not public.forum_writable(p_course) then raise exception 'This course forum is read-only: the semester has ended.'; end if;
    if public.is_course_teacher(p_course) then
      if v_scope not in ('COURSE_ALL', 'ALL_MY_COURSES') then raise exception 'Teachers post to the whole class or to all their courses.'; end if;
      if v_scope = 'ALL_MY_COURSES' then
        for c in select co.id from public.courses co join public.semesters s on s.id = co.semester_id
                 where co.teacher_id = auth.uid() and s.status = 'active' loop
          insert into public.forum_posts (channel, scope, course_id, author_id, author_name, author_role, title, content)
          values ('COURSE', 'ALL_MY_COURSES', c.id, auth.uid(), v_name, 'teacher', v_title, v_content) returning id into v_id;
          v_ids := v_ids || v_id;
        end loop;
        return jsonb_build_object('ids', to_jsonb(v_ids));
      end if;
      v_role := 'teacher';
    elsif public.is_course_collaborator(p_course) then
      -- A collaborator writes to the whole class, or to named people of this course (the teacher or students).
      if v_scope not in ('COLLAB_ALL', 'COLLAB_DIRECT') then raise exception 'Collaborators post to the whole class or to chosen people.'; end if;
      if v_scope = 'COLLAB_DIRECT' then
        if coalesce(array_length(p_targets, 1), 0) not between 1 and 10 then raise exception 'Choose between 1 and 10 people to send to.'; end if;
        if exists (
          select 1 from unnest(p_targets) u
          where not (
            exists (select 1 from public.courses co where co.id = p_course and co.teacher_id = u)
            or exists (select 1 from public.course_enrollments ce join public.students s on s.id = ce.student_id where ce.course_id = p_course and s.user_id = u))
        ) then raise exception 'You can only write to the teacher and students of this course.'; end if;
      end if;
      select cc.name || case when cc.organisation <> '' then ', ' || cc.organisation else '' end into v_name
        from public.course_collaborators cc where cc.course_id = p_course and cc.user_id = auth.uid() and cc.status <> 'removed' limit 1;
      insert into public.forum_posts (channel, scope, course_id, author_id, author_name, author_role, title, content, target_user_ids)
      values ('COURSE', v_scope, p_course, auth.uid(), v_name, 'collaborator', v_title, v_content, case when v_scope = 'COLLAB_DIRECT' then p_targets else '{}' end)
      returning id into v_id;
      return jsonb_build_object('ids', jsonb_build_array(v_id));
    else
      v_student := public.forum_my_student(p_course);
      if v_student is null then raise exception 'You do not have access to this course forum.'; end if;
      if v_scope not in ('COURSE_ALL', 'PRIVATE_TEACHER') then raise exception 'Students post to the class or privately to the teacher.'; end if;
      select s.name into v_name from public.students s where s.id = v_student;
      v_role := 'student';
    end if;
    insert into public.forum_posts (channel, scope, course_id, author_id, author_student_id, author_name, author_role, title, content, anonymous)
    values ('COURSE', v_scope, p_course, auth.uid(), v_student, v_name, v_role, v_title, v_content, coalesce(p_anonymous, false) and v_role = 'student')
    returning id into v_id;

  elsif p_channel = 'GROUP' then
    if not public.forum_writable(p_course) then raise exception 'This course forum is read-only: the semester has ended.'; end if;
    if public.is_course_teacher(p_course) then
      v_role := 'teacher';
    elsif public.forum_in_group(p_group, p_course) then
      v_student := public.forum_my_student(p_course);
      select s.name into v_name from public.students s where s.id = v_student;
      v_role := 'student';
    else
      raise exception 'You do not have access to this group.';
    end if;
    insert into public.forum_posts (channel, scope, course_id, group_id, author_id, author_student_id, author_name, author_role, title, content)
    values ('GROUP', 'GROUP', p_course, p_group, auth.uid(), v_student, v_name, v_role, v_title, v_content)
    returning id into v_id;

  elsif p_channel = 'FACULTY' then
    if public.is_admin() then
      if v_scope not in ('SELECTED_FACULTY', 'BROADCAST_FACULTY') then v_scope := 'BROADCAST_FACULTY'; end if;
      if v_scope = 'SELECTED_FACULTY' and coalesce(array_length(p_targets, 1), 0) = 0 then raise exception 'Choose at least one faculty member.'; end if;
      v_role := 'admin';
    elsif public.can_teach() then
      v_scope := 'PRIVATE_ADMIN'; -- FD: forced server-side for faculty
      v_role := 'teacher';
    else
      raise exception 'The faculty forum is for faculty and admins.';
    end if;
    insert into public.forum_posts (channel, scope, author_id, author_name, author_role, title, content, target_user_ids)
    values ('FACULTY', v_scope, auth.uid(), v_name, v_role, v_title, v_content,
            case when v_scope = 'SELECTED_FACULTY' then p_targets else '{}' end)
    returning id into v_id;
  else
    raise exception 'Unknown channel.';
  end if;
  return jsonb_build_object('ids', jsonb_build_array(v_id));
end;
$$;

create or replace function public.forum_reply(p_post uuid, p_content text)
returns uuid language plpgsql security definer set search_path = public as $$
declare p public.forum_posts; v_name text; v_role text; v_student uuid; v_id uuid;
begin
  select * into p from public.forum_posts where id = p_post;
  perform public.forum_require(p);
  if p.locked then raise exception 'This thread is locked.'; end if;
  if not public.forum_writable(p.course_id) then raise exception 'This course forum is read-only: the semester has ended.'; end if;
  if length(btrim(coalesce(p_content, ''))) = 0 then raise exception 'Write a reply first.'; end if;
  select a.name, a.role into v_name, v_role from public.forum_author() a;
  if p.channel <> 'FACULTY' and public.is_course_collaborator(p.course_id) and not public.is_course_teacher(p.course_id) then
    select cc.name || case when cc.organisation <> '' then ', ' || cc.organisation else '' end into v_name
      from public.course_collaborators cc where cc.course_id = p.course_id and cc.user_id = auth.uid() and cc.status <> 'removed' limit 1;
    v_role := 'collaborator';
  elsif p.channel <> 'FACULTY' and not public.is_course_teacher(p.course_id) then
    v_student := public.forum_my_student(p.course_id);
    select s.name into v_name from public.students s where s.id = v_student;
    v_role := 'student';
  elsif p.channel <> 'FACULTY' then
    v_role := 'teacher';
  end if;
  insert into public.forum_replies (post_id, author_id, author_student_id, author_name, author_role, content)
  values (p.id, auth.uid(), v_student, v_name, v_role, p_content) returning id into v_id;
  update public.forum_posts set last_activity_at = now() where id = p.id;
  return v_id;
end;
$$;

create or replace function public.forum_list(p_channel text, p_course uuid default null, p_group uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_key text := p_channel || ':' || coalesce(p_group::text, p_course::text, 'all');
  v_seen timestamptz;
  v_teacher boolean := public.is_course_teacher(p_course);
begin
  if auth.uid() is null then raise exception 'Sign in to use the forum.'; end if;
  if p_channel = 'COURSE' and not (v_teacher or public.is_course_student(p_course) or public.is_course_collaborator(p_course)) then
    raise exception 'You do not have access to this course forum.';
  elsif p_channel = 'GROUP' and not (v_teacher or public.forum_in_group(p_group, p_course)) then
    raise exception 'You do not have access to this group.';
  elsif p_channel = 'FACULTY' and not (public.is_admin() or public.can_teach()) then
    raise exception 'The faculty forum is for faculty and admins.';
  elsif p_channel not in ('COURSE', 'GROUP', 'FACULTY') then
    raise exception 'Unknown channel.';
  end if;
  select last_seen_at into v_seen from public.forum_reads where user_id = auth.uid() and ctx_key = v_key;

  return jsonb_build_object(
    'readOnly', not public.forum_writable(p_course),
    'isTeacher', v_teacher,
    'isAdmin', public.is_admin(),
    'isCollaborator', public.is_course_collaborator(p_course) and not v_teacher,
    'me', auth.uid(),
    'myStudentId', public.forum_my_student(p_course),
    'lastSeenAt', v_seen,
    'posts', coalesce((
      select jsonb_agg(public.forum_post_json(p) || jsonb_build_object(
        'isNew', v_seen is null or (p.last_activity_at > v_seen and p.author_id <> auth.uid()))
        order by p.pinned desc, p.last_activity_at desc)
      from public.forum_posts p
      where p.channel = p_channel
        and (p_channel = 'FACULTY' or p.course_id = p_course)
        and (p_channel <> 'GROUP' or p.group_id = p_group)
        and public.forum_can_access(p)), '[]'::jsonb),
    'groups', case when p_channel = 'FACULTY' then '[]'::jsonb else coalesce((
      select jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name) order by g.name)
      from public.student_groups g
      where g.course_id = p_course and not g.archived and (v_teacher or public.forum_in_group(g.id, p_course))), '[]'::jsonb) end,
    -- FD-13: class roster with each student's net mark-up score (course channel)
    'roster', case when p_channel = 'COURSE' then coalesce((
      select jsonb_agg(jsonb_build_object('studentId', s.id, 'name', s.name, 'net', coalesce((
        select sum(m.value) from public.forum_markups m
        where (m.item_type = 'post' and m.item_id in (select fp.id from public.forum_posts fp where fp.author_student_id = s.id and fp.course_id = p_course))
           or (m.item_type = 'reply' and m.item_id in (
                select fr.id from public.forum_replies fr join public.forum_posts fp on fp.id = fr.post_id
                where fr.author_student_id = s.id and fp.course_id = p_course))), 0)) order by s.name)
      from public.course_enrollments ce join public.students s on s.id = ce.student_id
      where ce.course_id = p_course), '[]'::jsonb) end
  );
end;
$$;

create or replace function public.mastery_leaderboard(p_course uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_me uuid; v_since timestamptz; v_leader uuid;
begin
  v_me := public.my_student_in_course(p_course);
  if v_me is null then raise exception 'You are not enrolled in this course.'; end if;
  perform public.mastery_refresh(p_course);
  select student_id, since into v_leader, v_since from public.mastery_leader_log where course_id = p_course order by since desc limit 1;
  return jsonb_build_object(
    'totalSets', (select count(*) from public.mastery_sets where course_id = p_course and status = 'ready'),
    'leaderSince', case when v_leader is null then null else v_since end,
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
        'rank', r.rank, 'label', split_part(btrim(st.name), ' ', 1) || ' ' || right(btrim(st.institute_roll_no), 4),
        'points', r.points, 'finished', r.finished, 'progress', round(r.progress * 100),
        'me', r.student_id = v_me, 'leader', r.student_id = v_leader and r.rank = 1,
        'gold', (select count(*) from public.mastery_badges b where b.course_id = p_course and b.student_id = r.student_id and b.kind = 'gold'),
        'diamond', (select count(*) from public.mastery_badges b where b.course_id = p_course and b.student_id = r.student_id and b.kind = 'diamond'),
        'mastery', (select count(*) from public.mastery_badges b where b.course_id = p_course and b.student_id = r.student_id and b.kind = 'mastery'),
        'awards', coalesce((select jsonb_agg(jsonb_build_object('title', a.title, 'by', a.by_name, 'org', a.by_org, 'at', a.created_at) order by a.created_at desc)
                            from public.student_awards a where a.course_id = p_course and a.student_id = r.student_id), '[]'::jsonb)
      ) order by r.rank nulls last, r.progress desc, split_part(btrim(st.name), ' ', 1))
      from public.mastery_ranking(p_course) r join public.students st on st.id = r.student_id), '[]'::jsonb),
    'myBadges', coalesce((
      select jsonb_agg(jsonb_build_object('kind', b.kind, 'earnedAt', b.earned_at, 'topics', b.topics) order by b.earned_at desc)
      from public.mastery_badges b where b.course_id = p_course and b.student_id = v_me), '[]'::jsonb)
  );
end;
$$;

create or replace function public.my_course_materials(p_course uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_student uuid;
begin
  select s.id into v_student
  from public.course_enrollments ce
  join public.students s on s.id = ce.student_id and s.user_id = auth.uid()
  where ce.course_id = p_course
  limit 1;
  if v_student is null then
    raise exception 'You are not enrolled in this course.';
  end if;
  return jsonb_build_object(
    'course', (select jsonb_build_object('code', c.code, 'name', c.name) from public.courses c where c.id = p_course),
    'topics', coalesce((
      select jsonb_agg(jsonb_build_object('id', t.id, 'module', t.module_name, 'title', t.title, 'taughtOn', t.actual_date, 'lock', public.topic_lock_info(t.id)) order by t.sort_order)
      from public.topics t where t.course_id = p_course), '[]'::jsonb),
    'extraTopics', coalesce((
      select jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title) order by t.sort_order)
      from public.material_topics t where t.course_id = p_course), '[]'::jsonb),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.id, 'kind', m.kind, 'title', m.title, 'topicIds', m.topic_ids, 'url', m.url, 'noteText', m.note_text,
        'addedBy', m.added_by_label, 'allowDownload', m.allow_download, 'sortOrder', m.sort_order,
        'file', (select v from jsonb_array_elements(m.versions) v where (v->>'version')::int = m.current_version limit 1),
        'opened', exists (select 1 from public.material_views w where w.material_id = m.id and w.student_id = v_student)
      ) order by m.sort_order, m.created_at)
      from public.materials m
      where m.course_id = p_course and public.material_is_visible(m.id) and public.material_unlocked(m.id)), '[]'::jsonb)
  );
end;
$$;

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_domains jsonb;
  v_domain text := lower(split_part(new.email, '@', 2));
  v_role public.app_role;
begin
  select value into v_domains from public.app_settings where key = 'allowed_email_domains';
  if v_domains is not null and jsonb_array_length(v_domains) > 0
     and not exists (select 1 from public.role_grants g where g.email = lower(new.email) and g.role::text = 'collaborator')
     and not exists (select 1 from jsonb_array_elements_text(v_domains) d where lower(d) = v_domain) then
    raise exception 'Sign-up is limited to institute email addresses.' using errcode = '42501';
  end if;

  select role into v_role from public.role_grants where email = lower(new.email);

  insert into public.profiles (id, email, role, full_name)
  values (
    new.id,
    lower(new.email),
    coalesce(v_role, 'student'),
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', '')
  )
  on conflict (id) do nothing;

  -- Link student records that teachers created with this email (3.7)
  update public.students set user_id = new.id
  where lower(email) = lower(new.email) and user_id is null;

  -- Link collaborator invitations made for this email
  update public.course_collaborators set user_id = new.id, status = 'active'
  where lower(email) = lower(new.email) and user_id is null and status <> 'removed';

  return new;
end;
$$;

-- ============================================================================
-- C. The teacher adds, changes and removes collaborators
-- ============================================================================
create or replace function public.collab_label(p_id uuid)
returns text language sql stable security definer set search_path = public as $$
  select cc.name || case when cc.organisation <> '' then ', ' || cc.organisation else '' end from public.course_collaborators cc where cc.id = p_id;
$$;

create or replace function public.collab_save(p_course uuid, p jsonb, p_id uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_email text := lower(btrim(coalesce(p ->> 'email', '')));
  v_name text := btrim(coalesce(p ->> 'name', ''));
  v_type text := coalesce(p ->> 'partnerType', '');
  v_site text := nullif(btrim(coalesce(p ->> 'website', '')), '');
  v_details jsonb := coalesce(p -> 'details', '{}'::jsonb);
  v_contrib text[];
  v_start date; v_end date;
  v_user uuid; v_id uuid; v_status text;
begin
  if not public.is_course_teacher(p_course) then raise exception 'Only the course teacher can do this.' using errcode = '42501'; end if;
  if length(v_name) < 2 then return jsonb_build_object('ok', false, 'error', 'name'); end if;
  if length(v_email) > 254 or v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then return jsonb_build_object('ok', false, 'error', 'email'); end if;
  if v_type not in ('industry', 'institution', 'department', 'government', 'other') then return jsonb_build_object('ok', false, 'error', 'type'); end if;
  if v_site is not null and (v_site !~* '^https?://' or length(v_site) > 300) then return jsonb_build_object('ok', false, 'error', 'website'); end if;
  if jsonb_typeof(v_details) <> 'object' or octet_length(v_details::text) > 4000 then return jsonb_build_object('ok', false, 'error', 'details'); end if;
  begin
    v_start := nullif(p ->> 'startsOn', '')::date;
    v_end := nullif(p ->> 'endsOn', '')::date;
  exception when others then
    return jsonb_build_object('ok', false, 'error', 'date');
  end;
  if v_start is not null and v_end is not null and v_end < v_start then return jsonb_build_object('ok', false, 'error', 'dates'); end if;
  select coalesce(array_agg(distinct x), '{}') into v_contrib
    from jsonb_array_elements_text(case when jsonb_typeof(p -> 'contributions') = 'array' then p -> 'contributions' else '[]'::jsonb end) x
   where x in ('guest_lecturer', 'co_teacher', 'industry_mentor', 'project_guide', 'evaluator', 'content_provider', 'other');

  if v_email = (select lower(email) from public.profiles where id = auth.uid()) then return jsonb_build_object('ok', false, 'error', 'self'); end if;
  if exists (select 1 from public.students s where lower(s.email) = v_email)
     or exists (select 1 from public.profiles pr join public.students s on s.user_id = pr.id where pr.email = v_email) then
    return jsonb_build_object('ok', false, 'error', 'student');
  end if;
  select id into v_user from public.profiles where email = v_email;
  v_status := case when v_user is null then 'invited' else 'active' end;

  begin
    if p_id is null then
      insert into public.course_collaborators (course_id, added_by, user_id, email, name, partner_type, organisation, designation, department, phone, city, country,
        website, expertise, contributions, details, agreement_ref, starts_on, ends_on, status, notes)
      values (p_course, auth.uid(), v_user, v_email, v_name, v_type, left(btrim(coalesce(p ->> 'organisation', '')), 200), left(btrim(coalesce(p ->> 'designation', '')), 120),
        left(btrim(coalesce(p ->> 'department', '')), 120), left(btrim(coalesce(p ->> 'phone', '')), 30), left(btrim(coalesce(p ->> 'city', '')), 80),
        left(btrim(coalesce(p ->> 'country', '')), 80), v_site, left(btrim(coalesce(p ->> 'expertise', '')), 500), v_contrib, v_details,
        left(btrim(coalesce(p ->> 'agreementRef', '')), 200), v_start, v_end, v_status, left(btrim(coalesce(p ->> 'notes', '')), 1000))
      returning id into v_id;
    else
      update public.course_collaborators set
        user_id = coalesce(v_user, user_id), email = v_email, name = v_name, partner_type = v_type,
        organisation = left(btrim(coalesce(p ->> 'organisation', '')), 200), designation = left(btrim(coalesce(p ->> 'designation', '')), 120),
        department = left(btrim(coalesce(p ->> 'department', '')), 120), phone = left(btrim(coalesce(p ->> 'phone', '')), 30),
        city = left(btrim(coalesce(p ->> 'city', '')), 80), country = left(btrim(coalesce(p ->> 'country', '')), 80), website = v_site,
        expertise = left(btrim(coalesce(p ->> 'expertise', '')), 500), contributions = v_contrib, details = v_details,
        agreement_ref = left(btrim(coalesce(p ->> 'agreementRef', '')), 200), starts_on = v_start, ends_on = v_end,
        notes = left(btrim(coalesce(p ->> 'notes', '')), 1000), updated_at = now(),
        status = case when coalesce(v_user, user_id) is null then 'invited' else 'active' end
      where id = p_id and course_id = p_course
      returning id into v_id;
      if v_id is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
    end if;
  exception when unique_violation then
    return jsonb_build_object('ok', false, 'error', 'duplicate');
  end;

  -- A person without an account yet becomes a collaborator account when they register with this email.
  if v_user is null then
    insert into public.role_grants (email, role, granted_by) values (v_email, 'collaborator', auth.uid()) on conflict (email) do nothing;
  end if;
  return jsonb_build_object('ok', true, 'id', v_id, 'status', v_status);
end;
$$;

create or replace function public.collab_list(p_course uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_course_teacher(p_course) then raise exception 'Only the course teacher can do this.' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', cc.id, 'name', cc.name, 'email', cc.email, 'partnerType', cc.partner_type, 'organisation', cc.organisation,
      'designation', cc.designation, 'department', cc.department, 'phone', cc.phone, 'city', cc.city, 'country', cc.country,
      'website', cc.website, 'expertise', cc.expertise, 'contributions', cc.contributions, 'details', cc.details,
      'agreementRef', cc.agreement_ref, 'startsOn', cc.starts_on, 'endsOn', cc.ends_on, 'status', cc.status, 'notes', cc.notes,
      'registered', cc.user_id is not null,
      'materials', (select count(*) from public.materials m where m.added_by_collab = cc.id),
      'checks', (select count(*) from public.mastery_sets s where s.added_by_collab = cc.id),
      'awards', (select count(*) from public.student_awards a where a.collaborator_id = cc.id)
    ) order by cc.created_at) from public.course_collaborators cc where cc.course_id = p_course and cc.status <> 'removed'), '[]'::jsonb);
end;
$$;

-- Removing a collaborator ends their access and deletes their contact details. What they gave stays:
-- the study materials and checks remain (still marked with their name), and so do awards.
create or replace function public.collab_remove(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare cc public.course_collaborators;
begin
  select * into cc from public.course_collaborators where id = p_id;
  if cc.id is null or not public.is_course_teacher(cc.course_id) then raise exception 'Only the course teacher can do this.' using errcode = '42501'; end if;
  delete from public.course_collaborators where id = p_id;
  if cc.user_id is null and not exists (select 1 from public.course_collaborators x where x.email = cc.email) then
    delete from public.role_grants where email = cc.email and role::text = 'collaborator';
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- ============================================================================
-- D. The collaborator's own view
-- ============================================================================
create or replace function public.collab_my_courses()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'collabId', cc.id, 'courseId', c.id, 'code', c.code, 'name', c.name, 'section', c.section,
    'teacher', coalesce(nullif(pr.full_name, ''), pr.email), 'contributions', cc.contributions,
    'startsOn', cc.starts_on, 'endsOn', cc.ends_on, 'myName', cc.name
  ) order by c.code), '[]'::jsonb)
  from public.course_collaborators cc
  join public.courses c on c.id = cc.course_id
  join public.profiles pr on pr.id = c.teacher_id
  where cc.user_id = auth.uid() and cc.status <> 'removed'
    and (cc.starts_on is null or cc.starts_on <= current_date)
    and (cc.ends_on is null or cc.ends_on >= current_date);
$$;

-- Class-level numbers only. A figure from fewer than 3 students is left out so no one can be picked out (ST-7).
create or replace function public.collab_course_metrics(p_course uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_n integer;
begin
  if not public.is_course_collaborator(p_course) then raise exception 'You are not a collaborator of this course.' using errcode = '42501'; end if;
  select count(*) into v_n from public.course_enrollments where course_id = p_course;
  return jsonb_build_object(
    'students', v_n,
    'course', (select jsonb_build_object('code', c.code, 'name', c.name, 'section', c.section) from public.courses c where c.id = p_course),
    'attendance', jsonb_build_object(
      'classes', (select count(*) from public.attendance_sessions where course_id = p_course),
      'averagePercent', case when v_n >= 3 then (
        select round(100.0 * count(*) filter (where e.present) / nullif(count(*), 0), 1)
        from public.attendance_entries e join public.attendance_sessions s on s.id = e.session_id where s.course_id = p_course) end,
      'recent', coalesce((
        select jsonb_agg(x order by x ->> 'date') from (
          select jsonb_build_object('date', s.session_date, 'percent', case when v_n >= 3 then round(100.0 * count(*) filter (where e.present) / nullif(count(*), 0), 1) end) as x
          from public.attendance_sessions s left join public.attendance_entries e on e.session_id = s.id
          where s.course_id = p_course group by s.id, s.session_date order by s.session_date desc limit 12) q), '[]'::jsonb)),
    'tests', coalesce((
      select jsonb_agg(jsonb_build_object('name', t.name, 'date', t.test_date, 'fullMarks', t.full_marks, 'students', z.n,
        'meanPercent', case when z.n >= 3 then round(100 * z.mean / t.full_marks, 1) end) order by t.test_date)
      from public.tests t
      left join lateral (select count(*) as n, avg(tot) as mean from (select sum(m.marks_obtained) as tot from public.test_marks m where m.test_id = t.id group by m.student_id) q) z on true
      where t.course_id = p_course), '[]'::jsonb),
    'assignments', coalesce((
      select jsonb_agg(jsonb_build_object('title', a.title, 'state', a.state, 'dueAt', a.due_at,
        'submitted', (select count(distinct s.student_id) from public.assignment_submissions s where s.assignment_id = a.id and s.status in ('submitted', 'late'))) order by a.created_at)
      from public.assignments a where a.course_id = p_course and a.state <> 'draft'), '[]'::jsonb),
    'continuous', jsonb_build_object(
      'sessions', (select count(*) from public.ca_sessions where course_id = p_course and state <> 'draft'),
      'correctPercent', case when v_n >= 3 then (
        select round(100.0 * count(*) filter (where r.is_correct) / nullif(count(*), 0), 1)
        from public.ca_responses r join public.ca_sessions s on s.id = r.session_id where s.course_id = p_course and not r.no_response) end),
    'mastery', coalesce((
      select jsonb_agg(jsonb_build_object('title', s.title, 'status', s.status, 'fromCollaborator', s.added_by_collab is not null,
        'started', (select count(*) from public.mastery_attempts a where a.set_id = s.id),
        'finished', (select count(*) from public.mastery_attempts a where a.set_id = s.id and a.status in ('passed', 'forced')),
        'passed', (select count(*) from public.mastery_attempts a where a.set_id = s.id and a.status = 'passed')) order by s.created_at)
      from public.mastery_sets s where s.course_id = p_course and s.status = 'ready'), '[]'::jsonb),
    'syllabus', jsonb_build_object(
      'topics', (select count(*) from public.topics where course_id = p_course),
      'taught', (select count(*) from public.topics where course_id = p_course and actual_date is not null),
      'outcomes', coalesce((select jsonb_agg(jsonb_build_object('code', o.code, 'statement', o.statement, 'bloom', o.bloom_level, 'target', o.target_level) order by o.code)
                            from public.course_outcomes o where o.course_id = p_course), '[]'::jsonb)),
    'materials', jsonb_build_object(
      'visible', (select count(*) from public.materials m where m.course_id = p_course and public.material_is_visible(m.id)),
      'byCollaborators', (select count(*) from public.materials m where m.course_id = p_course and m.added_by_collab is not null))
  );
end;
$$;

-- Who a collaborator can pick to give an award to: the students, by name and roll number.
create or replace function public.collab_roster(p_course uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_course_collaborator(p_course) then raise exception 'You are not a collaborator of this course.' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'rollNo', s.institute_roll_no) order by s.name)
    from public.course_enrollments ce join public.students s on s.id = ce.student_id where ce.course_id = p_course), '[]'::jsonb);
end;
$$;

-- Who a collaborator can write to in the forum: the course teacher and the students who have an account.
create or replace function public.collab_recipients(p_course uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_course_collaborator(p_course) then raise exception 'You are not a collaborator of this course.' using errcode = '42501'; end if;
  return (
    select coalesce(jsonb_agg(x order by (x ->> 'sort'), x ->> 'name'), '[]'::jsonb) from (
      select jsonb_build_object('id', c.teacher_id, 'name', coalesce(nullif(pr.full_name, ''), pr.email), 'note', 'Course teacher', 'sort', '0') as x
        from public.courses c join public.profiles pr on pr.id = c.teacher_id where c.id = p_course
      union all
      select jsonb_build_object('id', s.user_id, 'name', s.name, 'note', s.institute_roll_no, 'sort', '1')
        from public.course_enrollments ce join public.students s on s.id = ce.student_id where ce.course_id = p_course and s.user_id is not null) q);
end;
$$;

-- ============================================================================
-- E. Extra study materials (hidden until the teacher releases them)
-- ============================================================================
create or replace function public.collab_material_add(p_id uuid, p_course uuid, p_kind text, p_title text, p_url text default null, p_note text default null, p_file jsonb default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_collab uuid := public.my_collab_id(p_course); v_versions jsonb := '[]'::jsonb; v_title text := btrim(coalesce(p_title, ''));
begin
  if v_collab is null then raise exception 'You are not a collaborator of this course.' using errcode = '42501'; end if;
  if length(v_title) not between 1 and 300 then return jsonb_build_object('ok', false, 'error', 'title'); end if;
  if p_kind not in ('file', 'link', 'note') then return jsonb_build_object('ok', false, 'error', 'kind'); end if;
  if (select count(*) from public.materials where added_by_collab = v_collab) >= 200 then return jsonb_build_object('ok', false, 'error', 'too_many'); end if;
  if p_kind = 'link' and (p_url is null or p_url !~* '^https?://' or length(p_url) > 2000) then return jsonb_build_object('ok', false, 'error', 'url'); end if;
  if p_kind = 'note' and length(btrim(coalesce(p_note, ''))) = 0 then return jsonb_build_object('ok', false, 'error', 'note'); end if;
  if p_kind = 'file' then
    if p_file is null or (p_file ->> 'storagePath') is null or (p_file ->> 'storagePath') not like p_course::text || '/' || p_id::text || '/%' then
      return jsonb_build_object('ok', false, 'error', 'file');
    end if;
    v_versions := jsonb_build_array(jsonb_build_object(
      'version', 1, 'storagePath', p_file ->> 'storagePath', 'fileName', left(coalesce(p_file ->> 'fileName', ''), 200),
      'mimeType', left(coalesce(p_file ->> 'mimeType', ''), 100), 'size', coalesce((p_file ->> 'size')::bigint, 0),
      'uploadedAt', now(), 'scanned', false, 'pageCount', 0));
  end if;
  insert into public.materials (id, course_id, kind, title, url, note_text, versions, current_version, visibility, added_by_collab, added_by_label,
    sort_order)
  values (p_id, p_course, p_kind, v_title, case when p_kind = 'link' then p_url end, case when p_kind = 'note' then p_note end, v_versions,
    case when p_kind = 'file' then 1 else 0 end, 'hidden', v_collab, public.collab_label(v_collab),
    coalesce((select max(sort_order) from public.materials where course_id = p_course), 0) + 1);
  return jsonb_build_object('ok', true, 'id', p_id);
exception when unique_violation then
  return jsonb_build_object('ok', false, 'error', 'exists');
end;
$$;

create or replace function public.collab_materials(p_course uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_collab uuid := public.my_collab_id(p_course);
begin
  if v_collab is null then raise exception 'You are not a collaborator of this course.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'title', m.title, 'kind', m.kind, 'url', m.url,
      'shared', public.material_is_visible(m.id), 'createdAt', m.created_at,
      'fileName', (select v ->> 'fileName' from jsonb_array_elements(m.versions) v limit 1)) order by m.created_at desc)
    from public.materials m where m.added_by_collab = v_collab), '[]'::jsonb);
end;
$$;

-- A collaborator can take back an item the teacher has not shared yet.
create or replace function public.collab_material_remove(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare m public.materials;
begin
  select * into m from public.materials where id = p_id;
  if m.id is null or m.added_by_collab is null or not exists (select 1 from public.course_collaborators cc where cc.id = m.added_by_collab and cc.user_id = auth.uid()) then
    raise exception 'This is not your material.' using errcode = '42501';
  end if;
  if public.material_is_visible(m.id) then return jsonb_build_object('ok', false, 'error', 'shared'); end if;
  delete from public.materials where id = p_id;
  return jsonb_build_object('ok', true, 'paths', (select coalesce(jsonb_agg(v ->> 'storagePath'), '[]'::jsonb) from jsonb_array_elements(m.versions) v));
end;
$$;

create or replace function public.collab_owns_material_object(p_name text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.materials m join public.course_collaborators cc on cc.id = m.added_by_collab
    where m.id = public.try_uuid(split_part(p_name, '/', 2)) and m.course_id = public.try_uuid(split_part(p_name, '/', 1)) and cc.user_id = auth.uid());
$$;

drop policy if exists "materials_files_collab_insert" on storage.objects;
create policy "materials_files_collab_insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'materials' and public.is_course_collaborator(public.try_uuid(split_part(name, '/', 1))));
drop policy if exists "materials_files_collab_select" on storage.objects;
create policy "materials_files_collab_select" on storage.objects
  for select to authenticated
  using (bucket_id = 'materials' and public.collab_owns_material_object(name));
drop policy if exists "materials_files_collab_delete" on storage.objects;
create policy "materials_files_collab_delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'materials' and public.collab_owns_material_object(name));

-- ============================================================================
-- F. Extra Mastery checks (a draft until the teacher releases it)
-- ============================================================================
-- p_questions: [{ "text": "...", "options": ["a","b","c","d"], "correct": 0..3, "explanation": "...", "bloom": 1..6 }]
-- Stored exactly like the checks the AI writes: slot 1..n, version 0, four options, the right one, an explanation, a Bloom level.
create or replace function public.collab_mastery_save(p_course uuid, p_title text, p_questions jsonb, p_id uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_collab uuid := public.my_collab_id(p_course);
  v_title text := btrim(coalesce(p_title, ''));
  v_set uuid := p_id; q jsonb; i integer := 0; v_text text; v_opts jsonb; v_correct integer; v_bloom integer;
begin
  if v_collab is null then raise exception 'You are not a collaborator of this course.' using errcode = '42501'; end if;
  if length(v_title) not between 3 and 200 then return jsonb_build_object('ok', false, 'error', 'Give the check a title of 3 to 200 characters.'); end if;
  if jsonb_typeof(p_questions) <> 'array' or jsonb_array_length(p_questions) not between 1 and 40 then
    return jsonb_build_object('ok', false, 'error', 'A check needs 1 to 40 questions.');
  end if;
  -- Check every question before anything is written.
  for q in select * from jsonb_array_elements(p_questions) loop
    i := i + 1;
    v_text := btrim(coalesce(q ->> 'text', ''));
    v_opts := q -> 'options';
    if length(v_text) not between 5 and 1200 then return jsonb_build_object('ok', false, 'error', format('Question %s: the question text must be 5 to 1200 characters.', i)); end if;
    if jsonb_typeof(v_opts) <> 'array' or jsonb_array_length(v_opts) <> 4 then return jsonb_build_object('ok', false, 'error', format('Question %s: it needs exactly four options.', i)); end if;
    if exists (select 1 from jsonb_array_elements_text(v_opts) o where length(btrim(o)) = 0 or length(o) > 600) then
      return jsonb_build_object('ok', false, 'error', format('Question %s: every option needs text (up to 600 characters).', i));
    end if;
    if (q ->> 'correct') is null or (q ->> 'correct') !~ '^[0-3]$' then return jsonb_build_object('ok', false, 'error', format('Question %s: mark which option is correct.', i)); end if;
    if length(coalesce(q ->> 'explanation', '')) > 1200 then return jsonb_build_object('ok', false, 'error', format('Question %s: the explanation is too long.', i)); end if;
  end loop;

  if v_set is null then
    if (select count(*) from public.mastery_sets where added_by_collab = v_collab) >= 50 then return jsonb_build_object('ok', false, 'error', 'You have added the most checks allowed.'); end if;
    insert into public.mastery_sets (course_id, class_note_id, topic_ids, title, status, added_by_collab, added_by_label)
    values (p_course, null, '{}', v_title, 'draft', v_collab, public.collab_label(v_collab)) returning id into v_set;
  else
    update public.mastery_sets set title = v_title, updated_at = now()
     where id = v_set and course_id = p_course and added_by_collab = v_collab and status = 'draft' returning id into v_set;
    if v_set is null then return jsonb_build_object('ok', false, 'error', 'This check has been released, so it can no longer be changed here.'); end if;
    delete from public.mastery_questions where set_id = v_set;
  end if;
  i := 0;
  for q in select * from jsonb_array_elements(p_questions) loop
    i := i + 1;
    v_bloom := case when (q ->> 'bloom') ~ '^[1-6]$' then (q ->> 'bloom')::int else 2 end;
    insert into public.mastery_questions (set_id, slot, variant, text, options, correct_index, explanation, bloom_level)
    values (v_set, i, 0, btrim(q ->> 'text'), (select jsonb_agg(btrim(o) order by ord) from jsonb_array_elements_text(q -> 'options') with ordinality t(o, ord)),
            (q ->> 'correct')::int, left(coalesce(q ->> 'explanation', ''), 1200), v_bloom);
  end loop;
  return jsonb_build_object('ok', true, 'id', v_set, 'count', i);
end;
$$;

create or replace function public.collab_mastery_list(p_course uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_collab uuid := public.my_collab_id(p_course);
begin
  if v_collab is null then raise exception 'You are not a collaborator of this course.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'title', s.title, 'status', s.status, 'createdAt', s.created_at,
      'questions', (select count(*) from public.mastery_questions q where q.set_id = s.id and q.variant = 0),
      'started', (select count(*) from public.mastery_attempts a where a.set_id = s.id)) order by s.created_at desc)
    from public.mastery_sets s where s.added_by_collab = v_collab), '[]'::jsonb);
end;
$$;

create or replace function public.collab_mastery_get(p_set uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare s public.mastery_sets;
begin
  select * into s from public.mastery_sets where id = p_set;
  if s.id is null or s.added_by_collab is null or not exists (select 1 from public.course_collaborators cc where cc.id = s.added_by_collab and cc.user_id = auth.uid()) then
    raise exception 'This is not your check.' using errcode = '42501';
  end if;
  return jsonb_build_object('id', s.id, 'title', s.title, 'status', s.status, 'questions', coalesce((
    select jsonb_agg(jsonb_build_object('text', q.text, 'options', q.options, 'correct', q.correct_index, 'explanation', q.explanation, 'bloom', q.bloom_level) order by q.slot)
    from public.mastery_questions q where q.set_id = s.id and q.variant = 0), '[]'::jsonb));
end;
$$;

create or replace function public.collab_mastery_delete(p_set uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.mastery_sets;
begin
  select * into s from public.mastery_sets where id = p_set;
  if s.id is null or s.added_by_collab is null or not exists (select 1 from public.course_collaborators cc where cc.id = s.added_by_collab and cc.user_id = auth.uid()) then
    raise exception 'This is not your check.' using errcode = '42501';
  end if;
  if s.status <> 'draft' then return jsonb_build_object('ok', false, 'error', 'released'); end if;
  delete from public.mastery_sets where id = p_set;
  return jsonb_build_object('ok', true);
end;
$$;

-- ============================================================================
-- G. Awards
-- ============================================================================
create or replace function public.collab_award(p_course uuid, p_student uuid, p_title text, p_note text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_collab uuid := public.my_collab_id(p_course); v_title text := btrim(coalesce(p_title, ''));
begin
  if v_collab is null then raise exception 'You are not a collaborator of this course.' using errcode = '42501'; end if;
  if length(v_title) not between 2 and 60 then return jsonb_build_object('ok', false, 'error', 'title'); end if;
  if not exists (select 1 from public.course_enrollments where course_id = p_course and student_id = p_student) then return jsonb_build_object('ok', false, 'error', 'student'); end if;
  if (select count(*) from public.student_awards where collaborator_id = v_collab and created_at > now() - interval '1 day') >= 30 then
    return jsonb_build_object('ok', false, 'error', 'limit');
  end if;
  insert into public.student_awards (course_id, student_id, collaborator_id, title, note, by_name, by_org)
  select p_course, p_student, v_collab, v_title, left(btrim(coalesce(p_note, '')), 300), cc.name, cc.organisation
    from public.course_collaborators cc where cc.id = v_collab;
  return jsonb_build_object('ok', true);
exception when unique_violation then
  return jsonb_build_object('ok', false, 'error', 'duplicate');
end;
$$;

create or replace function public.collab_awards(p_course uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_collab uuid := public.my_collab_id(p_course);
begin
  if v_collab is null then raise exception 'You are not a collaborator of this course.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'studentId', a.student_id, 'student', s.name, 'rollNo', s.institute_roll_no, 'title', a.title, 'note', a.note, 'at', a.created_at) order by a.created_at desc)
    from public.student_awards a join public.students s on s.id = a.student_id where a.collaborator_id = v_collab), '[]'::jsonb);
end;
$$;

create or replace function public.collab_award_remove(p_award uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  delete from public.student_awards a where a.id = p_award and exists (select 1 from public.course_collaborators cc where cc.id = a.collaborator_id and cc.user_id = auth.uid());
  return jsonb_build_object('ok', true);
end;
$$;

-- The teacher sees every award in the course and may take one off the board.
create or replace function public.award_list(p_course uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_course_teacher(p_course) then raise exception 'Only the course teacher can do this.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'student', s.name, 'rollNo', s.institute_roll_no, 'title', a.title, 'note', a.note,
      'by', a.by_name, 'org', a.by_org, 'at', a.created_at) order by a.created_at desc)
    from public.student_awards a join public.students s on s.id = a.student_id where a.course_id = p_course), '[]'::jsonb);
end;
$$;

create or replace function public.award_remove(p_award uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  delete from public.student_awards a where a.id = p_award and public.is_course_teacher(a.course_id);
  return jsonb_build_object('ok', true);
end;
$$;

-- ============================================================================
-- H. Who may call what
-- ============================================================================
do $$
declare f text;
begin
  foreach f in array array[
    'is_course_collaborator(uuid)', 'my_collab_id(uuid)', 'collab_label(uuid)',
    'collab_save(uuid, jsonb, uuid)', 'collab_list(uuid)', 'collab_remove(uuid)',
    'collab_my_courses()', 'collab_course_metrics(uuid)', 'collab_roster(uuid)', 'collab_recipients(uuid)',
    'collab_material_add(uuid, uuid, text, text, text, text, jsonb)', 'collab_materials(uuid)', 'collab_material_remove(uuid)', 'collab_owns_material_object(text)',
    'collab_mastery_save(uuid, text, jsonb, uuid)', 'collab_mastery_list(uuid)', 'collab_mastery_get(uuid)', 'collab_mastery_delete(uuid)',
    'collab_award(uuid, uuid, text, text)', 'collab_awards(uuid)', 'collab_award_remove(uuid)', 'award_list(uuid)', 'award_remove(uuid)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
