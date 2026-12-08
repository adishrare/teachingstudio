-- The Teaching Studio – HITK Pilot Edition
-- Phase 7: Forum Discussion (3.22). Safe to run more than once.
-- Forum tables have row-level security on and NO policies: nobody reads or writes them directly.
-- Every action goes through the functions below, and every function checks access with one guard,
-- public.forum_can_access (FD-1), so the rules cannot drift apart.

create table if not exists public.forum_posts (
  id uuid primary key default gen_random_uuid(),
  channel text not null check (channel in ('COURSE', 'GROUP', 'FACULTY')),
  scope text not null check (scope in ('COURSE_ALL', 'PRIVATE_TEACHER', 'ALL_MY_COURSES', 'GROUP', 'PRIVATE_ADMIN', 'SELECTED_FACULTY', 'BROADCAST_FACULTY')),
  course_id uuid references public.courses(id) on delete cascade,
  group_id uuid references public.student_groups(id) on delete cascade,
  author_id uuid not null references public.profiles(id) on delete cascade,
  author_student_id uuid references public.students(id) on delete set null,
  author_name text not null default '',
  author_role text not null check (author_role in ('student', 'teacher', 'admin')),
  title text not null check (length(title) between 1 and 200),
  content text not null default '' check (length(content) <= 20000),
  anonymous boolean not null default false,
  pinned boolean not null default false,
  locked boolean not null default false,
  status text not null default 'open' check (status in ('open', 'resolved')),
  accepted_reply_id uuid,
  target_user_ids uuid[] not null default '{}',
  attachments jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  edited_at timestamptz,
  last_activity_at timestamptz not null default now(),
  check ((channel = 'FACULTY') = (course_id is null)),
  check ((channel = 'GROUP') = (group_id is not null))
);
create index if not exists forum_posts_course_created on public.forum_posts (course_id, created_at);
create index if not exists forum_posts_channel on public.forum_posts (channel, last_activity_at desc);

create table if not exists public.forum_replies (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.forum_posts(id) on delete cascade,
  author_id uuid not null references public.profiles(id) on delete cascade,
  author_student_id uuid references public.students(id) on delete set null,
  author_name text not null default '',
  author_role text not null check (author_role in ('student', 'teacher', 'admin')),
  content text not null check (length(content) between 1 and 20000),
  attachments jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  edited_at timestamptz
);
create index if not exists forum_replies_post on public.forum_replies (post_id, created_at);

create table if not exists public.forum_reactions (
  user_id uuid not null references public.profiles(id) on delete cascade,
  item_type text not null check (item_type in ('post', 'reply')),
  item_id uuid not null,
  value text not null check (value in ('like', 'dislike')),
  created_at timestamptz not null default now(),
  primary key (user_id, item_type, item_id)
);

create table if not exists public.forum_markups (
  teacher_id uuid not null references public.profiles(id) on delete cascade,
  item_type text not null check (item_type in ('post', 'reply')),
  item_id uuid not null,
  value smallint not null check (value in (-1, 1)),
  reason text not null default '' check (length(reason) <= 500),
  created_at timestamptz not null default now(),
  primary key (teacher_id, item_type, item_id)
);

create table if not exists public.forum_reports (
  id uuid primary key default gen_random_uuid(),
  item_type text not null check (item_type in ('post', 'reply')),
  item_id uuid not null,
  post_id uuid not null references public.forum_posts(id) on delete cascade,
  reporter_id uuid not null references public.profiles(id) on delete cascade,
  reason text not null default '' check (length(reason) <= 1000),
  created_at timestamptz not null default now(),
  unique (item_type, item_id, reporter_id)
);

-- FD-7: deletions are logged
create table if not exists public.forum_deletions (
  id uuid primary key default gen_random_uuid(),
  item_type text not null,
  item_id uuid not null,
  post_id uuid,
  course_id uuid,
  deleted_by uuid not null,
  author_id uuid,
  excerpt text not null default '',
  deleted_at timestamptz not null default now()
);

create table if not exists public.forum_reads (
  user_id uuid not null references public.profiles(id) on delete cascade,
  ctx_key text not null check (length(ctx_key) <= 120),
  last_seen_at timestamptz not null default now(),
  primary key (user_id, ctx_key)
);

alter table public.forum_posts enable row level security;
alter table public.forum_replies enable row level security;
alter table public.forum_reactions enable row level security;
alter table public.forum_markups enable row level security;
alter table public.forum_reports enable row level security;
alter table public.forum_deletions enable row level security;
alter table public.forum_reads enable row level security;
revoke all on public.forum_posts, public.forum_replies, public.forum_reactions, public.forum_markups,
  public.forum_reports, public.forum_deletions, public.forum_reads from anon, authenticated;

-- ============================================================================
-- The guard (FD-1, FD-2)
-- ============================================================================
create or replace function public.forum_in_group(p_group uuid, p_course uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.student_groups g
    join public.students s on s.id = any(g.student_ids)
    join public.course_enrollments ce on ce.student_id = s.id and ce.course_id = g.course_id
    where g.id = p_group and g.course_id = p_course and s.user_id = auth.uid()
  );
$$;

create or replace function public.forum_can_access(p public.forum_posts)
returns boolean language sql stable security definer set search_path = public as $$
  select case
    when auth.uid() is null then false
    when p.channel = 'COURSE' then
      public.is_course_teacher(p.course_id)
      or (public.is_course_student(p.course_id) and (p.scope <> 'PRIVATE_TEACHER' or p.author_id = auth.uid()))
    when p.channel = 'GROUP' then
      public.is_course_teacher(p.course_id) or public.forum_in_group(p.group_id, p.course_id)
    else
      public.is_admin()
      or (public.can_teach() and (p.author_id = auth.uid() or p.scope = 'BROADCAST_FACULTY' or auth.uid() = any(p.target_user_ids)))
  end;
$$;

create or replace function public.forum_my_student(p_course uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select s.id from public.course_enrollments ce
  join public.students s on s.id = ce.student_id and s.user_id = auth.uid()
  where ce.course_id = p_course limit 1;
$$;

-- FD-18: a course forum is read-only once its semester has ended
create or replace function public.forum_writable(p_course uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select p_course is null or exists (
    select 1 from public.courses c join public.semesters s on s.id = c.semester_id
    where c.id = p_course and s.status = 'active'
  );
$$;

create or replace function public.forum_post_of(p_type text, p_id uuid)
returns public.forum_posts language sql stable security definer set search_path = public as $$
  select p.* from public.forum_posts p
  where p.id = case when p_type = 'post' then p_id else (select r.post_id from public.forum_replies r where r.id = p_id) end;
$$;

create or replace function public.forum_require(p public.forum_posts)
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sign in to use the forum.'; end if;
  if p.id is null or not public.forum_can_access(p) then raise exception 'You do not have access to this post.'; end if;
end;
$$;

-- ============================================================================
-- Reading
-- ============================================================================
create or replace function public.forum_item_json(
  p_type text, p_id uuid, p_post public.forum_posts, p_author uuid, p_author_name text, p_author_role text,
  p_content text, p_attachments jsonb, p_created timestamptz, p_edited timestamptz
) returns jsonb language sql stable security definer set search_path = public as $$
  with v as (
    select
      public.is_course_teacher(p_post.course_id) as is_teacher,
      (p_post.anonymous and p_type = 'post' and p_author <> auth.uid() and not public.is_course_teacher(p_post.course_id)) as masked
  )
  select jsonb_build_object(
    'id', p_id,
    'authorId', case when v.masked then null else p_author end,
    'authorName', case when v.masked then 'Anonymous classmate' else p_author_name end,
    'authorRole', p_author_role,
    'content', p_content,
    'attachments', p_attachments,
    'createdAt', p_created,
    'editedAt', p_edited,
    'likes', (select count(*) from public.forum_reactions x where x.item_type = p_type and x.item_id = p_id and x.value = 'like'),
    'dislikes', (select count(*) from public.forum_reactions x where x.item_type = p_type and x.item_id = p_id and x.value = 'dislike'),
    'myReaction', (select x.value from public.forum_reactions x where x.item_type = p_type and x.item_id = p_id and x.user_id = auth.uid()),
    'markup', case when v.is_teacher or p_author = auth.uid()
      then (select coalesce(sum(m.value), 0) from public.forum_markups m where m.item_type = p_type and m.item_id = p_id) end,
    'myMarkup', (select m.value from public.forum_markups m where m.item_type = p_type and m.item_id = p_id and m.teacher_id = auth.uid()),
    'reports', case when v.is_teacher then (select count(*) from public.forum_reports r where r.item_type = p_type and r.item_id = p_id) end
  ) from v;
$$;

create or replace function public.forum_post_json(p public.forum_posts)
returns jsonb language sql stable security definer set search_path = public as $$
  select public.forum_item_json('post', p.id, p, p.author_id, p.author_name, p.author_role, p.content, p.attachments, p.created_at, p.edited_at)
    || jsonb_build_object(
      'channel', p.channel, 'scope', p.scope, 'courseId', p.course_id, 'groupId', p.group_id, 'title', p.title,
      'anonymous', p.anonymous, 'pinned', p.pinned, 'locked', p.locked, 'status', p.status,
      'acceptedReplyId', p.accepted_reply_id, 'lastActivityAt', p.last_activity_at,
      'targetUserIds', case when public.is_admin() then to_jsonb(p.target_user_ids) else '[]'::jsonb end,
      'replyCount', (select count(*) from public.forum_replies r where r.post_id = p.id)
    );
$$;

create or replace function public.forum_list(p_channel text, p_course uuid default null, p_group uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_key text := p_channel || ':' || coalesce(p_group::text, p_course::text, 'all');
  v_seen timestamptz;
  v_teacher boolean := public.is_course_teacher(p_course);
begin
  if auth.uid() is null then raise exception 'Sign in to use the forum.'; end if;
  if p_channel = 'COURSE' and not (v_teacher or public.is_course_student(p_course)) then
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

create or replace function public.forum_thread(p_post uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare p public.forum_posts;
begin
  select * into p from public.forum_posts where id = p_post;
  perform public.forum_require(p);
  return jsonb_build_object(
    'post', public.forum_post_json(p),
    'replies', coalesce((
      select jsonb_agg(public.forum_item_json('reply', r.id, p, r.author_id, r.author_name, r.author_role, r.content, r.attachments, r.created_at, r.edited_at)
        || jsonb_build_object('postId', r.post_id) order by r.created_at)
      from public.forum_replies r where r.post_id = p.id), '[]'::jsonb)
  );
end;
$$;

create or replace function public.forum_mark_read(p_key text)
returns void language sql security definer set search_path = public as $$
  insert into public.forum_reads (user_id, ctx_key) values (auth.uid(), left(p_key, 120))
  on conflict (user_id, ctx_key) do update set last_seen_at = now();
$$;

-- ============================================================================
-- Writing
-- ============================================================================
create or replace function public.forum_author()
returns table (name text, role text) language sql stable security definer set search_path = public as $$
  select coalesce(nullif(full_name, ''), email), case when role in ('dept_admin', 'nba_coordinator', 'institute_admin') then 'admin' else 'teacher' end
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
  if p.channel <> 'FACULTY' and not public.is_course_teacher(p.course_id) then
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

create or replace function public.forum_edit(p_type text, p_id uuid, p_title text, p_content text)
returns void language plpgsql security definer set search_path = public as $$
declare p public.forum_posts := public.forum_post_of(p_type, p_id); v_author uuid; v_created timestamptz;
begin
  perform public.forum_require(p);
  if p_type = 'post' then v_author := p.author_id; v_created := p.created_at;
  else select author_id, created_at into v_author, v_created from public.forum_replies where id = p_id; end if;
  if v_author <> auth.uid() then raise exception 'Only the author can edit this.'; end if;
  if now() - v_created > interval '15 minutes' then raise exception 'Posts can be edited for 15 minutes after posting.'; end if;
  if p_type = 'post' then
    if length(btrim(coalesce(p_title, ''))) = 0 then raise exception 'A post needs a title.'; end if;
    update public.forum_posts set title = btrim(p_title), content = coalesce(p_content, ''), edited_at = now() where id = p_id;
  else
    update public.forum_replies set content = p_content, edited_at = now() where id = p_id;
  end if;
end;
$$;

create or replace function public.forum_delete(p_type text, p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare p public.forum_posts := public.forum_post_of(p_type, p_id); v_author uuid; v_excerpt text; v_replies int := 0; v_ok boolean;
begin
  perform public.forum_require(p);
  if p_type = 'post' then
    v_author := p.author_id; v_excerpt := p.title;
    select count(*) into v_replies from public.forum_replies where post_id = p.id;
  else
    select author_id, left(content, 200) into v_author, v_excerpt from public.forum_replies where id = p_id;
  end if;
  v_ok := case when p.channel = 'FACULTY' then public.is_admin() or (v_author = auth.uid() and v_replies = 0)
               else public.is_course_teacher(p.course_id) or (v_author = auth.uid() and v_replies = 0) end;
  if not v_ok then raise exception 'You cannot delete this.'; end if;
  insert into public.forum_deletions (item_type, item_id, post_id, course_id, deleted_by, author_id, excerpt)
  values (p_type, p_id, p.id, p.course_id, auth.uid(), v_author, coalesce(v_excerpt, ''));
  delete from public.forum_reactions where item_type = p_type and item_id = p_id;
  delete from public.forum_markups where item_type = p_type and item_id = p_id;
  delete from public.forum_reports where item_type = p_type and item_id = p_id;
  if p_type = 'post' then
    delete from public.forum_reactions where item_type = 'reply' and item_id in (select id from public.forum_replies where post_id = p.id);
    delete from public.forum_markups where item_type = 'reply' and item_id in (select id from public.forum_replies where post_id = p.id);
    delete from public.forum_posts where id = p.id;
  else
    update public.forum_posts set accepted_reply_id = null where id = p.id and accepted_reply_id = p_id;
    delete from public.forum_replies where id = p_id;
  end if;
end;
$$;

-- FD-11: one reaction per user per item; again removes it, the other switches it
create or replace function public.forum_react(p_type text, p_id uuid, p_value text)
returns text language plpgsql security definer set search_path = public as $$
declare p public.forum_posts := public.forum_post_of(p_type, p_id); v_old text;
begin
  perform public.forum_require(p);
  if p_value not in ('like', 'dislike') then raise exception 'Unknown reaction.'; end if;
  select value into v_old from public.forum_reactions where user_id = auth.uid() and item_type = p_type and item_id = p_id;
  if v_old = p_value then
    delete from public.forum_reactions where user_id = auth.uid() and item_type = p_type and item_id = p_id;
    return null;
  end if;
  insert into public.forum_reactions (user_id, item_type, item_id, value) values (auth.uid(), p_type, p_id, p_value)
  on conflict (user_id, item_type, item_id) do update set value = excluded.value, created_at = now();
  return p_value;
end;
$$;

-- FD-12: teacher mark-up / mark-down on a student's post or reply in the course or a group
create or replace function public.forum_markup(p_type text, p_id uuid, p_value int, p_reason text default '')
returns int language plpgsql security definer set search_path = public as $$
declare p public.forum_posts := public.forum_post_of(p_type, p_id); v_author uuid; v_role text; v_old int;
begin
  perform public.forum_require(p);
  if p.channel = 'FACULTY' then raise exception 'Mark-ups are not used in the faculty forum.'; end if;
  if not public.is_course_teacher(p.course_id) then raise exception 'Only the course teacher can mark up.'; end if;
  if p_value not in (-1, 1) then raise exception 'A mark-up is +1 or -1.'; end if;
  if p_type = 'post' then v_author := p.author_id; v_role := p.author_role;
  else select author_id, author_role into v_author, v_role from public.forum_replies where id = p_id; end if;
  if v_author = auth.uid() then raise exception 'You cannot mark up your own post.'; end if;
  if v_role <> 'student' then raise exception 'Mark-ups are for students'' contributions.'; end if;
  select value into v_old from public.forum_markups where teacher_id = auth.uid() and item_type = p_type and item_id = p_id;
  if v_old = p_value then
    delete from public.forum_markups where teacher_id = auth.uid() and item_type = p_type and item_id = p_id;
    return 0;
  end if;
  insert into public.forum_markups (teacher_id, item_type, item_id, value, reason)
  values (auth.uid(), p_type, p_id, p_value, left(coalesce(p_reason, ''), 500))
  on conflict (teacher_id, item_type, item_id) do update set value = excluded.value, reason = excluded.reason, created_at = now();
  return p_value;
end;
$$;

-- FD-9: pin, lock, accept an answer, resolve
create or replace function public.forum_moderate(p_post uuid, p_action text, p_reply uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare p public.forum_posts;
begin
  select * into p from public.forum_posts where id = p_post;
  perform public.forum_require(p);
  if not (case when p.channel = 'FACULTY' then public.is_admin() else public.is_course_teacher(p.course_id) end) then
    raise exception 'Only the course teacher can moderate.';
  end if;
  if p_action = 'pin' then update public.forum_posts set pinned = true where id = p.id;
  elsif p_action = 'unpin' then update public.forum_posts set pinned = false where id = p.id;
  elsif p_action = 'lock' then update public.forum_posts set locked = true where id = p.id;
  elsif p_action = 'unlock' then update public.forum_posts set locked = false where id = p.id;
  elsif p_action = 'resolve' then update public.forum_posts set status = 'resolved' where id = p.id;
  elsif p_action = 'reopen' then update public.forum_posts set status = 'open' where id = p.id;
  elsif p_action = 'accept' then
    if not exists (select 1 from public.forum_replies where id = p_reply and post_id = p.id) then raise exception 'That reply is not in this thread.'; end if;
    update public.forum_posts set accepted_reply_id = p_reply, status = 'resolved' where id = p.id;
  elsif p_action = 'unaccept' then update public.forum_posts set accepted_reply_id = null where id = p.id;
  else raise exception 'Unknown action.';
  end if;
end;
$$;

-- FD-10: report to the course teacher
create or replace function public.forum_report(p_type text, p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare p public.forum_posts := public.forum_post_of(p_type, p_id);
begin
  perform public.forum_require(p);
  if p.channel = 'FACULTY' then raise exception 'Reports are for course and group posts.'; end if;
  insert into public.forum_reports (item_type, item_id, post_id, reporter_id, reason)
  values (p_type, p_id, p.id, auth.uid(), left(coalesce(p_reason, ''), 1000))
  on conflict (item_type, item_id, reporter_id) do update set reason = excluded.reason, created_at = now();
end;
$$;

create or replace function public.forum_reports_for(p_course uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_course_teacher(p_course) then raise exception 'Only the course teacher sees reports.'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'itemType', r.item_type, 'itemId', r.item_id, 'postId', r.post_id, 'postTitle', p.title, 'reason', r.reason, 'createdAt', r.created_at,
      'excerpt', case when r.item_type = 'post' then left(p.content, 160) else (select left(x.content, 160) from public.forum_replies x where x.id = r.item_id) end
    ) order by r.created_at desc)
    from public.forum_reports r join public.forum_posts p on p.id = r.post_id where p.course_id = p_course), '[]'::jsonb);
end;
$$;

-- FD-17: unanswered student posts and the oldest wait, for the course dashboard
create or replace function public.forum_course_stats(p_course uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_course_teacher(p_course) then raise exception 'Only the course teacher sees forum statistics.'; end if;
  return (
    select jsonb_build_object('unanswered', count(*), 'oldest', min(p.created_at))
    from public.forum_posts p
    where p.course_id = p_course and p.author_role = 'student' and p.status = 'open'
      and not exists (select 1 from public.forum_replies r where r.post_id = p.id and r.author_role = 'teacher')
  );
end;
$$;

-- FD-18: archive of a course forum for the teacher
create or replace function public.forum_archive(p_course uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_course_teacher(p_course) then raise exception 'Only the course teacher can download the archive.'; end if;
  return jsonb_build_object(
    'posts', coalesce((select jsonb_agg(to_jsonb(p) order by p.created_at) from public.forum_posts p where p.course_id = p_course), '[]'::jsonb),
    'replies', coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at) from public.forum_replies r join public.forum_posts p on p.id = r.post_id where p.course_id = p_course), '[]'::jsonb),
    'reactions', coalesce((select jsonb_agg(jsonb_build_object('itemType', x.item_type, 'itemId', x.item_id, 'value', x.value, 'at', x.created_at))
      from public.forum_reactions x where x.item_id in (select id from public.forum_posts where course_id = p_course
        union select r.id from public.forum_replies r join public.forum_posts p on p.id = r.post_id where p.course_id = p_course)), '[]'::jsonb),
    'markups', coalesce((select jsonb_agg(jsonb_build_object('itemType', m.item_type, 'itemId', m.item_id, 'value', m.value, 'reason', m.reason, 'at', m.created_at))
      from public.forum_markups m where m.item_id in (select id from public.forum_posts where course_id = p_course
        union select r.id from public.forum_replies r join public.forum_posts p on p.id = r.post_id where p.course_id = p_course)), '[]'::jsonb)
  );
end;
$$;

-- Admins choose faculty for SELECTED_FACULTY posts
create or replace function public.forum_faculty()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Only admins can list faculty.'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', coalesce(nullif(full_name, ''), email)) order by full_name)
    from public.profiles where role in ('teacher', 'dept_admin', 'nba_coordinator', 'institute_admin') and id <> auth.uid()), '[]'::jsonb);
end;
$$;

-- FD-4/FD-5: attachments (app storage). The author attaches files already uploaded to the post's folder.
create or replace function public.forum_attach(p_type text, p_id uuid, p_file jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare p public.forum_posts := public.forum_post_of(p_type, p_id); v_author uuid; v_list jsonb;
begin
  perform public.forum_require(p);
  if p_type = 'post' then v_author := p.author_id; v_list := p.attachments;
  else select author_id, attachments into v_author, v_list from public.forum_replies where id = p_id; end if;
  if v_author <> auth.uid() then raise exception 'Only the author can add attachments.'; end if;
  if jsonb_array_length(v_list) >= 5 then raise exception 'At most 5 attachments.'; end if;
  if coalesce((p_file->>'size')::bigint, 0) > 5242880 then raise exception 'Attachments can be up to 5 MB.'; end if;
  if split_part(p_file->>'path', '/', 1) <> p.id::text then raise exception 'The file is not in this post''s folder.'; end if;
  v_list := v_list || jsonb_build_array(jsonb_build_object(
    'name', left(p_file->>'name', 200), 'size', (p_file->>'size')::bigint, 'type', left(p_file->>'type', 100),
    'path', p_file->>'path', 'hostedOn', 'APP_STORAGE'));
  if p_type = 'post' then update public.forum_posts set attachments = v_list where id = p_id;
  else update public.forum_replies set attachments = v_list where id = p_id; end if;
end;
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'forum_list(text, uuid, uuid)', 'forum_thread(uuid)', 'forum_mark_read(text)',
    'forum_create_post(text, text, uuid, uuid, text, text, boolean, uuid[])', 'forum_reply(uuid, text)',
    'forum_edit(text, uuid, text, text)', 'forum_delete(text, uuid)', 'forum_react(text, uuid, text)',
    'forum_markup(text, uuid, integer, text)', 'forum_moderate(uuid, text, uuid)', 'forum_report(text, uuid, text)',
    'forum_reports_for(uuid)', 'forum_course_stats(uuid)', 'forum_archive(uuid)', 'forum_faculty()',
    'forum_attach(text, uuid, jsonb)'
  ] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- Storage for attachments: private bucket, 5 MB per file, a folder per post; access follows the guard.
insert into storage.buckets (id, name, public, file_size_limit)
values ('forum', 'forum', false, 5242880)
on conflict (id) do update set public = false, file_size_limit = 5242880;

create or replace function public.forum_can_access_folder(p_name text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select public.forum_can_access(p) from public.forum_posts p where p.id = public.try_uuid(split_part(p_name, '/', 1))), false);
$$;

drop policy if exists "forum_files_read" on storage.objects;
create policy "forum_files_read" on storage.objects
  for select to authenticated using (bucket_id = 'forum' and public.forum_can_access_folder(name));
drop policy if exists "forum_files_upload" on storage.objects;
create policy "forum_files_upload" on storage.objects
  for insert to authenticated with check (bucket_id = 'forum' and public.forum_can_access_folder(name));
