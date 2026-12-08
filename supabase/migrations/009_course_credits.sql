-- The Teaching Studio – HITK Pilot Edition
-- Course credit points. Safe to run more than once.
-- Theory courses have a theory credit, sessional courses a sessional (lab) credit, integrated
-- courses both. Shown in course summaries as T-<credit> and L-<credit>.

alter table public.courses add column if not exists theory_credits numeric(3,1);
alter table public.courses add column if not exists lab_credits numeric(3,1);

alter table public.courses drop constraint if exists courses_theory_credits_check;
alter table public.courses add constraint courses_theory_credits_check
  check (theory_credits is null or (theory_credits between 0.5 and 20 and theory_credits * 2 = floor(theory_credits * 2)));
alter table public.courses drop constraint if exists courses_lab_credits_check;
alter table public.courses add constraint courses_lab_credits_check
  check (lab_credits is null or (lab_credits between 0.5 and 20 and lab_credits * 2 = floor(lab_credits * 2)));
-- A theory course has no lab credit and a sessional course no theory credit.
alter table public.courses drop constraint if exists courses_credit_kind_check;
alter table public.courses add constraint courses_credit_kind_check
  check ((course_type <> 'theory' or lab_credits is null) and (course_type <> 'sessional' or theory_credits is null));
