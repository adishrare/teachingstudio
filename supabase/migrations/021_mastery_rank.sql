-- EduLoom
-- Migration 021: Mastery check part 2 — game points, ranks, a leaderboard students can all see,
-- badges for holding first place, and the teacher's results report. No marks are given; points
-- only decide the order. Safe to run more than once.
--
-- Points for one finished check (at most 450):
--   10 for each right answer (200 at most)
--   passed: 100 if in the first round, 60 in the second, 40 in the third, 20 after that
--   passed: up to 100 for speed (all 100 at once, none after 30 minutes of working time)
--   passed: 50 if finished within 24 hours of release, 25 within 72 hours
--   ended early: only the points for right answers.
-- Order: more points first; then less working time; then who finished earlier.

create table if not exists public.mastery_leader_log (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  student_id uuid references public.students(id) on delete set null,
  since timestamptz not null default now()
);
create index if not exists mastery_leader_log_course on public.mastery_leader_log (course_id, since desc);

create table if not exists public.mastery_badges (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  kind text not null check (kind in ('gold', 'diamond', 'mastery')),
  held_since timestamptz not null,
  earned_at timestamptz not null,
  topics text[] not null default '{}',
  unique (course_id, student_id, kind, held_since)
);

alter table public.mastery_leader_log enable row level security;
alter table public.mastery_badges enable row level security;
drop policy if exists "mastery_leader_log_teacher_select" on public.mastery_leader_log;
create policy "mastery_leader_log_teacher_select" on public.mastery_leader_log for select using (public.is_course_teacher(course_id));
drop policy if exists "mastery_badges_teacher_select" on public.mastery_badges;
create policy "mastery_badges_teacher_select" on public.mastery_badges for select using (public.is_course_teacher(course_id));
grant select on public.mastery_leader_log, public.mastery_badges to authenticated;
revoke all on public.mastery_leader_log, public.mastery_badges from anon;

create or replace function public.mastery_points(a public.mastery_attempts, s public.mastery_sets)
returns integer language sql immutable as $$
  select case when a.status is null or a.status = 'in_progress' then 0 else
    a.correct_count * 10
    + case when a.status = 'passed' then
        (case a.round when 1 then 100 when 2 then 60 when 3 then 40 else 20 end)
        + round(100 * greatest(0, 1 - a.active_seconds / 1800.0))::int
        + (case when s.released_at is not null and a.finished_at <= s.released_at + interval '24 hours' then 50
                when s.released_at is not null and a.finished_at <= s.released_at + interval '72 hours' then 25 else 0 end)
      else 0 end
  end;
$$;

-- Every enrolled student with points, finished checks, progress and rank (null until one check is finished).
create or replace function public.mastery_ranking(p_course uuid)
returns table (student_id uuid, points integer, finished integer, total_sets integer, progress numeric, active_seconds integer, last_finished timestamptz, rank integer)
language sql stable security definer set search_path = public as $$
  with sets as (select * from public.mastery_sets where course_id = p_course and status = 'ready'),
  n as (select count(*)::int as c from sets),
  per as (
    select ce.student_id,
      coalesce(sum(public.mastery_points(a, s)), 0)::int as points,
      count(a.id) filter (where a.status in ('passed', 'forced'))::int as finished,
      (select c from n) as total_sets,
      case when (select c from n) = 0 then 0 else
        coalesce(sum(case when a.status in ('passed', 'forced') then 1.0
                          when a.status = 'in_progress' then least(0.99, a.correct_count / greatest(1.0, jsonb_array_length(a.slots) * s.pass_percent / 100.0))
                          else 0 end), 0) / (select c from n) end as progress,
      coalesce(sum(a.active_seconds) filter (where a.status in ('passed', 'forced')), 0)::int as active_seconds,
      max(a.finished_at) as last_finished
    from public.course_enrollments ce
    left join sets s on true
    left join public.mastery_attempts a on a.set_id = s.id and a.student_id = ce.student_id
    where ce.course_id = p_course
    group by ce.student_id
  )
  select per.student_id, per.points, per.finished, per.total_sets, per.progress, per.active_seconds, per.last_finished,
    case when per.finished = 0 then null
         else (rank() over (order by (per.finished = 0), per.points desc, per.active_seconds asc, per.last_finished asc nulls last, per.student_id))::int end
  from per;
$$;
revoke execute on function public.mastery_ranking(uuid), public.mastery_points(public.mastery_attempts, public.mastery_sets) from public, anon, authenticated;

-- Who holds first place, since when, and the badges that earns (7 days gold, 14 diamond, 30 mastery).
create or replace function public.mastery_refresh(p_course uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_leader uuid; v_last public.mastery_leader_log; k record; v_topics text[];
begin
  select r.student_id into v_leader from public.mastery_ranking(p_course) r where r.rank = 1 order by r.student_id limit 1;
  select * into v_last from public.mastery_leader_log where course_id = p_course order by since desc limit 1;
  if v_last.id is null and v_leader is not null or v_last.id is not null and v_last.student_id is distinct from v_leader then
    insert into public.mastery_leader_log (course_id, student_id) values (p_course, v_leader) returning * into v_last;
  end if;
  if v_last.student_id is not null then
    for k in select * from (values ('gold', 7), ('diamond', 14), ('mastery', 30)) as t(kind, days) loop
      if now() >= v_last.since + make_interval(days => k.days) then
        v_topics := array(
          select distinct s.title from public.mastery_attempts a join public.mastery_sets s on s.id = a.set_id
          where s.course_id = p_course and a.student_id = v_last.student_id and a.status in ('passed', 'forced')
            and a.finished_at >= v_last.since and a.finished_at <= v_last.since + make_interval(days => k.days));
        insert into public.mastery_badges (course_id, student_id, kind, held_since, earned_at, topics)
        values (p_course, v_last.student_id, k.kind, v_last.since, v_last.since + make_interval(days => k.days), v_topics)
        on conflict (course_id, student_id, kind, held_since) do nothing;
      end if;
    end loop;
  end if;
end;
$$;
revoke execute on function public.mastery_refresh(uuid) from public, anon, authenticated;

create or replace function public.mastery_after_finish()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status in ('passed', 'forced') and old.status is distinct from new.status then
    perform public.mastery_refresh((select course_id from public.mastery_sets where id = new.set_id));
  end if;
  return new;
end;
$$;
drop trigger if exists mastery_attempts_finish on public.mastery_attempts;
create trigger mastery_attempts_finish after update of status on public.mastery_attempts
  for each row execute function public.mastery_after_finish();

-- What a student sees: everyone in the course, by first name and the last 4 characters of the roll number.
create or replace function public.mastery_leaderboard(p_course uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_me uuid; v_since timestamptz; v_leader uuid;
begin
  v_me := public.my_student_in_course(p_course);
  if v_me is null then raise exception 'You are not enrolled in this course.'; end if;
  perform public.mastery_refresh(p_course);
  select student_id, since into v_leader, v_since from public.mastery_leader_log where course_id = p_course order by since desc limit 1;
  return jsonb_build_object(
    'totalSets', (select count(*) from public.mastery_sets where course_id = p_course and status = 'ready'),
    'leaderSince', case when v_leader is null then null else v_since end,
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
        'rank', r.rank, 'label', split_part(btrim(st.name), ' ', 1) || ' ' || right(btrim(st.institute_roll_no), 4),
        'points', r.points, 'finished', r.finished, 'progress', round(r.progress * 100),
        'me', r.student_id = v_me, 'leader', r.student_id = v_leader and r.rank = 1,
        'gold', (select count(*) from public.mastery_badges b where b.course_id = p_course and b.student_id = r.student_id and b.kind = 'gold'),
        'diamond', (select count(*) from public.mastery_badges b where b.course_id = p_course and b.student_id = r.student_id and b.kind = 'diamond'),
        'mastery', (select count(*) from public.mastery_badges b where b.course_id = p_course and b.student_id = r.student_id and b.kind = 'mastery')
      ) order by r.rank nulls last, r.progress desc, split_part(btrim(st.name), ' ', 1))
      from public.mastery_ranking(p_course) r join public.students st on st.id = r.student_id), '[]'::jsonb),
    'myBadges', coalesce((
      select jsonb_agg(jsonb_build_object('kind', b.kind, 'earnedAt', b.earned_at, 'topics', b.topics) order by b.earned_at desc)
      from public.mastery_badges b where b.course_id = p_course and b.student_id = v_me), '[]'::jsonb)
  );
end;
$$;

-- The teacher's results: per check and per student.
create or replace function public.mastery_report(p_course uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.is_course_teacher(p_course) then raise exception 'Only the course teacher can see this.'; end if;
  perform public.mastery_refresh(p_course);
  return jsonb_build_object(
    'students', (select count(*) from public.course_enrollments where course_id = p_course),
    'sets', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id, 'title', s.title, 'status', s.status, 'releasedAt', s.released_at,
        'started', (select count(*) from public.mastery_attempts a where a.set_id = s.id),
        'finished', (select count(*) from public.mastery_attempts a where a.set_id = s.id and a.status in ('passed', 'forced')),
        'passed', (select count(*) from public.mastery_attempts a where a.set_id = s.id and a.status = 'passed'),
        'forced', (select count(*) from public.mastery_attempts a where a.set_id = s.id and a.status = 'forced'),
        'firstTry', (select count(*) from public.mastery_attempts a where a.set_id = s.id and a.first_round_pass),
        'avgRounds', (select round(avg(a.round), 1) from public.mastery_attempts a where a.set_id = s.id and a.status in ('passed', 'forced')),
        'avgSeconds', (select round(avg(a.active_seconds)) from public.mastery_attempts a where a.set_id = s.id and a.status in ('passed', 'forced')),
        'fastest', (select jsonb_build_object('name', st.name, 'rollNo', st.institute_roll_no, 'seconds', a.active_seconds)
                    from public.mastery_attempts a join public.students st on st.id = a.student_id
                    where a.set_id = s.id and a.status = 'passed' order by a.active_seconds asc, a.finished_at asc limit 1),
        'missed', coalesce((
          select jsonb_agg(m order by m."wrongPct" desc) from (
            select q.slot, min(q.text) as text, round(100.0 * count(*) filter (where not an.correct) / count(*)) as "wrongPct", count(*) as answers
            from public.mastery_answers an join public.mastery_questions q on q.id = an.question_id
            join public.mastery_attempts a on a.id = an.attempt_id
            where a.set_id = s.id and q.variant = 0
            group by q.slot having count(*) >= 2 and count(*) filter (where not an.correct) > 0
            order by 3 desc limit 5) m), '[]'::jsonb)
      ) order by s.created_at)
      from public.mastery_sets s where s.course_id = p_course and s.status in ('ready', 'off')), '[]'::jsonb),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
        'studentId', r.student_id, 'name', st.name, 'rollNo', st.institute_roll_no, 'rank', r.rank, 'points', r.points,
        'finished', r.finished, 'progress', round(r.progress * 100), 'seconds', r.active_seconds,
        'perSet', coalesce((
          select jsonb_agg(jsonb_build_object('setId', a.set_id, 'status', a.status, 'round', a.round, 'correct', a.correct_count,
            'total', jsonb_array_length(a.slots), 'seconds', a.active_seconds, 'finishedAt', a.finished_at,
            'points', public.mastery_points(a, s)) order by s.created_at)
          from public.mastery_attempts a join public.mastery_sets s on s.id = a.set_id and s.course_id = p_course
          where a.student_id = r.student_id), '[]'::jsonb),
        'gold', (select count(*) from public.mastery_badges b where b.course_id = p_course and b.student_id = r.student_id and b.kind = 'gold'),
        'diamond', (select count(*) from public.mastery_badges b where b.course_id = p_course and b.student_id = r.student_id and b.kind = 'diamond'),
        'mastery', (select count(*) from public.mastery_badges b where b.course_id = p_course and b.student_id = r.student_id and b.kind = 'mastery')
      ) order by r.rank nulls last, st.name)
      from public.mastery_ranking(p_course) r join public.students st on st.id = r.student_id), '[]'::jsonb)
  );
end;
$$;

grant execute on function public.mastery_leaderboard(uuid), public.mastery_report(uuid) to authenticated;
revoke execute on function public.mastery_leaderboard(uuid), public.mastery_report(uuid) from anon;
