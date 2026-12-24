-- Text books, reference books and links listed at the end of a syllabus (read by "Structure with AI").
-- A plain column on the existing table: the table's row-level security already limits it to the course's teachers.
alter table public.syllabus_documents
  add column if not exists "references" jsonb not null default '[]'::jsonb
  check (jsonb_typeof("references") = 'array' and jsonb_array_length("references") <= 40);
