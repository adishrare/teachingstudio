-- EduLoom
-- Migration 028: the course exit survey, answered by the students themselves (indirect attainment).
-- Each enrolled student rates how well they achieved every CO, 1 slight, 2 moderate, 3 fully. The teacher
-- opens and closes the survey and sees only the mean per CO and how many answered (means appear once at
-- least 3 students have answered); individual answers are never readable by anyone but the student.

create table if not exists public.course_exit_surveys (
  course_id uuid primary key references public.courses(id) on delete cascade,
  is_open boolean not null default false,
  opened_at timestamptz,
  closed_at timestamptz
);
create table if not exists public.course_exit_responses (
  course_id uuid not null references public.courses(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  ratings jsonb not null check (jsonb_typeof(ratings) = 'object' and octet_length(ratings::text) <= 2000),
  submitted_at timestamptz not null default now(),
  primary key (course_id, student_id)
);

alter table public.course_exit_surveys enable row level security;
alter table public.course_exit_responses enable row level security;
-- Only through the functions below.
drop policy if exists "exit_surveys_none" on public.course_exit_surveys;
create policy "exit_surveys_none" on public.course_exit_surveys for all to anon, authenticated using (false) with check (false);
drop policy if exists "exit_responses_none" on public.course_exit_responses;
create policy "exit_responses_none" on public.course_exit_responses for all to anon, authenticated using (false) with check (false);
revoke all on public.course_exit_surveys, public.course_exit_responses from anon, authenticated;

-- Teacher: open or close the survey.
create or replace function public.exit_survey_set_open(p_course uuid, p_open boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_course_teacher(p_course) then raise exception 'Only the course teacher can do this.'; end if;
  insert into public.course_exit_surveys (course_id, is_open, opened_at, closed_at)
  values (p_course, p_open, case when p_open then now() end, case when p_open then null else now() end)
  on conflict (course_id) do update set
    is_open = p_open,
    opened_at = case when p_open then now() else public.course_exit_surveys.opened_at end,
    closed_at = case when p_open then null else now() end;
end;
$$;

-- Teacher: how it stands, as aggregates only.
create or replace function public.exit_survey_summary(p_course uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_open boolean; v_enrolled int; v_resp int; v_means jsonb;
begin
  if not (public.is_course_teacher(p_course) or public.is_admin()) then raise exception 'Only the course teacher can do this.'; end if;
  select coalesce(s.is_open, false) into v_open from (select 1) x left join public.course_exit_surveys s on s.course_id = p_course;
  select count(*) into v_enrolled from public.course_enrollments where course_id = p_course;
  select count(*) into v_resp from public.course_exit_responses where course_id = p_course;
  if v_resp >= 3 then
    select coalesce(jsonb_object_agg(k, m), '{}'::jsonb) into v_means from (
      select e.key as k, round(avg((e.value)::numeric), 2) as m
      from public.course_exit_responses r, jsonb_each_text(r.ratings) e(key, value)
      where r.course_id = p_course and e.value ~ '^[1-3]$'
      group by e.key) t;
  else
    v_means := '{}'::jsonb;
  end if;
  return jsonb_build_object('isOpen', v_open, 'enrolled', v_enrolled, 'respondents', v_resp, 'means', v_means);
end;
$$;

-- Student: the form (COs of the course, the student's own answers so far).
create or replace function public.my_exit_survey(p_course uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_student uuid;
begin
  v_student := public.my_student_in_course(p_course);
  if v_student is null then raise exception 'You are not enrolled in this course.'; end if;
  return jsonb_build_object(
    'isOpen', coalesce((select is_open from public.course_exit_surveys where course_id = p_course), false),
    'cos', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'code', c.code, 'statement', c.statement) order by c.code)
                     from public.course_outcomes c where c.course_id = p_course), '[]'::jsonb),
    'mine', (select ratings from public.course_exit_responses where course_id = p_course and student_id = v_student));
end;
$$;

-- Student: send or change the answers while the survey is open.
create or replace function public.submit_exit_survey(p_course uuid, p_ratings jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare v_student uuid; k text; v jsonb; clean jsonb := '{}'::jsonb;
begin
  v_student := public.my_student_in_course(p_course);
  if v_student is null then raise exception 'You are not enrolled in this course.'; end if;
  if not coalesce((select is_open from public.course_exit_surveys where course_id = p_course), false) then
    raise exception 'The survey is not open.';
  end if;
  if p_ratings is null or jsonb_typeof(p_ratings) <> 'object' then raise exception 'Answer every outcome.'; end if;
  for k, v in select * from jsonb_each(p_ratings) loop
    if not exists (select 1 from public.course_outcomes c where c.course_id = p_course and c.id::text = k) then continue; end if;
    if jsonb_typeof(v) <> 'number' or (v #>> '{}') !~ '^[1-3]$' then raise exception 'Each rating must be 1, 2 or 3.'; end if;
    clean := clean || jsonb_build_object(k, v);
  end loop;
  if clean = '{}'::jsonb then raise exception 'Answer at least one outcome.'; end if;
  insert into public.course_exit_responses (course_id, student_id, ratings) values (p_course, v_student, clean)
  on conflict (course_id, student_id) do update set ratings = excluded.ratings, submitted_at = now();
end;
$$;

revoke execute on function public.exit_survey_set_open(uuid, boolean), public.exit_survey_summary(uuid), public.my_exit_survey(uuid), public.submit_exit_survey(uuid, jsonb) from public, anon;
grant execute on function public.exit_survey_set_open(uuid, boolean), public.exit_survey_summary(uuid), public.my_exit_survey(uuid), public.submit_exit_survey(uuid, jsonb) to authenticated;
