-- EduLoom
-- Migration 025: the "account" function limits wrong current-password tries and password resets, using the
-- same request log as student registration. Safe to run more than once.
alter table public.student_access_log drop constraint if exists student_access_log_kind_check;
alter table public.student_access_log add constraint student_access_log_kind_check check (kind in ('email', 'rolls', 'password', 'reset'));
