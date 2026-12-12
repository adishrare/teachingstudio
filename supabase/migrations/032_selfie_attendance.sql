-- Migration 032: selfie attendance.
--
-- A student enrols once: the phone turns the face into 128 numbers (an "embedding") and sends only those.
-- No photo is ever sent or stored. A teacher approves each enrolment in person. In class, the projector
-- shows a QR code that changes every 2 seconds; the student's registered phone scans it, passes a short
-- liveness check (blink twice, turn the head as asked) and sends a fresh embedding. The server compares the
-- two and keeps only the verdict and the distance, never the selfie.
--
-- Nothing in these tables can be read by clients directly (no policies, no grants). Every read and write goes
-- through the security-definer functions below, which check who is asking.

-- ---------------------------------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------------------------------
create table if not exists public.face_enrolments (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  embedding double precision[] not null,
  model text not null,
  device_hash text,                       -- the one registered phone (sha-256 of a random id kept on the phone)
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  consented_at timestamptz not null default now(),
  enrolled_at timestamptz not null default now(),
  decided_by uuid references public.profiles(id) on delete set null,
  decided_at timestamptz
);
alter table public.face_enrolments enable row level security;
revoke all on public.face_enrolments from anon, authenticated;
-- A phone belongs to one student.
create unique index if not exists face_enrolments_device_key on public.face_enrolments (device_hash) where device_hash is not null;

create table if not exists public.selfie_rounds (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  created_by uuid not null references public.profiles(id) on delete cascade,
  title text not null default '',
  secret bytea not null,
  rotation_sec integer not null default 2 check (rotation_sec between 1 and 10),
  opened_at timestamptz not null default now(),
  closed_at timestamptz
);
alter table public.selfie_rounds enable row level security;
revoke all on public.selfie_rounds from anon, authenticated;
create index if not exists selfie_rounds_course_idx on public.selfie_rounds (course_id, opened_at desc);

create table if not exists public.selfie_checkins (
  id uuid primary key default gen_random_uuid(),
  round_id uuid not null references public.selfie_rounds(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  device_hash text not null,
  challenge text not null check (challenge in ('left', 'right')),
  status text not null default 'claimed'
    check (status in ('claimed', 'matched', 'uncertain', 'no_match', 'expired', 'accepted', 'rejected')),
  distance double precision,              -- how far the fresh face is from the enrolled one (smaller is closer)
  claimed_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid references public.profiles(id) on delete set null
);
alter table public.selfie_checkins enable row level security;
revoke all on public.selfie_checkins from anon, authenticated;
-- One counted check-in per student per round, and one phone cannot serve two students in a round.
create unique index if not exists selfie_checkins_student_key on public.selfie_checkins (round_id, student_id)
  where status in ('matched', 'uncertain', 'accepted');
create unique index if not exists selfie_checkins_device_key on public.selfie_checkins (round_id, device_hash)
  where status in ('claimed', 'matched', 'uncertain', 'accepted');
create index if not exists selfie_checkins_round_idx on public.selfie_checkins (round_id);

-- ---------------------------------------------------------------------------------------------------
-- Helpers (not callable by clients)
-- ---------------------------------------------------------------------------------------------------
create or replace function public.face_valid_embedding(p_e double precision[])
returns boolean language sql immutable as $$
  select p_e is not null
     and array_length(p_e, 1) = 128
     and array_ndims(p_e) = 1
     and not exists (select 1 from unnest(p_e) as x where x is null or x <> x or abs(x) > 4)
     and (select sum(x * x) from unnest(p_e) as x) > 0.01;
$$;
revoke all on function public.face_valid_embedding(double precision[]) from public, anon, authenticated;

create or replace function public.face_distance(a double precision[], b double precision[])
returns double precision language sql immutable as $$
  select sqrt(sum((x - y) ^ 2)) from unnest(a, b) as t(x, y);
$$;
revoke all on function public.face_distance(double precision[], double precision[]) from public, anon, authenticated;

create or replace function public.device_digest(p_device text)
returns text language sql immutable as $$
  select encode(sha256(convert_to(p_device, 'UTF8')), 'hex');
$$;
revoke all on function public.device_digest(text) from public, anon, authenticated;

create or replace function public.selfie_slot_now(p_rotation integer)
returns bigint language sql stable as $$
  select floor(extract(epoch from clock_timestamp()) / greatest(p_rotation, 1))::bigint;
$$;
revoke all on function public.selfie_slot_now(integer) from public, anon, authenticated;

create or replace function public.selfie_token_for(p_round uuid, p_slot bigint)
returns text language sql stable security definer set search_path = public, extensions as $$
  select substr(encode(hmac(convert_to(p_round::text || '|' || p_slot, 'UTF8'), r.secret, 'sha256'), 'hex'), 1, 24)
  from public.selfie_rounds r where r.id = p_round;
$$;
revoke all on function public.selfie_token_for(uuid, bigint) from public, anon, authenticated;

-- A code is good while it is on screen and for one more rotation (time for the phone to read it and call).
create or replace function public.selfie_token_valid(p_round uuid, p_token text)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare
  v_rot integer;
  v_slot bigint;
begin
  select rotation_sec into v_rot from public.selfie_rounds where id = p_round;
  if v_rot is null or p_token is null or length(p_token) <> 24 then
    return false;
  end if;
  v_slot := public.selfie_slot_now(v_rot);
  return p_token = public.selfie_token_for(p_round, v_slot) or p_token = public.selfie_token_for(p_round, v_slot - 1);
end;
$$;
revoke all on function public.selfie_token_valid(uuid, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------
-- Student: enrol, see own status, withdraw
-- ---------------------------------------------------------------------------------------------------
create or replace function public.face_enrol(p_embedding double precision[], p_device text, p_model text, p_consent boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := auth.uid();
  v_hash text;
begin
  if v_user is null or not exists (select 1 from public.students where user_id = v_user) then
    return jsonb_build_object('ok', false, 'error', 'not_a_student');
  end if;
  if p_consent is not true then
    return jsonb_build_object('ok', false, 'error', 'consent_needed');
  end if;
  if not public.face_valid_embedding(p_embedding) then
    return jsonb_build_object('ok', false, 'error', 'bad_face_data');
  end if;
  if p_device is null or length(p_device) < 16 or length(p_device) > 100 then
    return jsonb_build_object('ok', false, 'error', 'bad_device');
  end if;
  v_hash := public.device_digest(p_device);
  if exists (select 1 from public.face_enrolments where device_hash = v_hash and user_id <> v_user) then
    return jsonb_build_object('ok', false, 'error', 'phone_in_use');
  end if;
  insert into public.face_enrolments (user_id, embedding, model, device_hash, status, consented_at, enrolled_at, decided_by, decided_at)
  values (v_user, p_embedding, left(coalesce(p_model, ''), 60), v_hash, 'pending', now(), now(), null, null)
  on conflict (user_id) do update
    set embedding = excluded.embedding, model = excluded.model, device_hash = excluded.device_hash,
        status = 'pending', consented_at = now(), enrolled_at = now(), decided_by = null, decided_at = null;
  return jsonb_build_object('ok', true, 'status', 'pending');
end;
$$;

create or replace function public.face_my_status(p_device text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  e public.face_enrolments;
begin
  select * into e from public.face_enrolments where user_id = auth.uid();
  if not found then
    return jsonb_build_object('enrolled', false);
  end if;
  return jsonb_build_object(
    'enrolled', true,
    'status', e.status,
    'enrolledAt', e.enrolled_at,
    'phoneOk', e.device_hash is null or (p_device is not null and e.device_hash = public.device_digest(p_device)),
    'phoneReset', e.device_hash is null
  );
end;
$$;

create or replace function public.face_delete_mine()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  delete from public.face_enrolments where user_id = auth.uid();
  return jsonb_build_object('ok', true);
end;
$$;

-- ---------------------------------------------------------------------------------------------------
-- Teacher: who has enrolled, approve / reject / allow a new phone / remove
-- ---------------------------------------------------------------------------------------------------
create or replace function public.face_roster(p_course uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_course_teacher(p_course) then
    raise exception 'Only the course teacher can see this.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'studentId', s.id,
      'name', s.name,
      'rollNo', s.institute_roll_no,
      'linked', s.user_id is not null,
      'status', coalesce(e.status, 'none'),
      'enrolledAt', e.enrolled_at,
      'phoneReset', e.user_id is not null and e.device_hash is null
    ) order by s.institute_roll_no)
    from public.course_enrollments ce
    join public.students s on s.id = ce.student_id
    left join public.face_enrolments e on e.user_id = s.user_id
    where ce.course_id = p_course
  ), '[]'::jsonb);
end;
$$;

create or replace function public.face_review(p_course uuid, p_student uuid, p_action text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_user uuid;
begin
  if not public.is_course_teacher(p_course) then
    raise exception 'Only the course teacher can do this.' using errcode = '42501';
  end if;
  select s.user_id into v_user
    from public.course_enrollments ce join public.students s on s.id = ce.student_id
   where ce.course_id = p_course and s.id = p_student;
  if not found then
    raise exception 'That student is not in this course.';
  end if;
  if v_user is null or not exists (select 1 from public.face_enrolments where user_id = v_user) then
    raise exception 'This student has not enrolled a face yet.';
  end if;
  if p_action = 'approve' then
    update public.face_enrolments set status = 'approved', decided_by = auth.uid(), decided_at = now() where user_id = v_user;
  elsif p_action = 'reject' then
    update public.face_enrolments set status = 'rejected', decided_by = auth.uid(), decided_at = now() where user_id = v_user;
  elsif p_action = 'reset_phone' then
    -- The next successful check-in binds whichever phone the student uses then.
    update public.face_enrolments set device_hash = null where user_id = v_user;
  elsif p_action = 'remove' then
    delete from public.face_enrolments where user_id = v_user;
  else
    raise exception 'Unknown action.';
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- ---------------------------------------------------------------------------------------------------
-- Teacher: run a round, show the changing QR, see and settle the results
-- ---------------------------------------------------------------------------------------------------
create or replace function public.selfie_round_start(p_course uuid, p_title text default '')
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_id uuid;
begin
  if not public.is_course_teacher(p_course) then
    raise exception 'Only the course teacher can do this.' using errcode = '42501';
  end if;
  update public.selfie_rounds set closed_at = now() where course_id = p_course and closed_at is null;
  insert into public.selfie_rounds (course_id, created_by, title, secret)
  values (p_course, auth.uid(), left(coalesce(p_title, ''), 120), gen_random_bytes(32))
  returning id into v_id;
  return jsonb_build_object('id', v_id);
end;
$$;

create or replace function public.selfie_round_end(p_round uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_course uuid;
begin
  select course_id into v_course from public.selfie_rounds where id = p_round;
  if v_course is null or not public.is_course_teacher(v_course) then
    raise exception 'Only the course teacher can do this.' using errcode = '42501';
  end if;
  update public.selfie_rounds set closed_at = coalesce(closed_at, now()) where id = p_round;
  -- Anything still waiting for a face is over.
  update public.selfie_checkins set status = 'expired' where round_id = p_round and status = 'claimed';
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.selfie_round_token(p_round uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  r public.selfie_rounds;
  v_slot bigint;
  v_now double precision := extract(epoch from clock_timestamp());
begin
  select * into r from public.selfie_rounds where id = p_round;
  if not found or not public.is_course_teacher(r.course_id) then
    raise exception 'Not your round.' using errcode = '42501';
  end if;
  if r.closed_at is not null then
    return jsonb_build_object('closed', true);
  end if;
  v_slot := public.selfie_slot_now(r.rotation_sec);
  return jsonb_build_object(
    'token', public.selfie_token_for(r.id, v_slot),
    'rotationSec', r.rotation_sec,
    'expiresInMs', ((v_slot + 1) * r.rotation_sec - v_now) * 1000
  );
end;
$$;

create or replace function public.selfie_round_results(p_round uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  r public.selfie_rounds;
begin
  select * into r from public.selfie_rounds where id = p_round;
  if not found or not public.is_course_teacher(r.course_id) then
    raise exception 'Not your round.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'closed', r.closed_at is not null,
    'openedAt', r.opened_at,
    'enrolled', (select count(*) from public.course_enrollments where course_id = r.course_id),
    'approved', (select count(*) from public.course_enrollments ce join public.students s on s.id = ce.student_id
                  join public.face_enrolments e on e.user_id = s.user_id and e.status = 'approved' where ce.course_id = r.course_id),
    'checkins', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id, 'studentId', c.student_id, 'name', s.name, 'rollNo', s.institute_roll_no,
        'status', c.status, 'distance', case when c.distance is null then null else round(c.distance::numeric, 3) end,
        'at', c.claimed_at
      ) order by c.claimed_at)
      from public.selfie_checkins c join public.students s on s.id = c.student_id
      where c.round_id = r.id and c.status <> 'expired'
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.selfie_round_active(p_course uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_id uuid;
begin
  if not public.is_course_teacher(p_course) then
    raise exception 'Only the course teacher can do this.' using errcode = '42501';
  end if;
  select id into v_id from public.selfie_rounds
   where course_id = p_course and closed_at is null and opened_at > now() - interval '6 hours'
   order by opened_at desc limit 1;
  return jsonb_build_object('id', v_id);
end;
$$;

-- The teacher settles a doubtful face: accept (present) or reject (absent).
create or replace function public.selfie_decide(p_checkin uuid, p_accept boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  c public.selfie_checkins;
  v_course uuid;
begin
  select * into c from public.selfie_checkins where id = p_checkin;
  if not found then
    raise exception 'No such check-in.';
  end if;
  select course_id into v_course from public.selfie_rounds where id = c.round_id;
  if not public.is_course_teacher(v_course) then
    raise exception 'Only the course teacher can do this.' using errcode = '42501';
  end if;
  if c.status in ('claimed', 'expired') then
    raise exception 'This check-in has no face to judge yet.';
  end if;
  if p_accept and exists (select 1 from public.selfie_checkins
        where round_id = c.round_id and student_id = c.student_id and id <> c.id and status in ('matched', 'accepted')) then
    return jsonb_build_object('ok', true, 'note', 'already_present');
  end if;
  update public.selfie_checkins
     set status = case when p_accept then 'accepted' else 'rejected' end, decided_by = auth.uid(), decided_at = now()
   where id = p_checkin;
  return jsonb_build_object('ok', true);
end;
$$;

-- ---------------------------------------------------------------------------------------------------
-- Student: scan the QR, then send a fresh face
-- ---------------------------------------------------------------------------------------------------
create or replace function public.selfie_claim(p_round uuid, p_token text, p_device text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  r public.selfie_rounds;
  v_user uuid := auth.uid();
  v_student uuid;
  e public.face_enrolments;
  v_hash text;
  v_id uuid;
  v_challenge text;
begin
  select * into r from public.selfie_rounds where id = p_round;
  if not found or r.closed_at is not null or r.opened_at < now() - interval '6 hours' then
    return jsonb_build_object('ok', false, 'error', 'round_closed');
  end if;
  select s.id into v_student
    from public.course_enrollments ce join public.students s on s.id = ce.student_id
   where ce.course_id = r.course_id and s.user_id = v_user limit 1;
  if v_student is null then
    return jsonb_build_object('ok', false, 'error', 'not_enrolled');
  end if;
  if p_device is null or length(p_device) < 16 or length(p_device) > 100 then
    return jsonb_build_object('ok', false, 'error', 'bad_device');
  end if;
  select * into e from public.face_enrolments where user_id = v_user;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'no_enrolment');
  end if;
  if e.status <> 'approved' then
    return jsonb_build_object('ok', false, 'error', case when e.status = 'pending' then 'awaiting_approval' else 'enrolment_rejected' end);
  end if;
  v_hash := public.device_digest(p_device);
  if e.device_hash is not null and e.device_hash <> v_hash then
    return jsonb_build_object('ok', false, 'error', 'other_phone');
  end if;
  if exists (select 1 from public.selfie_checkins where round_id = r.id and student_id = v_student and status in ('matched', 'accepted')) then
    return jsonb_build_object('ok', true, 'already', true);
  end if;
  if exists (select 1 from public.selfie_checkins where round_id = r.id and student_id = v_student and status = 'uncertain') then
    return jsonb_build_object('ok', false, 'error', 'awaiting_teacher');
  end if;
  if not public.selfie_token_valid(r.id, p_token) then
    return jsonb_build_object('ok', false, 'error', 'code_expired');
  end if;
  if (select count(*) from public.selfie_checkins where round_id = r.id and student_id = v_student) >= 6 then
    return jsonb_build_object('ok', false, 'error', 'too_many_tries');
  end if;
  if exists (select 1 from public.selfie_checkins
              where round_id = r.id and device_hash = v_hash and student_id <> v_student
                and status in ('claimed', 'matched', 'uncertain', 'accepted')) then
    return jsonb_build_object('ok', false, 'error', 'phone_used_by_another');
  end if;
  update public.selfie_checkins set status = 'expired'
   where round_id = r.id and student_id = v_student and status = 'claimed';
  v_challenge := (array['left', 'right'])[1 + floor(random() * 2)::int];
  insert into public.selfie_checkins (round_id, student_id, user_id, device_hash, challenge)
  values (r.id, v_student, v_user, v_hash, v_challenge)
  returning id into v_id;
  return jsonb_build_object('ok', true, 'checkinId', v_id, 'challenge', v_challenge, 'windowSec', 90);
end;
$$;

create or replace function public.selfie_submit(p_checkin uuid, p_embedding double precision[])
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  c public.selfie_checkins;
  e public.face_enrolments;
  v_d double precision;
  v_status text;
  v_match constant double precision := 0.50;   -- at or below: the same person
  v_maybe constant double precision := 0.60;   -- up to here: the teacher looks
begin
  select * into c from public.selfie_checkins where id = p_checkin and user_id = auth.uid();
  if not found then
    return jsonb_build_object('ok', false, 'error', 'unknown_checkin');
  end if;
  if c.status <> 'claimed' then
    return jsonb_build_object('ok', false, 'error', 'already_done', 'status', c.status);
  end if;
  if c.claimed_at < now() - interval '90 seconds'
     or exists (select 1 from public.selfie_rounds where id = c.round_id and closed_at is not null) then
    update public.selfie_checkins set status = 'expired' where id = c.id;
    return jsonb_build_object('ok', false, 'error', 'too_slow');
  end if;
  if not public.face_valid_embedding(p_embedding) then
    return jsonb_build_object('ok', false, 'error', 'bad_face_data');
  end if;
  select * into e from public.face_enrolments where user_id = c.user_id;
  if not found or e.status <> 'approved' then
    return jsonb_build_object('ok', false, 'error', 'no_enrolment');
  end if;
  v_d := public.face_distance(e.embedding, p_embedding);
  v_status := case when v_d <= v_match then 'matched' when v_d <= v_maybe then 'uncertain' else 'no_match' end;
  update public.selfie_checkins set status = v_status, distance = v_d, decided_at = now() where id = c.id;
  if v_status in ('matched', 'uncertain') and e.device_hash is null then
    update public.face_enrolments set device_hash = c.device_hash where user_id = c.user_id;
  end if;
  return jsonb_build_object('ok', true, 'status', v_status);
exception when unique_violation then
  return jsonb_build_object('ok', false, 'error', 'already_done');
end;
$$;

-- ---------------------------------------------------------------------------------------------------
-- Grants: signed-in users only; the functions check the role themselves
-- ---------------------------------------------------------------------------------------------------
do $$
declare
  f text;
begin
  foreach f in array array[
    'face_enrol(double precision[], text, text, boolean)', 'face_my_status(text)', 'face_delete_mine()',
    'face_roster(uuid)', 'face_review(uuid, uuid, text)',
    'selfie_round_start(uuid, text)', 'selfie_round_end(uuid)', 'selfie_round_token(uuid)',
    'selfie_round_results(uuid)', 'selfie_round_active(uuid)', 'selfie_decide(uuid, boolean)',
    'selfie_claim(uuid, text, text)', 'selfie_submit(uuid, double precision[])'
  ] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
