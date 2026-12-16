-- 063: students needing attention and the teacher's remedial inbox (DPR DA-24 to DA-28), and the credit-weighted combined score (DA-13).
--  * After "Find students", the department's students who need attention are listed by rule: weak in one subject (remedy by that subject's
--    teacher), weak in two or more subjects (special attention), or low attendance across subjects. The rules use the department thresholds (DA-14).
--  * An AI draft may be asked for with pseudonymised evidence only (no name, roll number or teacher): the admin reviews, edits and approves the plan,
--    and each teacher concerned receives a request in their inbox, which they accept or answer with a reason.
--  * A student never sees any of this: no student-facing function exists (DA-28).

-- Combined score: credit-weighted mean of subject percentiles (a subject without credits counts 1).
create or replace function public.adm_learners(p_dept text, p_year text)
returns table (roll text, student_name text, email text, subjects integer, scored integer, combined numeric, lowest numeric,
               slow_subjects integer, att_avg numeric, status text)
language sql stable security definer set search_path = public as $$
  with st as (select * from public.adm_settings_of(p_dept)),
  w as (
    select r.*, coalesce(nullif(coalesce(c.theory_credits, 0) + coalesce(c.lab_credits, 0), 0), 1) as wt
      from public.adm_rows(p_dept, p_year) r join public.courses c on c.id = r.course_id),
  g as (
    select r.roll, min(r.student_name) as student_name, min(r.student_email) as email, count(*)::integer as subjects,
           count(r.percentile)::integer as scored,
           round(sum(r.percentile * r.wt) / nullif(sum(r.wt) filter (where r.percentile is not null), 0), 0) as combined, min(r.percentile) as lowest,
           (count(*) filter (where r.percentile < (select slow_percentile from st)))::integer as slow_subjects,
           round(avg(r.att_pct), 0) as att_avg
      from w r group by r.roll)
  select g.roll, g.student_name, g.email, g.subjects, g.scored, g.combined, g.lowest, g.slow_subjects, g.att_avg,
         case when g.scored < (select min_subjects from st) then 'unclassified'
              when g.combined < (select slow_percentile from st) or g.slow_subjects >= 2 then 'slow'
              when g.combined >= (select fast_percentile from st) and g.lowest >= 50 then 'fast'
              else 'none' end
    from g;
$$;

create table if not exists public.attention_cases (
  id uuid primary key default gen_random_uuid(),
  department text not null,
  academic_year text not null check (academic_year ~ '^\d{4}-\d{4}$'),
  roll text not null,
  student_name text not null default '',
  category text not null check (category in ('single', 'special', 'attendance')),
  evidence jsonb not null default '{}'::jsonb,
  baseline_combined numeric,
  status text not null default 'proposed' check (status in ('proposed', 'approved', 'closed', 'dismissed')),
  plan text not null default '' check (length(plan) <= 3000),
  ai_used boolean not null default false,
  mentor boolean not null default false,
  counselling boolean not null default false,
  closed_reason text not null default '' check (length(closed_reason) <= 300),
  created_by uuid, approved_by uuid, approved_at timestamptz, closed_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index if not exists attention_open_uq on public.attention_cases (lower(department), academic_year, roll) where status in ('proposed', 'approved');
create table if not exists public.remedial_requests (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.attention_cases(id) on delete cascade,
  course_id uuid not null references public.courses(id) on delete cascade,
  teacher_id uuid not null references public.profiles(id) on delete cascade,
  note text not null check (length(btrim(note)) between 1 and 1000),
  status text not null default 'sent' check (status in ('sent', 'accepted', 'declined')),
  reply text not null default '' check (length(reply) <= 600),
  responded_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists remedial_requests_teacher_idx on public.remedial_requests (teacher_id, status);
alter table public.attention_cases enable row level security;
revoke all on public.attention_cases from anon, authenticated;
alter table public.remedial_requests enable row level security;
revoke all on public.remedial_requests from anon, authenticated;

-- Finds the students who need attention and files them as proposed cases; approved cases whose student has recovered are closed.
create or replace function public.adm_attention_refresh(p_dept text, p_year text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_r text := public.adm_check(p_dept); st public.admin_settings; l record; v_cat text; v_ev jsonb; v_made integer := 0; v_closed integer := 0; k record;
begin
  if v_r is not null then return public.adm_refuse(v_r, 'attention', p_dept); end if;
  if p_year is null or p_year !~ '^\d{4}-\d{4}$' then return jsonb_build_object('ok', false, 'error', 'year'); end if;
  st := public.adm_settings_of(p_dept);
  for l in select * from public.adm_learners(p_dept, p_year) loop
    v_cat := null;
    if l.slow_subjects >= 2 or (l.status = 'slow' and l.scored >= st.min_subjects) then v_cat := 'special';
    elsif l.slow_subjects = 1 then v_cat := 'single';
    elsif l.att_avg is not null and l.att_avg < 65 then v_cat := 'attendance'; end if;
    if v_cat is null then continue; end if;
    -- cw profile: weak in more than one subject is covered by slow_subjects; attendance is added as a flag
    v_ev := jsonb_build_object('combined', l.combined, 'attendance', l.att_avg, 'slowSubjects', l.slow_subjects, 'lowAttendance', coalesce(l.att_avg < 65, false),
      'subjects', coalesce((select jsonb_agg(jsonb_build_object('courseId', r.course_id, 'code', r.course_code, 'name', r.course_name, 'type', r.course_type, 'teacherId', r.teacher_id,
          'percentile', r.percentile, 'attendance', r.att_pct, 'tests', r.test_pct, 'assignments', r.asg_pct, 'weak', coalesce(r.percentile < st.slow_percentile, false)) order by r.course_code)
        from public.adm_rows(p_dept, p_year) r where r.roll = l.roll), '[]'::jsonb));
    begin
      insert into public.attention_cases (department, academic_year, roll, student_name, category, evidence, baseline_combined, created_by)
        values (btrim(p_dept), p_year, l.roll, l.student_name, v_cat, v_ev, l.combined, auth.uid());
      v_made := v_made + 1;
    exception when unique_violation then
      update public.attention_cases set evidence = v_ev, category = case when status = 'proposed' then v_cat else category end
       where lower(department) = lower(btrim(p_dept)) and academic_year = p_year and roll = l.roll and status in ('proposed', 'approved');
    end;
  end loop;
  -- recovery: an approved case closes once the student no longer meets any rule
  for k in select c.id from public.attention_cases c where lower(c.department) = lower(btrim(p_dept)) and c.academic_year = p_year and c.status = 'approved'
      and not exists (select 1 from public.adm_learners(p_dept, p_year) x where x.roll = c.roll and (x.slow_subjects >= 1 or x.status = 'slow' or coalesce(x.att_avg, 100) < 65)) loop
    update public.attention_cases set status = 'closed', closed_reason = 'Results recovered', closed_at = now() where id = k.id;
    v_closed := v_closed + 1;
  end loop;
  -- a proposed case whose student no longer qualifies is withdrawn
  update public.attention_cases c set status = 'dismissed', closed_reason = 'No longer meets the rules', closed_at = now()
   where lower(c.department) = lower(btrim(p_dept)) and c.academic_year = p_year and c.status = 'proposed'
     and not exists (select 1 from public.adm_learners(p_dept, p_year) x where x.roll = c.roll and (x.slow_subjects >= 1 or x.status = 'slow' or coalesce(x.att_avg, 100) < 65));
  perform public.adm_log('attention_refresh', 'department', btrim(p_dept), p_dept, jsonb_build_object('year', p_year, 'new', v_made, 'recovered', v_closed));
  return jsonb_build_object('ok', true, 'new', v_made, 'recovered', v_closed);
end $$;

-- The cases of a year with the requests and the student's change since the case began (DA-27). Opening it is not logged per student;
-- the student's own page remains logged (DA-5).
create or replace function public.adm_attention(p_dept text, p_year text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_r text := public.adm_check(p_dept);
begin
  if v_r is not null then return public.adm_refuse(v_r, 'attention', p_dept); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'roll', c.roll, 'name', c.student_name, 'category', c.category, 'evidence', c.evidence, 'status', c.status, 'plan', c.plan,
      'aiUsed', c.ai_used, 'mentor', c.mentor, 'counselling', c.counselling, 'closedReason', c.closed_reason, 'baseline', c.baseline_combined, 'createdAt', c.created_at,
      'now', (select jsonb_build_object('combined', x.combined, 'attendance', x.att_avg, 'slowSubjects', x.slow_subjects) from public.adm_learners(p_dept, p_year) x where x.roll = c.roll),
      'requests', coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'courseId', q.course_id, 'code', co.code, 'teacher', coalesce(nullif(t.full_name, ''), t.email), 'note', q.note, 'status', q.status, 'reply', q.reply, 'respondedAt', q.responded_at, 'sentAt', q.created_at) order by q.created_at)
        from public.remedial_requests q join public.courses co on co.id = q.course_id join public.profiles t on t.id = q.teacher_id where q.case_id = c.id), '[]'::jsonb))
      order by case c.status when 'proposed' then 0 when 'approved' then 1 else 2 end, case c.category when 'special' then 0 when 'single' then 1 else 2 end, c.student_name)
    from public.attention_cases c where lower(c.department) = lower(btrim(p_dept)) and c.academic_year = p_year), '[]'::jsonb);
end $$;

-- What may go to AI: no name, roll number, email or teacher. Subjects are named by course code only.
create or replace function public.adm_attention_ai_input(p_case uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare c public.attention_cases; v_r text;
begin
  select * into c from public.attention_cases where id = p_case;
  if c.id is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  v_r := public.adm_check(c.department);
  if v_r is not null then return public.adm_refuse(v_r, 'attention', c.department); end if;
  return jsonb_build_object('ok', true, 'category', c.category, 'combinedPercentile', c.evidence -> 'combined', 'attendance', c.evidence -> 'attendance',
    'subjects', (select coalesce(jsonb_agg(jsonb_build_object('code', s ->> 'code', 'name', s ->> 'name', 'type', s ->> 'type', 'percentile', s -> 'percentile', 'attendance', s -> 'attendance', 'tests', s -> 'tests', 'assignments', s -> 'assignments', 'weak', s -> 'weak')), '[]'::jsonb)
                   from jsonb_array_elements(c.evidence -> 'subjects') s));
end $$;

-- Approve a case: the plan text and, per course, the note for its teacher. Each teacher gets a request (DA-26).
create or replace function public.adm_attention_approve(p_case uuid, p_plan text, p_requests jsonb, p_mentor boolean, p_counselling boolean, p_ai_used boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c public.attention_cases; v_r text; x jsonb; v_course public.courses; v_n integer := 0;
begin
  select * into c from public.attention_cases where id = p_case;
  if c.id is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  v_r := public.adm_check(c.department);
  if v_r is not null then return public.adm_refuse(v_r, 'attention', c.department); end if;
  if c.status not in ('proposed', 'approved') then return jsonb_build_object('ok', false, 'error', 'closed'); end if;
  if p_requests is null or jsonb_typeof(p_requests) <> 'array' then return jsonb_build_object('ok', false, 'error', 'invalid'); end if;
  for x in select * from jsonb_array_elements(p_requests) loop
    select * into v_course from public.courses where id = (x ->> 'courseId')::uuid;
    if v_course.id is null or not exists (select 1 from jsonb_array_elements(c.evidence -> 'subjects') s where (s ->> 'courseId')::uuid = v_course.id) then continue; end if;
    if btrim(coalesce(x ->> 'note', '')) = '' then continue; end if;
    if exists (select 1 from public.remedial_requests q where q.case_id = p_case and q.course_id = v_course.id and q.status = 'sent') then continue; end if;
    insert into public.remedial_requests (case_id, course_id, teacher_id, note) values (p_case, v_course.id, v_course.teacher_id, left(btrim(x ->> 'note'), 1000));
    v_n := v_n + 1;
  end loop;
  update public.attention_cases set status = 'approved', plan = left(coalesce(btrim(p_plan), ''), 3000), mentor = coalesce(p_mentor, false), counselling = coalesce(p_counselling, false),
      ai_used = coalesce(p_ai_used, false) or ai_used, approved_by = auth.uid(), approved_at = coalesce(approved_at, now()) where id = p_case;
  perform public.adm_log('attention_approve', 'case', p_case::text, c.department, jsonb_build_object('requests', v_n));
  return jsonb_build_object('ok', true, 'requests', v_n);
exception when invalid_text_representation then return jsonb_build_object('ok', false, 'error', 'invalid');
end $$;

create or replace function public.adm_attention_close(p_case uuid, p_reason text, p_dismiss boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c public.attention_cases; v_r text;
begin
  select * into c from public.attention_cases where id = p_case;
  if c.id is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  v_r := public.adm_check(c.department);
  if v_r is not null then return public.adm_refuse(v_r, 'attention', c.department); end if;
  if c.status in ('closed', 'dismissed') then return jsonb_build_object('ok', false, 'error', 'closed'); end if;
  update public.attention_cases set status = case when p_dismiss then 'dismissed' else 'closed' end, closed_reason = left(btrim(coalesce(p_reason, '')), 300), closed_at = now() where id = p_case;
  perform public.adm_log('attention_close', 'case', p_case::text, c.department, jsonb_build_object('dismissed', coalesce(p_dismiss, false)));
  return jsonb_build_object('ok', true);
end $$;

-- The teacher's inbox: requests for their own courses. The teacher knows these students, so the name and roll number are shown;
-- the label of the case is not (DA-26, DA-28).
create or replace function public.my_remedial_requests()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'courseId', q.course_id, 'code', co.code, 'course', co.name, 'student', c.student_name, 'roll', c.roll, 'note', q.note,
      'status', q.status, 'reply', q.reply, 'sentAt', q.created_at, 'respondedAt', q.responded_at,
      'evidence', (select s - 'teacherId' - 'courseId' from jsonb_array_elements(c.evidence -> 'subjects') s where (s ->> 'courseId')::uuid = q.course_id limit 1))
      order by (q.status = 'sent') desc, q.created_at desc), '[]'::jsonb)
    from public.remedial_requests q join public.attention_cases c on c.id = q.case_id join public.courses co on co.id = q.course_id
   where q.teacher_id = auth.uid() and c.status in ('approved', 'closed');
$$;
create or replace function public.remedial_respond(p_request uuid, p_decision text, p_reply text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare q public.remedial_requests;
begin
  select * into q from public.remedial_requests where id = p_request;
  if q.id is null or q.teacher_id is distinct from auth.uid() then return jsonb_build_object('ok', false, 'error', 'not_yours'); end if;
  if q.status <> 'sent' then return jsonb_build_object('ok', false, 'error', 'answered'); end if;
  if p_decision not in ('accept', 'decline') or (p_decision = 'decline' and btrim(coalesce(p_reply, '')) = '') then return jsonb_build_object('ok', false, 'error', 'reason'); end if;
  update public.remedial_requests set status = case p_decision when 'accept' then 'accepted' else 'declined' end, reply = left(btrim(coalesce(p_reply, '')), 600), responded_at = now() where id = p_request;
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.adm_attention_refresh(text, text), public.adm_attention(text, text), public.adm_attention_ai_input(uuid), public.adm_attention_approve(uuid, text, jsonb, boolean, boolean, boolean),
  public.adm_attention_close(uuid, text, boolean), public.my_remedial_requests(), public.remedial_respond(uuid, text, text) from public, anon;
grant execute on function public.adm_attention_refresh(text, text), public.adm_attention(text, text), public.adm_attention_ai_input(uuid), public.adm_attention_approve(uuid, text, jsonb, boolean, boolean, boolean),
  public.adm_attention_close(uuid, text, boolean), public.my_remedial_requests(), public.remedial_respond(uuid, text, text) to authenticated;
