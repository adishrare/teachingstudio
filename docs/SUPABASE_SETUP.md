# Applying migration 005 to Supabase

Migration `005_security_roles_and_live_ca.sql` connects the app to the database properly. It:

- fixes a security hole (any user could make themselves an admin);
- fixes "infinite recursion" errors in the course and enrolment rules;
- creates a profile automatically when someone signs up, with the role from `role_grants` (default: student);
- moves live Continuous Assessment checks (QR codes, answers, timing) to the server;
- hides model answers from students and enforces assignment deadlines.

It is safe to run once on a project that already has migrations 001–004.

## 1. Run the migration

1. Open `supabase/migrations/005_security_roles_and_live_ca.sql` in GitHub, click **Raw**, and copy all of it.
2. In Supabase: **SQL Editor → New query**, paste, and click **Run**. It should end with "Success. No rows returned".

## 2. Give yourself and your colleagues a role

From now on, new accounts are **students** unless their email is listed in `role_grants`.
In **SQL Editor**, run (with real, lower-case emails):

```sql
insert into public.role_grants (email, role) values
  ('your.name@institute.edu.in', 'institute_admin'),
  ('colleague@institute.edu.in', 'teacher')
on conflict (email) do update set role = excluded.role;
```

Roles: `teacher`, `dept_admin`, `nba_coordinator`, `institute_admin`, `student`.
Every role except `student` can create and teach courses. Only an `institute_admin` can change roles later.

## 3. Set the role of accounts that already exist

Accounts created before the migration keep their old role, so set them explicitly:

```sql
update public.profiles set role = 'institute_admin' where email = 'your.name@institute.edu.in';
update public.profiles set role = 'teacher' where email in ('colleague@institute.edu.in');
```

## 4. Optional: allow only institute email addresses

```sql
-- Use your own institute's email domain here:
update public.app_settings set value = '["institute.edu.in"]' where key = 'allowed_email_domains';
```

## 5. Check Realtime

**Database → Publications → supabase_realtime** should list `ca_sessions`, `ca_participants` and
`ca_responses` (the migration adds them). If Realtime is off, the app still works by checking every
few seconds.

## 6. Authentication settings

In **Authentication → URL Configuration**, the **Site URL** must be your Vercel address, and
**Redirect URLs** must include `https://<your-vercel-address>/**` so that sign-in can return to a
scanned assessment page.

## What changes for users

- Teachers' data (years, semesters, courses, students, syllabus, attendance, CA, tests, assignments,
  profile) is now saved in Supabase and appears on every device. The header shows "Saving… / Saved".
- Data entered earlier in the browser-only version is **not** copied automatically; it was stored only
  in that browser.
- Students sign in with their institute email. A teacher enrols them by adding that email to the course.
- In class, students scan the projector QR with the phone camera; each question has its own code.

---

# Applying migration 006 (Evaluation Rubrics and Attainment)

Migration `006_phase5_rubrics_attainment.sql` adds the tables for Phase 5: rubrics, rubric marks,
attainment settings and the action register. It also lets a teacher keep the POs and PSOs and the
CO–PO matrix with each course. Run it after 005.

1. Open `supabase/migrations/006_phase5_rubrics_attainment.sql` in GitHub, click **Raw**, and copy all of it.
   (Copy the SQL file itself, not this guide: Markdown such as `#` headings is not SQL.)
2. In Supabase, open **SQL Editor**, choose **New query**, paste, and click **Run**.
3. "Success. No rows returned" means it worked. The migration is safe to run again.

What it enforces in the database, whatever the app sends:

- Only the course's teacher can create or change its rubrics, marks, POs, matrix, settings and actions; admins can read them.
- A mark can never be above its rubric's full marks, and marks can be entered only for students enrolled in the course.
- A student can read only their own rubric marks, and only after the teacher ticks "Students can see their totals" for that tab.

---

# Applying migration 007 (Study Materials)

Migration `007_phase6_study_materials.sql` adds study materials and creates a private storage
bucket, `materials`, in Supabase Storage (free plan: 1 GB in total, 50 MB per file). Run it after 006,
the same way: open the file in GitHub, click **Raw**, copy all of it, paste it into **SQL Editor**,
and click **Run**. It is safe to run again.

What it enforces, whatever the app sends:

- Files go into a folder per course; only that course's teacher can upload, replace or delete them.
- Students see an item, and can open its file, only when it is visible (or its scheduled time has
  passed) and they are enrolled in the course. They get only the current version of a file.
- Extracted text (used for search and, later, AI questions) is never readable by students.
- Opening an item is recorded, so the teacher sees who has and has not opened it.

To check after running it: in Supabase open **Storage**. A bucket named `materials` should be listed
and marked private.

Performance Tracking needs no migration: it is calculated in the teacher's browser from data the
teacher can already read.

---

# Applying migration 008 (Forum Discussion)

Migration `008_phase7_forum.sql` adds the forum and a private storage bucket, `forum`, for
attachments (5 MB per file). Run it after 007 the same way (GitHub, **Raw**, copy, **SQL Editor**, **Run**).
It is safe to run again.

How the forum is protected:

- Nobody can read or write the forum tables directly. Every action (reading, posting, replying,
  reacting, marking up, moderating, reporting) goes through a database function, and every function
  checks access with one shared rule (FD-1).
- Course posts: the course teacher and enrolled students. "Only my teacher" posts: the student who
  wrote it and the teacher. Group posts: the group's members and the teacher. Admins cannot open
  course or group forums.
- Faculty forum: a faculty member's posts are always private to the admins. Admins can write to all
  faculty or to selected faculty. Students never have access.
- Anonymous questions hide the student's name from classmates; the teacher always sees it.
- When the semester is marked ended, its course forums become read-only.

---

# Applying migration 009 (Course credits)

Migration `009_course_credits.sql` adds the theory and lab (sessional) credit of each course. Run it
after 008 the same way (GitHub, **Raw**, copy, **SQL Editor**, **Run**). It is safe to run again.
It refuses credits outside 0.5 to 20 or not in steps of 0.5, a lab credit on a theory course, and a
theory credit on a sessional course.

# Applying migration 010 (AI questions for Continuous Assessment)

Migration `010_ai_questions.sql` adds three tables used by the `ca-questions` function
(see docs/AI_SETUP.md, part B). Run it after 009 the same way (GitHub, **Raw**, copy, **SQL Editor**,
**Run**). It is safe to run again.

- `topic_notes`: the short AI notes of each topic, written once and reused until the topic's material changes.
- `ai_result_cache`: question sets already generated, so an identical request needs no AI call.
- `ai_usage`: one row per AI call (tokens only, never content), for the usage meter.

Only the course's teacher can read or write the notes and the cache; students never see them. A teacher
sees only their own usage rows; the institute admin sees all of them. Usage rows cannot be changed.

# Applying migration 011 (Pause and Resume keep the time left)

Migration `011_ca_pause_resume.sql` makes **Resume** on the projector continue a question's countdown from
where it was paused, on the server too, so students' phones show the same time as the projector and late
answers are still refused at the right moment. Run it after 010 the same way (GitHub, **Raw**, copy,
**SQL Editor**, **Run**). It is safe to run again. Without it everything else works, but after a pause the
phones would show the question's full time again.

# Applying migration 012 (Lectures and class notes)

Migration `012_lecture_class_notes.sql` adds what **Lectures and class notes** needs (see docs/AI_SETUP.md,
part C). Run it after 011 the same way (GitHub, **Raw**, copy, **SQL Editor**, **Run**). It is safe to run again.

- `lecture_recordings` and `lecture_segments`: each recorded or uploaded lecture, its 10-minute audio parts
  and their timestamped transcripts.
- `class_notes`: the AI draft and the teacher's approved version of each note (both are kept).
- `teaching_styles`: each teacher's style card and preferences; only the teacher can read or change their own.
- A private storage bucket `lectures` (25 MB a file, audio only). Only the course's teacher can upload,
  play or delete its audio; students never reach it.
- The usage meter (`ai_usage`) also counts Whisper's audio seconds.

Only the course's teacher sees recordings, transcripts and drafts. Students see a note only after the
teacher approves it and it is published in Study Materials.

# Applying migration 013 (Topics taught in each class)

Migration `013_attendance_topics.sql` lets each attendance class record the topics taught in it. The
lesson plan uses them to fill each lecture hour's actual date, and to show extra hours on a topic as
"Extended / remedial". Run it after 012 the same way (GitHub, **Raw**, copy, **SQL Editor**, **Run**).
It is safe to run again. Until it is run, attendance works as before, but choosing topics for a class
cannot be saved (the app says so).

# Applying migration 014 (Trash)

Migration `014_trash.sql` adds the Trash. Items deleted without the two-step confirmation (an attendance
day, a syllabus topic, a PO/PSO, an attainment action, a rubric, a study material or a material topic) are
kept for 7 days and can be restored from **Trash** (the bin icon at the top of every page). After 7 days
they are deleted for good, together with any files. Run it after 013 the same way (GitHub, **Raw**, copy,
**SQL Editor**, **Run**). It is safe to run again.

The migration also schedules a daily clean-up at 02:15 IST with Supabase's free **pg_cron** extension.
If the SQL Editor reports that pg_cron is not available, enable it under **Database → Extensions →
pg_cron** and run the migration again; the app also removes old items whenever a teacher opens it.

Until it is run, deleting still works and saves, but deleted items can be restored only in the browser
where they were deleted.

# Applying migration 015 (paid transcription usage)

Migration `015_paid_transcription.sql` lets the AI usage meter count minutes of paid transcription, so
the lecture page can show how many minutes were used this month. Run it after 014 the same way. It is
safe to run again. It is needed only if you add a paid transcription key (docs/AI_SETUP.md, part C).

# Applying migration 016 (tests in the Trash)

Migration `016_trash_tests.sql` lets a deleted test (with its marks) go to the Trash like other items, so
it can be restored for 7 days. Run it after 015 the same way. It is safe to run again. Until it is run,
deleting a test still works, but it can be restored only in the browser where it was deleted.

# Applying migration 017 (Google Drive storage)

Migration `017_drive_connections.sql` stores, for each teacher who connects Google Drive, the lasting
permission Google gives Wingfold Edu. Only the Edge Functions can read it; browsers cannot. Run it after 016.
It is safe to run again. Full Drive set-up: docs/AI_SETUP.md, part D.

# Applying migration 018 (presenting a class from the app)

Migration `018_class_presentation.sql` adds four columns to `lecture_recordings`: the file presented
(`material_id`), the start and end of the class (`started_at`, `ended_at`) and the slide timeline
(`slide_log`, the time of every slide change). Run it once in the **SQL Editor**; it is safe to run
again. Without it, classes can still be presented, recorded and ended, but the slide timeline is not
kept, so the class note cannot tell which slide was on the screen. Then redeploy the **class-notes**
Edge Function.

## Teacher registration for teachers anywhere (migration 036)

1. Run `supabase/migrations/036_teacher_signup.sql` in the SQL Editor (after 035).
2. **Switch registration on when you are ready to launch.** It is off by default, so the pilot behaves as before (institute emails only):
   `update public.app_settings set value = 'true'::jsonb where key = 'open_teacher_signup';`
   Switch it off again with `'false'`. Existing accounts are not affected either way.
3. **Bot check (strongly recommended before opening registration).** Create a free Cloudflare Turnstile widget, then:
   - Supabase, Authentication, Attack Protection: turn on CAPTCHA, choose Turnstile, paste the **secret** key there.
   - Vercel, Environment Variables: add `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (the **site** key, which is public) and redeploy.
   Turn both on together: if Supabase checks the CAPTCHA but the site has no key, nobody can sign in.
4. **Authenticator-app two-step.** Supabase, Authentication, Multi-Factor: make sure TOTP is enabled. Teachers switch it on themselves from the *Security* button in the top bar. Once a teacher has it on, the database itself refuses teaching data to a session that did not pass the code step.
5. **Email template.** The "Magic Link" and "Confirm signup" emails must show the 6-digit code (`{{ .Token }}`), as for the existing code sign-in.
6. Self-registered teachers are listed in `public.teacher_registrations` (name, institution, country, when). `verified_at` is empty until you decide how you want to verify teachers.
