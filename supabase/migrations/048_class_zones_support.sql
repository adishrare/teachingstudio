-- 048: class-average zones, support notes for students below the low cut, and help requests.
--  * courses.learner_cuts: where the zones split for this course ({veryLow, low, high}); null = 30 / 40 / 80.
--  * learner_notices: a support note the teacher released to one student (their own average, the cut and
--    a few tips built from their own marks). Students read only their own.
--  * help_requests: "Ask for a remedy" / "Talk to the teacher" from a student; the teacher answers.
-- Reads are limited to the teacher and the student concerned; every write goes through the functions below.

alter table public.courses add column if not exists learner_cuts jsonb;

create table if not exists public.learner_notices (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  average numeric not null,
  cut numeric not null,
  tips jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  seen_at timestamptz
);
create index if not exists learner_notices_student_idx on public.learner_notices (student_id, course_id, created_at desc);
alter table public.learner_notices enable row level security;

create table if not exists public.student_help_requests (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  kind text not null check (kind in ('remedy', 'talk')),
  message text not null default '' check (char_length(message) <= 300),
  status text not null default 'open' check (status in ('open', 'done')),
  reply text check (reply is null or char_length(reply) <= 600),
  created_at timestamptz not null default now(),
  answered_at timestamptz
);
create index if not exists student_help_requests_course_idx on public.student_help_requests (course_id, status, created_at desc);
alter table public.student_help_requests enable row level security;

-- Reads: the course's teacher, or the student it is about. Writes only through the functions below.
drop policy if exists "learner_notices_select" on public.learner_notices;
create policy "learner_notices_select" on public.learner_notices
  for select using (public.is_course_teacher(course_id) or student_id = public.my_student_in_course(course_id));
drop policy if exists "student_help_requests_select" on public.student_help_requests;
create policy "student_help_requests_select" on public.student_help_requests
  for select using (public.is_course_teacher(course_id) or student_id = public.my_student_in_course(course_id));

-- Teacher releases support notes. p_items: [{studentId, average, cut, tips: [text]}].
-- A student who got a note in the last 14 days is skipped, and only enrolled students are accepted.
create or replace function public.send_support_notices(p_course uuid, p_items jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare it jsonb; v_sent int := 0; v_skipped int := 0; v_sid uuid;
begin
  if not public.is_course_teacher(p_course) then raise exception 'Only the course teacher can send support notes'; end if;
  if jsonb_typeof(p_items) <> 'array' then raise exception 'Nothing to send'; end if;
  for it in select * from jsonb_array_elements(p_items) loop
    v_sid := (it->>'studentId')::uuid;
    if not exists (select 1 from public.course_enrollments ce where ce.course_id = p_course and ce.student_id = v_sid)
       or exists (select 1 from public.learner_notices n where n.course_id = p_course and n.student_id = v_sid and n.created_at > now() - interval '14 days') then
      v_skipped := v_skipped + 1;
    else
      insert into public.learner_notices (course_id, student_id, average, cut, tips)
      values (p_course, v_sid, (it->>'average')::numeric, (it->>'cut')::numeric, coalesce(it->'tips', '[]'::jsonb));
      v_sent := v_sent + 1;
    end if;
  end loop;
  return jsonb_build_object('sent', v_sent, 'skipped', v_skipped);
end;
$$;

-- The student's latest note for a course, with their own open or recent help request.
create or replace function public.my_support_notice(p_course uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_sid uuid := public.my_student_in_course(p_course); v_n public.learner_notices; v_r public.student_help_requests;
begin
  if v_sid is null then return null; end if;
  select * into v_n from public.learner_notices where course_id = p_course and student_id = v_sid order by created_at desc limit 1;
  if v_n.id is null then return null; end if;
  update public.learner_notices set seen_at = coalesce(seen_at, now()) where id = v_n.id;
  select * into v_r from public.student_help_requests where course_id = p_course and student_id = v_sid order by created_at desc limit 1;
  return jsonb_build_object(
    'id', v_n.id, 'average', v_n.average, 'cut', v_n.cut, 'tips', v_n.tips, 'at', v_n.created_at,
    'request', case when v_r.id is null then null else jsonb_build_object(
      'id', v_r.id, 'kind', v_r.kind, 'message', v_r.message, 'status', v_r.status, 'reply', v_r.reply,
      'at', v_r.created_at, 'answeredAt', v_r.answered_at) end);
end;
$$;

-- "Ask for a remedy" or "Talk to the teacher": one a week per course.
create or replace function public.ask_for_help(p_course uuid, p_kind text, p_message text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_sid uuid := public.my_student_in_course(p_course); v_id uuid;
begin
  if v_sid is null then raise exception 'You are not enrolled in this course'; end if;
  if p_kind not in ('remedy', 'talk') then raise exception 'Unknown request'; end if;
  if exists (select 1 from public.student_help_requests h where h.course_id = p_course and h.student_id = v_sid and h.created_at > now() - interval '7 days') then
    raise exception 'You already asked this week. Your teacher has it.';
  end if;
  insert into public.student_help_requests (course_id, student_id, kind, message)
  values (p_course, v_sid, p_kind, left(coalesce(p_message, ''), 300)) returning id into v_id;
  return v_id;
end;
$$;

-- The teacher's inbox.
create or replace function public.course_help_requests(p_course uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_course_teacher(p_course) then raise exception 'Only the course teacher can read this'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', h.id, 'studentId', h.student_id, 'name', s.name, 'rollNo', s.institute_roll_no, 'kind', h.kind,
      'message', h.message, 'status', h.status, 'reply', h.reply, 'at', h.created_at, 'answeredAt', h.answered_at)
      order by (h.status = 'open') desc, h.created_at desc)
    from public.student_help_requests h join public.students s on s.id = h.student_id
    where h.course_id = p_course), '[]'::jsonb);
end;
$$;

create or replace function public.answer_help_request(p_id uuid, p_reply text, p_done boolean)
returns void language plpgsql security definer set search_path = public as $$
declare v_course uuid;
begin
  select course_id into v_course from public.student_help_requests where id = p_id;
  if v_course is null or not public.is_course_teacher(v_course) then raise exception 'Only the course teacher can answer'; end if;
  update public.student_help_requests
  set reply = nullif(left(coalesce(p_reply, ''), 600), ''), status = case when p_done then 'done' else 'open' end,
      answered_at = case when p_done then now() else answered_at end
  where id = p_id;
end;
$$;

-- The bell: now also tells a student a support note is waiting. (Replaces the version in 024.)
create or replace function public.my_notifications()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_seen timestamptz;
begin
  select p.notifications_seen_at into v_seen from public.student_profiles p where p.user_id = auth.uid();
  return jsonb_build_object(
    'seenAt', v_seen,
    'items', coalesce((
      select jsonb_agg(n.j order by n.at desc) from (
        -- New assignments
        select coalesce(a.release_at, a.created_at) as at, jsonb_build_object(
          'kind', 'assignment', 'courseId', c.id, 'code', c.code, 'title', 'New assignment: ' || a.title,
          'at', coalesce(a.release_at, a.created_at), 'section', 'assignments') as j
        from public.assignments a join public.courses c on c.id = a.course_id
        where a.state in ('open', 'closed', 'under_evaluation', 'results_published')
          and public.my_student_in_course(a.course_id) is not null
          and coalesce(a.release_at, a.created_at) > now() - interval '30 days'
        union all
        -- Published assignment results
        select max(ev.accepted_at), jsonb_build_object(
          'kind', 'result', 'courseId', c.id, 'code', c.code, 'title', 'Result published: ' || a.title,
          'at', max(ev.accepted_at), 'section', 'assignments')
        from public.assignments a
        join public.courses c on c.id = a.course_id
        join public.assignment_submissions sub on sub.assignment_id = a.id
        join public.assignment_evaluations ev on ev.submission_id = sub.id and ev.accepted_at is not null
        where a.state = 'results_published' and sub.student_id = public.my_student_in_course(a.course_id)
        group by a.id, c.id, a.title, c.code
        having max(ev.accepted_at) > now() - interval '30 days'
        union all
        -- Finished Continuous Assessments the student took part in
        select coalesce(cs.ended_at, cs.created_at), jsonb_build_object(
          'kind', 'ca', 'courseId', c.id, 'code', c.code, 'title', 'Your Continuous Assessment result is ready',
          'at', coalesce(cs.ended_at, cs.created_at), 'section', 'ca')
        from public.ca_sessions cs join public.courses c on c.id = cs.course_id
        where cs.state = 'completed'
          and coalesce(cs.ended_at, cs.created_at) > now() - interval '30 days'
          and exists (select 1 from public.ca_responses r where r.session_id = cs.id and r.student_id = public.my_student_in_course(cs.course_id))
        union all
        -- Support notes the teacher released to this student
        select ln.created_at, jsonb_build_object(
          'kind', 'support', 'courseId', c.id, 'code', c.code, 'title', 'A note from your teacher about your marks',
          'at', ln.created_at, 'section', 'support')
        from public.learner_notices ln join public.courses c on c.id = ln.course_id
        where ln.student_id = public.my_student_in_course(ln.course_id)
          and ln.created_at > now() - interval '30 days'
        union all
        -- Mastery checks waiting
        select (m->>'releasedAt')::timestamptz, jsonb_build_object(
          'kind', 'mastery', 'courseId', m->>'courseId', 'code', m->>'courseCode',
          'title', 'Mastery check: ' || (m->>'title'), 'at', m->>'releasedAt', 'section', 'mastery')
        from jsonb_array_elements(public.my_mastery_notices()) m
      ) n
    ), '[]'::jsonb)
  );
end;
$$;

grant execute on function public.send_support_notices(uuid, jsonb), public.my_support_notice(uuid), public.ask_for_help(uuid, text, text),
  public.course_help_requests(uuid), public.answer_help_request(uuid, text, boolean), public.my_notifications() to authenticated;
revoke execute on function public.send_support_notices(uuid, jsonb), public.my_support_notice(uuid), public.ask_for_help(uuid, text, text),
  public.course_help_requests(uuid), public.answer_help_request(uuid, text, boolean) from anon, public;
