-- EduLoom
-- Migration 024: a student's own results and a notification bell.
--   my_ca_results      each finished Continuous Assessment: score, every question with the student's answer,
--                      the right answer and the explanation (CA-41), tagged with Bloom's level and CO.
--   my_assignment_results   each assignment whose results are published: marks and comment per question (AS-32).
--   my_performance     every scored, tagged item (CA, assignments, tests) for the Performance tab.
--   my_notifications / mark_notifications_seen   the bell: new work, results, Mastery checks.
-- All of them return only the signed-in student's own rows; class figures are aggregates and are
-- withheld while fewer than 3 students are behind them.

-- 1. Continuous Assessment results -----------------------------------------------------------------
create or replace function public.my_ca_results(p_course uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_student uuid;
begin
  v_student := public.my_student_in_course(p_course);
  if v_student is null then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(sess.j order by sess.at desc) from (
      select coalesce(cs.ended_at, cs.created_at) as at, jsonb_build_object(
        'sessionId', cs.id, 'at', coalesce(cs.ended_at, cs.created_at), 'mode', cs.mode,
        'obtained', coalesce((select sum(r.marks) from public.ca_responses r where r.session_id = cs.id and r.student_id = v_student), 0),
        'max', coalesce((select sum(q.marks) from public.questions q where q.id = any(cs.question_ids)), 0),
        'classMean', (
          select case when count(*) >= 3 then round(avg(t.total), 2) end
          from (select sum(r.marks) as total from public.ca_responses r where r.session_id = cs.id group by r.student_id) t
        ),
        'classN', (select count(distinct r.student_id) from public.ca_responses r where r.session_id = cs.id),
        'questions', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', q.id, 'text', q.text, 'options', q.options, 'correctIndex', q.correct_index,
            'explanation', q.explanation, 'bloom', q.bloom_level, 'co', co.code, 'maxMarks', q.marks,
            'selected', r.selected_option, 'correct', coalesce(r.is_correct, false),
            'marks', coalesce(r.marks, 0), 'answered', r.id is not null and not r.no_response
          ) order by u.n)
          from unnest(cs.question_ids) with ordinality as u(qid, n)
          join public.questions q on q.id = u.qid
          left join public.course_outcomes co on co.id = q.co_id
          left join public.ca_responses r on r.session_id = cs.id and r.question_id = q.id and r.student_id = v_student
        ), '[]'::jsonb)
      ) as j
      from public.ca_sessions cs
      where cs.course_id = p_course and cs.state = 'completed'
        and exists (select 1 from public.ca_responses r where r.session_id = cs.id and r.student_id = v_student)
    ) sess
  ), '[]'::jsonb);
end;
$$;

-- 2. Assignment results ----------------------------------------------------------------------------
-- Only questions whose evaluation the teacher has accepted, and only once results are published.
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
            'obtained', ev.marks, 'comment', coalesce(ev.comment, '')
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

-- 3. Everything scored and tagged, for the Performance tab ----------------------------------------
create or replace function public.my_performance(p_course uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_student uuid;
begin
  v_student := public.my_student_in_course(p_course);
  if v_student is null then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('source', s.source, 'title', s.title, 'at', s.at, 'co', s.co, 'bloom', s.bloom, 'obtained', s.obtained, 'max', s.max) order by s.at)
    from (
      -- Continuous assessment questions the student was asked
      select 'ca' as source, 'Continuous assessment' as title, coalesce(cs.ended_at, cs.created_at) as at, co.code as co,
             q.bloom_level as bloom, coalesce(r.marks, 0)::numeric as obtained, q.marks::numeric as max
      from public.ca_sessions cs
      cross join lateral unnest(cs.question_ids) as u(qid)
      join public.questions q on q.id = u.qid
      left join public.course_outcomes co on co.id = q.co_id
      left join public.ca_responses r on r.session_id = cs.id and r.question_id = q.id and r.student_id = v_student
      where cs.course_id = p_course and cs.state = 'completed'
        and exists (select 1 from public.ca_responses r2 where r2.session_id = cs.id and r2.student_id = v_student)
      union all
      -- Published assignment questions
      select 'assignment', a.title, coalesce(a.due_at, a.created_at), co.code, (e.q->>'bloomLevel')::int,
             ev.marks::numeric, coalesce((e.q->>'marks')::numeric, 0)
      from public.assignments a
      cross join lateral jsonb_array_elements(a.questions_json) as e(q)
      left join public.course_outcomes co on co.id::text = e.q->>'coId'
      join public.assignment_submissions sub on sub.assignment_id = a.id and sub.question_id = e.q->>'id' and sub.student_id = v_student
      join public.assignment_evaluations ev on ev.submission_id = sub.id and ev.accepted_at is not null
      where a.course_id = p_course and a.state = 'results_published'
      union all
      -- Tagged test items the student has marks for
      select 'test', t.name, t.test_date::timestamptz, co.code, (e.q->>'bloomLevel')::int,
             m.marks_obtained::numeric, coalesce((e.q->>'marks')::numeric, 0)
      from public.tests t
      cross join lateral jsonb_array_elements(t.items_json) as e(q)
      left join public.course_outcomes co on co.id::text = e.q->>'coId'
      join public.test_marks m on m.test_id = t.id and m.item_id = e.q->>'id' and m.student_id = v_student
      where t.course_id = p_course and t.tagged
    ) s
  ), '[]'::jsonb);
end;
$$;

-- 4. Notifications ---------------------------------------------------------------------------------
alter table public.student_profiles add column if not exists notifications_seen_at timestamptz;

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

create or replace function public.mark_notifications_seen()
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return; end if;
  insert into public.student_profiles (user_id, notifications_seen_at) values (auth.uid(), now())
  on conflict (user_id) do update set notifications_seen_at = now();
end;
$$;

grant execute on function public.my_ca_results(uuid), public.my_assignment_results(uuid), public.my_performance(uuid),
  public.my_notifications(), public.mark_notifications_seen() to authenticated;
revoke execute on function public.my_ca_results(uuid), public.my_assignment_results(uuid), public.my_performance(uuid),
  public.my_notifications(), public.mark_notifications_seen() from anon, public;
