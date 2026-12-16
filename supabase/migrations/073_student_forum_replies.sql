-- 073: replies to the student's own forum posts (home screen, ST-4). Only the replier's role is returned, never a name, so an anonymous
-- classmate stays anonymous.
create or replace function public.my_forum_replies() returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x.j order by x.at desc), '[]'::jsonb) from (
    select r.created_at as at, jsonb_build_object('postId', p.id, 'courseId', p.course_id, 'code', c.code, 'title', p.title, 'at', r.created_at, 'by', r.author_role) as j
      from public.forum_replies r
      join public.forum_posts p on p.id = r.post_id and p.author_id = auth.uid()
      join public.courses c on c.id = p.course_id
     where r.author_id <> auth.uid() and r.created_at > now() - interval '7 days'
     order by r.created_at desc limit 10) x;
$$;
revoke all on function public.my_forum_replies() from public, anon, authenticated;
grant execute on function public.my_forum_replies() to authenticated;
