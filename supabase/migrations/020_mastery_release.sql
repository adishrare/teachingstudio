-- EduLoom
-- Migration 020: a Mastery check is written when the teacher asks for it and goes live only when
-- the teacher releases it ("draft" -> "ready"). Students see a notice on their dashboard.
-- Safe to run more than once.

alter table public.mastery_sets drop constraint if exists mastery_sets_status_check;
alter table public.mastery_sets add constraint mastery_sets_status_check
  check (status in ('generating', 'draft', 'ready', 'failed', 'off'));
alter table public.mastery_sets add column if not exists released_at timestamptz;
-- Checks that were already live stay live.
update public.mastery_sets set released_at = coalesce(released_at, updated_at) where status = 'ready' and released_at is null;

-- The checks a student has been asked to take and has not finished, over all of their courses.
create or replace function public.my_mastery_notices()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'setId', s.id, 'title', s.title, 'courseId', c.id, 'courseCode', c.code, 'courseName', c.name,
    'releasedAt', s.released_at, 'status', coalesce(a.status, 'not_started'), 'round', coalesce(a.round, 0),
    'correctCount', coalesce(a.correct_count, 0), 'total', coalesce(jsonb_array_length(a.slots), 20)
  ) order by s.released_at desc), '[]'::jsonb)
  from public.students st
  join public.course_enrollments ce on ce.student_id = st.id
  join public.mastery_sets s on s.course_id = ce.course_id and s.status = 'ready'
  join public.courses c on c.id = s.course_id
  left join public.mastery_attempts a on a.set_id = s.id and a.student_id = st.id
  where st.user_id = auth.uid() and coalesce(a.status, 'not_started') in ('not_started', 'in_progress');
$$;
grant execute on function public.my_mastery_notices() to authenticated;
revoke execute on function public.my_mastery_notices() from anon;
