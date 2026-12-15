-- 053: Verified teachers and automatic deletion of old face numbers.
--
-- 1. A self-registered teacher is "verified" when their email is on an institute domain (app_settings 'allowed_email_domains') or
--    the institute invited them (a role_grants row); the institute admin can also verify or unverify anyone by hand (two-step session).
--    Verification is recorded in teacher_registrations.verified_at, which used to stay empty.
-- 2. Face numbers (embeddings) are deleted automatically once older than app_settings 'face_retention_days' (default 365).
--    Students simply enrol again. No photo is ever stored (032). Check-in verdicts stay; they hold no face data.

-- ---- 1. verified teachers
create or replace function public.teacher_email_verified(p_email text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.role_grants g where g.email = lower(p_email))
      or exists (select 1 from public.app_settings s, jsonb_array_elements_text(s.value) d
                  where s.key = 'allowed_email_domains' and jsonb_typeof(s.value) = 'array' and lower(d) = lower(split_part(p_email, '@', 2)));
$$;
revoke all on function public.teacher_email_verified(text) from public, anon, authenticated;

create or replace function public.teacher_registration_verify() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.verified_at is null and public.teacher_email_verified((select email from public.profiles where id = new.user_id)) then
    new.verified_at := now();
  end if;
  return new;
end $$;
drop trigger if exists teacher_registration_verify on public.teacher_registrations;
create trigger teacher_registration_verify before insert on public.teacher_registrations
  for each row execute function public.teacher_registration_verify();

update public.teacher_registrations t set verified_at = now()
 where verified_at is null and public.teacher_email_verified((select email from public.profiles where id = t.user_id));

create or replace function public.adm_self_registered() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_r text := public.adm_check(null);
begin
  if v_r is not null then return public.adm_refuse(v_r, 'self_registered', null); end if;
  if not public.adm_is_institute_admin() then return public.adm_refuse('not_allowed', 'self_registered', null); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', t.user_id, 'name', t.full_name, 'email', p.email, 'institution', t.institution,
      'country', t.country, 'designation', t.designation, 'registeredAt', t.registered_at, 'verifiedAt', t.verified_at)
      order by (t.verified_at is not null), t.registered_at desc)
    from public.teacher_registrations t join public.profiles p on p.id = t.user_id), '[]'::jsonb);
end $$;

create or replace function public.adm_verify_teacher(p_user uuid, p_verified boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_r text := public.adm_check(null);
begin
  if v_r is not null then return public.adm_refuse(v_r, 'verify_teacher', null); end if;
  if not public.adm_is_institute_admin() then return public.adm_refuse('not_allowed', 'verify_teacher', null); end if;
  update public.teacher_registrations set verified_at = case when coalesce(p_verified, true) then now() else null end where user_id = p_user;
  if not found then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  perform public.adm_log('verify_teacher', 'teacher', p_user::text, null, jsonb_build_object('verified', coalesce(p_verified, true)));
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.adm_self_registered(), public.adm_verify_teacher(uuid, boolean) from public, anon;
grant execute on function public.adm_self_registered(), public.adm_verify_teacher(uuid, boolean) to authenticated;

-- ---- 2. face data retention
insert into public.app_settings (key, value) values ('face_retention_days', '365'::jsonb) on conflict (key) do nothing;

create or replace function public.face_purge_expired() returns integer
language sql security definer set search_path = public as $$
  with gone as (
    delete from public.face_enrolments
     where enrolled_at < now() - make_interval(days => greatest(30, coalesce((select (value #>> '{}')::integer from public.app_settings where key = 'face_retention_days'), 365)))
    returning 1)
  select count(*)::integer from gone;
$$;
revoke all on function public.face_purge_expired() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    if exists (select 1 from cron.job where jobname = 'eduloom-purge-faces') then
      perform cron.unschedule('eduloom-purge-faces');
    end if;
    perform cron.schedule('eduloom-purge-faces', '50 20 * * *', 'select public.face_purge_expired()');
  end if;
end $$;
