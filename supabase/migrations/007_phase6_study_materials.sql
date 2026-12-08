-- The Teaching Studio – HITK Pilot Edition
-- Phase 6: Study Materials (3.19). Safe to run more than once.
-- Files live in a private Supabase Storage bucket (free tier), path <course>/<material>/v<n>-<name>.
-- Teachers manage their own courses; students see only visible items of courses they are enrolled in.

-- 1. Extra topics for materials (SM-1)
create table if not exists public.material_topics (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  title text not null check (length(title) between 1 and 200),
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

-- 2. Materials (SM-2, SM-3, SM-9 to SM-11)
create table if not exists public.materials (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  kind text not null check (kind in ('file', 'link', 'note')),
  title text not null check (length(title) between 1 and 300),
  topic_ids text[] not null default '{}',
  url text check (url is null or (url ~* '^https?://' and length(url) <= 2000)),
  note_text text check (note_text is null or length(note_text) <= 100000),
  versions jsonb not null default '[]'::jsonb,
  current_version integer not null default 0,
  visibility text not null default 'hidden' check (visibility in ('hidden', 'visible', 'scheduled')),
  visible_from timestamptz,
  allow_download boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  check (visibility <> 'scheduled' or visible_from is not null),
  check ((kind = 'link') = (url is not null))
);
create index if not exists materials_course on public.materials (course_id);

-- 3. Extracted text per version (SM-7): teacher and admins only
create table if not exists public.material_texts (
  material_id uuid not null references public.materials(id) on delete cascade,
  version integer not null,
  pages jsonb not null default '[]'::jsonb check (octet_length(pages::text) <= 2000000),
  primary key (material_id, version)
);

-- 4. Who opened what (SM-14, SM-18 "New")
create table if not exists public.material_views (
  material_id uuid not null references public.materials(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  first_opened_at timestamptz not null default now(),
  last_opened_at timestamptz not null default now(),
  open_count integer not null default 1,
  primary key (material_id, student_id)
);

-- Visible to students now (SM-10)
create or replace function public.material_is_visible(p_material uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.materials m
    where m.id = p_material
      and (m.visibility = 'visible' or (m.visibility = 'scheduled' and m.visible_from <= now()))
  );
$$;

create or replace function public.material_course(p_material uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select course_id from public.materials where id = p_material;
$$;

create or replace function public.try_uuid(p text)
returns uuid language plpgsql immutable as $$
begin
  return p::uuid;
exception when others then
  return null;
end;
$$;

alter table public.material_topics enable row level security;
alter table public.materials enable row level security;
alter table public.material_texts enable row level security;
alter table public.material_views enable row level security;

drop policy if exists "material_topics_teacher_all" on public.material_topics;
create policy "material_topics_teacher_all" on public.material_topics
  for all using (public.is_course_teacher(course_id)) with check (public.is_course_teacher(course_id));
drop policy if exists "material_topics_read" on public.material_topics;
create policy "material_topics_read" on public.material_topics
  for select using (public.is_course_student(course_id) or public.is_admin());

drop policy if exists "materials_teacher_all" on public.materials;
create policy "materials_teacher_all" on public.materials
  for all using (public.is_course_teacher(course_id)) with check (public.is_course_teacher(course_id));
drop policy if exists "materials_admin_select" on public.materials;
create policy "materials_admin_select" on public.materials
  for select using (public.is_admin());
drop policy if exists "materials_student_visible_select" on public.materials;
create policy "materials_student_visible_select" on public.materials
  for select using (public.is_course_student(course_id) and public.material_is_visible(id));

drop policy if exists "material_texts_teacher_all" on public.material_texts;
create policy "material_texts_teacher_all" on public.material_texts
  for all using (public.is_course_teacher(public.material_course(material_id)))
  with check (public.is_course_teacher(public.material_course(material_id)));
drop policy if exists "material_texts_admin_select" on public.material_texts;
create policy "material_texts_admin_select" on public.material_texts
  for select using (public.is_admin());

-- Views: teachers and admins read; students read their own; writes only through material_open().
drop policy if exists "material_views_teacher_select" on public.material_views;
create policy "material_views_teacher_select" on public.material_views
  for select using (public.is_course_teacher(public.material_course(material_id)) or public.is_admin());
drop policy if exists "material_views_student_own_select" on public.material_views;
create policy "material_views_student_own_select" on public.material_views
  for select using (public.is_my_student_record(student_id));

-- A student opens an item: checks enrolment and visibility, records the view (SM-14).
create or replace function public.material_open(p_material uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_student uuid;
begin
  select s.id into v_student
  from public.materials m
  join public.course_enrollments ce on ce.course_id = m.course_id
  join public.students s on s.id = ce.student_id and s.user_id = auth.uid()
  where m.id = p_material
  limit 1;
  if v_student is null or not public.material_is_visible(p_material) then
    raise exception 'This material is not available to you.';
  end if;
  insert into public.material_views (material_id, student_id) values (p_material, v_student)
  on conflict (material_id, student_id)
  do update set last_opened_at = now(), open_count = public.material_views.open_count + 1;
end;
$$;

-- Everything a student needs for one course's materials page (SM-18), in one call.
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
      select jsonb_agg(jsonb_build_object('id', t.id, 'module', t.module_name, 'title', t.title, 'taughtOn', t.actual_date) order by t.sort_order)
      from public.topics t where t.course_id = p_course), '[]'::jsonb),
    'extraTopics', coalesce((
      select jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title) order by t.sort_order)
      from public.material_topics t where t.course_id = p_course), '[]'::jsonb),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.id, 'kind', m.kind, 'title', m.title, 'topicIds', m.topic_ids, 'url', m.url, 'noteText', m.note_text,
        'allowDownload', m.allow_download, 'sortOrder', m.sort_order,
        'file', (select v from jsonb_array_elements(m.versions) v where (v->>'version')::int = m.current_version limit 1),
        'opened', exists (select 1 from public.material_views w where w.material_id = m.id and w.student_id = v_student)
      ) order by m.sort_order, m.created_at)
      from public.materials m
      where m.course_id = p_course and public.material_is_visible(m.id)), '[]'::jsonb)
  );
end;
$$;

grant execute on function public.material_open(uuid) to authenticated;
grant execute on function public.my_course_materials(uuid) to authenticated;
revoke execute on function public.material_open(uuid) from anon;
revoke execute on function public.my_course_materials(uuid) from anon;

grant select, insert, update, delete on public.material_topics, public.materials, public.material_texts to authenticated;
grant select on public.material_views to authenticated;
revoke all on public.material_topics, public.materials, public.material_texts, public.material_views from anon;

-- 5. Storage bucket (private, 50 MB per file, SM-4) and its policies.
insert into storage.buckets (id, name, public, file_size_limit)
values ('materials', 'materials', false, 52428800)
on conflict (id) do update set public = false, file_size_limit = 52428800;

-- Whether a student may read a stored file: it must be the current version of a visible item
-- of a course the student is enrolled in.
create or replace function public.can_read_material_object(p_name text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.materials m
    where m.id = public.try_uuid(split_part(p_name, '/', 2))
      and m.course_id = public.try_uuid(split_part(p_name, '/', 1))
      and public.is_course_student(m.course_id)
      and public.material_is_visible(m.id)
      and exists (
        select 1 from jsonb_array_elements(m.versions) v
        where v->>'storagePath' = p_name and (v->>'version')::int = m.current_version
      )
  );
$$;

drop policy if exists "materials_files_teacher_all" on storage.objects;
create policy "materials_files_teacher_all" on storage.objects
  for all to authenticated
  using (bucket_id = 'materials' and public.is_course_teacher(public.try_uuid(split_part(name, '/', 1))))
  with check (bucket_id = 'materials' and public.is_course_teacher(public.try_uuid(split_part(name, '/', 1))));

drop policy if exists "materials_files_student_select" on storage.objects;
create policy "materials_files_student_select" on storage.objects
  for select to authenticated
  using (bucket_id = 'materials' and public.can_read_material_object(name));

drop policy if exists "materials_files_admin_select" on storage.objects;
create policy "materials_files_admin_select" on storage.objects
  for select to authenticated
  using (bucket_id = 'materials' and public.is_admin());
