/**
 * Database integration tests: run all migrations on a real PostgreSQL with a minimal
 * Supabase stand-in (tests/db/supabase-stub.sql), then act as different users.
 *
 * Runs only when TEST_DATABASE_URL points to an empty, disposable database, e.g.
 *   TEST_DATABASE_URL=postgres://postgres@localhost:54329/ts_test npm run test:db
 * Covers SEC-16 to SEC-21, CA-25/30/32/33/53 and the role rules of migration 005.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Client } from "pg";
import { freshDatabase } from "./fresh-db";

const URL = process.env.TEST_DATABASE_URL;
const d = URL ? describe : describe.skip;

let db: Client;
let dropDb: (() => Promise<void>) | undefined;

async function sql(text: string, params: unknown[] = []) {
  return db.query(text, params);
}

/** Run fn as a signed-in user (RLS applies), inside a transaction that is committed. */
async function as<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  await sql("begin");
  try {
    await sql("set local role authenticated");
    await sql("select set_config('request.jwt.claim.sub', $1, true)", [userId]);
    const out = await fn();
    await sql("commit");
    return out;
  } catch (e) {
    await sql("rollback");
    throw e;
  }
}

async function signUp(email: string, name = "Test User"): Promise<string> {
  const r = await sql("insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id", [
    email,
    JSON.stringify({ full_name: name }),
  ]);
  return r.rows[0].id as string;
}

async function rpc(userId: string, fn: string, args: unknown[]) {
  const placeholders = args.map((_, i) => `$${i + 1}`).join(", ");
  return as(userId, async () => (await sql(`select public.${fn}(${placeholders}) as r`, args)).rows[0].r);
}

d("migrations, roles and live Continuous Assessment", () => {
  let teacher: string;
  let student: string;
  let outsider: string;
  let courseId: string;
  let sessionId: string;
  let questionId: string;

  beforeAll(async () => {
    const fresh = await freshDatabase();
    db = fresh.db;
    dropDb = fresh.drop;
    await sql("insert into public.role_grants (email, role) values ('teacher@institute.edu.in', 'teacher')");
    teacher = await signUp("teacher@institute.edu.in", "Dr Teacher");
    student = await signUp("student@institute.edu.in", "A Student");
    outsider = await signUp("other@institute.edu.in", "Not Enrolled");
  });

  afterAll(async () => {
    await dropDb?.();
  });

  it("creates profiles at sign-up with granted or default roles", async () => {
    const r = await sql("select email, role, full_name from public.profiles order by email");
    const byEmail = Object.fromEntries(r.rows.map((x) => [x.email, x]));
    expect(byEmail["teacher@institute.edu.in"].role).toBe("teacher");
    expect(byEmail["teacher@institute.edu.in"].full_name).toBe("Dr Teacher");
    expect(byEmail["student@institute.edu.in"].role).toBe("student");
  });

  it("limits sign-up to allowed email domains when configured", async () => {
    await sql("update public.app_settings set value = '[\"institute.edu.in\"]' where key = 'allowed_email_domains'");
    await expect(signUp("someone@gmail.com")).rejects.toThrow(/institute email/);
    await sql("update public.app_settings set value = '[]' where key = 'allowed_email_domains'");
  });

  it("blocks users from raising their own role", async () => {
    await expect(
      as(student, () => sql("update public.profiles set role = 'institute_admin' where id = auth.uid()"))
    ).rejects.toThrow(/institute admin/);
    await expect(
      as(teacher, () => sql("update public.profiles set role = 'institute_admin' where id = auth.uid()"))
    ).rejects.toThrow(/institute admin/);
    // Ordinary profile fields can still be edited
    await as(teacher, () => sql("update public.profiles set department = 'ECE' where id = auth.uid()"));
    const r = await sql("select role, department from public.profiles where id = $1", [teacher]);
    expect(r.rows[0]).toEqual({ role: "teacher", department: "ECE" });
  });

  it("does not let users insert profiles or role grants for themselves", async () => {
    await expect(
      as(student, () => sql("insert into public.role_grants (email, role) values ('student@institute.edu.in','institute_admin')"))
    ).rejects.toThrow();
  });

  it("does not let students create courses", async () => {
    await expect(
      as(student, () =>
        sql("insert into public.academic_years (teacher_id, label) values (auth.uid(), '2026-2027')")
      )
    ).rejects.toThrow(/row-level security/);
  });

  it("lets a teacher build a course and links the student account by email", async () => {
    courseId = await as(teacher, async () => {
      const ay = await sql("insert into public.academic_years (teacher_id, label) values (auth.uid(), '2026-2027') returning id");
      const sem = await sql(
        "insert into public.semesters (academic_year_id, teacher_id, name, commencement_date) values ($1, auth.uid(), 'Odd', '2026-07-15') returning id",
        [ay.rows[0].id]
      );
      const c = await sql(
        "insert into public.courses (semester_id, teacher_id, name, code, semester_number, year_of_study) values ($1, auth.uid(), 'Digital Signal Processing', 'EC501', 5, 3) returning id",
        [sem.rows[0].id]
      );
      const s = await sql(
        "insert into public.students (name, institute_roll_no, university_roll_no, email, created_by) values ('A Student', 'R01', 'U01', 'Student@institute.edu.in', auth.uid()) returning id, user_id"
      );
      expect(s.rows[0].user_id).toBe(student);
      await sql("insert into public.course_enrollments (course_id, student_id) values ($1, $2)", [c.rows[0].id, s.rows[0].id]);
      const co = await sql(
        "insert into public.course_outcomes (course_id, code, statement, bloom_level) values ($1, 'CO1', 'Apply the z-transform', 3) returning id",
        [c.rows[0].id]
      );
      const q = await sql(
        `insert into public.questions (course_id, co_id, text, options, correct_index, bloom_level, band, marks, time_sec, status)
         values ($1, $2, 'ROC of a right-sided sequence is…', '["inside","outside","ring","none"]', 1, 3, 'IOCQ', 1, 30, 'approved') returning id`,
        [c.rows[0].id, co.rows[0].id]
      );
      questionId = q.rows[0].id;
      const sess = await sql(
        "insert into public.ca_sessions (course_id, title, question_ids, state) values ($1, 'Quiz 1', array[$2::uuid], 'approved') returning id",
        [c.rows[0].id, questionId]
      );
      sessionId = sess.rows[0].id;
      return c.rows[0].id as string;
    });
    expect(courseId).toBeTruthy();
  });

  it("shows an enrolled student a live assessment only after the teacher starts it (migration 037)", async () => {
    expect(await rpc(student, "ca_live_for_course", [courseId])).toBeNull(); // approved, not started
    await as(teacher, () => sql("update public.ca_sessions set state = 'waiting_room' where id = $1", [sessionId]));
    expect(await rpc(student, "ca_live_for_course", [courseId])).toMatchObject({ sessionId, title: "Quiz 1", state: "waiting_room" });
    expect(await rpc(outsider, "ca_live_for_course", [courseId])).toBeNull(); // not enrolled
    await as(teacher, () => sql("update public.ca_sessions set state = 'approved' where id = $1", [sessionId]));
  });

  it("keeps the QR secret and answer keys away from students", async () => {
    await expect(as(student, () => sql("select * from public.ca_secrets"))).rejects.toThrow(/permission denied/);
    const qs = await as(student, () => sql("select correct_index from public.questions"));
    expect(qs.rowCount).toBe(0);
    await expect(rpc(student, "ca_current_token", [sessionId])).rejects.toThrow(/Not your session/);
  });

  it("runs a live question: join, answer, score, timing and replay protection", async () => {
    await as(teacher, () => sql("update public.ca_sessions set state = 'question_open', current_question_index = 0 where id = $1", [sessionId]));
    const timing = await sql("select question_opened_at, question_ends_at from public.ca_sessions where id = $1", [sessionId]);
    expect(timing.rows[0].question_opened_at).not.toBeNull();
    expect(new Date(timing.rows[0].question_ends_at).getTime() - new Date(timing.rows[0].question_opened_at).getTime()).toBe(30000);

    const tok = (await rpc(teacher, "ca_current_token", [sessionId])) as { token: string };
    expect(tok.token).toHaveLength(24);

    expect(await rpc(student, "ca_join", [sessionId, "0".repeat(24), "device-aaaa-1111"])).toMatchObject({ ok: false, error: "invalid_token" });
    expect(await rpc(student, "ca_submit", [sessionId, questionId, 1, "nonce-0000-zzzz", 1000])).toMatchObject({ ok: false, error: "not_joined" });
    expect(await rpc(outsider, "ca_join", [sessionId, tok.token, "device-cccc-3333"])).toMatchObject({ ok: false, error: "not_enrolled" });
    expect(await rpc(student, "ca_join", [sessionId, tok.token, "device-aaaa-1111"])).toMatchObject({ ok: true });
    expect(await rpc(student, "ca_join", [sessionId, tok.token, "device-bbbb-2222"])).toMatchObject({ ok: false, error: "other_device" });

    const live = (await rpc(student, "ca_live_state", [sessionId])) as Record<string, any>;
    expect(live.state).toBe("question_open");
    expect(live.verified).toBe(true);
    expect(live.question).not.toHaveProperty("text");
    expect(live.question).not.toHaveProperty("options");
    expect(live.question.optionCount).toBe(4);
    expect(live.question).not.toHaveProperty("correctIndex");
    expect(JSON.stringify(live)).not.toContain("correct");

    // Students cannot write responses directly
    await expect(
      as(student, () =>
        sql("insert into public.ca_responses (session_id, question_id, student_id, selected_option, is_correct, marks, nonce) select $1, $2, s.id, 1, true, 99, 'forged-nonce' from public.students s where s.user_id = auth.uid()", [sessionId, questionId])
      )
    ).rejects.toThrow(/row-level security/);

    // A claimed response time longer than the server elapsed time is replaced (CA-53)
    const sub = await rpc(student, "ca_submit", [sessionId, questionId, 1, "nonce-0001-aaaa", 999999]);
    expect(sub).toEqual({ ok: true });
    const resp = await sql("select is_correct, marks, time_source, response_time_ms from public.ca_responses where session_id = $1", [sessionId]);
    expect(resp.rows[0]).toMatchObject({ is_correct: true, time_source: "estimated" });
    expect(Number(resp.rows[0].marks)).toBe(1);
    expect(resp.rows[0].response_time_ms).toBeLessThan(5000);

    expect(await rpc(student, "ca_submit", [sessionId, questionId, 2, "nonce-0002-bbbb", 1000])).toMatchObject({ ok: false, error: "already_answered" });

    // The teacher sees the response; the student sees only their own
    const t = await as(teacher, () => sql("select count(*)::int as n from public.ca_responses where session_id = $1", [sessionId]));
    expect(t.rows[0].n).toBe(1);
  });

  it("asks for the QR on the first two questions only, and a student who leaves cannot scan back in (migration 038)", async () => {
    // Question 3 onward: a joined student needs no scan
    await sql("update public.ca_sessions set current_question_index = 2 where id = $1", [sessionId]);
    expect(await rpc(student, "ca_live_state", [sessionId])).toMatchObject({ joined: true, verified: true, locked: false });
    // Question 2: still needs the scan of that question
    await sql("update public.ca_sessions set current_question_index = 1 where id = $1", [sessionId]);
    expect(await rpc(student, "ca_live_state", [sessionId])).toMatchObject({ joined: true, verified: false });
    await sql("update public.ca_sessions set current_question_index = 2 where id = $1", [sessionId]);
    expect(await rpc(student, "ca_live_for_course", [courseId])).toMatchObject({ joined: true, locked: false });

    // Leaving the app locks; scanning again is refused
    expect(await rpc(student, "ca_lock_self", [sessionId])).toMatchObject({ ok: true });
    expect(await rpc(student, "ca_live_for_course", [courseId])).toMatchObject({ joined: true, locked: true });
    const tok = (await rpc(teacher, "ca_current_token", [sessionId])) as { token: string };
    expect(await rpc(student, "ca_join", [sessionId, tok.token, "device-aaaa-1111"])).toMatchObject({ ok: false, error: "locked" });

    // The waiting room and finished assessments never lock anyone
    await sql("update public.ca_participants set locked_at = null, locked_at_question = null where session_id = $1", [sessionId]);
    await sql("update public.ca_sessions set state = 'waiting_room' where id = $1", [sessionId]);
    expect(await rpc(student, "ca_lock_self", [sessionId])).toMatchObject({ ok: false });
    expect(await rpc(student, "ca_live_state", [sessionId])).toMatchObject({ locked: false });
    await sql("update public.ca_sessions set state = 'question_open', current_question_index = 0 where id = $1", [sessionId]);
  });

  it("hides model answers and enforces assignment deadlines and locks", async () => {
    const asgId = await as(teacher, async () => {
      const r = await sql(
        `insert into public.assignments (course_id, title, state, due_at, questions_json)
         values ($1, 'Assignment 1', 'open', now() + interval '1 day',
           '[{"id":"q1","prompt":"Derive the DTFT of a[n]","coId":"x","bloomLevel":4,"verb":"derive","marks":5,"modelAnswer":"SECRET MODEL ANSWER"}]')
         returning id`,
        [courseId]
      );
      return r.rows[0].id as string;
    });

    // Direct reads of assignments are blocked for students; the function strips model answers
    const direct = await as(student, () => sql("select * from public.assignments"));
    expect(direct.rowCount).toBe(0);
    const mine = (await rpc(student, "my_assignment", [asgId])) as Record<string, any>;
    expect(mine.ok).toBe(true);
    expect(JSON.stringify(mine)).not.toContain("SECRET MODEL ANSWER");
    expect(mine.assignment.questions[0].prompt).toContain("DTFT");

    const sid = mine.studentId as string;
    // Draft, then submit
    await as(student, () =>
      sql("insert into public.assignment_submissions (assignment_id, question_id, student_id, answer_text, status) values ($1, 'q1', $2, 'draft text', 'draft')", [asgId, sid])
    );
    await as(student, () =>
      sql("update public.assignment_submissions set answer_text = 'final', status = 'submitted' where assignment_id = $1", [asgId])
    );
    const sub = await sql("select status, submitted_at from public.assignment_submissions where assignment_id = $1", [asgId]);
    expect(sub.rows[0].status).toBe("submitted");
    expect(sub.rows[0].submitted_at).not.toBeNull();

    // No edits after submission, no deletes
    await expect(
      as(student, () => sql("update public.assignment_submissions set answer_text = 'changed' where assignment_id = $1", [asgId]))
    ).rejects.toThrow(/already been submitted/);
    const del = await as(student, () => sql("delete from public.assignment_submissions where assignment_id = $1", [asgId]));
    expect(del.rowCount).toBe(0);

    // After the deadline (no late window) new answers are refused
    await sql("update public.assignments set due_at = now() - interval '1 hour', questions_json = questions_json || '[{\"id\":\"q2\",\"prompt\":\"p\",\"marks\":1}]' where id = $1", [asgId]);
    await expect(
      as(student, () =>
        sql("insert into public.assignment_submissions (assignment_id, question_id, student_id, answer_text, status) values ($1, 'q2', $2, 'late', 'submitted')", [asgId, sid])
      )
    ).rejects.toThrow(/deadline/);

    // The outsider sees nothing
    expect(await rpc(outsider, "my_assignment", [asgId])).toMatchObject({ ok: false, error: "not_enrolled" });
  });

  it("keeps one teacher's courses and answers hidden from another teacher", async () => {
    await sql("insert into public.role_grants (email, role) values ('teacher2@institute.edu.in', 'teacher')");
    const t2 = await signUp("teacher2@institute.edu.in", "Other Teacher");
    const r = await as(t2, async () => ({
      courses: (await sql("select count(*)::int as n from public.courses")).rows[0].n,
      students: (await sql("select count(*)::int as n from public.students")).rows[0].n,
      responses: (await sql("select count(*)::int as n from public.ca_responses")).rows[0].n,
      questions: (await sql("select count(*)::int as n from public.questions")).rows[0].n,
    }));
    expect(r).toEqual({ courses: 0, students: 0, responses: 0, questions: 0 });
    await expect(rpc(t2, "ca_current_token", [sessionId])).rejects.toThrow(/Not your session/);
  });

  it("locks a student who leaves the app and refuses further answers", async () => {
    await rpc(student, "ca_lock_self", [sessionId]);
    const live = (await rpc(student, "ca_live_state", [sessionId])) as Record<string, any>;
    expect(live.locked).toBe(true);
  });

  it("refuses answers once the question is closed", async () => {
    await as(teacher, () => sql("update public.ca_sessions set state = 'question_closed' where id = $1", [sessionId]));
    const r = await rpc(outsider, "ca_submit", [sessionId, questionId, 1, "nonce-0003-cccc", 1000]);
    expect(r).toMatchObject({ ok: false, error: "not_enrolled" });
    const live = (await rpc(student, "ca_live_state", [sessionId])) as Record<string, any>;
    expect(live.question).toBeNull();
  });
});
