-- Migration 030: the Mastery check ranking moves live, like a game leaderboard.
-- Before: a student ranked only after finishing a check, so one who had answered 6% of it sat under "–"
-- with everyone who had done nothing. Now every right answer counts at once (10 points each, also in a
-- check still in progress), and anyone with points or progress is ranked: points first, then progress,
-- then shorter working time. Only students who have not touched any check stay unranked.

create or replace function public.mastery_points(a public.mastery_attempts, s public.mastery_sets)
returns integer language sql immutable as $$
  select case when a.status is null then 0
    when a.status = 'in_progress' then a.correct_count * 10
    else
    a.correct_count * 10
    + case when a.status = 'passed' then
        (case a.round when 1 then 100 when 2 then 60 when 3 then 40 else 20 end)
        + round(100 * greatest(0, 1 - a.active_seconds / 1800.0))::int
        + (case when s.released_at is not null and a.finished_at <= s.released_at + interval '24 hours' then 50
                when s.released_at is not null and a.finished_at <= s.released_at + interval '72 hours' then 25 else 0 end)
      else 0 end
  end;
$$;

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
    case when per.finished = 0 and per.points = 0 and per.progress = 0 then null
         else (rank() over (order by (per.finished = 0 and per.points = 0 and per.progress = 0), per.points desc, per.progress desc, per.active_seconds asc, per.last_finished asc nulls last, per.student_id))::int end
  from per;
$$;
revoke execute on function public.mastery_ranking(uuid), public.mastery_points(public.mastery_attempts, public.mastery_sets) from public, anon, authenticated;

-- Opening a teacher's Google Drive file for a student. The browser could only read it with a public link and
-- the project's referrer-restricted API key, which Google refuses (403) from any address not on the key's list.
-- Now the "drive" function can read the file with the teacher's own connection, but only after this check:
-- it returns the teacher who owns the file when the signed-in caller may read it (the course's teacher, or an
-- enrolled student for a file that is visible and unlocked, or cited by a released class note).
create or replace function public.drive_file_owner(p_path text)
returns uuid language sql stable security definer set search_path = public as $$
  select c.teacher_id
  from public.materials m
  join public.courses c on c.id = m.course_id
  where p_path like 'gdrive:%'
    and exists (
      select 1 from jsonb_array_elements(m.versions) v
      where v->>'storagePath' = p_path and (v->>'version')::int = m.current_version
    )
    and (
      public.is_course_teacher(m.course_id)
      or (public.is_course_student(m.course_id)
          and ((public.material_is_visible(m.id) and public.material_unlocked(m.id)) or public.material_cited_by_note(m.id)))
    )
  limit 1;
$$;
revoke execute on function public.drive_file_owner(text) from public, anon;
grant execute on function public.drive_file_owner(text) to authenticated;
