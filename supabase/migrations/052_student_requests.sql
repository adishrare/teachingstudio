-- 052: Student requests (DPR ST-3 phone change, ST-8 correction and deletion of own data).
-- A student asks; a teacher of one of the student's courses answers. Approving a phone change frees the face-attendance phone
-- binding (the next successful check-in binds the new phone). Correction and deletion requests are recorded and answered;
-- the records themselves are changed by the teacher or institute under its retention policy (5.7), never automatically.

create table if not exists public.student_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('phone_change', 'correction', 'deletion')),
  message text not null default '' check (char_length(message) <= 600),
  status text not null default 'open' check (status in ('open', 'approved', 'declined')),
  response text not null default '' check (char_length(response) <= 600),
  decided_by uuid references public.profiles(id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists student_requests_user_idx on public.student_requests (user_id, created_at desc);
create unique index if not exists student_requests_one_open on public.student_requests (user_id, kind) where status = 'open';
alter table public.student_requests enable row level security;
revoke all on public.student_requests from anon, authenticated;

create or replace function public.student_request_create(p_kind text, p_message text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if auth.uid() is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  if not exists (select 1 from public.students s where s.user_id = auth.uid()) then return jsonb_build_object('ok', false, 'error', 'not_student'); end if;
  if p_kind not in ('phone_change', 'correction', 'deletion') then return jsonb_build_object('ok', false, 'error', 'kind'); end if;
  if p_kind in ('correction', 'deletion') and length(btrim(coalesce(p_message, ''))) < 5 then return jsonb_build_object('ok', false, 'error', 'message'); end if;
  if exists (select 1 from public.student_requests where user_id = auth.uid() and kind = p_kind and status = 'open') then
    return jsonb_build_object('ok', false, 'error', 'already_open');
  end if;
  insert into public.student_requests (user_id, kind, message) values (auth.uid(), p_kind, left(btrim(coalesce(p_message, '')), 600)) returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

create or replace function public.student_requests_mine() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'kind', r.kind, 'message', r.message, 'status', r.status, 'response', r.response,
    'createdAt', r.created_at, 'decidedAt', r.decided_at) order by r.created_at desc), '[]'::jsonb)
  from public.student_requests r where r.user_id = auth.uid();
$$;

-- For a teacher: requests (open first, then the last 30 days) from students enrolled in any of their courses.
create or replace function public.teacher_student_requests() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x order by (x ->> 'status') <> 'open', x ->> 'createdAt' desc), '[]'::jsonb) from (
    select jsonb_build_object('id', r.id, 'kind', r.kind, 'message', r.message, 'status', r.status, 'response', r.response, 'createdAt', r.created_at,
      'student', (select min(s.name) from public.students s where s.user_id = r.user_id),
      'roll', (select min(s.institute_roll_no) from public.students s where s.user_id = r.user_id),
      'courses', (select coalesce(jsonb_agg(distinct c.code), '[]'::jsonb) from public.students s2
                    join public.course_enrollments ce on ce.student_id = s2.id join public.courses c on c.id = ce.course_id
                   where s2.user_id = r.user_id and public.is_course_teacher(c.id))) as x
      from public.student_requests r
     where (r.status = 'open' or r.created_at > now() - interval '30 days')
       and exists (select 1 from public.students s3 join public.course_enrollments ce3 on ce3.student_id = s3.id
                    where s3.user_id = r.user_id and public.is_course_teacher(ce3.course_id))
  ) q;
$$;

create or replace function public.teacher_student_request_decide(p_id uuid, p_action text, p_response text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.student_requests;
begin
  if p_action not in ('approve', 'decline') then return jsonb_build_object('ok', false, 'error', 'action'); end if;
  select * into r from public.student_requests where id = p_id for update;
  if not found or r.status <> 'open' then return jsonb_build_object('ok', false, 'error', 'not_open'); end if;
  if not exists (select 1 from public.students s join public.course_enrollments ce on ce.student_id = s.id
                  where s.user_id = r.user_id and public.is_course_teacher(ce.course_id)) then
    raise exception 'Only a teacher of this student can answer.' using errcode = '42501';
  end if;
  update public.student_requests set status = case p_action when 'approve' then 'approved' else 'declined' end,
    response = left(btrim(coalesce(p_response, '')), 600), decided_by = auth.uid(), decided_at = now() where id = p_id;
  if p_action = 'approve' and r.kind = 'phone_change' then
    update public.face_enrolments set device_hash = null where user_id = r.user_id;
  end if;
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.student_request_create(text, text), public.student_requests_mine(), public.teacher_student_requests(), public.teacher_student_request_decide(uuid, text, text) from public, anon;
grant execute on function public.student_request_create(text, text), public.student_requests_mine(), public.teacher_student_requests(), public.teacher_student_request_decide(uuid, text, text) to authenticated;
