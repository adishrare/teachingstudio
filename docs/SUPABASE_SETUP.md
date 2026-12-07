# Applying migration 005 to Supabase

Migration `005_security_roles_and_live_ca.sql` connects the app to the database properly. It:

- fixes a security hole (any user could make themselves an admin);
- fixes "infinite recursion" errors in the course and enrolment rules;
- creates a profile automatically when someone signs up, with the role from `role_grants` (default: student);
- moves live Continuous Assessment checks (QR codes, answers, timing) to the server;
- hides model answers from students and enforces assignment deadlines.

It is safe to run once on a project that already has migrations 001–004.

## 1. Give yourself and your colleagues a role — BEFORE running the migration

New accounts are **students** unless their email is in `role_grants`. In the Supabase dashboard,
open **SQL Editor**, paste the following (with real emails) and click **Run**:

```sql
-- One line per teacher. Use lower-case emails.
insert into public.role_grants (email, role) values
  ('your.name@heritageit.edu.in', 'institute_admin'),
  ('colleague@heritageit.edu.in', 'teacher')
on conflict (email) do update set role = excluded.role;
```

`role_grants` does not exist before migration 005, so run this block **after** step 2 if the editor
reports that the table is missing, and then also run step 3.

Roles: `teacher`, `dept_admin`, `nba_coordinator`, `institute_admin`, `student`.
Anyone with a role other than `student` can create and teach courses. Only an `institute_admin`
can change roles later.

## 2. Run the migration

1. Open the file `supabase/migrations/005_security_roles_and_live_ca.sql` in GitHub, click **Raw**, and copy all of it.
2. In Supabase: **SQL Editor → New query**, paste, and click **Run**. It should finish with "Success. No rows returned".

## 3. Fix the roles of accounts that already exist

Accounts created before this migration keep their current role. Set yours (and your colleagues') explicitly:

```sql
update public.profiles set role = 'institute_admin' where email = 'your.name@heritageit.edu.in';
update public.profiles set role = 'teacher' where email in ('colleague@heritageit.edu.in');
```

## 4. Optional: allow only institute email addresses

```sql
update public.app_settings set value = '["heritageit.edu.in"]' where key = 'allowed_email_domains';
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
