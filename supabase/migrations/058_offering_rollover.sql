-- 058: Year-end rollover of a department's course offerings (DPR IA-4): copy one academic year's offerings to the next, with a
-- preview first and an undo window of 7 days. Undo removes only the offerings that rollover made and that no course is linked to yet.

alter table public.course_offerings add column if not exists rollover_batch uuid;

create or replace function public.adm_rollover_preview(p_dept text, p_from text, p_to text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_r text := public.adm_check(p_dept);
begin
  if v_r is not null then return public.adm_refuse(v_r, 'rollover', p_dept); end if;
  if p_from !~ '^\d{4}-\d{4}$' or p_to !~ '^\d{4}-\d{4}$' or p_to <= p_from then return jsonb_build_object('ok', false, 'error', 'years'); end if;
  return jsonb_build_object('ok', true,
    'create', coalesce((select jsonb_agg(jsonb_build_object('code', o.course_code, 'name', o.course_name, 'section', o.section, 'semester', o.semester_no) order by o.semester_no, o.course_code, o.section)
      from public.course_offerings o where lower(o.department) = lower(btrim(p_dept)) and o.academic_year = p_from
       and not exists (select 1 from public.course_offerings n where lower(n.department) = lower(o.department) and n.academic_year = p_to
                         and lower(n.course_code) = lower(o.course_code) and lower(n.section) = lower(o.section))), '[]'::jsonb),
    'existing', (select count(*) from public.course_offerings o where lower(o.department) = lower(btrim(p_dept)) and o.academic_year = p_from
       and exists (select 1 from public.course_offerings n where lower(n.department) = lower(o.department) and n.academic_year = p_to
                         and lower(n.course_code) = lower(o.course_code) and lower(n.section) = lower(o.section))));
end $$;

create or replace function public.adm_rollover_apply(p_dept text, p_from text, p_to text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_r text := public.adm_check(p_dept); v_batch uuid := gen_random_uuid(); v_n integer;
begin
  if v_r is not null then return public.adm_refuse(v_r, 'rollover', p_dept); end if;
  if not public.adm_is_institute_admin() and not exists (select 1 from public.admin_assignments a where a.user_id = auth.uid() and a.role = 'dept_admin'
        and lower(a.department) = lower(btrim(p_dept)) and a.revoked_at is null and a.valid_from <= current_date and (a.valid_to is null or a.valid_to >= current_date)) then
    return public.adm_refuse('not_allowed', 'rollover', p_dept);
  end if;
  if p_from !~ '^\d{4}-\d{4}$' or p_to !~ '^\d{4}-\d{4}$' or p_to <= p_from then return jsonb_build_object('ok', false, 'error', 'years'); end if;
  insert into public.course_offerings (department, programme_id, academic_year, semester_no, course_code, course_name, section, rollover_batch)
    select o.department, o.programme_id, p_to, o.semester_no, o.course_code, o.course_name, o.section, v_batch
      from public.course_offerings o where lower(o.department) = lower(btrim(p_dept)) and o.academic_year = p_from
       and not exists (select 1 from public.course_offerings n where lower(n.department) = lower(o.department) and n.academic_year = p_to
                         and lower(n.course_code) = lower(o.course_code) and lower(n.section) = lower(o.section));
  get diagnostics v_n = row_count;
  perform public.adm_log('rollover', 'offering', p_to, p_dept, jsonb_build_object('from', p_from, 'to', p_to, 'created', v_n, 'batch', v_batch));
  return jsonb_build_object('ok', true, 'batch', v_batch, 'created', v_n);
end $$;

create or replace function public.adm_rollover_undo(p_dept text, p_batch uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_r text := public.adm_check(p_dept); v_removed integer; v_kept integer;
begin
  if v_r is not null then return public.adm_refuse(v_r, 'rollover_undo', p_dept); end if;
  if not public.adm_is_institute_admin() and not exists (select 1 from public.admin_assignments a where a.user_id = auth.uid() and a.role = 'dept_admin'
        and lower(a.department) = lower(btrim(p_dept)) and a.revoked_at is null and a.valid_from <= current_date and (a.valid_to is null or a.valid_to >= current_date)) then
    return public.adm_refuse('not_allowed', 'rollover_undo', p_dept);
  end if;
  if not exists (select 1 from public.course_offerings o where o.rollover_batch = p_batch and lower(o.department) = lower(btrim(p_dept))) then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  if exists (select 1 from public.course_offerings o where o.rollover_batch = p_batch and o.created_at < now() - interval '7 days') then return jsonb_build_object('ok', false, 'error', 'expired'); end if;
  delete from public.course_offerings o where o.rollover_batch = p_batch and lower(o.department) = lower(btrim(p_dept)) and not exists (select 1 from public.courses c where c.offering_id = o.id);
  get diagnostics v_removed = row_count;
  select count(*) into v_kept from public.course_offerings o where o.rollover_batch = p_batch;
  perform public.adm_log('rollover_undo', 'offering', p_batch::text, p_dept, jsonb_build_object('removed', v_removed, 'kept', v_kept));
  return jsonb_build_object('ok', true, 'removed', v_removed, 'kept', v_kept);
end $$;

revoke all on function public.adm_rollover_preview(text, text, text), public.adm_rollover_apply(text, text, text), public.adm_rollover_undo(text, uuid) from public, anon;
grant execute on function public.adm_rollover_preview(text, text, text), public.adm_rollover_apply(text, text, text), public.adm_rollover_undo(text, uuid) to authenticated;
