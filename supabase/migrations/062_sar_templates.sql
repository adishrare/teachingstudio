-- 062: SAR export templates (DPR GA-22), the audit of exports (GA-25), and the teacher's read-only view of the gaps that concern their
-- own course (GA-24). The SAR layouts are templates: the department edits headings, the process text and the table columns, and every
-- save raises the template version, which is printed on each export.

create table if not exists public.sar_templates (
  department text primary key,
  version integer not null default 1 check (version >= 1),
  headings jsonb not null default '{}'::jsonb,
  process_text text not null default '' check (length(process_text) <= 4000),
  columns jsonb not null default '[]'::jsonb,
  updated_by uuid, updated_at timestamptz not null default now()
);
alter table public.sar_templates enable row level security;
revoke all on public.sar_templates from anon, authenticated;

create or replace function public.sar_template_default() returns jsonb language sql immutable as $$
  select jsonb_build_object(
    'version', 0,
    'headings', jsonb_build_object('process', 'Process used to identify how far the curriculum attains the POs and PSOs', 'gaps', 'Curricular gaps identified',
      'content', 'Content beyond the syllabus', 'mapping', 'Mapping of the content beyond the syllabus to the POs and PSOs', 'university', 'Suggestions made to the University',
      'attainment', 'PO and PSO attainment against targets, with observations and actions taken'),
    'processText', 'The Programme Articulation Matrix of {programme} was built from the CO-PO and CO-PSO mapping of every course of the programme, and its coverage of each PO and PSO was analysed ({weak} outcomes were flagged as weakly covered). Exit, alumni and employer surveys were taken for {year}: {surveys}. {feedback} PO and PSO attainment was compared with the targets set for {year} ({targetRule}). {candidates} candidate gaps were examined and {gaps} were confirmed by the department as gaps, each classed as curricular or delivery. Actions were planned for the confirmed gaps and linked to the records that prove their delivery. Suggestions for the curriculum were sent to {university} (see the suggestions log).',
    'columns', jsonb_build_array(
      jsonb_build_object('key', 'sno', 'label', 'S.No.', 'show', true), jsonb_build_object('key', 'gap', 'label', 'Gap', 'show', true), jsonb_build_object('key', 'action', 'label', 'Action taken', 'show', true),
      jsonb_build_object('key', 'date', 'label', 'Date', 'show', true), jsonb_build_object('key', 'resource', 'label', 'Resource person with designation', 'show', true),
      jsonb_build_object('key', 'present', 'label', '% of students present', 'show', true), jsonb_build_object('key', 'relevance', 'label', 'Relevance to POs and PSOs', 'show', true)));
$$;

create or replace function public.adm_sar_template(p_dept text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_r text := public.gap_access(p_dept); t public.sar_templates; d jsonb := public.sar_template_default();
begin
  if v_r is not null then return public.adm_refuse(v_r, 'sar_template', p_dept); end if;
  select * into t from public.sar_templates where lower(department) = lower(btrim(p_dept));
  if t.department is null then return d; end if;
  return jsonb_build_object('version', t.version, 'updatedAt', t.updated_at, 'headings', d -> 'headings' || t.headings, 'processText', case when t.process_text = '' then d ->> 'processText' else t.process_text end,
    'columns', case when jsonb_array_length(t.columns) = 0 then d -> 'columns' else t.columns end);
end $$;

-- Keeps only known headings and column keys; every save is a new version.
create or replace function public.adm_sar_template_save(p_dept text, p_headings jsonb, p_process_text text, p_columns jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_r text := public.adm_check(p_dept); d jsonb := public.sar_template_default(); k text; v jsonb; h jsonb := '{}'::jsonb; c jsonb := '[]'::jsonb; x jsonb; v_seen text[] := '{}'; v_ver integer;
begin
  if v_r is not null then return public.adm_refuse(v_r, 'sar_template', p_dept); end if;
  if not public.gap_can_write(p_dept) then return public.adm_refuse('not_allowed', 'sar_template', p_dept); end if;
  if p_headings is not null and jsonb_typeof(p_headings) = 'object' then
    for k, v in select * from jsonb_each(p_headings) loop
      if d -> 'headings' ? k and jsonb_typeof(v) = 'string' and length(btrim(v #>> '{}')) between 1 and 200 then h := h || jsonb_build_object(k, btrim(v #>> '{}')); end if;
    end loop;
  end if;
  if p_columns is not null and jsonb_typeof(p_columns) = 'array' then
    for x in select * from jsonb_array_elements(p_columns) loop
      k := x ->> 'key';
      if exists (select 1 from jsonb_array_elements(d -> 'columns') dc where dc ->> 'key' = k) and not (k = any (v_seen)) and length(btrim(coalesce(x ->> 'label', ''))) between 1 and 80 then
        c := c || jsonb_build_object('key', k, 'label', btrim(x ->> 'label'), 'show', coalesce((x ->> 'show')::boolean, true)); v_seen := v_seen || k;
      end if;
    end loop;
  end if;
  if length(coalesce(p_process_text, '')) > 4000 then return jsonb_build_object('ok', false, 'error', 'invalid'); end if;
  insert into public.sar_templates (department, version, headings, process_text, columns, updated_by) values (btrim(p_dept), 1, h, coalesce(btrim(p_process_text), ''), c, auth.uid())
    on conflict (department) do update set version = public.sar_templates.version + 1, headings = excluded.headings, process_text = excluded.process_text, columns = excluded.columns, updated_by = excluded.updated_by, updated_at = now()
    returning version into v_ver;
  perform public.adm_log('sar_template', 'department', btrim(p_dept), p_dept, jsonb_build_object('version', v_ver));
  return jsonb_build_object('ok', true, 'version', v_ver);
exception when invalid_text_representation then return jsonb_build_object('ok', false, 'error', 'invalid');
end $$;

-- What the export needs beyond the register: the surveys, feedback and matrix versions of the year (counts only).
create or replace function public.adm_sar_facts(p_programme uuid, p_year text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare g public.programmes; v_r text; v_start date; v_cov jsonb;
begin
  select * into g from public.programmes where id = p_programme;
  if g.id is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  v_r := public.gap_access(g.department);
  if v_r is not null then return public.adm_refuse(v_r, 'sar_export', g.department); end if;
  if p_year is null or p_year !~ '^\d{4}-\d{4}$' then return jsonb_build_object('ok', false, 'error', 'year'); end if;
  v_start := make_date(left(p_year, 4)::integer, 7, 1);
  v_cov := public.gap_matrix_build(p_programme, p_year) -> 'coverage';
  return jsonb_build_object('ok', true, 'year', p_year,
    'programme', jsonb_build_object('name', g.name, 'code', g.code, 'department', g.department, 'regulation', g.regulation),
    'university', (select jsonb_build_object('name', i.university_name, 'short', i.university_short, 'autonomous', i.autonomous) from public.institute_profile i limit 1),
    'institute', (select jsonb_build_object('name', i.name, 'address', i.address) from public.institute_profile i limit 1),
    'weakOutcomes', (select count(*) from jsonb_array_elements(v_cov) x where (x ->> 'weak')::boolean),
    'surveys', coalesce((select jsonb_agg(jsonb_build_object('kind', s.kind, 'status', s.status, 'invited', (select count(*) from public.survey_invites i where i.survey_id = s.id),
        'responses', (select count(*) from public.survey_responses r where r.survey_id = s.id)) order by s.kind) from public.surveys s where s.programme_id = p_programme and s.academic_year = p_year), '[]'::jsonb),
    'feedback', coalesce((select jsonb_agg(jsonb_build_object('heldOn', f.held_on, 'forum', f.forum) order by f.held_on) from public.curriculum_feedback f where f.programme_id = p_programme and f.held_on >= v_start and f.held_on < v_start + interval '1 year'), '[]'::jsonb),
    'matrixVersions', coalesce((select jsonb_agg(jsonb_build_object('regulation', v.regulation, 'savedOn', v.created_at::date) order by v.created_at desc) from public.matrix_versions v where v.programme_id = p_programme and v.academic_year = p_year), '[]'::jsonb),
    'targetRule', (select jsonb_build_object('rule', t.rule, 'cap', t.cap) from public.gap_targets t where t.programme_id = p_programme and t.academic_year = p_year),
    'candidates', (select count(*) from public.gaps x where x.programme_id = p_programme and x.academic_year = p_year and x.decision <> 'rejected' and x.source <> 'manual'));
end $$;

-- Every export is recorded (GA-25).
create or replace function public.adm_sar_export_log(p_programme uuid, p_year text, p_format text, p_version integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare g public.programmes; v_r text;
begin
  select * into g from public.programmes where id = p_programme;
  if g.id is null then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  v_r := public.gap_access(g.department);
  if v_r is not null then return public.adm_refuse(v_r, 'sar_export', g.department); end if;
  perform public.adm_log('sar_export', 'programme', g.code, g.department, jsonb_build_object('year', p_year, 'format', left(coalesce(p_format, ''), 10), 'templateVersion', p_version));
  return jsonb_build_object('ok', true);
end $$;

-- A teacher's read-only view for one of their courses (GA-24): the course's row of the matrix, and the confirmed gaps of the
-- programme that touch a PO or PSO the course maps.
create or replace function public.course_gap_view(p_course uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare c public.courses; o public.course_offerings; v_m jsonb; v_row jsonb; v_codes text[];
begin
  select * into c from public.courses where id = p_course;
  if c.id is null or c.teacher_id is distinct from auth.uid() then return jsonb_build_object('ok', false, 'error', 'not_yours'); end if;
  select * into o from public.course_offerings where id = c.offering_id;
  if o.id is null or o.programme_id is null then return jsonb_build_object('ok', true, 'linked', false); end if;
  select coalesce(array_agg(distinct po.code), '{}') into v_codes from public.program_outcomes po join public.co_po_maps m on m.po_id = po.id where po.course_id = p_course;
  v_m := public.gap_matrix_build(o.programme_id, o.academic_year);
  select x into v_row from jsonb_array_elements(v_m -> 'rows') x where (x ->> 'id')::uuid = p_course;
  return jsonb_build_object('ok', true, 'linked', true, 'year', o.academic_year, 'programme', v_m -> 'programme', 'outcomes', v_m -> 'outcomes', 'row', v_row,
    'coverage', (select coalesce(jsonb_agg(x), '[]'::jsonb) from jsonb_array_elements(v_m -> 'coverage') x where (x ->> 'code') = any (v_codes)),
    'gaps', coalesce((select jsonb_agg(jsonb_build_object('seq', g.seq, 'year', g.academic_year, 'statement', g.statement, 'type', g.gap_type, 'poCodes', g.po_codes, 'status', g.status,
        'actions', (select count(*) from public.gap_actions a where a.gap_id = g.id)) order by g.seq)
      from public.gaps g where g.programme_id = o.programme_id and g.decision = 'confirmed' and g.po_codes && v_codes), '[]'::jsonb));
end $$;

revoke all on function public.sar_template_default() from public, anon, authenticated;
revoke all on function public.adm_sar_template(text), public.adm_sar_template_save(text, jsonb, text, jsonb), public.adm_sar_facts(uuid, text), public.adm_sar_export_log(uuid, text, text, integer), public.course_gap_view(uuid) from public, anon;
grant execute on function public.adm_sar_template(text), public.adm_sar_template_save(text, jsonb, text, jsonb), public.adm_sar_facts(uuid, text), public.adm_sar_export_log(uuid, text, text, integer), public.course_gap_view(uuid) to authenticated;
