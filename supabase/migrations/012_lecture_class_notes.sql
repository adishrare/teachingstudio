-- EduLoom
-- Migration 012: lecture recordings, transcripts and AI class notes (CA-19, CA-20, SM-19 to SM-32).
-- Safe to run more than once. Used by the Edge Function "class-notes", which works with the
-- teacher's own token, so these rules decide what it can read and write.

-- 1. A recorded lecture: one per class, split into ~10-minute audio segments (5.1, Speech to text).
create table if not exists public.lecture_recordings (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  teacher_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  lecture_date date not null default current_date,
  title text not null default '' check (length(title) <= 200),
  topic_ids text[] not null default '{}' check (cardinality(topic_ids) <= 30),
  -- 'auto' lets Whisper detect the language of each segment; mixed Bengali–English stays on 'auto'.
  language text not null default 'auto' check (language in ('auto', 'en', 'bn', 'hi')),
  source text not null default 'recorded' check (source in ('recorded', 'uploaded')),
  created_at timestamptz not null default now()
);
create index if not exists lecture_recordings_course on public.lecture_recordings (course_id, lecture_date desc);

create table if not exists public.lecture_segments (
  recording_id uuid not null references public.lecture_recordings(id) on delete cascade,
  idx integer not null check (idx between 0 and 59),
  storage_path text check (storage_path is null or length(storage_path) <= 300),
  mime text not null default 'audio/webm' check (length(mime) <= 60),
  bytes integer not null default 0 check (bytes between 0 and 26214400),
  -- Where this segment starts in the lecture, so transcript times are lecture times.
  offset_s numeric not null default 0 check (offset_s >= 0),
  duration_s numeric not null default 0 check (duration_s >= 0),
  -- [{ "s": start, "e": end, "t": text, "u": 1 when unclear }], times in lecture seconds.
  transcript jsonb check (transcript is null or octet_length(transcript::text) <= 600000),
  detected_language text check (detected_language is null or length(detected_language) <= 20),
  transcribed_at timestamptz,
  edited boolean not null default false,
  primary key (recording_id, idx)
);

-- 2. Class notes: the AI draft and the teacher's approved version are both kept (SM-30).
create table if not exists public.class_notes (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  recording_id uuid references public.lecture_recordings(id) on delete set null,
  topic_ids text[] not null default '{}' check (cardinality(topic_ids) <= 30),
  material_ids uuid[] not null default '{}' check (cardinality(material_ids) <= 20),
  instruction text not null default '' check (length(instruction) <= 1000),
  draft_md text not null check (length(draft_md) <= 100000),
  approved_md text check (approved_md is null or length(approved_md) <= 100000),
  status text not null default 'draft' check (status in ('draft', 'approved')),
  model text not null default '' check (length(model) <= 80),
  -- The study-material item the approved note was published as (SM-31).
  material_item_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  approved_at timestamptz
);
create index if not exists class_notes_course on public.class_notes (course_id, created_at desc);

-- 3. The teacher's teaching-style card (SM-24 to SM-26): one per teacher, used in every note.
create table if not exists public.teaching_styles (
  teacher_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  card text not null default '' check (length(card) <= 4000),
  prefs jsonb not null default '{}'::jsonb check (octet_length(prefs::text) <= 4000),
  updated_at timestamptz not null default now()
);

create or replace function public.recording_course(p_recording uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select course_id from public.lecture_recordings where id = p_recording;
$$;

alter table public.lecture_recordings enable row level security;
alter table public.lecture_segments enable row level security;
alter table public.class_notes enable row level security;
alter table public.teaching_styles enable row level security;

-- Only the course's teacher. Students see a note only once it is published as study material.
drop policy if exists "lecture_recordings_teacher_all" on public.lecture_recordings;
create policy "lecture_recordings_teacher_all" on public.lecture_recordings
  for all using (public.is_course_teacher(course_id)) with check (public.is_course_teacher(course_id));

drop policy if exists "lecture_segments_teacher_all" on public.lecture_segments;
create policy "lecture_segments_teacher_all" on public.lecture_segments
  for all using (public.is_course_teacher(public.recording_course(recording_id)))
  with check (public.is_course_teacher(public.recording_course(recording_id)));

drop policy if exists "class_notes_teacher_all" on public.class_notes;
create policy "class_notes_teacher_all" on public.class_notes
  for all using (public.is_course_teacher(course_id)) with check (public.is_course_teacher(course_id));

drop policy if exists "teaching_styles_own" on public.teaching_styles;
create policy "teaching_styles_own" on public.teaching_styles
  for all using (teacher_id = auth.uid()) with check (teacher_id = auth.uid());

revoke all on public.lecture_recordings, public.lecture_segments, public.class_notes, public.teaching_styles from anon;

-- 4. The usage meter learns the new tasks, and counts audio seconds for Whisper (AI-2).
alter table public.ai_usage drop constraint if exists ai_usage_task_check;
alter table public.ai_usage add constraint ai_usage_task_check
  check (task in ('notes', 'questions', 'repair', 'transcribe', 'classnote', 'style'));
alter table public.ai_usage add column if not exists audio_seconds integer not null default 0 check (audio_seconds >= 0);

-- 5. Audio bucket: private, 25 MB per file (Groq's free-tier upload limit), audio only.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('lectures', 'lectures', false, 26214400, array['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-m4a', 'audio/m4a', 'audio/aac', 'audio/flac'])
on conflict (id) do update set public = false, file_size_limit = 26214400,
  allowed_mime_types = excluded.allowed_mime_types;

-- Path: <course id>/<recording id>/<segment>.<ext>. Only the course's teacher reads or writes.
drop policy if exists "lectures_audio_teacher_all" on storage.objects;
create policy "lectures_audio_teacher_all" on storage.objects
  for all to authenticated
  using (bucket_id = 'lectures' and public.is_course_teacher(public.try_uuid(split_part(name, '/', 1))))
  with check (bucket_id = 'lectures' and public.is_course_teacher(public.try_uuid(split_part(name, '/', 1))));
