-- 066 (replaces the function of 065 with consistency and rapid-guess counts, RT-4, RT-5):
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
    select c.id as course_id, c.code, c.name, r.session_id, r.question_id, r.student_id, r.is_correct, r.response_time_ms, q.bloom_level, q.time_sec, cs.created_at as session_at,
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
  ), ps as (
    -- the student's profile in each session of each subject
    select x.course_id, x.session_id, x.mx,
           case when x.sp is null then null when x.sp < 0 then case when x.acc >= 0.6 then 'FC' else 'FW' end else case when x.acc >= 0.6 then 'CC' else 'CW' end end as prof,
           row_number() over (partition by x.course_id order by x.mx desc) as rn
      from (select a.course_id, a.session_id, max(a.session_at) as mx, avg(case when a.is_correct then 1.0 else 0.0 end) as acc,
                   (select percentile_cont(0.5) within group (order by (z.lt - z.mu) / z.sd) from z where z.session_id = a.session_id and z.roll = v_roll and z.sd > 0 and z.nq >= 5) as sp
              from a where a.roll = v_roll group by a.course_id, a.session_id) x
  ), cls as (select course_id, avg(case when is_correct then 1.0 else 0.0 end) as acc from a group by course_id),
  mine as (
    select a.course_id, a.code, a.name, count(*) as n, count(distinct a.session_id) as sessions, sum(case when a.is_correct then 1 else 0 end) as correct,
           (select percentile_cont(0.5) within group (order by (z.lt - z.mu) / z.sd) from z where z.course_id = a.course_id and z.roll = v_roll and z.sd > 0 and z.nq >= 5) as speed,
           (select count(*) from a g where g.course_id = a.course_id and g.roll = v_roll and g.response_time_ms is not null and g.response_time_ms < greatest(3000, 0.1 * g.time_sec * 1000)) as guesses,
           (select round(avg(z.response_time_ms)) from z where z.course_id = a.course_id and z.roll = v_roll) as mean_ms,
           (select round((percentile_cont(0.5) within group (order by z.response_time_ms))::numeric) from z where z.course_id = a.course_id and z.roll = v_roll) as median_ms
      from a where a.roll = v_roll group by a.course_id, a.code, a.name
  ), subj as (
    select m.*, (m.n >= 10) as answers_ok, round(100 * (m.correct + 5 * cl.acc) / (m.n + 5.0), 0) as acc_pct,
           case when m.n < 10 or m.sessions < 3 or m.speed is null then null
                when m.speed < 0 then case when (m.correct + 5 * cl.acc) / (m.n + 5.0) >= 0.6 then 'FC' else 'FW' end
                else case when (m.correct + 5 * cl.acc) / (m.n + 5.0) >= 0.6 then 'CC' else 'CW' end end as profile
      from mine m join cls cl on cl.course_id = m.course_id
  )
  select jsonb_build_object(
    'subjects', coalesce((select jsonb_agg(jsonb_build_object('courseId', s.course_id, 'code', s.code, 'name', s.name, 'answers', s.n, 'sessions', s.sessions, 'accuracy', s.acc_pct,
        'speed', round(s.speed::numeric, 2), 'meanMs', s.mean_ms, 'medianMs', s.median_ms, 'profile', s.profile,
        'guesses', s.guesses,
        'consistent', case when s.profile is null then null else (select count(*) from ps where ps.course_id = s.course_id and ps.rn <= 4 and ps.prof = s.profile) >= 3 end) order by s.code) from subj s), '[]'::jsonb),
    'profileCounts', jsonb_build_object('FC', (select count(*) from subj where profile = 'FC'), 'FW', (select count(*) from subj where profile = 'FW'),
                                        'CC', (select count(*) from subj where profile = 'CC'), 'CW', (select count(*) from subj where profile = 'CW'),
                                        'notEnough', (select count(*) from subj where profile is null), 'possibleGuessing', (select count(*) from subj where answers_ok and guesses * 5 >= n)),
    'bloom', coalesce((select jsonb_agg(jsonb_build_object('level', b.bloom_level, 'answers', b.n, 'accuracy', b.acc) order by b.bloom_level)
        from (select a.bloom_level, count(*) as n, round(100.0 * sum(case when a.is_correct then 1 else 0 end) / count(*), 0) as acc from a where a.roll = v_roll group by a.bloom_level) b), '[]'::jsonb))
  into v_out;
  return v_out;
end $$;
revoke all on function public.adm_student_profile(text, text, text) from public, anon;
grant execute on function public.adm_student_profile(text, text, text) to authenticated;

-- Duplicate records (DA-6): the same roll number with different emails. The administrator records that they are one student (and which email
-- is right) or that they are different students (the teachers must correct the roll number). Teachers' own records are never changed here.
create table if not exists public.identity_resolutions (
  id uuid primary key default gen_random_uuid(),
  department text not null,
  roll text not null,
  decision text not null check (decision in ('same', 'different')),
  canonical_email text not null default '' check (length(canonical_email) <= 200),
  note text not null default '' check (length(note) <= 300),
  decided_by uuid, decided_at timestamptz not null default now()
);
create unique index if not exists identity_resolutions_uq on public.identity_resolutions (lower(btrim(department)), roll);
alter table public.identity_resolutions enable row level security;
revoke all on public.identity_resolutions from anon, authenticated;

create or replace function public.adm_duplicates(p_dept text, p_year text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_r text := public.adm_check(p_dept);
begin
  if v_r is not null then return public.adm_refuse(v_r, 'allocation', p_dept); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('roll', d.roll, 'names', d.names, 'emails', d.emails, 'decision', i.decision, 'canonicalEmail', i.canonical_email, 'note', i.note) order by d.roll)
    from (select r.roll, array_agg(distinct r.student_name) as names, array_agg(distinct r.student_email) as emails
            from public.adm_rows(p_dept, p_year) r group by r.roll having count(distinct r.student_email) > 1) d
    left join public.identity_resolutions i on lower(i.department) = lower(btrim(p_dept)) and i.roll = d.roll), '[]'::jsonb);
end $$;

create or replace function public.adm_identity_resolve(p_dept text, p_roll text, p_decision text, p_email text, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_r text := public.adm_check(p_dept); v_roll text := lower(btrim(coalesce(p_roll, '')));
begin
  if v_r is not null then return public.adm_refuse(v_r, 'identity', p_dept); end if;
  if not (public.adm_is_institute_admin() or exists (select 1 from public.admin_assignments a where a.user_id = auth.uid() and a.role = 'dept_admin' and lower(a.department) = lower(btrim(p_dept)) and a.revoked_at is null and (a.valid_to is null or a.valid_to >= current_date))) then
    return jsonb_build_object('denied', 'not_allowed');
  end if;
  if p_decision not in ('same', 'different', 'clear') or v_roll = '' then return jsonb_build_object('ok', false, 'error', 'invalid'); end if;
  if p_decision = 'clear' then
    delete from public.identity_resolutions where lower(department) = lower(btrim(p_dept)) and roll = v_roll;
  else
    if p_decision = 'same' and btrim(coalesce(p_email, '')) = '' then return jsonb_build_object('ok', false, 'error', 'email'); end if;
    insert into public.identity_resolutions (department, roll, decision, canonical_email, note, decided_by) values (btrim(p_dept), v_roll, p_decision, lower(btrim(coalesce(p_email, ''))), left(btrim(coalesce(p_note, '')), 300), auth.uid())
      on conflict (lower(btrim(department)), roll) do update set decision = excluded.decision, canonical_email = excluded.canonical_email, note = excluded.note, decided_by = excluded.decided_by, decided_at = now();
  end if;
  perform public.adm_log('identity_resolve', 'student', v_roll, p_dept, jsonb_build_object('decision', p_decision));
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.adm_duplicates(text, text), public.adm_identity_resolve(text, text, text, text, text) from public, anon;
grant execute on function public.adm_duplicates(text, text), public.adm_identity_resolve(text, text, text, text, text) to authenticated;
