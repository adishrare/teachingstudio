-- 049: question paper formats and generated papers (DPR 3.24.1).
-- Each is one JSON document owned by the course's teacher. The AI usage meter learns two new tasks.

create table if not exists public.qp_templates (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  data jsonb not null default '{}'::jsonb check (pg_column_size(data) <= 200000),
  updated_at timestamptz not null default now()
);
create table if not exists public.question_papers (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  data jsonb not null default '{}'::jsonb check (pg_column_size(data) <= 400000),
  updated_at timestamptz not null default now()
);
create index if not exists qp_templates_course_idx on public.qp_templates (course_id);
create index if not exists question_papers_course_idx on public.question_papers (course_id);

alter table public.qp_templates enable row level security;
alter table public.question_papers enable row level security;

drop policy if exists "qp_templates_teacher_all" on public.qp_templates;
create policy "qp_templates_teacher_all" on public.qp_templates
  for all using (public.is_course_teacher(course_id)) with check (public.is_course_teacher(course_id));
drop policy if exists "question_papers_teacher_all" on public.question_papers;
create policy "question_papers_teacher_all" on public.question_papers
  for all using (public.is_course_teacher(course_id)) with check (public.is_course_teacher(course_id));
drop policy if exists "question_papers_admin_select" on public.question_papers;
create policy "question_papers_admin_select" on public.question_papers
  for select using (public.is_admin());

grant select, insert, update, delete on public.qp_templates, public.question_papers to authenticated;
revoke all on public.qp_templates, public.question_papers from anon;

alter table public.ai_usage drop constraint if exists ai_usage_task_check;
alter table public.ai_usage add constraint ai_usage_task_check
  check (task in ('notes', 'questions', 'repair', 'transcribe', 'classnote', 'style', 'mastery',
                  'asg_generate', 'asg_model', 'asg_marks', 'asg_remedy', 'qp_template', 'qp_paper'));
