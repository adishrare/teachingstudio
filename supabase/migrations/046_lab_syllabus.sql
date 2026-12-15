-- Laboratory syllabus: the syllabus documents and topics of a course are either theory (the default)
-- or lab. Lab topics are the experiments; their "lecture_hours" counts lab classes (sessions).
-- Lab attendance sessions already point at topics through attendance_sessions.topic_ids.

alter table public.syllabus_documents
  add column if not exists kind text not null default 'theory' check (kind in ('theory', 'lab'));

alter table public.topics
  add column if not exists kind text not null default 'theory' check (kind in ('theory', 'lab'));
