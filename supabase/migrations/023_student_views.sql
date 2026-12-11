-- EduLoom
-- Migration 023: what a student sees of their own course data.
-- Tests (own marks plus class figures), attendance (own rows and the remarks made visible),
-- live assessments in the student's courses, and a small profile (phone, parent email).
-- Every function checks that the caller is an enrolled student of the course. Class figures are
-- aggregates only, and are withheld while fewer than 3 students have marks.

-- 1. Own test results ------------------------------------------------------------------------------
create or replace function public.my_test_results(p_course uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_student uuid;
begin
  v_student := public.my_student_in_course(p_course);
  if v_student is null then return '[]'::jsonb; end if;
  return coalesce((
    with totals as (
      select m.test_id, m.student_id, sum(m.marks_obtained) as total
      from public.test_marks m
      join public.tests t on t.id = m.test_id
      where t.course_id = p_course
      group by m.test_id, m.student_id
    ), stats as (
      select test_id, count(*) as n, avg(total) as mean,
        percentile_cont(0.25) within group (order by total) as p25,
        percentile_cont(0.5) within group (order by total) as p50,
        percentile_cont(0.75) within group (order by total) as p75
      from totals group by test_id
    )
    select jsonb_agg(jsonb_build_object(
      'testId', t.id, 'name', t.name, 'date', t.test_date, 'fullMarks', t.full_marks,
      'obtained', (select x.total from totals x where x.test_id = t.id and x.student_id = v_student),
      'n', coalesce(s.n, 0),
      'mean', case when coalesce(s.n, 0) >= 3 then round(s.mean, 2) end,
      'p25', case when coalesce(s.n, 0) >= 3 then round(s.p25::numeric, 2) end,
      'p50', case when coalesce(s.n, 0) >= 3 then round(s.p50::numeric, 2) end,
      'p75', case when coalesce(s.n, 0) >= 3 then round(s.p75::numeric, 2) end
    ) order by t.test_date desc, t.created_at desc)
    from public.tests t
    left join stats s on s.test_id = t.id
    where t.course_id = p_course
  ), '[]'::jsonb);
end;
$$;

-- 2. Own attendance --------------------------------------------------------------------------------
-- Only classes where the student has a row are listed (a lab batch the student is not in is left out).
-- A remark appears only when the teacher made it visible, or when the app wrote it ("system").
create or replace function public.my_attendance(p_course uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_student uuid;
begin
  v_student := public.my_student_in_course(p_course);
  if v_student is null then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'sessionId', s.id, 'date', s.session_date, 'time', s.session_time, 'present', e.present,
      'remark', case when e.remark_visible_to_student or e.remark_source = 'system' then nullif(e.remark, '') end,
      'system', e.remark_source = 'system'
    ) order by s.session_date, s.session_time)
    from public.attendance_sessions s
    join public.attendance_entries e on e.session_id = s.id and e.student_id = v_student
    where s.course_id = p_course
  ), '[]'::jsonb);
end;
$$;

-- 3. Live or upcoming Continuous Assessment in my courses -------------------------------------------
create or replace function public.my_live_assessments()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'sessionId', cs.id, 'courseId', cs.course_id, 'code', c.code, 'name', c.name, 'state', cs.state
  ) order by cs.created_at desc), '[]'::jsonb)
  from public.ca_sessions cs
  join public.courses c on c.id = cs.course_id
  where cs.state in ('approved', 'lecture_running', 'waiting_room', 'question_open', 'question_closed', 'paused')
    and public.my_student_in_course(cs.course_id) is not null;
$$;

-- 4. Student profile: phone and parent email, editable by the student -----------------------------
create table if not exists public.student_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  phone text not null default '' check (char_length(phone) <= 20),
  parent_email text not null default '' check (char_length(parent_email) <= 200),
  updated_at timestamptz not null default now()
);
alter table public.student_profiles enable row level security;
drop policy if exists student_profiles_own on public.student_profiles;
create policy student_profiles_own on public.student_profiles
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

grant execute on function public.my_test_results(uuid) to authenticated;
grant execute on function public.my_attendance(uuid) to authenticated;
grant execute on function public.my_live_assessments() to authenticated;
revoke execute on function public.my_test_results(uuid) from anon, public;
revoke execute on function public.my_attendance(uuid) from anon, public;
revoke execute on function public.my_live_assessments() from anon, public;
