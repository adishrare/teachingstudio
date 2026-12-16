-- 072: learning gain from student practice, for the course teacher. Class figures only, and only when at least 5 students have two finished sets,
-- so no single student can be picked out. Gain is Hake's normalised gain: the share of the possible improvement achieved, first set against latest.
create or replace function public.practice_gain(p_course uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_n integer; v_first numeric; v_last numeric; v_gain numeric; v_high integer; v_med integer; v_low integer; v_using integer;
begin
  if not public.is_course_teacher(p_course) then return jsonb_build_object('ok', false); end if;
  select count(distinct user_id)::int into v_using from public.practice_sets where course_id = p_course and submitted_at is not null;
  with s as (
    select user_id, 100.0 * score / nullif(jsonb_array_length(questions), 0) as pct,
           row_number() over (partition by user_id order by submitted_at) as rn, count(*) over (partition by user_id) as c,
           row_number() over (partition by user_id order by submitted_at desc) as rn_desc
      from public.practice_sets where course_id = p_course and submitted_at is not null and score is not null),
  pairs as (
    select f.user_id, f.pct as p0, l.pct as p1 from s f join s l on l.user_id = f.user_id and l.rn_desc = 1 where f.rn = 1 and f.c >= 2),
  g as (select p0, p1, case when p0 < 100 then (p1 - p0) / (100 - p0) end as gain from pairs)
  select count(*)::int, round(avg(p0))::numeric, round(avg(p1))::numeric, round(avg(gain)::numeric, 2),
         count(*) filter (where gain >= 0.7)::int, count(*) filter (where gain >= 0.3 and gain < 0.7)::int, count(*) filter (where gain < 0.3)::int
    into v_n, v_first, v_last, v_gain, v_high, v_med, v_low from g;
  if coalesce(v_n, 0) < 5 then return jsonb_build_object('ok', true, 'enough', false, 'students', coalesce(v_n, 0), 'using', v_using); end if;
  return jsonb_build_object('ok', true, 'enough', true, 'students', v_n, 'using', v_using, 'meanFirst', v_first, 'meanLatest', v_last, 'gain', v_gain, 'high', v_high, 'medium', v_med, 'low', v_low);
end $$;
revoke all on function public.practice_gain(uuid) from public, anon, authenticated;
grant execute on function public.practice_gain(uuid) to authenticated;
