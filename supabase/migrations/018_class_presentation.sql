-- EduLoom
-- Migration 018: presenting a lecture from the app (CA-16 to CA-21, SM-22).
-- Safe to run more than once. A lecture started with "Start presentation" remembers which file was
-- presented, when the class started and ended, and the time of every slide change, so the class note
-- knows which slide was on the screen while the teacher spoke.

alter table public.lecture_recordings add column if not exists material_id uuid;
alter table public.lecture_recordings add column if not exists started_at timestamptz;
alter table public.lecture_recordings add column if not exists ended_at timestamptz;
-- [{ "t": seconds from the start of the recording, "page": 1-based slide number }]
alter table public.lecture_recordings add column if not exists slide_log jsonb;
alter table public.lecture_recordings drop constraint if exists lecture_recordings_slide_log_size;
alter table public.lecture_recordings add constraint lecture_recordings_slide_log_size
  check (slide_log is null or (jsonb_typeof(slide_log) = 'array' and octet_length(slide_log::text) <= 200000));
