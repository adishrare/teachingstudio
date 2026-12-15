-- EduLoom / Wingfold Edu
-- Migration 043: the usage meter accepts the assignment AI tasks (Edge Function "assignment-ai").
-- Safe to run more than once.
alter table public.ai_usage drop constraint if exists ai_usage_task_check;
alter table public.ai_usage add constraint ai_usage_task_check
  check (task in ('notes', 'questions', 'repair', 'transcribe', 'classnote', 'style', 'mastery',
                  'asg_generate', 'asg_model', 'asg_marks'));
