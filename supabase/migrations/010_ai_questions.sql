-- The Teaching Studio – HITK Pilot Edition
-- Migration 010: AI questions for Continuous Assessment from Study Materials (3.15.4, 3.15.5, SM-8, AI-2).
-- Safe to run more than once. Used by the Edge Function "ca-questions", which works with the
-- teacher's own token, so these rules decide what it can read and write.

-- 1. Topic notes: written once per topic from its material, reused until the material changes.
create table if not exists public.topic_notes (
  course_id uuid not null references public.courses(id) on delete cascade,
  topic_id text not null check (length(topic_id) between 1 and 64),
  source_key text not null check (length(source_key) <= 64),
  notes text not null check (length(notes) <= 20000),
  edited boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (course_id, topic_id)
);

-- 2. Result cache: an identical request is answered without calling the AI.
create table if not exists public.ai_result_cache (
  key text primary key check (length(key) <= 120),
  course_id uuid not null references public.courses(id) on delete cascade,
  task text not null check (task in ('questions')),
  result jsonb not null,
  created_at timestamptz not null default now()
);
create index if not exists ai_result_cache_course on public.ai_result_cache (course_id);

-- 3. Usage meter (AI-2, FL-9): one row per AI call or cache hit. Token counts only, never content.
create table if not exists public.ai_usage (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  course_id uuid references public.courses(id) on delete set null,
  task text not null check (task in ('notes', 'questions', 'repair')),
  provider text not null check (provider in ('gemini', 'groq', 'cache')),
  model text not null default '' check (length(model) <= 80),
  input_tokens integer not null default 0 check (input_tokens >= 0),
  cached_tokens integer not null default 0 check (cached_tokens >= 0),
  output_tokens integer not null default 0 check (output_tokens >= 0),
  cache_hit boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists ai_usage_day on public.ai_usage (created_at);
create index if not exists ai_usage_user on public.ai_usage (user_id, created_at);

alter table public.topic_notes enable row level security;
alter table public.ai_result_cache enable row level security;
alter table public.ai_usage enable row level security;

-- Only the course's teacher: students never see notes or cached questions (CA-11, CA-13).
drop policy if exists "topic_notes_teacher_all" on public.topic_notes;
create policy "topic_notes_teacher_all" on public.topic_notes
  for all using (public.is_course_teacher(course_id)) with check (public.is_course_teacher(course_id));

drop policy if exists "ai_result_cache_teacher_all" on public.ai_result_cache;
create policy "ai_result_cache_teacher_all" on public.ai_result_cache
  for all using (public.is_course_teacher(course_id)) with check (public.is_course_teacher(course_id));

-- Teachers add and read their own usage; the institute admin reads all of it (FL-9). No edits.
drop policy if exists "ai_usage_insert_own" on public.ai_usage;
create policy "ai_usage_insert_own" on public.ai_usage
  for insert with check (user_id = auth.uid() and (course_id is null or public.is_course_teacher(course_id)));
drop policy if exists "ai_usage_select_own_or_admin" on public.ai_usage;
create policy "ai_usage_select_own_or_admin" on public.ai_usage
  for select using (user_id = auth.uid() or public.is_institute_admin());

revoke all on public.topic_notes, public.ai_result_cache, public.ai_usage from anon;
revoke update, delete on public.ai_usage from authenticated;
