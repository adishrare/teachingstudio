-- An integrated course has theory marks and laboratory marks of its own (internal and external each).
-- internal_full_marks / external_full_marks stay the theory pair (for a laboratory course: the laboratory pair).
alter table public.courses add column if not exists lab_internal_full_marks numeric(6,2);
alter table public.courses add column if not exists lab_external_full_marks numeric(6,2);
