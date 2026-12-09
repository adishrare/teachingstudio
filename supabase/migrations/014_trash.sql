-- EduLoom
-- Migration 014: Trash. Items deleted without the two-step confirmation (an attendance day, a topic,
-- a rubric, a study material…) are kept here for 7 days so the teacher can restore them; then they are
-- removed for good. Safe to run again.

create table if not exists public.trash_items (
  id uuid primary key,
  course_id uuid not null references public.courses(id) on delete cascade,
  kind text not null check (kind in (
    'attendance_day', 'topic', 'all_topics', 'program_outcome', 'attainment_action', 'rubric', 'material', 'material_topic'
  )),
  label text not null check (length(label) <= 300),
  deleted_at timestamptz not null default now(),
  -- The deleted records exactly as they were, by collection; restored by the app.
  records jsonb not null default '{}'::jsonb check (jsonb_typeof(records) = 'object'),
  links jsonb,
  -- Storage paths of files kept until the item is removed for good.
  files text[] not null default '{}' check (cardinality(files) <= 200),
  created_at timestamptz not null default now()
);
create index if not exists trash_items_course on public.trash_items (course_id);
create index if not exists trash_items_deleted_at on public.trash_items (deleted_at);

alter table public.trash_items enable row level security;

-- Only the course's teacher: students never see deleted items.
drop policy if exists "trash_items_teacher_all" on public.trash_items;
create policy "trash_items_teacher_all" on public.trash_items
  for all using (public.is_course_teacher(course_id)) with check (public.is_course_teacher(course_id));

-- Remove items older than 7 days. Items that still hold files are left for the app, which deletes the
-- files from storage first (the next time the teacher opens it); the rest are removed here.
create or replace function public.purge_trash() returns integer
language sql security definer set search_path = public as $$
  with gone as (
    delete from public.trash_items
    where deleted_at < now() - interval '7 days' and cardinality(files) = 0
    returning 1
  )
  select count(*)::integer from gone;
$$;
revoke all on function public.purge_trash() from public, anon, authenticated;

-- Run it daily at 02:15 IST (20:45 UTC) where pg_cron is available (Supabase: yes; local test databases: no).
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    if exists (select 1 from cron.job where jobname = 'eduloom-purge-trash') then
      perform cron.unschedule('eduloom-purge-trash');
    end if;
    perform cron.schedule('eduloom-purge-trash', '45 20 * * *', 'select public.purge_trash()');
  end if;
end $$;
