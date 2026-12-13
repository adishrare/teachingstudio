-- Wingfold Control, migration 001: customers, plans, subscriptions, payment ledger, staff, audit.
--
-- Design rules
--  * Staff can READ tables (row-level security); nobody can write to tables directly.
--    Every change goes through a cmd_* function, which checks the caller's role and writes the audit log.
--    The screens and a future agent both use those same commands.
--  * The payment ledger is append-only: a refund is a new row, never an edit.
--  * What a customer may use is computed by customer_entitlements(): plan limits and features,
--    plus per-subscription overrides, taking dates and the grace period into account.
create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- staff and roles
create table public.control_staff (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  role text not null check (role in ('owner', 'developer', 'finance', 'support', 'viewer')),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid
);

create table public.staff_invites (
  email text primary key check (email = lower(email)),
  role text not null check (role in ('owner', 'developer', 'finance', 'support', 'viewer')),
  invited_by uuid,
  created_at timestamptz not null default now(),
  claimed_at timestamptz
);

create or replace function public.control_role() returns text
language sql stable security definer set search_path = public as $$
  select role from public.control_staff where user_id = auth.uid() and active
$$;

create or replace function public.control_require(p_roles text[]) returns text
language plpgsql stable security definer set search_path = public as $$
declare r text := public.control_role();
begin
  if r is null then raise exception 'Sign in with a staff account.' using errcode = '42501'; end if;
  if not (r = any (p_roles)) then
    raise exception 'Your role (%) is not allowed to do this.', r using errcode = '42501';
  end if;
  return r;
end $$;

-- ---------------------------------------------------------------- audit
create table public.audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor_user_id uuid,
  actor_email text,
  actor_kind text not null default 'staff' check (actor_kind in ('staff', 'agent', 'system')),
  action text not null,
  entity text not null,
  entity_id text,
  before jsonb,
  after jsonb,
  reason text
);
create index audit_log_entity_idx on public.audit_log (entity, entity_id, at desc);

create or replace function public.control_audit(p_action text, p_entity text, p_id text, p_before jsonb, p_after jsonb, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.audit_log (actor_user_id, actor_email, actor_kind, action, entity, entity_id, before, after, reason)
  values (auth.uid(), (select email from auth.users where id = auth.uid()),
          coalesce(nullif(current_setting('control.actor_kind', true), ''), 'staff'),
          p_action, p_entity, p_id, p_before, p_after, p_reason);
end $$;

-- ---------------------------------------------------------------- what can be limited
create table public.entitlement_keys (
  key text primary key check (key ~ '^[a-z][a-z0-9_]*$'),
  kind text not null check (kind in ('limit', 'feature')),
  unit text,
  label text not null,
  description text,
  sort integer not null default 100
);
insert into public.entitlement_keys (key, kind, unit, label, description, sort) values
  ('students_max', 'limit', 'students', 'Students', 'Most student accounts that can be registered', 10),
  ('teachers_max', 'limit', 'teachers', 'Teachers', 'Most teacher accounts', 20),
  ('courses_max', 'limit', 'courses', 'Courses', 'Most active courses', 30),
  ('ai_generations_month', 'limit', 'per month', 'AI generations', 'AI question / notes generations per month', 40),
  ('lecture_hours_month', 'limit', 'hours per month', 'Lecture recording', 'Hours of lecture audio transcribed per month', 50),
  ('storage_gb', 'limit', 'GB', 'Storage', 'Stored files', 60),
  ('selfie_attendance', 'feature', null, 'Selfie attendance', 'Face check attendance', 110),
  ('continuous_assessment_live', 'feature', null, 'Live continuous assessment', 'Projector, QR join and live answers', 120),
  ('collaborations', 'feature', null, 'Collaborations', 'Guest collaborators on courses', 130),
  ('department_admin_console', 'feature', null, 'Department admin console', 'Administration for a department', 140),
  ('lecture_question_pipeline', 'feature', null, 'Lecture to questions', 'Record a lecture and generate questions', 150),
  ('mastery_check', 'feature', null, 'Mastery checks', 'Practice sets and leaderboard', 160),
  ('nba_reports', 'feature', null, 'Accreditation reports', 'CO/PO attainment and NBA documents', 170),
  ('drive_integration', 'feature', null, 'Google Drive', 'Save and load through Google Drive', 180);

create or replace function public.control_check_entitlements(p_limits jsonb, p_features jsonb) returns void
language plpgsql stable set search_path = public as $$
declare k text; v jsonb;
begin
  if jsonb_typeof(coalesce(p_limits, '{}')) <> 'object' or jsonb_typeof(coalesce(p_features, '{}')) <> 'object' then
    raise exception 'Limits and features must be objects.';
  end if;
  for k, v in select * from jsonb_each(coalesce(p_limits, '{}')) loop
    if not exists (select 1 from public.entitlement_keys where key = k and kind = 'limit') then
      raise exception 'Unknown limit "%".', k;
    end if;
    if jsonb_typeof(v) not in ('number', 'null') or (jsonb_typeof(v) = 'number' and (v::text)::numeric < 0) then
      raise exception 'Limit "%" must be a number of 0 or more, or empty for unlimited.', k;
    end if;
  end loop;
  for k, v in select * from jsonb_each(coalesce(p_features, '{}')) loop
    if not exists (select 1 from public.entitlement_keys where key = k and kind = 'feature') then
      raise exception 'Unknown feature "%".', k;
    end if;
    if jsonb_typeof(v) <> 'boolean' then raise exception 'Feature "%" must be on or off.', k; end if;
  end loop;
end $$;

-- ---------------------------------------------------------------- plans
-- The tiers are not decided yet: these are editable placeholders (is_draft) with nothing switched on.
create table public.plans (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[a-z][a-z0-9_]*$'),
  name text not null,
  description text not null default '',
  audience text not null default 'any' check (audience in ('person', 'institute', 'any')),
  billing text not null default 'monthly' check (billing in ('free', 'monthly', 'yearly', 'contract')),
  price_minor bigint not null default 0 check (price_minor >= 0),
  currency text not null default 'INR',
  trial_days integer not null default 0 check (trial_days >= 0),
  limits jsonb not null default '{}'::jsonb,
  features jsonb not null default '{}'::jsonb,
  store_product_id text,
  is_draft boolean not null default true,
  active boolean not null default true,
  sort integer not null default 100,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
insert into public.plans (code, name, description, audience, billing, trial_days, sort) values
  ('free_trial', 'Free trial', 'Placeholder. Decide the limits and features later.', 'person', 'free', 30, 10),
  ('basic', 'Basic', 'Placeholder. Decide the limits and features later.', 'person', 'monthly', 0, 20),
  ('pro', 'Pro', 'Placeholder. Decide the limits and features later.', 'person', 'monthly', 0, 30),
  ('institute_contract', 'Institute contract', 'Placeholder. Set per contract.', 'institute', 'contract', 0, 40);

-- ---------------------------------------------------------------- customers
create table public.customers (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('person', 'institute')),
  name text not null check (length(trim(name)) > 0),
  email text check (email is null or email = lower(email)),
  phone text,
  city text,
  country text not null default 'India',
  status text not null default 'active' check (status in ('active', 'suspended', 'closed')),
  gstin text,            -- kept for later; unused while GST is switched off
  notes text not null default '',
  created_at timestamptz not null default now(),
  created_by uuid
);
create unique index customers_person_email_uq on public.customers (email) where kind = 'person' and email is not null;

-- Which Wingfold Edu accounts belong to a customer: single accounts, or a whole email domain of an institute.
create table public.customer_accounts (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers(id) on delete cascade,
  email text not null check (email = lower(email)),
  edu_role text not null default 'teacher' check (edu_role in ('teacher', 'student', 'dept_admin', 'institute_admin', 'collaborator')),
  note text,
  created_at timestamptz not null default now(),
  unique (email)
);
create table public.customer_domains (
  domain text primary key check (domain = lower(domain) and domain !~ '[@\s]'),
  customer_id uuid not null references public.customers(id) on delete cascade,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- subscriptions
create table public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers(id) on delete cascade,
  plan_id uuid not null references public.plans(id),
  status text not null default 'active' check (status in ('trial', 'active', 'cancelled', 'suspended')),
  channel text not null default 'manual' check (channel in ('contract', 'play_store', 'app_store', 'razorpay', 'manual')),
  starts_on date not null default current_date,
  ends_on date,                       -- empty means open-ended
  grace_days integer not null default 7 check (grace_days >= 0),
  limits_override jsonb not null default '{}'::jsonb,
  features_override jsonb not null default '{}'::jsonb,
  contract_ref text,
  auto_renew boolean not null default false,
  external_ref text,                  -- store purchase token or gateway subscription id
  note text not null default '',
  created_at timestamptz not null default now(),
  created_by uuid,
  check (ends_on is null or ends_on >= starts_on)
);
create index subscriptions_customer_idx on public.subscriptions (customer_id);

-- The status a subscription really has today: dates and grace period applied to the stored status.
create view public.subscriptions_effective with (security_invoker = true) as
select s.*,
  case
    when s.status in ('cancelled', 'suspended') then s.status
    when s.starts_on > current_date then 'scheduled'
    when s.ends_on is null or current_date <= s.ends_on then s.status
    when current_date <= s.ends_on + s.grace_days then 'grace'
    else 'expired'
  end as effective_status
from public.subscriptions s;

-- ---------------------------------------------------------------- payment ledger (append-only)
create table public.payments (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers(id),
  subscription_id uuid references public.subscriptions(id),
  kind text not null default 'payment' check (kind in ('payment', 'refund')),
  channel text not null check (channel in ('contract', 'play_store', 'app_store', 'razorpay', 'manual')),
  external_txn_id text,
  amount_minor bigint not null check (amount_minor > 0),
  currency text not null default 'INR',
  tax_minor bigint not null default 0 check (tax_minor >= 0),   -- GST later
  fee_minor bigint not null default 0 check (fee_minor >= 0),   -- store or gateway fee
  status text not null default 'succeeded' check (status in ('succeeded', 'pending', 'failed')),
  paid_at timestamptz not null default now(),
  payer_name text,
  payer_email text,
  method text,
  refers_to uuid references public.payments(id),
  note text not null default '',
  raw jsonb,
  created_at timestamptz not null default now(),
  created_by uuid,
  check ((kind = 'refund') = (refers_to is not null))
);
create unique index payments_txn_uq on public.payments (channel, external_txn_id, kind) where external_txn_id is not null;
create index payments_customer_idx on public.payments (customer_id, paid_at desc);

create or replace function public.payments_immutable() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'Payments cannot be deleted. Record a refund instead.'; end if;
  -- the only allowed edit: a pending payment becoming succeeded or failed, through cmd_payment_settle
  if current_setting('control.allow_settle', true) = '1'
     and old.status = 'pending' and new.status in ('succeeded', 'failed')
     and (to_jsonb(new) - 'status' - 'note') = (to_jsonb(old) - 'status' - 'note') then
    return new;
  end if;
  raise exception 'Payments cannot be edited. Record a refund or a new entry instead.';
end $$;
create trigger payments_immutable before update or delete on public.payments
  for each row execute function public.payments_immutable();

-- ---------------------------------------------------------------- settings (GST present but off)
create table public.control_settings (
  key text primary key,
  value jsonb not null
);
insert into public.control_settings (key, value) values
  ('gst_enabled', 'false'::jsonb),
  ('gstin', 'null'::jsonb),
  ('default_grace_days', '7'::jsonb),
  ('company_name', '"Wingfold"'::jsonb);

-- ---------------------------------------------------------------- read access (staff only), no direct writes
do $$
declare t text;
begin
  foreach t in array array['control_staff', 'staff_invites', 'audit_log', 'entitlement_keys', 'plans', 'customers',
                           'customer_accounts', 'customer_domains', 'subscriptions', 'payments', 'control_settings']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy staff_read on public.%I for select to authenticated using (public.control_role() is not null)', t);
  end loop;
end $$;
revoke all on public.subscriptions_effective from anon;
grant select on public.subscriptions_effective to authenticated;
-- a staff member can always read their own staff row (needed to learn their own role at sign-in)
create policy own_staff_row on public.control_staff for select to authenticated using (user_id = auth.uid());

-- ================================================================ commands
-- Customers ---------------------------------------------------------------
create or replace function public.cmd_customer_save(p_id uuid, p_kind text, p_name text, p_email text, p_phone text,
  p_city text, p_country text, p_notes text, p_status text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r text := public.control_require(array['owner', 'developer', 'support']);
        old_row public.customers; new_row public.customers; v_email text := nullif(lower(trim(coalesce(p_email, ''))), '');
begin
  if p_kind is null or p_kind not in ('person', 'institute') then raise exception 'Choose person or institute.'; end if;
  if length(trim(coalesce(p_name, ''))) = 0 then raise exception 'A name is needed.'; end if;
  if v_email is not null and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'That email address does not look right.'; end if;
  if p_status is not null and p_status not in ('active', 'suspended', 'closed') then raise exception 'Unknown status.'; end if;
  if p_id is null then
    insert into public.customers (kind, name, email, phone, city, country, notes, status, created_by)
    values (p_kind, trim(p_name), v_email, nullif(trim(coalesce(p_phone, '')), ''), nullif(trim(coalesce(p_city, '')), ''),
            coalesce(nullif(trim(coalesce(p_country, '')), ''), 'India'), coalesce(p_notes, ''), 'active', auth.uid())
    returning * into new_row;
    perform public.control_audit('customer.create', 'customer', new_row.id::text, null, to_jsonb(new_row));
  else
    select * into old_row from public.customers where id = p_id for update;
    if not found then raise exception 'Customer not found.'; end if;
    if p_status is not null and p_status <> old_row.status and r = 'support' then
      raise exception 'Only the owner or a developer can suspend or close a customer.' using errcode = '42501';
    end if;
    update public.customers set kind = p_kind, name = trim(p_name), email = v_email,
      phone = nullif(trim(coalesce(p_phone, '')), ''), city = nullif(trim(coalesce(p_city, '')), ''),
      country = coalesce(nullif(trim(coalesce(p_country, '')), ''), 'India'), notes = coalesce(p_notes, ''),
      status = coalesce(p_status, status)
    where id = p_id returning * into new_row;
    perform public.control_audit('customer.update', 'customer', p_id::text, to_jsonb(old_row), to_jsonb(new_row));
  end if;
  return jsonb_build_object('ok', true, 'id', new_row.id);
exception when unique_violation then
  raise exception 'A person customer with that email already exists.';
end $$;

create or replace function public.cmd_account_link(p_customer uuid, p_email text, p_edu_role text, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_email text := lower(trim(coalesce(p_email, ''))); a public.customer_accounts;
begin
  perform public.control_require(array['owner', 'developer', 'support']);
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'That email address does not look right.'; end if;
  if not exists (select 1 from public.customers where id = p_customer) then raise exception 'Customer not found.'; end if;
  insert into public.customer_accounts (customer_id, email, edu_role, note) values (p_customer, v_email, p_edu_role, p_note)
  on conflict (email) do update set customer_id = excluded.customer_id, edu_role = excluded.edu_role, note = excluded.note
  returning * into a;
  perform public.control_audit('account.link', 'customer', p_customer::text, null, to_jsonb(a));
  return jsonb_build_object('ok', true, 'id', a.id);
end $$;

create or replace function public.cmd_account_unlink(p_account uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a public.customer_accounts;
begin
  perform public.control_require(array['owner', 'developer', 'support']);
  delete from public.customer_accounts where id = p_account returning * into a;
  if not found then raise exception 'Account not found.'; end if;
  perform public.control_audit('account.unlink', 'customer', a.customer_id::text, to_jsonb(a), null);
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.cmd_domain_set(p_customer uuid, p_domain text, p_on boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v text := lower(trim(coalesce(p_domain, '')));
begin
  perform public.control_require(array['owner', 'developer']);
  if v = '' or v ~ '[@\s]' or position('.' in v) = 0 then raise exception 'Enter a domain such as institute.edu.in.'; end if;
  if (select kind from public.customers where id = p_customer) is distinct from 'institute' then
    raise exception 'Only an institute can own an email domain.';
  end if;
  if p_on then
    insert into public.customer_domains (domain, customer_id) values (v, p_customer)
    on conflict (domain) do update set customer_id = excluded.customer_id;
  else
    delete from public.customer_domains where domain = v and customer_id = p_customer;
  end if;
  perform public.control_audit(case when p_on then 'domain.add' else 'domain.remove' end, 'customer', p_customer::text, null, jsonb_build_object('domain', v));
  return jsonb_build_object('ok', true);
end $$;

-- Plans -------------------------------------------------------------------
create or replace function public.cmd_plan_save(p_id uuid, p_code text, p_name text, p_description text, p_audience text,
  p_billing text, p_price_minor bigint, p_currency text, p_trial_days integer, p_limits jsonb, p_features jsonb,
  p_store_product_id text, p_is_draft boolean, p_active boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare old_row public.plans; new_row public.plans;
begin
  perform public.control_require(array['owner', 'developer']);
  perform public.control_check_entitlements(p_limits, p_features);
  if length(trim(coalesce(p_name, ''))) = 0 then raise exception 'A plan name is needed.'; end if;
  if p_id is null then
    insert into public.plans (code, name, description, audience, billing, price_minor, currency, trial_days, limits, features, store_product_id, is_draft, active)
    values (lower(trim(p_code)), trim(p_name), coalesce(p_description, ''), p_audience, p_billing, coalesce(p_price_minor, 0),
            coalesce(p_currency, 'INR'), coalesce(p_trial_days, 0), coalesce(p_limits, '{}'), coalesce(p_features, '{}'),
            nullif(trim(coalesce(p_store_product_id, '')), ''), coalesce(p_is_draft, true), coalesce(p_active, true))
    returning * into new_row;
    perform public.control_audit('plan.create', 'plan', new_row.id::text, null, to_jsonb(new_row));
  else
    select * into old_row from public.plans where id = p_id for update;
    if not found then raise exception 'Plan not found.'; end if;
    update public.plans set name = trim(p_name), description = coalesce(p_description, ''), audience = p_audience, billing = p_billing,
      price_minor = coalesce(p_price_minor, 0), currency = coalesce(p_currency, 'INR'), trial_days = coalesce(p_trial_days, 0),
      limits = coalesce(p_limits, '{}'), features = coalesce(p_features, '{}'),
      store_product_id = nullif(trim(coalesce(p_store_product_id, '')), ''),
      is_draft = coalesce(p_is_draft, is_draft), active = coalesce(p_active, active), updated_at = now()
    where id = p_id returning * into new_row;
    perform public.control_audit('plan.update', 'plan', p_id::text, to_jsonb(old_row), to_jsonb(new_row));
  end if;
  return jsonb_build_object('ok', true, 'id', new_row.id);
exception when unique_violation then
  raise exception 'A plan with that code already exists.';
end $$;

-- Subscriptions -----------------------------------------------------------
create or replace function public.cmd_subscription_save(p_id uuid, p_customer uuid, p_plan uuid, p_status text, p_channel text,
  p_starts_on date, p_ends_on date, p_grace_days integer, p_limits_override jsonb, p_features_override jsonb,
  p_contract_ref text, p_auto_renew boolean, p_external_ref text, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare old_row public.subscriptions; new_row public.subscriptions;
begin
  perform public.control_require(array['owner', 'developer', 'finance']);
  perform public.control_check_entitlements(p_limits_override, p_features_override);
  if not exists (select 1 from public.customers where id = p_customer) then raise exception 'Customer not found.'; end if;
  if not exists (select 1 from public.plans where id = p_plan) then raise exception 'Plan not found.'; end if;
  if p_ends_on is not null and p_ends_on < coalesce(p_starts_on, current_date) then raise exception 'The end date is before the start date.'; end if;
  if p_id is null then
    insert into public.subscriptions (customer_id, plan_id, status, channel, starts_on, ends_on, grace_days, limits_override,
      features_override, contract_ref, auto_renew, external_ref, note, created_by)
    values (p_customer, p_plan, coalesce(p_status, 'active'), coalesce(p_channel, 'manual'), coalesce(p_starts_on, current_date), p_ends_on,
            coalesce(p_grace_days, (select (value #>> '{}')::int from public.control_settings where key = 'default_grace_days')),
            coalesce(p_limits_override, '{}'), coalesce(p_features_override, '{}'), nullif(trim(coalesce(p_contract_ref, '')), ''),
            coalesce(p_auto_renew, false), nullif(trim(coalesce(p_external_ref, '')), ''), coalesce(p_note, ''), auth.uid())
    returning * into new_row;
    perform public.control_audit('subscription.create', 'customer', p_customer::text, null, to_jsonb(new_row));
  else
    select * into old_row from public.subscriptions where id = p_id for update;
    if not found then raise exception 'Subscription not found.'; end if;
    update public.subscriptions set plan_id = p_plan, status = coalesce(p_status, status), channel = coalesce(p_channel, channel),
      starts_on = coalesce(p_starts_on, starts_on), ends_on = p_ends_on, grace_days = coalesce(p_grace_days, grace_days),
      limits_override = coalesce(p_limits_override, '{}'), features_override = coalesce(p_features_override, '{}'),
      contract_ref = nullif(trim(coalesce(p_contract_ref, '')), ''), auto_renew = coalesce(p_auto_renew, auto_renew),
      external_ref = nullif(trim(coalesce(p_external_ref, '')), ''), note = coalesce(p_note, '')
    where id = p_id returning * into new_row;
    perform public.control_audit('subscription.update', 'customer', new_row.customer_id::text, to_jsonb(old_row), to_jsonb(new_row));
  end if;
  return jsonb_build_object('ok', true, 'id', new_row.id);
end $$;

-- Payments ----------------------------------------------------------------
-- Safe to repeat: the same channel + transaction id returns the entry already recorded.
create or replace function public.cmd_payment_record(p_customer uuid, p_subscription uuid, p_channel text, p_external_txn_id text,
  p_amount_minor bigint, p_currency text, p_tax_minor bigint, p_fee_minor bigint, p_status text, p_paid_at timestamptz,
  p_payer_name text, p_payer_email text, p_method text, p_note text, p_raw jsonb default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare pay public.payments; v_txn text := nullif(trim(coalesce(p_external_txn_id, '')), '');
begin
  perform public.control_require(array['owner', 'finance']);
  if not exists (select 1 from public.customers where id = p_customer) then raise exception 'Customer not found.'; end if;
  if p_subscription is not null and not exists (select 1 from public.subscriptions where id = p_subscription and customer_id = p_customer) then
    raise exception 'That subscription does not belong to this customer.';
  end if;
  if p_amount_minor is null or p_amount_minor <= 0 then raise exception 'The amount must be more than zero.'; end if;
  if v_txn is null and p_channel <> 'contract' and p_channel <> 'manual' then raise exception 'A transaction id is needed for this channel.'; end if;
  if v_txn is not null then
    select * into pay from public.payments where channel = p_channel and external_txn_id = v_txn and kind = 'payment';
    if found then return jsonb_build_object('ok', true, 'id', pay.id, 'duplicate', true); end if;
  end if;
  insert into public.payments (customer_id, subscription_id, kind, channel, external_txn_id, amount_minor, currency, tax_minor, fee_minor,
    status, paid_at, payer_name, payer_email, method, note, raw, created_by)
  values (p_customer, p_subscription, 'payment', p_channel, v_txn, p_amount_minor, coalesce(nullif(p_currency, ''), 'INR'),
          coalesce(p_tax_minor, 0), coalesce(p_fee_minor, 0), coalesce(p_status, 'succeeded'), coalesce(p_paid_at, now()),
          nullif(trim(coalesce(p_payer_name, '')), ''), nullif(lower(trim(coalesce(p_payer_email, ''))), ''),
          nullif(trim(coalesce(p_method, '')), ''), coalesce(p_note, ''), p_raw, auth.uid())
  returning * into pay;
  perform public.control_audit('payment.record', 'customer', p_customer::text, null, to_jsonb(pay) - 'raw');
  return jsonb_build_object('ok', true, 'id', pay.id, 'duplicate', false);
end $$;

create or replace function public.cmd_payment_refund(p_payment uuid, p_amount_minor bigint, p_external_txn_id text, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare orig public.payments; ref public.payments; v_refunded bigint; v_txn text := nullif(trim(coalesce(p_external_txn_id, '')), '');
begin
  perform public.control_require(array['owner', 'finance']);
  select * into orig from public.payments where id = p_payment and kind = 'payment';
  if not found then raise exception 'Payment not found.'; end if;
  if orig.status <> 'succeeded' then raise exception 'Only a successful payment can be refunded.'; end if;
  select coalesce(sum(amount_minor), 0) into v_refunded from public.payments where refers_to = orig.id and kind = 'refund' and status = 'succeeded';
  if p_amount_minor is null or p_amount_minor <= 0 then raise exception 'The refund amount must be more than zero.'; end if;
  if p_amount_minor > orig.amount_minor - v_refunded then raise exception 'That is more than what is left to refund.'; end if;
  insert into public.payments (customer_id, subscription_id, kind, channel, external_txn_id, amount_minor, currency, status, paid_at, refers_to, note, created_by)
  values (orig.customer_id, orig.subscription_id, 'refund', orig.channel, v_txn, p_amount_minor, orig.currency, 'succeeded', now(), orig.id, coalesce(p_note, ''), auth.uid())
  returning * into ref;
  perform public.control_audit('payment.refund', 'customer', orig.customer_id::text, to_jsonb(orig) - 'raw', to_jsonb(ref), p_note);
  return jsonb_build_object('ok', true, 'id', ref.id);
end $$;

create or replace function public.cmd_payment_settle(p_payment uuid, p_status text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare old_row public.payments; new_row public.payments;
begin
  perform public.control_require(array['owner', 'finance']);
  if p_status not in ('succeeded', 'failed') then raise exception 'Choose succeeded or failed.'; end if;
  select * into old_row from public.payments where id = p_payment;
  if not found then raise exception 'Payment not found.'; end if;
  if old_row.status <> 'pending' then raise exception 'Only a pending payment can be settled.'; end if;
  perform set_config('control.allow_settle', '1', true);
  update public.payments set status = p_status where id = p_payment returning * into new_row;
  perform set_config('control.allow_settle', '', true);
  perform public.control_audit('payment.settle', 'customer', old_row.customer_id::text, to_jsonb(old_row) - 'raw', to_jsonb(new_row) - 'raw');
  return jsonb_build_object('ok', true);
end $$;

-- Staff -------------------------------------------------------------------
create or replace function public.cmd_staff_invite(p_email text, p_role text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v text := lower(trim(coalesce(p_email, ''))); u uuid;
begin
  perform public.control_require(array['owner']);
  if v !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'That email address does not look right.'; end if;
  if p_role not in ('owner', 'developer', 'finance', 'support', 'viewer') then raise exception 'Unknown role.'; end if;
  select id into u from auth.users where lower(email) = v;
  if u is not null then
    insert into public.control_staff (user_id, email, role, active, created_by) values (u, v, p_role, true, auth.uid())
    on conflict (user_id) do update set role = excluded.role, active = true;
  else
    insert into public.staff_invites (email, role, invited_by) values (v, p_role, auth.uid())
    on conflict (email) do update set role = excluded.role, invited_by = excluded.invited_by, claimed_at = null;
  end if;
  perform public.control_audit('staff.invite', 'staff', v, null, jsonb_build_object('email', v, 'role', p_role, 'already_has_login', u is not null));
  return jsonb_build_object('ok', true, 'active_now', u is not null);
end $$;

create or replace function public.cmd_staff_set(p_user uuid, p_role text, p_active boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare old_row public.control_staff; new_row public.control_staff;
begin
  perform public.control_require(array['owner']);
  if p_role not in ('owner', 'developer', 'finance', 'support', 'viewer') then raise exception 'Unknown role.'; end if;
  select * into old_row from public.control_staff where user_id = p_user for update;
  if not found then raise exception 'Staff member not found.'; end if;
  if old_row.role = 'owner' and old_row.active and (p_role <> 'owner' or not p_active)
     and (select count(*) from public.control_staff where role = 'owner' and active) <= 1 then
    raise exception 'There must always be one active owner.';
  end if;
  update public.control_staff set role = p_role, active = p_active where user_id = p_user returning * into new_row;
  perform public.control_audit('staff.update', 'staff', p_user::text, to_jsonb(old_row), to_jsonb(new_row));
  return jsonb_build_object('ok', true);
end $$;

-- Called by the app right after sign-in: turns a waiting invitation into a staff account.
create or replace function public.claim_staff_invite()
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_email text; inv public.staff_invites;
begin
  if auth.uid() is null then return jsonb_build_object('ok', false); end if;
  select lower(email) into v_email from auth.users where id = auth.uid();
  select * into inv from public.staff_invites where email = v_email and claimed_at is null;
  if found then
    insert into public.control_staff (user_id, email, role, active, created_by) values (auth.uid(), v_email, inv.role, true, inv.invited_by)
    on conflict (user_id) do nothing;
    update public.staff_invites set claimed_at = now() where email = v_email;
    perform public.control_audit('staff.claim', 'staff', auth.uid()::text, null, jsonb_build_object('email', v_email, 'role', inv.role));
  end if;
  return jsonb_build_object('ok', true, 'role', public.control_role());
end $$;

-- Settings ----------------------------------------------------------------
create or replace function public.cmd_setting_set(p_key text, p_value jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare old_v jsonb;
begin
  perform public.control_require(array['owner']);
  select value into old_v from public.control_settings where key = p_key;
  if not found then raise exception 'Unknown setting.'; end if;
  update public.control_settings set value = p_value where key = p_key;
  perform public.control_audit('setting.set', 'setting', p_key, old_v, p_value);
  return jsonb_build_object('ok', true);
end $$;

-- ================================================================ what a customer may use now
create or replace function public.control_entitlements_internal(p_customer uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c public.customers; s record; v_limits jsonb; v_features jsonb; v_entitled boolean;
begin
  select * into c from public.customers where id = p_customer;
  if not found then return null; end if;
  select se.*, p.code as plan_code, p.name as plan_name, p.limits as plan_limits, p.features as plan_features
    into s
  from public.subscriptions_effective se join public.plans p on p.id = se.plan_id
  where se.customer_id = p_customer and se.effective_status in ('trial', 'active', 'grace')
  order by case se.effective_status when 'active' then 1 when 'trial' then 2 else 3 end, se.ends_on desc nulls first
  limit 1;
  if not found or c.status <> 'active' then
    return jsonb_build_object('customerId', c.id, 'name', c.name, 'kind', c.kind, 'customerStatus', c.status, 'entitled', false,
      'status', case when c.status <> 'active' then c.status else 'none' end, 'plan', null, 'validUntil', null,
      'limits', '{}'::jsonb, 'features', '{}'::jsonb);
  end if;
  v_limits := s.plan_limits || s.limits_override;
  v_features := s.plan_features || s.features_override;
  v_entitled := true;
  return jsonb_build_object('customerId', c.id, 'name', c.name, 'kind', c.kind, 'customerStatus', c.status, 'entitled', v_entitled,
    'status', s.effective_status, 'subscriptionId', s.id, 'plan', jsonb_build_object('code', s.plan_code, 'name', s.plan_name),
    'validUntil', s.ends_on, 'graceUntil', case when s.ends_on is null then null else s.ends_on + s.grace_days end,
    'limits', v_limits, 'features', v_features);
end $$;
revoke all on function public.control_entitlements_internal(uuid) from public, anon, authenticated;

create or replace function public.customer_entitlements(p_customer uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.control_require(array['owner', 'developer', 'finance', 'support', 'viewer']);
  return public.control_entitlements_internal(p_customer);
end $$;

-- Finds the customer for an Edu account: an exact account first, then the institute that owns the email's domain.
create or replace function public.control_customer_for_email_internal(p_email text) returns uuid
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select customer_id from public.customer_accounts where email = lower(trim(p_email))),
    (select customer_id from public.customer_domains where domain = split_part(lower(trim(p_email)), '@', 2)),
    (select id from public.customers where kind = 'person' and email = lower(trim(p_email))))
$$;
revoke all on function public.control_customer_for_email_internal(text) from public, anon, authenticated;

create or replace function public.entitlements_for_email(p_email text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v uuid;
begin
  perform public.control_require(array['owner', 'developer', 'finance', 'support', 'viewer']);
  v := public.control_customer_for_email_internal(p_email);
  if v is null then return null; end if;
  return public.control_entitlements_internal(v);
end $$;

-- ================================================================ dashboard
create or replace function public.dashboard_stats() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare out jsonb;
begin
  perform public.control_require(array['owner', 'developer', 'finance', 'support', 'viewer']);
  select jsonb_build_object(
    'customers', jsonb_build_object(
      'person', (select count(*) from public.customers where kind = 'person' and status = 'active'),
      'institute', (select count(*) from public.customers where kind = 'institute' and status = 'active'),
      'suspended', (select count(*) from public.customers where status = 'suspended')),
    'subscriptions', coalesce((select jsonb_object_agg(effective_status, n) from (
        select effective_status, count(*) n from public.subscriptions_effective group by 1) x), '{}'::jsonb),
    'expiringSoon', (select count(*) from public.subscriptions_effective
        where effective_status in ('active', 'trial') and ends_on between current_date and current_date + 30),
    'inGrace', (select count(*) from public.subscriptions_effective where effective_status = 'grace'),
    'pendingPayments', (select count(*) from public.payments where status = 'pending'),
    'revenueThisMonth', coalesce((select jsonb_agg(jsonb_build_object('currency', currency, 'channel', channel, 'net_minor', net))
        from (select currency, channel,
                     sum(case when kind = 'payment' then amount_minor else -amount_minor end) net
              from public.payments
              where status = 'succeeded' and paid_at >= date_trunc('month', now())
              group by currency, channel) y), '[]'::jsonb)
  ) into out;
  return out;
end $$;

-- ================================================================ permissions on functions
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in (
             'cmd_customer_save', 'cmd_account_link', 'cmd_account_unlink', 'cmd_domain_set', 'cmd_plan_save', 'cmd_subscription_save',
             'cmd_payment_record', 'cmd_payment_refund', 'cmd_payment_settle', 'cmd_staff_invite', 'cmd_staff_set', 'cmd_setting_set',
             'claim_staff_invite', 'customer_entitlements', 'entitlements_for_email', 'dashboard_stats', 'control_role')
  loop
    execute format('revoke all on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
end $$;
-- helpers used only inside other functions
revoke all on function public.control_require(text[]) from public, anon, authenticated;
revoke all on function public.control_audit(text, text, text, jsonb, jsonb, text) from public, anon, authenticated;
revoke all on function public.control_check_entitlements(jsonb, jsonb) from public, anon, authenticated;
