-- EduLoom / Wingfold Edu
-- Migration 045: (1) comments on highlighted parts of an answer (AS-26); (2) the usage meter accepts the
-- remedy task. Safe to run more than once. Run after 044.

-- 1. Highlights: [{"s": start, "e": end, "c": comment}], offsets into the student's answer text.
alter table public.assignment_evaluations add column if not exists highlights jsonb not null default '[]'::jsonb;
alter table public.assignment_evaluations drop constraint if exists assignment_evaluations_highlights_shape;
alter table public.assignment_evaluations add constraint assignment_evaluations_highlights_shape
  check (jsonb_typeof(highlights) = 'array' and jsonb_array_length(highlights) <= 40 and length(highlights::text) <= 20000);

-- 2. The student sees the highlights with the result, once results are published and the mark accepted.
create or replace function public.my_assignment_results(p_course uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_student uuid;
begin
  v_student := public.my_student_in_course(p_course);
  if v_student is null then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(x.j order by x.due desc nulls last) from (
      select a.due_at as due, jsonb_build_object(
        'id', a.id, 'title', a.title, 'dueAt', a.due_at,
        'questions', (
          select coalesce(jsonb_agg(jsonb_build_object(
            'id', q->>'id', 'prompt', q->>'prompt', 'maxMarks', coalesce((q->>'marks')::numeric, 0),
            'bloom', (q->>'bloomLevel')::int, 'co', co.code,
            'answer', coalesce(sub.answer_text, ''),
            'obtained', ev.marks, 'comment', coalesce(ev.comment, ''),
            'highlights', coalesce(ev.highlights, '[]'::jsonb)
          ) order by n), '[]'::jsonb)
          from jsonb_array_elements(a.questions_json) with ordinality as e(q, n)
          left join public.course_outcomes co on co.id::text = q->>'coId'
          left join public.assignment_submissions sub on sub.assignment_id = a.id and sub.question_id = q->>'id' and sub.student_id = v_student
          left join public.assignment_evaluations ev on ev.submission_id = sub.id and ev.accepted_at is not null
        ),
        'classMean', (
          select case when count(*) >= 3 then round(avg(t.total), 2) end from (
            select sub.student_id, sum(ev.marks) as total
            from public.assignment_submissions sub
            join public.assignment_evaluations ev on ev.submission_id = sub.id and ev.accepted_at is not null
            where sub.assignment_id = a.id group by sub.student_id
          ) t
        )
      ) as j
      from public.assignments a
      where a.course_id = p_course and a.state = 'results_published'
        and exists (
          select 1 from public.assignment_submissions sub
          join public.assignment_evaluations ev on ev.submission_id = sub.id and ev.accepted_at is not null
          where sub.assignment_id = a.id and sub.student_id = v_student
        )
    ) x
  ), '[]'::jsonb);
end;
$$;

-- 3. Usage meter
alter table public.ai_usage drop constraint if exists ai_usage_task_check;
alter table public.ai_usage add constraint ai_usage_task_check
  check (task in ('notes', 'questions', 'repair', 'transcribe', 'classnote', 'style', 'mastery',
                  'asg_generate', 'asg_model', 'asg_marks', 'asg_remedy'));
