-- Remedial work for one student can also be a retest or study notes, not only an assignment.
--  * tests.for_students: a retest set for chosen students only. Other students never see it.
--  * materials.audience: study notes shown to chosen students only; null means the whole class.

alter table public.tests add column if not exists for_students uuid[];
alter table public.materials add column if not exists audience uuid[];

drop policy if exists "tests_student_admin_select" on public.tests;
create policy "tests_student_admin_select" on public.tests
  for select using (
    exists (
      select 1 from public.course_enrollments ce
      join public.students s on s.id = ce.student_id
      where ce.course_id = tests.course_id and s.user_id = auth.uid()
        and (tests.for_students is null or s.id = any(tests.for_students))
    )
    or public.is_admin()
  );

-- One rule for "may this student see this material": visible (or scheduled and due), and for them.
create or replace function public.material_is_visible(p_material uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.materials m
    where m.id = p_material
      and (m.visibility = 'visible' or (m.visibility = 'scheduled' and m.visible_from <= now()))
      and (
        m.audience is null
        or exists (select 1 from public.students s where s.user_id = auth.uid() and s.id = any(m.audience))
      )
  );
$$;
