-- EduLoom
-- Migration 016: tests can go to the Trash too (deleted with one click, restorable for 7 days).
-- Safe to run again.

alter table public.trash_items drop constraint if exists trash_items_kind_check;
alter table public.trash_items add constraint trash_items_kind_check check (kind in (
  'attendance_day', 'topic', 'all_topics', 'program_outcome', 'attainment_action', 'rubric', 'material', 'material_topic', 'test'
));
