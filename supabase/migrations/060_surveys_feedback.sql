-- 060: programme surveys and curriculum feedback (DPR GA-6 to GA-10).
--  * Three surveys per programme and year: exit (final-year students, in the app, once each, answers kept anonymous), alumni and employer
--    (single-use link, no account). Each asks for a 1 to 3 rating of every PO and PSO, plus the department's own free-text questions.
--  * Contact details (name, organisation, email) are encrypted with a key kept in a table nobody can read directly, are held only with
--    the recorded consent of the person, and can be wiped when a survey closes. Nothing is sent from here: the admin copies the link
--    or the invitation list, and marks it sent (no mailer is connected).
--  * Results show the number of responses; fewer than the department's limit (default 10) are marked low response.
--  * Curriculum feedback from faculty, industry experts and the Board of Studies is recorded as dated entries.

alter table public.gap_settings add column if not exists low_response integer not null default 10 check (low_response between 1 and 200);

create table if not exists public.survey_key (id boolean primary key default true check (id), key text not null);
insert into public.survey_key (key) values (replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')) on conflict (id) do nothing;
alter table public.survey_key enable row level security;
revoke all on public.survey_key from anon, authenticated;

create table if not exists public.surveys (
  id uuid primary key default gen_random_uuid(),
  programme_id uuid not null references public.programmes(id) on delete cascade,
  kind text not null check (kind in ('exit', 'alumni', 'employer')),
  academic_year text not null check (academic_year ~ '^\d{4}-\d{4}$'),
  title text not null check (length(btrim(title)) between 1 and 160),
  intro text not null default '' check (length(intro) <= 1500),
  final_semester integer check (final_semester is null or final_semester between 1 and 12),
  questions jsonb not null default '[]'::jsonb check (jsonb_typeof(questions) = 'array' and jsonb_array_length(questions) <= 8),
  outcomes jsonb not null default '[]'::jsonb,
  status text not null default 'draft' check (status in ('draft', 'open', 'closed')),
  created_by uuid, created_at timestamptz not null default now(),
  check (kind <> 'exit' or final_semester is not null)
);
create index if not exists surveys_programme_idx on public.surveys (programme_id, academic_year);
create table if not exists public.survey_invites (
  id uuid primary key default gen_random_uuid(),
  survey_id uuid not null references public.surveys(id) on delete cascade,
  token_hash text unique,
  name_enc bytea, org_enc bytea, email_enc bytea,
  consent_at timestamptz,
  sent_at timestamptz, reminders integer not null default 0, last_reminder_at timestamptz,
  responded_at timestamptz, created_at timestamptz not null default now()
);
create index if not exists survey_invites_survey_idx on public.survey_invites (survey_id);
create table if not exists public.survey_responses (
  id uuid primary key default gen_random_uuid(),
  survey_id uuid not null references public.surveys(id) on delete cascade,
  ratings jsonb not null, comments jsonb not null default '{}'::jsonb,
  submitted_at timestamptz not null default now()
);
create index if not exists survey_responses_survey_idx on public.survey_responses (survey_id);
create table if not exists public.survey_exit_done (survey_id uuid not null references public.surveys(id) on delete cascade, user_id uuid not null, done_at timestamptz not null default now(), primary key (survey_id, user_id));
create table if not exists public.curriculum_feedback (
  id uuid primary key default gen_random_uuid(),
  programme_id uuid not null references public.programmes(id) on delete cascade,
  held_on date not null,
  forum text not null check (length(btrim(forum)) between 1 and 120),
  participants text not null default '' check (length(participants) <= 600),
  points text not null check (length(btrim(points)) between 1 and 3000),
  po_codes text[] not null default '{}',
  created_by uuid, created_at timestamptz not null default now()
);
create index if not exists curriculum_feedback_idx on public.curriculum_feedback (programme_id, held_on desc);
alter table public.surveys enable row level security;
revoke all on public.surveys from anon, authenticated;
alter table public.survey_invites enable row level security;
revoke all on public.survey_invites from anon, authenticated;
alter table public.survey_responses enable row level security;
revoke all on public.survey_responses from anon, authenticated;
alter table public.survey_exit_done enable row level security;
revoke all on public.survey_exit_done from anon, authenticated;
alter table public.curriculum_feedback enable row level security;
revoke all on public.curriculum_feedback from anon, authenticated;

create or replace function public.survey_enc(p text) returns bytea language sql security definer set search_path = public, extensions as $$
  select pgp_sym_encrypt(coalesce(p, ''), (select key from public.survey_key));
$$;
create or replace function public.survey_dec(p bytea) returns text language sql security definer set search_path = public, extensions as $$
  select case when p is null then null else pgp_sym_decrypt(p, (select key from public.survey_key)) end;
$$;
create or replace function public.survey_token_hash(p text) returns text language sql stable set search_path = public, extensions as $$
  select encode(digest(p, 'sha256'), 'hex');
$$;
create or replace function public.survey_dept(p_survey uuid) returns text language sql stable security definer set search_path = public as $$
  select g.department from public.surveys s join public.programmes g on g.id = s.programme_id where s.id = p_survey;
$$;

-- The gap rules now also hold the low-response limit.
create or replace function public.gap_settings_of(p_dept text) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce((select jsonb_build_object('minCourses', s.min_courses, 'minMean', s.min_mean, 'lowBloomMax', s.low_bloom_max, 'decimals', s.decimals, 'lowResponse', s.low_response)
                     from public.gap_settings s where lower(s.department) = lower(btrim(p_dept))),
                  jsonb_build_object('minCourses', 3, 'minMean', 1.5, 'lowBloomMax', 2, 'decimals', 1, 'lowResponse', 10));
$$;
drop function if exists public.adm_gap_settings_save(text, integer, numeric, integer, integer);
create or replace function public.adm_gap_settings_save(p_dept text, p_min_courses integer, p_min_mean numeric, p_low_bloom integer, p_decimals integer, p_low_response integer default 10)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_r text := public.adm_check(p_dept);
begin
  if v_r is not null then return public.adm_refuse(v_r, 'gap_settings', p_dept); end if;
  if not public.gap_can_write(p_dept) then return public.adm_refuse('not_allowed', 'gap_settings', p_dept); end if;
  insert into public.gap_settings (department, min_courses, min_mean, low_bloom_max, decimals, low_response, updated_by) values (btrim(p_dept), p_min_courses, p_min_mean, p_low_bloom, p_decimals, p_low_response, auth.uid())
    on conflict (department) do update set min_courses = excluded.min_courses, min_mean = excluded.min_mean, low_bloom_max = excluded.low_bloom_max, decimals = excluded.decimals, low_response = excluded.low_response, updated_by = excluded.updated_by, updated_at = now();
  perform public.adm_log('gap_settings', 'department', btrim(p_dept), p_dept, jsonb_build_object('minCourses', p_min_courses, 'minMean', p_min_mean, 'lowBloomMax', p_low_bloom, 'decimals', p_decimals, 'lowResponse', p_low_response));
  return jsonb_build_object('ok', true);
exception when check_violation or numeric_value_out_of_range then
  return jsonb_build_object('ok', false, 'error', 'range');
end $$;
revoke all on function public.adm_gap_settings_save(text, integer, numeric, integer, integer, integer) from public, anon;
grant execute on function public.adm_gap_settings_save(text, integer, numeric, integer, integer, integer) to authenticated;

-- Results of one survey: per PO/PSO the number of ratings, mean, and the low-response mark. No respondent is identifiable.
create or replace function public.survey_results_of(p_survey uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s public.surveys; v_low integer; v_n integer; v_by jsonb; v_comments jsonb;
begin
  select * into s from public.surveys where id = p_survey;
  v_low := (public.gap_settings_of(public.survey_dept(p_survey)) ->> 'lowResponse')::integer;
  select count(*) into v_n from public.survey_responses where survey_id = p_survey;
  select coalesce(jsonb_agg(jsonb_build_object('code', o ->> 'code', 'kind', o ->> 'kind', 'n', x.n, 'mean', case when x.n > 0 then round(x.m, 2) end) order by o ->> 'kind', o ->> 'code'), '[]'::jsonb) into v_by
    from jsonb_array_elements(s.outcomes) o
    left join lateral (select count(*) n, avg((r.ratings ->> (o ->> 'code'))::numeric) m from public.survey_responses r where r.survey_id = p_survey and r.ratings ? (o ->> 'code')) x on true;
  select coalesce(jsonb_agg(c order by c ->> 'at' desc), '[]'::jsonb) into v_comments from (
    select jsonb_build_object('at', r.submitted_at, 'text', e.value) c from public.survey_responses r, jsonb_each_text(r.comments) e where r.survey_id = p_survey and btrim(e.value) <> '' limit 200) q;
  return jsonb_build_object('responses', v_n, 'lowResponse', v_n < v_low, 'limit', v_low, 'outcomes', v_by, 'comments', v_comments);
end $$;

create or replace function public.adm_survey_save(p_programme uuid, p_kind text, p_year text, p_title text, p_intro text, p_final_semester integer, p_questions jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare g public.programmes; v_r text; v_id uuid; v_out jsonb;
begin
  select * into g from public.programmes where id = p_programme;
  if g.id is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  v_r := public.adm_check(g.department);
  if v_r is not null then return public.adm_refuse(v_r, 'survey', g.department); end if;
  if not public.gap_can_write(g.department) then return public.adm_refuse('not_allowed', 'survey', g.department); end if;
  select coalesce(jsonb_agg(jsonb_build_object('code', o.code, 'kind', o.kind, 'statement', o.statement) order by o.kind, o.sort_order, o.code), '[]'::jsonb) into v_out from public.programme_outcomes o where o.programme_id = p_programme;
  if jsonb_array_length(v_out) = 0 then return jsonb_build_object('ok', false, 'error', 'no_outcomes'); end if;
  insert into public.surveys (programme_id, kind, academic_year, title, intro, final_semester, questions, outcomes, created_by)
    values (p_programme, p_kind, p_year, btrim(p_title), coalesce(p_intro, ''), case when p_kind = 'exit' then p_final_semester end,
      coalesce((select jsonb_agg(jsonb_build_object('id', 'q' || i, 'text', left(btrim(t), 300))) from jsonb_array_elements_text(coalesce(p_questions, '[]'::jsonb)) with ordinality as a(t, i) where btrim(t) <> ''), '[]'::jsonb), v_out, auth.uid())
    returning id into v_id;
  perform public.adm_log('survey', 'programme', g.code, g.department, jsonb_build_object('kind', p_kind, 'year', p_year));
  return jsonb_build_object('ok', true, 'id', v_id);
exception when check_violation or invalid_text_representation or not_null_violation then
  return jsonb_build_object('ok', false, 'error', 'invalid');
end $$;

create or replace function public.adm_survey_status(p_survey uuid, p_status text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_dept text := public.survey_dept(p_survey); v_r text;
begin
  if v_dept is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  v_r := public.adm_check(v_dept);
  if v_r is not null then return public.adm_refuse(v_r, 'survey', v_dept); end if;
  if not public.gap_can_write(v_dept) then return public.adm_refuse('not_allowed', 'survey', v_dept); end if;
  if p_status not in ('open', 'closed') then return jsonb_build_object('ok', false, 'error', 'invalid'); end if;
  update public.surveys set status = p_status where id = p_survey;
  perform public.adm_log('survey_status', 'survey', p_survey::text, v_dept, jsonb_build_object('status', p_status));
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.adm_survey_delete(p_survey uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_dept text := public.survey_dept(p_survey); v_r text;
begin
  if v_dept is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  v_r := public.adm_check(v_dept);
  if v_r is not null then return public.adm_refuse(v_r, 'survey', v_dept); end if;
  if not public.gap_can_write(v_dept) then return public.adm_refuse('not_allowed', 'survey', v_dept); end if;
  if exists (select 1 from public.survey_responses where survey_id = p_survey) then return jsonb_build_object('ok', false, 'error', 'has_responses'); end if;
  delete from public.surveys where id = p_survey;
  perform public.adm_log('survey_delete', 'survey', p_survey::text, v_dept, '{}'::jsonb);
  return jsonb_build_object('ok', true);
end $$;

-- The surveys of a programme with tracking (GA-8) and results. Read by the department admins and the coordinator.
create or replace function public.adm_surveys(p_programme uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare g public.programmes; v_r text;
begin
  select * into g from public.programmes where id = p_programme;
  if g.id is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  v_r := public.gap_access(g.department);
  if v_r is not null then return public.adm_refuse(v_r, 'surveys', g.department); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'kind', s.kind, 'year', s.academic_year, 'title', s.title, 'intro', s.intro, 'finalSemester', s.final_semester,
      'questions', s.questions, 'status', s.status, 'createdAt', s.created_at,
      'invited', (select count(*) from public.survey_invites i where i.survey_id = s.id),
      'sent', (select count(*) from public.survey_invites i where i.survey_id = s.id and i.sent_at is not null),
      'reminders', (select coalesce(sum(i.reminders), 0) from public.survey_invites i where i.survey_id = s.id),
      'results', public.survey_results_of(s.id)) order by s.academic_year desc, s.created_at desc)
    from public.surveys s where s.programme_id = p_programme), '[]'::jsonb);
end $$;

-- Contacts (decrypted) are for the people who may change surveys only, never the coordinator.
create or replace function public.adm_survey_invites(p_survey uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_dept text := public.survey_dept(p_survey); v_r text;
begin
  if v_dept is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  v_r := public.adm_check(v_dept);
  if v_r is not null then return public.adm_refuse(v_r, 'survey_invites', v_dept); end if;
  if not public.gap_can_write(v_dept) then return public.adm_refuse('not_allowed', 'survey_invites', v_dept); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'name', public.survey_dec(i.name_enc), 'org', public.survey_dec(i.org_enc), 'email', public.survey_dec(i.email_enc),
      'sentAt', i.sent_at, 'reminders', i.reminders, 'lastReminderAt', i.last_reminder_at, 'respondedAt', i.responded_at, 'hasLink', i.token_hash is not null) order by i.created_at)
    from public.survey_invites i where i.survey_id = p_survey), '[]'::jsonb);
end $$;

-- Adds one invited person; the single-use token is returned once here (only its hash is kept). Consent must be recorded.
create or replace function public.adm_survey_invite_add(p_survey uuid, p_name text, p_org text, p_email text, p_consent boolean)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare s public.surveys; v_dept text; v_r text; v_tok text; v_id uuid;
begin
  select * into s from public.surveys where id = p_survey;
  if s.id is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  v_dept := public.survey_dept(p_survey);
  v_r := public.adm_check(v_dept);
  if v_r is not null then return public.adm_refuse(v_r, 'survey_invite', v_dept); end if;
  if not public.gap_can_write(v_dept) then return public.adm_refuse('not_allowed', 'survey_invite', v_dept); end if;
  if s.kind = 'exit' then return jsonb_build_object('ok', false, 'error', 'exit_in_app'); end if;
  if not coalesce(p_consent, false) then return jsonb_build_object('ok', false, 'error', 'consent'); end if;
  if btrim(coalesce(p_name, '')) = '' or length(p_name) > 120 or length(coalesce(p_org, '')) > 160 or coalesce(p_email, '') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(p_email) > 200 then return jsonb_build_object('ok', false, 'error', 'invalid'); end if;
  if exists (select 1 from public.survey_invites i where i.survey_id = p_survey and public.survey_dec(i.email_enc) = lower(btrim(p_email))) then return jsonb_build_object('ok', false, 'error', 'duplicate'); end if;
  v_tok := encode(gen_random_bytes(24), 'hex');
  insert into public.survey_invites (survey_id, token_hash, name_enc, org_enc, email_enc, consent_at)
    values (p_survey, public.survey_token_hash(v_tok), public.survey_enc(btrim(p_name)), public.survey_enc(btrim(coalesce(p_org, ''))), public.survey_enc(lower(btrim(p_email))), now()) returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id, 'token', v_tok);
end $$;

-- A new link for a person who lost theirs; the old one stops working. Not possible once they have answered.
create or replace function public.adm_survey_invite_relink(p_invite uuid)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare i public.survey_invites; v_dept text; v_r text; v_tok text;
begin
  select * into i from public.survey_invites where id = p_invite;
  if i.id is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  v_dept := public.survey_dept(i.survey_id);
  v_r := public.adm_check(v_dept);
  if v_r is not null then return public.adm_refuse(v_r, 'survey_invite', v_dept); end if;
  if not public.gap_can_write(v_dept) then return public.adm_refuse('not_allowed', 'survey_invite', v_dept); end if;
  if i.responded_at is not null then return jsonb_build_object('ok', false, 'error', 'answered'); end if;
  v_tok := encode(gen_random_bytes(24), 'hex');
  update public.survey_invites set token_hash = public.survey_token_hash(v_tok) where id = p_invite;
  return jsonb_build_object('ok', true, 'token', v_tok);
end $$;

create or replace function public.adm_survey_invite_mark(p_invite uuid, p_event text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare i public.survey_invites; v_dept text; v_r text;
begin
  select * into i from public.survey_invites where id = p_invite;
  if i.id is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  v_dept := public.survey_dept(i.survey_id);
  v_r := public.adm_check(v_dept);
  if v_r is not null then return public.adm_refuse(v_r, 'survey_invite', v_dept); end if;
  if not public.gap_can_write(v_dept) then return public.adm_refuse('not_allowed', 'survey_invite', v_dept); end if;
  if p_event = 'sent' then update public.survey_invites set sent_at = coalesce(sent_at, now()) where id = p_invite;
  elsif p_event = 'reminded' then update public.survey_invites set reminders = reminders + 1, last_reminder_at = now() where id = p_invite and responded_at is null;
  else return jsonb_build_object('ok', false, 'error', 'invalid'); end if;
  return jsonb_build_object('ok', true);
end $$;

-- Wipes the contact details of a closed survey (keeps counts), so they are not held longer than needed (GA-10).
create or replace function public.adm_survey_purge_contacts(p_survey uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_dept text := public.survey_dept(p_survey); v_r text; v_n integer;
begin
  if v_dept is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  v_r := public.adm_check(v_dept);
  if v_r is not null then return public.adm_refuse(v_r, 'survey_invite', v_dept); end if;
  if not public.gap_can_write(v_dept) then return public.adm_refuse('not_allowed', 'survey_invite', v_dept); end if;
  if not exists (select 1 from public.surveys where id = p_survey and status = 'closed') then return jsonb_build_object('ok', false, 'error', 'open'); end if;
  update public.survey_invites set name_enc = null, org_enc = null, email_enc = null, token_hash = null where survey_id = p_survey and (name_enc is not null or email_enc is not null or token_hash is not null);
  get diagnostics v_n = row_count;
  perform public.adm_log('survey_purge', 'survey', p_survey::text, v_dept, jsonb_build_object('wiped', v_n));
  return jsonb_build_object('ok', true, 'wiped', v_n);
end $$;

-- Validates ratings against the survey's outcomes: only known codes, whole numbers 1 to 3.
create or replace function public.survey_clean(p_survey public.surveys, p_ratings jsonb, p_comments jsonb)
returns jsonb language plpgsql immutable set search_path = public as $$
declare k text; v jsonb; r jsonb := '{}'::jsonb; c jsonb := '{}'::jsonb; q jsonb;
begin
  if p_ratings is null or jsonb_typeof(p_ratings) <> 'object' then return null; end if;
  for k, v in select * from jsonb_each(p_ratings) loop
    if not exists (select 1 from jsonb_array_elements(p_survey.outcomes) o where o ->> 'code' = k) then return null; end if;
    if jsonb_typeof(v) <> 'number' or (v #>> '{}')::numeric not in (1, 2, 3) then return null; end if;
    r := r || jsonb_build_object(k, (v #>> '{}')::integer);
  end loop;
  if r = '{}'::jsonb then return null; end if;
  if p_comments is not null and jsonb_typeof(p_comments) = 'object' then
    for q in select * from jsonb_array_elements(p_survey.questions) loop
      if p_comments ? (q ->> 'id') and jsonb_typeof(p_comments -> (q ->> 'id')) = 'string' then c := c || jsonb_build_object(q ->> 'id', left(btrim(p_comments ->> (q ->> 'id')), 1500)); end if;
    end loop;
    if p_comments ? 'general' and jsonb_typeof(p_comments -> 'general') = 'string' then c := c || jsonb_build_object('general', left(btrim(p_comments ->> 'general'), 1500)); end if;
  end if;
  return jsonb_build_object('ratings', r, 'comments', c);
end $$;

-- Public (no account): the survey behind a single-use link.
create or replace function public.survey_public_get(p_token text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare i public.survey_invites; s public.surveys;
begin
  if p_token is null or length(p_token) <> 48 then return jsonb_build_object('ok', false, 'error', 'link'); end if;
  select * into i from public.survey_invites where token_hash = public.survey_token_hash(p_token);
  if i.id is null then return jsonb_build_object('ok', false, 'error', 'link'); end if;
  if i.responded_at is not null then return jsonb_build_object('ok', false, 'error', 'answered'); end if;
  select * into s from public.surveys where id = i.survey_id;
  if s.status <> 'open' then return jsonb_build_object('ok', false, 'error', 'closed'); end if;
  return jsonb_build_object('ok', true, 'kind', s.kind, 'title', s.title, 'intro', s.intro, 'questions', s.questions, 'outcomes', s.outcomes,
    'programme', (select g.name from public.programmes g where g.id = s.programme_id));
end $$;
create or replace function public.survey_public_submit(p_token text, p_ratings jsonb, p_comments jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare i public.survey_invites; s public.surveys; v_clean jsonb;
begin
  if p_token is null or length(p_token) <> 48 then return jsonb_build_object('ok', false, 'error', 'link'); end if;
  select * into i from public.survey_invites where token_hash = public.survey_token_hash(p_token) for update;
  if i.id is null then return jsonb_build_object('ok', false, 'error', 'link'); end if;
  if i.responded_at is not null then return jsonb_build_object('ok', false, 'error', 'answered'); end if;
  select * into s from public.surveys where id = i.survey_id;
  if s.status <> 'open' then return jsonb_build_object('ok', false, 'error', 'closed'); end if;
  v_clean := public.survey_clean(s, p_ratings, p_comments);
  if v_clean is null then return jsonb_build_object('ok', false, 'error', 'invalid'); end if;
  insert into public.survey_responses (survey_id, ratings, comments) values (s.id, v_clean -> 'ratings', v_clean -> 'comments');
  update public.survey_invites set responded_at = now() where id = i.id;
  return jsonb_build_object('ok', true);
end $$;

-- Exit survey (in the app): a signed-in student whose roster semester has reached the survey's final semester, once.
create or replace function public.survey_my_open()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'title', s.title, 'intro', s.intro, 'questions', s.questions, 'outcomes', s.outcomes, 'programme', g.name))
    from public.surveys s join public.programmes g on g.id = s.programme_id
   where s.kind = 'exit' and s.status = 'open'
     and not exists (select 1 from public.survey_exit_done d where d.survey_id = s.id and d.user_id = auth.uid())
     and exists (select 1 from public.students st join public.student_roster r on lower(btrim(r.institute_roll_no)) = lower(btrim(st.institute_roll_no))
                  where st.user_id = auth.uid() and lower(r.programme_code) = lower(g.code) and lower(r.department) = lower(g.department) and r.semester_no >= s.final_semester)), '[]'::jsonb);
end $$;
create or replace function public.survey_submit_exit(p_survey uuid, p_ratings jsonb, p_comments jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.surveys; v_clean jsonb;
begin
  if auth.uid() is null then return jsonb_build_object('ok', false, 'error', 'signin'); end if;
  if not exists (select 1 from jsonb_array_elements(public.survey_my_open()) o where o ->> 'id' = p_survey::text) then return jsonb_build_object('ok', false, 'error', 'not_open'); end if;
  select * into s from public.surveys where id = p_survey;
  v_clean := public.survey_clean(s, p_ratings, p_comments);
  if v_clean is null then return jsonb_build_object('ok', false, 'error', 'invalid'); end if;
  insert into public.survey_exit_done (survey_id, user_id) values (s.id, auth.uid());
  insert into public.survey_responses (survey_id, ratings, comments) values (s.id, v_clean -> 'ratings', v_clean -> 'comments');
  return jsonb_build_object('ok', true);
exception when unique_violation then return jsonb_build_object('ok', false, 'error', 'not_open');
end $$;

-- Curriculum feedback (GA-7)
create or replace function public.adm_feedback(p_programme uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare g public.programmes; v_r text;
begin
  select * into g from public.programmes where id = p_programme;
  if g.id is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  v_r := public.gap_access(g.department);
  if v_r is not null then return public.adm_refuse(v_r, 'feedback', g.department); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'heldOn', f.held_on, 'forum', f.forum, 'participants', f.participants, 'points', f.points, 'poCodes', f.po_codes) order by f.held_on desc, f.created_at desc)
    from public.curriculum_feedback f where f.programme_id = p_programme), '[]'::jsonb);
end $$;
create or replace function public.adm_feedback_save(p_programme uuid, p_id uuid, p_held_on date, p_forum text, p_participants text, p_points text, p_po_codes text[])
returns jsonb language plpgsql security definer set search_path = public as $$
declare g public.programmes; v_r text; v_codes text[]; v_id uuid;
begin
  select * into g from public.programmes where id = p_programme;
  if g.id is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  v_r := public.adm_check(g.department);
  if v_r is not null then return public.adm_refuse(v_r, 'feedback', g.department); end if;
  if not public.gap_can_write(g.department) then return public.adm_refuse('not_allowed', 'feedback', g.department); end if;
  select coalesce(array_agg(o.code order by o.code), '{}') into v_codes from public.programme_outcomes o where o.programme_id = p_programme and o.code = any (coalesce(p_po_codes, '{}'));
  if p_id is null then
    insert into public.curriculum_feedback (programme_id, held_on, forum, participants, points, po_codes, created_by) values (p_programme, p_held_on, btrim(p_forum), coalesce(p_participants, ''), btrim(p_points), v_codes, auth.uid()) returning id into v_id;
  else
    update public.curriculum_feedback set held_on = p_held_on, forum = btrim(p_forum), participants = coalesce(p_participants, ''), points = btrim(p_points), po_codes = v_codes where id = p_id and programme_id = p_programme returning id into v_id;
    if v_id is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  end if;
  perform public.adm_log('feedback', 'programme', g.code, g.department, jsonb_build_object('forum', btrim(p_forum)));
  return jsonb_build_object('ok', true, 'id', v_id);
exception when check_violation or not_null_violation then return jsonb_build_object('ok', false, 'error', 'invalid');
end $$;
create or replace function public.adm_feedback_delete(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare g public.programmes; v_r text;
begin
  select g2.* into g from public.curriculum_feedback f join public.programmes g2 on g2.id = f.programme_id where f.id = p_id;
  if g.id is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  v_r := public.adm_check(g.department);
  if v_r is not null then return public.adm_refuse(v_r, 'feedback', g.department); end if;
  if not public.gap_can_write(g.department) then return public.adm_refuse('not_allowed', 'feedback', g.department); end if;
  delete from public.curriculum_feedback where id = p_id;
  perform public.adm_log('feedback_delete', 'programme', g.code, g.department, '{}'::jsonb);
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.survey_enc(text), public.survey_dec(bytea), public.survey_token_hash(text), public.survey_dept(uuid), public.survey_results_of(uuid), public.survey_clean(public.surveys, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.adm_survey_save(uuid, text, text, text, text, integer, jsonb), public.adm_survey_status(uuid, text), public.adm_survey_delete(uuid), public.adm_surveys(uuid), public.adm_survey_invites(uuid),
  public.adm_survey_invite_add(uuid, text, text, text, boolean), public.adm_survey_invite_relink(uuid), public.adm_survey_invite_mark(uuid, text), public.adm_survey_purge_contacts(uuid),
  public.survey_my_open(), public.survey_submit_exit(uuid, jsonb, jsonb), public.adm_feedback(uuid), public.adm_feedback_save(uuid, uuid, date, text, text, text, text[]), public.adm_feedback_delete(uuid) from public, anon;
grant execute on function public.adm_survey_save(uuid, text, text, text, text, integer, jsonb), public.adm_survey_status(uuid, text), public.adm_survey_delete(uuid), public.adm_surveys(uuid), public.adm_survey_invites(uuid),
  public.adm_survey_invite_add(uuid, text, text, text, boolean), public.adm_survey_invite_relink(uuid), public.adm_survey_invite_mark(uuid, text), public.adm_survey_purge_contacts(uuid),
  public.survey_my_open(), public.survey_submit_exit(uuid, jsonb, jsonb), public.adm_feedback(uuid), public.adm_feedback_save(uuid, uuid, date, text, text, text, text[]), public.adm_feedback_delete(uuid) to authenticated;
revoke all on function public.survey_public_get(text), public.survey_public_submit(text, jsonb, jsonb) from public;
grant execute on function public.survey_public_get(text), public.survey_public_submit(text, jsonb, jsonb) to anon, authenticated;
