-- Migration 033: selfie attendance only from the institute network.
-- A web page cannot read which Wi-Fi a phone is on, so the server checks the public address the request came
-- from. The teacher saves the institute's address (or range) once, from the campus network; registering a face
-- and marking attendance are refused from anywhere else, such as mobile data or a home connection.
-- Run after 032.

create table if not exists public.campus_networks (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.profiles(id) on delete cascade,
  label text not null default '',
  cidr inet not null,
  created_at timestamptz not null default now(),
  unique (teacher_id, cidr)
);
alter table public.campus_networks enable row level security;
revoke all on public.campus_networks from anon, authenticated;

-- The address the request came from, as the platform in front of the database reports it.
create or replace function public.request_ip()
returns inet language plpgsql stable set search_path = public as $$
declare
  h json;
  v text;
begin
  begin
    h := nullif(current_setting('request.headers', true), '')::json;
  exception when others then
    return null;
  end;
  if h is null then return null; end if;
  v := coalesce(nullif(h->>'cf-connecting-ip', ''), nullif(h->>'x-real-ip', ''), nullif(split_part(coalesce(h->>'x-forwarded-for', ''), ',', 1), ''));
  if v is null then return null; end if;
  return trim(v)::inet;
exception when others then
  return null;
end;
$$;
revoke all on function public.request_ip() from public, anon, authenticated;

-- Is this request from one of the teacher's saved institute networks?
create or replace function public.campus_ip_ok(p_teacher uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select exists (select 1 from public.campus_networks n where n.teacher_id = p_teacher and public.request_ip() <<= n.cidr)), false);
$$;
revoke all on function public.campus_ip_ok(uuid) from public, anon, authenticated;

-- May this student register a face from here? Yes from the network of any teacher of their courses.
create or replace function public.student_on_campus()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1
      from public.students s
      join public.course_enrollments ce on ce.student_id = s.id
      join public.courses c on c.id = ce.course_id
      join public.campus_networks n on n.teacher_id = c.teacher_id
     where s.user_id = auth.uid() and public.request_ip() <<= n.cidr
  );
$$;
revoke all on function public.student_on_campus() from public, anon, authenticated;

-- Teacher: manage the saved networks.
create or replace function public.campus_list()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.courses where teacher_id = auth.uid()) and not exists (select 1 from public.campus_networks where teacher_id = auth.uid()) then
    raise exception 'Only teachers can do this.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'myIp', host(public.request_ip()),
    'onCampus', public.campus_ip_ok(auth.uid()),
    'networks', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'label', label, 'cidr', cidr::text) order by created_at) from public.campus_networks where teacher_id = auth.uid()), '[]'::jsonb)
  );
end;
$$;

-- Save the network you are on right now (a single address, or the /64 for IPv6), or a range you type.
create or replace function public.campus_add(p_label text, p_cidr text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_net inet;
begin
  if not exists (select 1 from public.courses where teacher_id = auth.uid()) then
    raise exception 'Only teachers can do this.' using errcode = '42501';
  end if;
  if p_cidr is null or btrim(p_cidr) = '' then
    v_net := public.request_ip();
    if v_net is null then
      return jsonb_build_object('ok', false, 'error', 'no_address');
    end if;
    if family(v_net) = 6 then v_net := set_masklen(v_net, 64); end if;
  else
    begin
      v_net := btrim(p_cidr)::inet;
    exception when others then
      return jsonb_build_object('ok', false, 'error', 'bad_range');
    end;
    -- Refuse ranges so wide that they would let almost anyone in.
    if (family(v_net) = 4 and masklen(v_net) < 16) or (family(v_net) = 6 and masklen(v_net) < 48) then
      return jsonb_build_object('ok', false, 'error', 'range_too_wide');
    end if;
  end if;
  insert into public.campus_networks (teacher_id, label, cidr) values (auth.uid(), left(coalesce(p_label, ''), 60), v_net)
  on conflict (teacher_id, cidr) do update set label = excluded.label;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.campus_remove(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  delete from public.campus_networks where id = p_id and teacher_id = auth.uid();
  return jsonb_build_object('ok', true);
end;
$$;

-- Students: are they on the institute network now?
create or replace function public.campus_check()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  return jsonb_build_object('onCampus', public.student_on_campus());
end;
$$;

create or replace function public.face_enrol(p_embedding double precision[], p_device text, p_model text, p_consent boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := auth.uid();
  v_hash text;
begin
  if v_user is null or not exists (select 1 from public.students where user_id = v_user) then
    return jsonb_build_object('ok', false, 'error', 'not_a_student');
  end if;
  if not public.student_on_campus() then
    return jsonb_build_object('ok', false, 'error', 'off_campus');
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
  if not public.campus_ip_ok(r.created_by) then
    return jsonb_build_object('ok', false, 'error', 'off_campus');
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
  if not public.campus_ip_ok((select created_by from public.selfie_rounds where id = c.round_id)) then
    return jsonb_build_object('ok', false, 'error', 'off_campus');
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

create or replace function public.selfie_round_start(p_course uuid, p_title text default '')
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_id uuid;
begin
  if not public.is_course_teacher(p_course) then
    raise exception 'Only the course teacher can do this.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.campus_networks where teacher_id = auth.uid()) then
    return jsonb_build_object('error', 'network_not_set');
  end if;
  update public.selfie_rounds set closed_at = now() where course_id = p_course and closed_at is null;
  insert into public.selfie_rounds (course_id, created_by, title, secret)
  values (p_course, auth.uid(), left(coalesce(p_title, ''), 120), gen_random_bytes(32))
  returning id into v_id;
  return jsonb_build_object('id', v_id);
end;
$$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'campus_list()', 'campus_add(text, text)', 'campus_remove(uuid)', 'campus_check()',
    'face_enrol(double precision[], text, text, boolean)', 'selfie_claim(uuid, text, text)',
    'selfie_submit(uuid, double precision[])', 'selfie_round_start(uuid, text)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
