-- 050: (1) the AI usage meter accepts Claude as a provider; (2) a teacher whose address has been granted the teacher role
-- (Wingfold Control's Promoted list does this) can be created even when sign-up is limited to institute domains.
alter table public.ai_usage drop constraint if exists ai_usage_provider_check;
alter table public.ai_usage add constraint ai_usage_provider_check check (provider in ('gemini', 'groq', 'cache', 'paid', 'claude'));

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_domains jsonb;
  v_domain text := lower(split_part(new.email, '@', 2));
  v_role public.app_role;
begin
  select value into v_domains from public.app_settings where key = 'allowed_email_domains';
  if v_domains is not null and jsonb_array_length(v_domains) > 0
     and not public.teacher_signup_open()
     and not exists (select 1 from public.role_grants g where g.email = lower(new.email) and g.role::text in ('collaborator', 'teacher'))
     and not exists (select 1 from jsonb_array_elements_text(v_domains) d where lower(d) = v_domain) then
    raise exception 'Sign-up is limited to institute email addresses.' using errcode = '42501';
  end if;

  select role into v_role from public.role_grants where email = lower(new.email);

  insert into public.profiles (id, email, role, full_name)
  values (
    new.id,
    lower(new.email),
    coalesce(v_role, 'student'),
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', '')
  )
  on conflict (id) do nothing;

  update public.students set user_id = new.id
  where lower(email) = lower(new.email) and user_id is null;

  update public.course_collaborators set user_id = new.id, status = 'active'
  where lower(email) = lower(new.email) and user_id is null and status <> 'removed';

  return new;
end;
$$;
