-- 065: a student's combined Bloom's profile and subject-wise response time across subjects (DPR DA-16, DA-17). Admin only; every opening is logged (DA-5).
--  * Speed is the median, over the student's answers in a subject, of the standardised log response time on the same question (RT-1).
--  * Accuracy is the share of correct answers, smoothed towards the class mean with a weight of 5 answers (RT-2).
--  * FC/FW/CC/CW follow RT-3 with the 60% threshold; a profile is shown only with at least 10 answers from at least 3 sessions (RT-4).
create or replace function public.adm_student_profile(p_dept text, p_year text, p_roll text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_r text := public.adm_check(p_dept); v_roll text := lower(btrim(coalesce(p_roll, ''))); v_out jsonb;
begin
  if v_r is not null then return public.adm_refuse(v_r, 'student', p_dept); end if;
  if not exists (select 1 from public.adm_rows(p_dept, p_year) r where r.roll = v_roll) then return jsonb_build_object('denied', 'not_found'); end if;
  perform public.adm_log('view_student_profile', 'student', v_roll, p_dept, jsonb_build_object('year', p_year));
  with c as (
    select co.id, co.code, co.name
      from public.courses co join public.profiles t on t.id = co.teacher_id
      join public.semesters sm on sm.id = co.semester_id join public.academic_years ay on ay.id = sm.academic_year_id
     where lower(btrim(coalesce(t.department, ''))) = lower(btrim(p_dept)) and (p_year is null or ay.label = p_year)
  ), a as (
    select c.id as course_id, c.code, c.name, r.session_id, r.question_id, r.student_id, r.is_correct, r.response_time_ms, q.bloom_level,
           lower(btrim(s.institute_roll_no)) as roll
      from public.ca_responses r
      join public.ca_sessions cs on cs.id = r.session_id
      join c on c.id = cs.course_id
      join public.questions q on q.id = r.question_id
      join public.students s on s.id = r.student_id
     where not r.no_response
  ), z as (
    select a.*, ln(greatest(a.response_time_ms, 1)) as lt,
           avg(ln(greatest(a.response_time_ms, 1))) over (partition by a.session_id, a.question_id) as mu,
           stddev_samp(ln(greatest(a.response_time_ms, 1))) over (partition by a.session_id, a.question_id) as sd,
           count(*) over (partition by a.session_id, a.question_id) as nq
      from a where a.response_time_ms is not null
  ), cls as (select course_id, avg(case when is_correct then 1.0 else 0.0 end) as acc from a group by course_id),
  mine as (
    select a.course_id, a.code, a.name, count(*) as n, count(distinct a.session_id) as sessions, sum(case when a.is_correct then 1 else 0 end) as correct,
           (select percentile_cont(0.5) within group (order by (z.lt - z.mu) / z.sd) from z where z.course_id = a.course_id and z.roll = v_roll and z.sd > 0 and z.nq >= 5) as speed,
           (select round(avg(z.response_time_ms)) from z where z.course_id = a.course_id and z.roll = v_roll) as mean_ms,
           (select round((percentile_cont(0.5) within group (order by z.response_time_ms))::numeric) from z where z.course_id = a.course_id and z.roll = v_roll) as median_ms
      from a where a.roll = v_roll group by a.course_id, a.code, a.name
  ), subj as (
    select m.*, round(100 * (m.correct + 5 * cl.acc) / (m.n + 5.0), 0) as acc_pct,
           case when m.n < 10 or m.sessions < 3 or m.speed is null then null
                when m.speed < 0 then case when (m.correct + 5 * cl.acc) / (m.n + 5.0) >= 0.6 then 'FC' else 'FW' end
                else case when (m.correct + 5 * cl.acc) / (m.n + 5.0) >= 0.6 then 'CC' else 'CW' end end as profile
      from mine m join cls cl on cl.course_id = m.course_id
  )
  select jsonb_build_object(
    'subjects', coalesce((select jsonb_agg(jsonb_build_object('courseId', s.course_id, 'code', s.code, 'name', s.name, 'answers', s.n, 'sessions', s.sessions, 'accuracy', s.acc_pct,
        'speed', round(s.speed::numeric, 2), 'meanMs', s.mean_ms, 'medianMs', s.median_ms, 'profile', s.profile) order by s.code) from subj s), '[]'::jsonb),
    'profileCounts', jsonb_build_object('FC', (select count(*) from subj where profile = 'FC'), 'FW', (select count(*) from subj where profile = 'FW'),
                                        'CC', (select count(*) from subj where profile = 'CC'), 'CW', (select count(*) from subj where profile = 'CW'),
                                        'notEnough', (select count(*) from subj where profile is null)),
    'bloom', coalesce((select jsonb_agg(jsonb_build_object('level', b.bloom_level, 'answers', b.n, 'accuracy', b.acc) order by b.bloom_level)
        from (select a.bloom_level, count(*) as n, round(100.0 * sum(case when a.is_correct then 1 else 0 end) / count(*), 0) as acc from a where a.roll = v_roll group by a.bloom_level) b), '[]'::jsonb))
  into v_out;
  return v_out;
end $$;
revoke all on function public.adm_student_profile(text, text, text) from public, anon;
grant execute on function public.adm_student_profile(text, text, text) to authenticated;
