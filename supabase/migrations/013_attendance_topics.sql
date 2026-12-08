-- EduLoom
-- Migration 013: the topics taught in each class, chosen when the teacher adds the attendance column
-- (3.11, 3.12). The lesson plan reads them to fill each lecture hour's actual date. Safe to run again.

alter table public.attendance_sessions add column if not exists topic_ids text[] not null default '{}';
alter table public.attendance_sessions drop constraint if exists attendance_sessions_topic_ids_max;
alter table public.attendance_sessions add constraint attendance_sessions_topic_ids_max check (cardinality(topic_ids) <= 12);
